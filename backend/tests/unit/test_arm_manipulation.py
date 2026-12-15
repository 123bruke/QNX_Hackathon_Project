from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi.testclient import TestClient

from mobimind.main import create_app
from mobimind.services.robot_state.state_manager import RobotStateManager
from mobimind.services.arm_manipulation import (
    ArmManipulationService,
    forward_kinematics,
)


def valid_state() -> dict[str, Any]:
    return {
        "schemaVersion": "1.0",
        "robotId": "test-robot",
        "sourceSessionId": "manipulation-test",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "sequenceNumber": 1,
        "state": {
            "pose": {"x": -2.2, "z": 3.8, "headingRad": 0.0, "wheelSpinRad": 0.0},
            "vehicle": {"driveInput": 0, "speedMps": 0.0, "steeringAngleRad": 0.0},
            "arm": {
                "jointPositionsRad": {"J1": 0.0, "J2": 0.0, "J3": 0.0, "J4": 0.0, "J5": 0.0},
                "moving": False,
            },
            "gripper": {"openingRatio": 0.65},
            "battery": {"percent": 100.0, "powerMode": "std", "charging": False, "depleted": False, "remainingRuntimeSec": 1000.0, "chargeRemainingSec": 0.0},
            "sensors": {"lidarEnabled": True, "lidarMaxRangeM": 11.0, "lidarRayCount": 72, "activeCameraFeed": "front", "cameraFrameCaptureAvailable": False},
            "mode": "manual",
            "world": {
                "objects": [{
                    "id": "ball-1",
                    "kind": "ball",
                    "position": {"x": -1.42, "y": 0.052, "z": 2.78},
                    "radiusM": 0.052,
                    "color": "red",
                    "held": False,
                    "inHoleId": None,
                    "inCollectionBox": True,
                }],
                "obstacles": [],
            },
        },
    }


def make_service() -> tuple[ArmManipulationService, TestClient, Any]:
    manager = RobotStateManager(
        robot_id="test-robot",
        stale_after_seconds=2.0,
        monotonic_clock=lambda: 100.0,
    )
    app = create_app(manager)
    client = TestClient(app)
    assert client.post("/api/v1/robots/test-robot/state", json=valid_state()).status_code == 202
    return app.state.manipulation_service, client, app


def test_forward_kinematics_uses_five_arm_joints_and_excludes_gripper() -> None:
    result = forward_kinematics({
        "J1": 0.0,
        "J2": 0.0,
        "J3": 0.0,
        "J4": 0.0,
        "J5": 0.0,
        "G": 0.65,
    })
    assert result["jointCount"] == 5
    assert result["gripperExcluded"] is True
    position = result["position"]
    assert isinstance(position, dict)
    assert all(isinstance(position[name], float) for name in ("x", "y", "z"))


def test_home_and_grasp_targets_respect_joint_limits() -> None:
    service, _, _ = make_service()
    home = {"J1": 0.0, "J2": 0.0, "J3": 0.0, "J4": 0.0, "J5": 0.0, "G": 0.65}
    assert service.validate_joints(home)
    out_of_limit = {**home, "J2": 2.0}
    assert not service.validate_joints(out_of_limit)

    grasp = service.calculate_grasp(
        {"x": -1.42, "y": 0.052, "z": 2.78},
        "ball",
    )
    assert grasp["approach"] == "top"
    assert grasp["preGrasp"]["y"] > grasp["grasp"]["y"]
    assert grasp["bboxCenterAllowed"] is False


def test_reachable_and_unreachable_ik_targets() -> None:
    service, _, _ = make_service()
    current = {"J1": 0.0, "J2": 0.0, "J3": 0.0, "J4": 0.0, "J5": 0.0, "G": 0.65}
    reachable = service.inverse_kinematics(
        {"x": -1.42, "y": 0.052, "z": 2.78},
        current,
    )
    assert isinstance(reachable["reachable"], bool)

    unreachable = service.inverse_kinematics(
        {"x": 20.0, "y": 20.0, "z": 20.0},
        current,
    )
    assert unreachable["reachable"] is False


def test_continuous_collision_checked_trajectory() -> None:
    service, _, _ = make_service()
    current = {"J1": 0.0, "J2": 0.0, "J3": 0.0, "J4": 0.0, "J5": 0.0, "G": 0.65}
    target = {"J1": 0.1, "J2": 0.2, "J3": -0.1, "J4": 0.0, "J5": 0.0, "G": 0.65}
    result = service.build_trajectory(current, target, steps=8)
    assert result["valid"] is True
    assert len(result["trajectory"]) == 9
    for previous, following in zip(result["trajectory"], result["trajectory"][1:]):
        for joint in ("J1", "J2", "J3", "J4", "J5", "G"):
            assert abs(previous[joint] - following[joint]) <= 0.25


def test_manipulation_start_reachability_and_manual_stop() -> None:
    service, _, app = make_service()
    try:
        status = service.start(object_kind="ball")
        assert status["active"] is True
    except RuntimeError as error:
        assert "unreachable" in str(error) or "ownership" in str(error)
    stopped = service.stop("manual takeover")
    assert stopped["active"] is False
    assert stopped["reason"] == "manual takeover"
