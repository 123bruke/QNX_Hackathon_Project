from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi.testclient import TestClient

from mobimind.main import create_app
from mobimind.services.robot_state.state_manager import RobotStateManager


class FakeMonotonicClock:
    def __init__(self) -> None:
        self.value = 100.0

    def __call__(self) -> float:
        return self.value

    def advance(self, seconds: float) -> None:
        self.value += seconds


def valid_state(sequence: int = 1, session_id: str = "session-a") -> dict[str, Any]:
    return {
        "schemaVersion": "1.0",
        "robotId": "test-robot",
        "sourceSessionId": session_id,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "sequenceNumber": sequence,
        "state": {
            "pose": {"x": 0.0, "z": 0.0, "headingRad": 0.0, "wheelSpinRad": 0.0},
            "vehicle": {"driveInput": 0, "speedMps": 0.0, "steeringAngleRad": 0.0},
            "arm": {
                "jointPositionsRad": {
                    "J1": 0.0,
                    "J2": 0.0,
                    "J3": 0.0,
                    "J4": 0.0,
                    "J5": 0.0,
                },
                "moving": False,
            },
            "gripper": {"openingRatio": 0.5},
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


def make_client() -> tuple[TestClient, FakeMonotonicClock]:
    clock = FakeMonotonicClock()
    manager = RobotStateManager(
        robot_id="test-robot",
        stale_after_seconds=2.0,
        monotonic_clock=clock,
    )
    return TestClient(create_app(manager)), clock


def post_fresh_state(client: TestClient) -> None:
    response = client.post(
        "/api/v1/robots/test-robot/state",
        json=valid_state(),
    )
    assert response.status_code == 202


def make_drive_command(
    *,
    command_id: str = "drive-1",
    owner_id: str = "planner-1",
    sequence: int = 1,
    timestamp: datetime | None = None,
    expires_at: datetime | None = None,
) -> dict[str, Any]:
    now = datetime.now(timezone.utc)
    return {
        "kind": "drive",
        "commandId": command_id,
        "robotId": "test-robot",
        "taskId": "task-1",
        "ownerId": owner_id,
        "sequenceNumber": sequence,
        "timestamp": (timestamp or now).isoformat(),
        "expiresAt": (expires_at or now + timedelta(seconds=2)).isoformat(),
        "driveInput": 1,
        "durationMs": 500,
    }


def test_autonomous_ownership_dispatch_ack_and_manual_takeover() -> None:
    client, _ = make_client()
    post_fresh_state(client)

    response = client.post(
        "/api/v1/robots/test-robot/control-mode",
        json={"mode": "AUTONOMOUS", "ownerId": "planner-1"},
    )
    assert response.status_code == 200
    assert response.json()["mode"] == "AUTONOMOUS"

    unauthorized = client.post(
        "/api/v1/robots/test-robot/commands",
        json=make_drive_command(owner_id="other-planner"),
    )
    assert unauthorized.status_code == 403

    submitted = client.post(
        "/api/v1/robots/test-robot/commands",
        json=make_drive_command(),
    )
    assert submitted.status_code == 202
    assert submitted.json()["status"] == "QUEUED"

    dispatched = client.post(
        "/api/v1/robots/test-robot/commands/dispatch",
        json={"ownerId": "planner-1"},
    )
    assert dispatched.status_code == 200
    command = dispatched.json()["command"]
    assert command["commandId"] == "drive-1"
    assert dispatched.json()["acknowledgement"]["status"] == "DISPATCHED"

    ack_url = "/api/v1/robots/test-robot/commands/drive-1/ack"
    assert client.post(
        ack_url,
        json={"ownerId": "planner-1", "status": "EXECUTING"},
    ).json()["status"] == "EXECUTING"
    assert client.post(
        ack_url,
        json={"ownerId": "planner-1", "status": "COMPLETED"},
    ).json()["status"] == "COMPLETED"

    takeover = client.post(
        "/api/v1/robots/test-robot/control-mode",
        json={"mode": "MANUAL"},
    )
    assert takeover.status_code == 200
    assert takeover.json()["mode"] == "MANUAL"


def test_duplicate_expired_malformed_and_out_of_order_commands_are_rejected() -> None:
    client, _ = make_client()
    post_fresh_state(client)
    client.post(
        "/api/v1/robots/test-robot/control-mode",
        json={"mode": "AUTONOMOUS", "ownerId": "planner-1"},
    )

    invalid_shape = make_drive_command()
    invalid_shape["driveInput"] = 2
    assert client.post(
        "/api/v1/robots/test-robot/commands",
        json=invalid_shape,
    ).status_code == 422

    expired = make_drive_command(
        timestamp=datetime.now(timezone.utc) - timedelta(seconds=2),
        expires_at=datetime.now(timezone.utc) - timedelta(seconds=1),
    )
    assert client.post(
        "/api/v1/robots/test-robot/commands",
        json=expired,
    ).status_code == 409

    assert client.post(
        "/api/v1/robots/test-robot/commands",
        json=make_drive_command(),
    ).status_code == 202
    assert client.post(
        "/api/v1/robots/test-robot/commands",
        json=make_drive_command(command_id="drive-2", sequence=1),
    ).status_code == 409
    assert client.post(
        "/api/v1/robots/test-robot/commands",
        json=make_drive_command(sequence=2),
    ).status_code == 409


def test_stop_preempts_active_command_and_manual_mode_cancels_pending_work() -> None:
    client, _ = make_client()
    post_fresh_state(client)
    client.post(
        "/api/v1/robots/test-robot/control-mode",
        json={"mode": "AUTONOMOUS", "ownerId": "planner-1"},
    )
    client.post(
        "/api/v1/robots/test-robot/commands",
        json=make_drive_command(),
    )
    client.post(
        "/api/v1/robots/test-robot/commands/dispatch",
        json={"ownerId": "planner-1"},
    )

    now = datetime.now(timezone.utc)
    stop = {
        "kind": "stop",
        "commandId": "stop-1",
        "robotId": "test-robot",
        "taskId": "manual-safety",
        "ownerId": "operator",
        "sequenceNumber": 1,
        "timestamp": now.isoformat(),
        "expiresAt": (now + timedelta(seconds=2)).isoformat(),
        "reason": "operator stop",
    }
    assert client.post(
        "/api/v1/robots/test-robot/commands",
        json=stop,
    ).status_code == 202
    assert client.get("/api/v1/robots/test-robot/control").json()["mode"] == "STOPPED"
    assert client.post(
        "/api/v1/robots/test-robot/commands/drive-1/ack",
        json={"ownerId": "planner-1", "status": "COMPLETED"},
    ).json()["status"] == "CANCELLED"
    dispatched_stop = client.post(
        "/api/v1/robots/test-robot/commands/dispatch",
        json={"ownerId": None},
    ).json()
    assert dispatched_stop["command"]["kind"] == "stop"

    takeover = client.post(
        "/api/v1/robots/test-robot/control-mode",
        json={"mode": "MANUAL"},
    )
    assert takeover.status_code == 200
    assert takeover.json()["mode"] == "MANUAL"


def test_stale_state_faults_autonomous_mode_and_rejects_reentry() -> None:
    client, clock = make_client()
    post_fresh_state(client)
    assert client.post(
        "/api/v1/robots/test-robot/control-mode",
        json={"mode": "AUTONOMOUS", "ownerId": "planner-1"},
    ).status_code == 200

    clock.advance(2.1)
    status = client.get("/api/v1/robots/test-robot/control")
    assert status.json()["mode"] == "FAULT"
    assert status.json()["stateFresh"] is False
    rejected = client.post(
        "/api/v1/robots/test-robot/control-mode",
        json={"mode": "AUTONOMOUS", "ownerId": "planner-1"},
    )
    assert rejected.status_code == 409
