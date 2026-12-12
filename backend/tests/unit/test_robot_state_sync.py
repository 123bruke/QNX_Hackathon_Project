from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi.testclient import TestClient

from mobimind.main import create_app
from mobimind.services.robot_state.state_manager import RobotStateManager


class FakeClock:
    def __init__(self) -> None:
        self.monotonic_seconds = 100.0
        self.utc_now = datetime(2026, 12, 12, 12, 0, tzinfo=timezone.utc)

    def monotonic(self) -> float:
        return self.monotonic_seconds

    def now(self) -> datetime:
        return self.utc_now

    def advance(self, seconds: float) -> None:
        self.monotonic_seconds += seconds
        self.utc_now += timedelta(seconds=seconds)


def valid_message(
    sequence: int = 1,
    session_id: str = "session-a",
    timestamp: datetime | None = None,
) -> dict[str, Any]:
    return {
        "schemaVersion": "1.0",
        "robotId": "test-robot",
        "sourceSessionId": session_id,
        "timestamp": (timestamp or datetime.now(timezone.utc)).isoformat(),
        "sequenceNumber": sequence,
        "state": {
            "pose": {
                "x": -2.2,
                "z": 3.8,
                "headingRad": 2.95,
                "wheelSpinRad": 0.0,
            },
            "vehicle": {
                "driveInput": 0,
                "speedMps": 0.0,
                "steeringAngleRad": 0.0,
            },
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
            "gripper": {"openingRatio": 0.65},
            "battery": {
                "percent": 100.0,
                "powerMode": "std",
                "charging": False,
                "depleted": False,
                "remainingRuntimeSec": 11520.0,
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


def make_client(clock: FakeClock | None = None) -> TestClient:
    active_clock = clock or FakeClock()
    manager = RobotStateManager(
        robot_id="test-robot",
        stale_after_seconds=2.0,
        monotonic_clock=active_clock.monotonic,
        utc_clock=active_clock.now,
    )
    return TestClient(create_app(manager))


def test_valid_update_is_received_and_query_returns_authoritative_snapshot() -> None:
    client = make_client()
    message = valid_message(
        timestamp=datetime(2026, 12, 12, 12, 0, tzinfo=timezone.utc)
    )
    message["state"]["world"]["objects"] = [
        {
            "id": "mbox-1",
            "kind": "box",
            "position": {"x": -1.42, "y": 0.13, "z": 2.78},
            "yawRad": 0.08,
            "dimensionsM": {"width": 0.28, "height": 0.26, "depth": 0.28},
            "held": True,
            "tone": "light",
        }
    ]
    message["state"]["gripper"] = {
        "openingRatio": 0.65,
        "heldObjectId": "mbox-1",
        "heldObjectKind": "box",
    }

    response = client.post(
        "/api/v1/robots/test-robot/state",
        json=message,
    )

    assert response.status_code == 202
    assert response.json()["accepted"] is True
    state_response = client.get("/api/v1/robots/test-robot/state")
    assert state_response.status_code == 200
    body = state_response.json()
    assert body["status"] == "connected"
    assert body["message"]["state"]["pose"]["headingRad"] == 2.95
    assert body["message"]["state"]["gripper"]["heldObjectId"] == "mbox-1"


def test_invalid_fields_and_unsupported_schema_are_rejected() -> None:
    client = make_client()
    missing_joint = valid_message(timestamp=datetime(2026, 12, 12, 12, 0, tzinfo=timezone.utc))
    del missing_joint["state"]["arm"]["jointPositionsRad"]["J5"]
    assert client.post("/api/v1/robots/test-robot/state", json=missing_joint).status_code == 422

    invalid_limit = valid_message(timestamp=datetime(2026, 12, 12, 12, 0, tzinfo=timezone.utc))
    invalid_limit["state"]["arm"]["jointPositionsRad"]["J2"] = 2.0
    assert client.post("/api/v1/robots/test-robot/state", json=invalid_limit).status_code == 422

    unsupported = valid_message(timestamp=datetime(2026, 12, 12, 12, 0, tzinfo=timezone.utc))
    unsupported["schemaVersion"] = "2.0"
    assert client.post("/api/v1/robots/test-robot/state", json=unsupported).status_code == 422

    missing_held_object = valid_message(
        timestamp=datetime(2026, 12, 12, 12, 0, tzinfo=timezone.utc)
    )
    missing_held_object["state"]["gripper"] = {
        "openingRatio": 0.4,
        "heldObjectId": "unknown-object",
        "heldObjectKind": "box",
    }
    assert (
        client.post(
            "/api/v1/robots/test-robot/state",
            json=missing_held_object,
        ).status_code
        == 422
    )


def test_duplicate_and_out_of_order_sequences_are_rejected() -> None:
    client = make_client()
    timestamp = datetime(2026, 12, 12, 12, 0, tzinfo=timezone.utc)
    assert client.post(
        "/api/v1/robots/test-robot/state",
        json=valid_message(2, timestamp=timestamp),
    ).status_code == 202
    assert client.post(
        "/api/v1/robots/test-robot/state",
        json=valid_message(2, timestamp=timestamp),
    ).status_code == 409
    assert client.post(
        "/api/v1/robots/test-robot/state",
        json=valid_message(1, timestamp=timestamp),
    ).status_code == 409


def test_disconnected_stale_and_reconnected_sessions_are_reported() -> None:
    clock = FakeClock()
    client = make_client(clock)
    endpoint = "/api/v1/robots/test-robot/state"
    assert client.get(endpoint).json()["status"] == "disconnected"

    timestamp = clock.now()
    assert client.post(
        endpoint,
        json=valid_message(1, "session-a", timestamp),
    ).status_code == 202
    assert client.get(endpoint).json()["status"] == "connected"
    assert client.post(
        endpoint,
        json=valid_message(1, "session-b", timestamp),
    ).status_code == 409

    clock.advance(2.1)
    stale = client.get(endpoint).json()
    assert stale["status"] == "stale"
    assert stale["message"] is None
    assert stale["lastSequenceNumber"] == 1

    assert client.post(
        endpoint,
        json=valid_message(1, "session-b", clock.now()),
    ).status_code == 202
    assert client.get(endpoint).json()["status"] == "connected"


def test_old_timestamps_and_wrong_robot_ids_are_rejected() -> None:
    clock = FakeClock()
    client = make_client(clock)
    stale_timestamp = clock.now() - timedelta(seconds=11)
    response = client.post(
        "/api/v1/robots/test-robot/state",
        json=valid_message(timestamp=stale_timestamp),
    )
    assert response.status_code == 409

    wrong_robot = valid_message(timestamp=clock.now())
    wrong_robot["robotId"] = "different-robot"
    assert (
        client.post("/api/v1/robots/test-robot/state", json=wrong_robot).status_code
        == 409
    )
    assert client.get("/api/v1/robots/different-robot/state").status_code == 404

    future_timestamp = clock.now() + timedelta(seconds=6)
    future = valid_message(timestamp=future_timestamp)
    assert (
        client.post("/api/v1/robots/test-robot/state", json=future).status_code
        == 409
    )


def test_health_endpoint_reports_configured_robot() -> None:
    response = make_client().get("/healthz")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "robotId": "test-robot"}
