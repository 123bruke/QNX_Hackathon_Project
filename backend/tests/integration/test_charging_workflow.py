from __future__ import annotations

from datetime import datetime, timezone

from fastapi.testclient import TestClient

from mobimind.main import create_app
from mobimind.services.robot_state.state_manager import RobotStateManager


def state(percent: float, charging: bool = False) -> dict[str, object]:
    return {
        "schemaVersion": "1.0",
        "robotId": "test-robot",
        "sourceSessionId": "charging-integration",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "sequenceNumber": 1,
        "state": {
            "pose": {"x": -0.05, "z": 5.72, "headingRad": 0.0, "wheelSpinRad": 0.0},
            "vehicle": {"driveInput": 0, "speedMps": 0.0, "steeringAngleRad": 0.0},
            "arm": {"jointPositionsRad": {"J1": 0.0, "J2": 0.0, "J3": 0.0, "J4": 0.0, "J5": 0.0}, "moving": False},
            "gripper": {"openingRatio": 0.65},
            "battery": {"percent": percent, "powerMode": "std", "charging": charging, "depleted": percent <= 0.01 and not charging, "remainingRuntimeSec": 1000.0, "chargeRemainingSec": 60.0},
            "sensors": {"lidarEnabled": True, "lidarMaxRangeM": 11.0, "lidarRayCount": 72, "activeCameraFeed": "front", "cameraFrameCaptureAvailable": False},
            "mode": "manual",
            "world": {"objects": [], "obstacles": []},
        },
    }


def test_charging_state_endpoint_and_low_battery_transition() -> None:
    manager = RobotStateManager(
        robot_id="test-robot",
        stale_after_seconds=2.0,
        monotonic_clock=lambda: 100.0,
    )
    client = TestClient(create_app(manager))
    assert client.post("/api/v1/robots/test-robot/state", json=state(18.0)).status_code == 202
    result = client.post("/api/v1/robots/test-robot/energy/update")
    assert result.status_code == 200
    assert result.json()["state"] in {"CHARGE_REQUIRED", "PAUSING_TASK", "NAVIGATING_TO_STATION"}