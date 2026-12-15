from __future__ import annotations

from datetime import datetime, timezone

from fastapi.testclient import TestClient

from mobimind.main import create_app
from mobimind.services.object_detection import FakeObjectDetectionProvider


def jpeg_payload() -> bytes:
    return b"\xff\xd8\xff\xc0\x00\x11\x08\x00\xb4\x01\x40\x01\x01\x11\x00\x2f\x00\xff\xd9"


def test_camera_frame_flows_to_detection_and_tracking() -> None:
    app = create_app(
        detection_provider=FakeObjectDetectionProvider(
            [{
                "classId": 32,
                "objectClass": "sports ball",
                "confidence": 0.91,
                "bbox": {"xMin": 100, "yMin": 90, "xMax": 140, "yMax": 130},
            }]
        )
    )
    client = TestClient(app)
    now = datetime.now(timezone.utc)
    metadata = {
        "schemaVersion": "1.0",
        "robotId": "mobirdt-sim-01",
        "cameraId": "front",
        "frameId": "integration-frame-1",
        "timestamp": now.isoformat(),
        "width": 320,
        "height": 180,
        "imageFormat": "image/jpeg",
        "cameraPose": {"position": [0, 1, 2], "quaternion": [0, 0, 0, 1]},
        "projection": {"available": True, "type": "perspective", "fov": 74, "aspect": 320 / 180, "near": 0.03, "far": 28},
        "coordinateFrameId": "world",
        "frameSource": "three-webgl-existing-camera",
        "simGroundTruth": "excluded",
    }
    response = client.post(
        "/api/v1/robots/mobirdt-sim-01/camera-frames",
        data={"metadata": __import__("json").dumps(metadata)},
        files={"image": ("frame.jpg", jpeg_payload(), "image/jpeg")},
    )
    assert response.status_code == 200