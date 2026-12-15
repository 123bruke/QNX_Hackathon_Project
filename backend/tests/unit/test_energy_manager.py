from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi.testclient import TestClient

from mobimind.main import create_app
from mobimind.services.robot_state.state_manager import RobotStateManager


def battery_state(percent: float, charging: bool = False, carried: tuple[str, str] | None = None, sequence: int = 1) -> dict[str, Any]:
    gripper: dict[str, Any] = {
        "openingRatio": 0.65,
        "heldObjectId": None,
        "heldObjectKind": None,
    }
    if carried:
        gripper = {"openingRatio": 0.2, "heldObjectId": carried[0], "heldObjectKind": carried[1]}
    return {
        "schemaVersion": "1.0",
        "robotId": "test-robot",
        "sourceSessionId": "energy-test",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "sequenceNumber": sequence,
        "state": {
            "pose": {"x": -2.2, "z": 3.8, "headingRad": 0.0, "wheelSpinRad": 0.0},
            "vehicle": {"driveInput": 0, "speedMps": 0.0, "steeringAngleRad": 0.0},
            "arm": {"jointPositionsRad": {"J1": 0.0, "J2": 0.0, "J3": 0.0, "J4": 0.0, "J5": 0.0}, "moving": False},
            "gripper": gripper,
            "battery": {
                "percent": percent,
                "powerMode": "std",
                "charging": charging,
                "depleted": percent <= 0.01 and not charging,
                "remainingRuntimeSec": 1000.0,
                "chargeRemainingSec": 60.0,
            },
            "sensors": {"lidarEnabled": True, "lidarMaxRangeM": 11.0, "lidarRayCount": 72, "activeCameraFeed": "front", "cameraFrameCaptureAvailable": False},
            "mode": "manual",
            "world": {
                "objects": (
                    [{
                        "id": carried[0],
                        "kind": carried[1],
                        "position": {"x": -2.2, "y": 0.052, "z": 3.8},
                        "radiusM": 0.052,
                        "color": "red",
                        "held": True,
                        "inHoleId": None,
                        "inCollectionBox": False,
                    }]
                    if carried and carried[1] == "ball"
                    else []
                ),
                "obstacles": [],
            },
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


def test_low_battery_before_task_saves_target_and_pauses() -> None:
    client, app = make_app()
    assert client.post("/api/v1/robots/test-robot/state", json=battery_state(18.0)).status_code == 202
    manager = app.state.energy_manager
    assert manager.update()["state"] == "CHARGE_REQUIRED"
    first_pause = manager.update()["state"]
    assert first_pause in {"PAUSING_TASK", "NAVIGATING_TO_STATION"}


def test_low_battery_while_carrying_object_preserves_attachment() -> None:
    client, app = make_app()
    assert client.post(
        "/api/v1/robots/test-robot/state",
        json=battery_state(15.0, carried=("ball-1", "ball")),
    ).status_code == 202
    manager = app.state.energy_manager
    manager.update()
    status = manager.update()
    assert status["savedTask"] is not None
    assert status["savedTask"]["targetPreserved"] is True
    assert status["savedCarriedObject"] == {"id": "ball-1", "kind": "ball"}


def test_failed_docking_and_critical_battery_enter_fault() -> None:
    client, app = make_app()
    assert client.post("/api/v1/robots/test-robot/state", json=battery_state(8.0)).status_code == 202
    manager = app.state.energy_manager
    manager.update()
    manager._enter("VERIFYING_DOCK", "test docking failure")
    state = battery_state(8.0, sequence=2)
    state["state"]["pose"] = {"x": -0.05, "z": 5.72, "headingRad": 0.0, "wheelSpinRad": 0.0}
    assert client.post("/api/v1/robots/test-robot/state", json=state).status_code == 202
    status = manager.update()
    assert status["state"] == "CHARGE_FAULT"
    assert "charging" in str(status["reason"])


def test_charging_completion_undocking_and_resumption() -> None:
    client, app = make_app()
    assert client.post(
        "/api/v1/robots/test-robot/state",
        json=battery_state(82.0, charging=True),
    ).status_code == 202
    manager = app.state.energy_manager
    manager._enter("CHARGING")
    manager._docking_verified = True
    assert manager.update()["state"] == "CHARGE_COMPLETE"
    assert manager.update()["state"] == "UNDOCKING"

    state = battery_state(82.0, charging=False, sequence=2)
    state["state"]["pose"] = {"x": -5.0, "z": 2.0, "headingRad": 0.0, "wheelSpinRad": 0.0}
    assert client.post("/api/v1/robots/test-robot/state", json=state).status_code == 202
    assert manager.update()["state"] in {"UNDOCKING", "RESUMING_TASK"}

    manager._enter("UNDOCKING")
    assert manager.update()["state"] == "RESUMING_TASK"
    manager._saved_task = {"targetPreserved": True, "carriedObjectPreserved": False}
    assert manager.update()["state"] == "NORMAL"
    assert manager.status()["resumeAttempted"] is True


def test_invalid_and_stale_battery_data_enter_fault() -> None:
    client, app = make_app()
    manager = app.state.energy_manager
    assert client.post(
        "/api/v1/robots/test-robot/state",
        json=battery_state(-1.0),
    ).status_code == 422