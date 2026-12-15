from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi.testclient import TestClient

from mobimind.main import create_app
from mobimind.services.robot_state.state_manager import RobotStateManager


def valid_state(obstacles: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    return {
        "schemaVersion": "1.0",
        "robotId": "test-robot",
        "sourceSessionId": "navigation-test",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "sequenceNumber": 1,
        "state": {
            "pose": {"x": -2.2, "z": 3.8, "headingRad": 0.0, "wheelSpinRad": 0.0},
            "vehicle": {"driveInput": 0, "speedMps": 0.0, "steeringAngleRad": 0.0},
            "arm": {"jointPositionsRad": {"J1": 0.0, "J2": 0.0, "J3": 0.0, "J4": 0.0, "J5": 0.0}, "moving": False},
            "gripper": {"openingRatio": 0.5},
            "battery": {"percent": 100.0, "powerMode": "std", "charging": False, "depleted": False, "remainingRuntimeSec": 1000.0, "chargeRemainingSec": 0.0},
            "sensors": {"lidarEnabled": True, "lidarMaxRangeM": 11.0, "lidarRayCount": 72, "activeCameraFeed": "front", "cameraFrameCaptureAvailable": False},
            "mode": "manual",
            "world": {"objects": [], "obstacles": obstacles or []},
        },
    }


def make_app() -> tuple[TestClient, Any]:
    manager = RobotStateManager(
        robot_id="test-robot",
        stale_after_seconds=2.0,
        monotonic_clock=lambda: 100.0,
    )
    app = create_app(manager)
    return TestClient(app), app


def test_forward_route_and_ackermann_candidate_are_vehicle_compatible() -> None:
    client, app = make_app()
    assert client.post("/api/v1/robots/test-robot/state", json=valid_state()).status_code == 202
    service = app.state.navigation_service
    status = service.start(0.0, 3.8)
    assert status["active"] is True
    assert status["target"] == {"x": 0.0, "z": 3.8}
    assert status["vehicle"] == {
        "wheelbaseM": 0.75,
        "trackHalfWidthM": 0.375,
        "maxSteerRad": 0.44,
        "maxSpeedMps": 2.4,
        "footprintRadiusM": 0.48,
    }
    assert status["planningMs"] >= 0
    assert status["route"]


def test_dynamic_obstacle_and_replan() -> None:
    client, app = make_app()
    assert client.post("/api/v1/robots/test-robot/state", json=valid_state()).status_code == 202
    service = app.state.navigation_service
    assert service.start(2.0, 2.0)["active"] is True
    app.state.tracking_service._tracks["front"] = {
        "front-track-1": {
            "trackId": "front-track-1",
            "objectClass": "box",
            "confidence": 0.9,
            "bbox": {"xMin": 100, "yMin": 100, "xMax": 120, "yMax": 120},
            "cameraId": "front",
            "firstSeenTimestamp": datetime.now(timezone.utc).isoformat(),
            "lastSeenTimestamp": datetime.now(timezone.utc).isoformat(),
            "trackAge": 5,
            "missedFrameCount": 0,
            "lifecycle": "TRACKED",
            "worldEstimate": {"localizationValid": True, "position": {"x": 0.0, "y": 0.0, "z": 3.0}},
        }
    }
    replanned = service.replan()
    assert replanned["replans"] >= 1
    assert isinstance(replanned["detectedObstacles"], list)


def test_manual_takeover_and_stale_target_stop() -> None:
    client, app = make_app()
    assert client.post("/api/v1/robots/test-robot/state", json=valid_state()).status_code == 202
    service = app.state.navigation_service
    service.start(2.0, 2.0)
    stopped = service.stop("manual control takeover")
    assert stopped["active"] is False
    assert stopped["reason"] == "manual control takeover"
    assert app.state.command_gateway.get_status().mode.value == "MANUAL"


def test_navigation_api_rejects_stale_state_and_track_target() -> None:
    client, app = make_app()
    response = client.post(
        "/api/v1/robots/test-robot/navigation/start",
        json={"x": 1.0, "z": 1.0},
    )
    assert response.status_code == 409

    app.state.tracking_service._tracks["front"] = {
        "front-track-1": {
            "trackId": "front-track-1",
            "objectClass": "sports ball",
            "cameraId": "front",
            "lifecycle": "STALE",
            "worldEstimate": {"localizationValid": True, "position": {"x": 1.0, "y": 0.0, "z": 1.0}},
        }
    }
    response = client.post(
        "/api/v1/robots/test-robot/navigation/start",
        json={"x": 0.0, "z": 0.0, "trackId": "front-track-1"},
    )
    assert response.status_code == 409