from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from mobimind.main import create_app
from mobimind.services.camera_frames import CameraFrameReceiver


def jpeg_payload(width: int = 320, height: int = 180) -> bytes:
    sof = (
        b"\xff\xd8"
        b"\xff\xc0\x00\x11\x08"
        + height.to_bytes(2, "big")
        + width.to_bytes(2, "big")
        + b"\x01\x01\x11\x00\x2f\x00"
        + b"\xff\xd9"
    )
    return sof


def metadata(timestamp: datetime, camera_id: str = "front") -> dict[str, object]:
    return {
        "schemaVersion": "1.0",
        "robotId": "test-robot",
        "cameraId": camera_id,
        "frameId": f"{camera_id}-1",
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


def test_receiver_accepts_valid_frames_and_removes_stale_entries() -> None:
    now = datetime(2026, 12, 13, 12, 0, tzinfo=timezone.utc)
    receiver = CameraFrameReceiver(
        robot_id="test-robot",
        max_frames=2,
        stale_after_seconds=10,
        utc_clock=lambda: now,
    )
    accepted = receiver.receive(metadata(now), jpeg_payload(), "image/jpeg")
    assert accepted["accepted"] is True
    status = receiver.status()
    assert status["queuedFrames"] == 1
    assert status["latestFrames"]["front"]["frameSource"] == "three-webgl-existing-camera"

    stale = now - timedelta(seconds=11)
    try:
        receiver.receive(metadata(stale, "left"), jpeg_payload(), "image/jpeg")
    except ValueError as error:
        assert "stale" in str(error)
    else:
        raise AssertionError("stale frame was accepted")


def test_receiver_rejects_invalid_type_size_dimensions_timestamp_and_camera() -> None:
    now = datetime(2026, 12, 13, 12, 0, tzinfo=timezone.utc)
    receiver = CameraFrameReceiver(robot_id="test-robot", utc_clock=lambda: now)
    bad = metadata(now)
    bad["cameraId"] = "unknown"
    try:
        receiver.receive(bad, jpeg_payload(), "image/jpeg")
    except ValueError:
        pass
    else:
        raise AssertionError("unknown camera was accepted")

    try:
        receiver.receive(metadata(now), b"not-an-image", "text/plain")
    except ValueError:
        pass
    else:
        raise AssertionError("invalid image was accepted")

    bad_dimensions = metadata(now)
    bad_dimensions["width"] = 321
    try:
        receiver.receive(bad_dimensions, jpeg_payload(), "image/jpeg")
    except ValueError:
        pass
    else:
        raise AssertionError("dimension mismatch was accepted")


def test_fastapi_camera_frame_endpoint_reception_and_status() -> None:
    now = datetime.now(timezone.utc)
    app = create_app()
    app.state.camera_frame_receiver = CameraFrameReceiver(
        robot_id="test-robot",
        utc_clock=lambda: now,
    )
    client = TestClient(app)
    response = client.post(
        "/api/v1/robots/test-robot/camera-frames",
        data={"metadata": __import__("json").dumps(metadata(now))},
        files={"image": ("frame.jpg", jpeg_payload(), "image/jpeg")},
    )
    assert response.status_code == 200
    assert response.json()["accepted"] is True
    status = client.get(
        "/api/v1/robots/test-robot/camera-frames/status"
    )
    assert status.status_code == 200
    assert status.json()["queuedFrames"] == 1
    latest = client.get(
        "/api/v1/robots/test-robot/camera-frames/latest/front",
        headers={"X-Remote-Control-Pin": app.state.remote_control_pin},
    )
    assert latest.status_code == 200
    assert latest.headers["content-type"] == "image/jpeg"
    assert latest.content == jpeg_payload()
    unauthorized = client.get(
        "/api/v1/robots/test-robot/camera-frames/latest/front",
    )
    assert unauthorized.status_code == 401
