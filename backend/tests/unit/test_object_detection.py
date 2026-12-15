from __future__ import annotations

import io
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from time import sleep

import numpy as np
import pytest
from PIL import Image
from fastapi.testclient import TestClient

from mobimind.main import create_app
from mobimind.services.object_detection import (
    FakeObjectDetectionProvider,
    ObjectDetectionService,
    YoloObjectDetectionProvider,
)


def frame_metadata(
    timestamp: datetime,
    frame_id: str = "front-1",
    robot_id: str = "test-robot",
) -> dict[str, object]:
    return {
        "schemaVersion": "1.0",
        "robotId": robot_id,
        "cameraId": "front",
        "frameId": frame_id,
        "timestamp": timestamp.isoformat(),
        "width": 320,
        "height": 180,
        "imageFormat": "image/jpeg",
        "cameraPose": {"position": [0, 0, 0], "quaternion": [0, 0, 0, 1]},
        "projection": {"available": True, "type": "perspective"},
        "coordinateFrameId": "world",
        "frameSource": "three-webgl-existing-camera",
        "simGroundTruth": "excluded",
    }


def jpeg_payload() -> bytes:
    return (
        b"\xff\xd8"
        b"\xff\xc0\x00\x11\x08\x00\xb4\x01\x40\x01\x01\x11\x00\x2f\x00"
        b"\xff\xd9"
    )


class FakeOnnxSession:
    def __init__(self, output: np.ndarray) -> None:
        self.output = output
        self.input = None

    def get_inputs(self) -> list[SimpleNamespace]:
        return [SimpleNamespace(name="images")]

    def run(self, _output_names, inputs: dict[str, np.ndarray]) -> list[np.ndarray]:
        self.input = inputs["images"]
        return [self.output]


def image_payload(width: int, height: int) -> bytes:
    image = Image.new("RGB", (width, height), (0, 0, 0))
    payload = io.BytesIO()
    image.save(payload, format="JPEG")
    return payload.getvalue()


def test_raw_empty_and_confidence_filtered_detections_are_separate() -> None:
    now = datetime(2026, 12, 13, 12, 0, tzinfo=timezone.utc)
    provider = FakeObjectDetectionProvider(
        [
            {
                "classId": 32,
                "objectClass": "sports ball",
                "confidence": 0.81,
                "bbox": {"xMin": 10, "yMin": 20, "xMax": 40, "yMax": 50},
            },
            {
                "classId": 999,
                "objectClass": "unknown",
                "confidence": 0.05,
                "bbox": {"xMin": 50, "yMin": 60, "xMax": 70, "yMax": 80},
            },
        ]
    )
    service = ObjectDetectionService(
        provider,
        robot_id="test-robot",
        confidence_threshold=0.25,
        utc_clock=lambda: now,
    )
    assert service.submit(frame_metadata(now), jpeg_payload(), "image/jpeg")
    for _ in range(200):
        status = service.status()
        if status["latest"]:
            break
        sleep(0.01)
    status = service.status()
    latest = status["latest"]["front"]
    assert len(latest["rawDetections"]) == 2
    assert len(latest["detections"]) == 1
    assert latest["detections"][0]["objectClass"] == "sports ball"


def test_yolo_letterboxes_wide_frames_and_maps_boxes_to_original_pixels() -> None:
    output = np.zeros((1, 84, 1), dtype=np.float32)
    output[0, :4, 0] = [320, 320, 100, 100]
    output[0, 4 + 32, 0] = 0.9
    provider = YoloObjectDetectionProvider(
        weights_path="unused.onnx",
        image_size=640,
        confidence_threshold=0.5,
    )
    session = FakeOnnxSession(output)
    provider._model = session

    detections, _ = provider.detect(image_payload(320, 180), "image/jpeg")

    assert detections[0]["objectClass"] == "sports ball"
    assert detections[0]["bbox"] == {
        "xMin": 135.0,
        "yMin": 65.0,
        "xMax": 185.0,
        "yMax": 115.0,
    }
    assert session.input is not None
    assert np.allclose(session.input[0, :, 0, 0], 114 / 255)
    assert np.allclose(session.input[0, :, 140, 320], 0)


def test_yolo_uses_custom_class_names_and_class_count_from_model_metadata() -> None:
    model = SimpleNamespace(
        get_modelmeta=lambda: SimpleNamespace(
            custom_metadata_map={"names": "{0: 'door', 1: 'box'}"}
        )
    )
    output = np.zeros((1, 6, 1), dtype=np.float32)
    output[0, :4, 0] = [320, 320, 100, 100]
    output[0, 5, 0] = 0.9
    provider = YoloObjectDetectionProvider(
        weights_path="unused.onnx",
        image_size=640,
        confidence_threshold=0.5,
    )
    provider._class_names = YoloObjectDetectionProvider._read_class_names(model)
    provider._model = FakeOnnxSession(output)

    detections, _ = provider.detect(image_payload(320, 180), "image/jpeg")

    assert detections[0]["objectClass"] == "box"


def test_loading_custom_onnx_metadata_marks_the_model_custom(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    class CustomSession:
        def get_modelmeta(self):
            return SimpleNamespace(
                custom_metadata_map={"names": "{0: 'box', 1: 'ball'}"}
            )

    def create_session(model_path: str, providers: list[str]) -> CustomSession:
        assert model_path == str(weights)
        assert providers == ["CPUExecutionProvider"]
        return session

    weights = tmp_path / "custom.onnx"
    weights.write_bytes(b"onnx")
    session = CustomSession()
    monkeypatch.setitem(
        sys.modules,
        "onnxruntime",
        SimpleNamespace(InferenceSession=create_session),
    )
    provider = YoloObjectDetectionProvider(
        weights_path=str(weights),
        cache_dir=str(tmp_path),
    )

    provider.load()

    assert provider._class_names == ("box", "ball")
    assert provider.model_version == "custom"


def test_inference_errors_are_reported_in_detection_status() -> None:
    class BrokenProvider(FakeObjectDetectionProvider):
        def detect(self, payload: bytes, image_format: str) -> tuple[list[dict[str, object]], float]:
            raise RuntimeError("model is not available")

    now = datetime.now(timezone.utc)
    service = ObjectDetectionService(
        BrokenProvider(),
        robot_id="test-robot",
        utc_clock=lambda: now,
    )
    assert service.submit(frame_metadata(now), jpeg_payload(), "image/jpeg")
    for _ in range(50):
        status = service.status()
        if status["modelErrors"]:
            break
        sleep(0.01)

    assert status["status"] == "degraded"
    assert status["modelErrors"] == 1
    assert status["lastModelError"] == "YOLO inference: RuntimeError: model is not available"


def test_unknown_class_filter_and_empty_detections() -> None:
    now = datetime(2026, 12, 13, 12, 0, tzinfo=timezone.utc)
    service = ObjectDetectionService(
        FakeObjectDetectionProvider(
            [{
                "classId": 999,
                "objectClass": "custom-widget",
                "confidence": 0.90,
                "bbox": {"xMin": 1, "yMin": 1, "xMax": 20, "yMax": 20},
            }]
        ),
        robot_id="test-robot",
        class_filter={"person", "sports ball"},
        utc_clock=lambda: now,
    )
    service.submit(frame_metadata(now, "unknown-1"), jpeg_payload(), "image/jpeg")
    for _ in range(20):
        if service.status()["latest"]:
            break
        sleep(0.01)
    latest = service.status()["latest"]["front"]
    assert latest["rawDetections"][0]["objectClass"] == "custom-widget"
    assert latest["detections"] == []

    empty = ObjectDetectionService(
        FakeObjectDetectionProvider([]),
        robot_id="test-robot",
        utc_clock=lambda: now,
    )
    empty.submit(frame_metadata(now, "empty-1"), jpeg_payload(), "image/jpeg")
    for _ in range(20):
        if empty.status()["latest"]:
            break
        sleep(0.01)
    assert empty.status()["latest"]["front"]["detections"] == []


def test_stale_drops_queue_limits_and_missing_weights() -> None:
    now = datetime(2026, 12, 13, 12, 0, tzinfo=timezone.utc)
    service = ObjectDetectionService(
        FakeObjectDetectionProvider([]),
        robot_id="test-robot",
        max_frames=2,
        utc_clock=lambda: now,
    )
    stale = frame_metadata(now - timedelta(seconds=20), "stale-1")
    assert not service.submit(stale, jpeg_payload(), "image/jpeg")
    status = service.status()
    assert status["staleFrames"] == 1
    assert status["droppedFrames"] == 1

    missing = YoloObjectDetectionProvider(
        weights_path=os.path.join(os.getenv("TEMP", "."), "missing-mobimind-yolo.pt"),
        device="cpu",
        cache_dir=os.getenv("TEMP", "."),
    )
    try:
        missing.load()
    except FileNotFoundError as error:
        assert "YOLO weights are missing" in str(error)
    else:
        raise AssertionError("missing weights were accepted")


def test_detection_api_receives_phase9_frames_with_fake_provider() -> None:
    now = datetime.now(timezone.utc)
    app = create_app(
        detection_provider=FakeObjectDetectionProvider(
            [{
                "classId": 32,
                "objectClass": "sports ball",
                "confidence": 0.72,
                "bbox": {"xMin": 20, "yMin": 30, "xMax": 80, "yMax": 90},
            }]
        )
    )
    client = TestClient(app)
    response = client.post(
        "/api/v1/robots/mobirdt-sim-01/camera-frames",
        data={"metadata": __import__("json").dumps(frame_metadata(now, robot_id="mobirdt-sim-01"))},
        files={"image": ("frame.jpg", jpeg_payload(), "image/jpeg")},
    )
    assert response.status_code == 200
    for _ in range(30):
        status = client.get(
            "/api/v1/robots/mobirdt-sim-01/detections"
        )
        if status.json()["latest"]:
            break
        sleep(0.01)
    body = status.json()
    assert body["latest"]["front"]["detections"][0]["prediction"] == "model"
