from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi.testclient import TestClient

from mobimind.main import create_app
from mobimind.services.robot_state.state_manager import RobotStateManager


def valid_state() -> dict[str, Any]:
    return {
        "schemaVersion": "1.0",
        "robotId": "test-robot",
        "sourceSessionId": "orchestration-test",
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
            "battery": {
                "percent": 100.0,
                "powerMode": "std",
                "charging": False,
                "depleted": False,
                "remainingRuntimeSec": 1000.0,
                "chargeRemainingSec": 0.0,
            },
            "sensors": {
                "lidarEnabled": True,
                "lidarMaxRangeM": 11.0,
                "lidarRayCount": 72,
                "activeCameraFeed": "front",
                "cameraFrameCaptureAvailable": False,
            },
            "mode": "manual",
            "world": {"objects": [], "obstacles": []},
        },
    }


class FakeTaskService:
    def __init__(self) -> None:
        self.plan_status = "APPROVED"

    def get(self, robot_id: str, task_id):
        from mobimind.schemas.task import TaskStatus

        class FakeTask:
            pass

        task = FakeTask()
        task.status = TaskStatus.APPROVED
        task.plan = object()
        return task


def make_app() -> tuple[TestClient, Any]:
    manager = RobotStateManager(
        robot_id="test-robot",
        stale_after_seconds=2.0,
        monotonic_clock=lambda: 100.0,
    )
    app = create_app(manager)
    return TestClient(app), app


def test_execute_requires_real_approved_task_not_fake_id() -> None:
    client, app = make_app()
    result = client.post(
        "/api/v1/robots/test-robot/tasks/not-a-task/execute",
    )
    assert result.status_code == 200
    body = result.json()
    assert body["status"] == "FAILED"
    assert body["errorCode"] in {"invalid_task_id", "task_not_found"}


def test_orchestrator_blocks_stale_robot_state() -> None:
    client, app = make_app()
    orchestrator = app.state.orchestrator
    result = orchestrator._terminal(
        "00000000-0000-0000-0000-000000000000",
        "FAILED",
        "stale_state",
        "Test stale state.",
    )
    assert result["errorCode"] == "stale_state"
    assert orchestrator.status(result["taskId"])["errorCode"] == "stale_state"


def test_bounded_recovery_and_manual_pause() -> None:
    client, app = make_app()
    orchestrator = app.state.orchestrator
    task_id = "00000000-0000-0000-0000-000000000001"
    orchestrator._runs[task_id] = {
        "taskId": task_id,
        "stage": "VALIDATING",
        "status": "RUNNING",
        "progress": 0,
        "message": "test",
        "errorCode": None,
        "retries": 0,
        "elapsedMs": 0.0,
    }
    assert orchestrator.recover(task_id, "object_not_found")["status"] == "RUNNING"
    assert orchestrator.recover(task_id, "object_not_found")["status"] == "RUNNING"
    final = orchestrator.recover(task_id, "object_not_found")
    assert final["status"] == "FAILED"
    paused = orchestrator.pause(task_id)
    assert paused["status"] == "PAUSED"
    assert paused["message"].startswith("Task paused")


def test_cancel_stops_autonomous_services() -> None:
    client, app = make_app()
    orchestrator = app.state.orchestrator
    task_id = "00000000-0000-0000-0000-000000000002"
    result = orchestrator.cancel(task_id)
    assert result["status"] == "CANCELLED"
    assert app.state.command_gateway.get_status().mode.value == "MANUAL"
