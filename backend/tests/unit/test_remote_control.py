from __future__ import annotations

from fastapi.testclient import TestClient

from mobimind.main import create_app
from mobimind.services.remote_control import RemoteControlRelay
from mobimind.schemas.remote_control import RemoteControlCommand


def test_remote_relay_orders_commands_and_tracks_heartbeats() -> None:
    relay = RemoteControlRelay()
    relay.publish(RemoteControlCommand(kind="heartbeat"))
    drive = relay.publish(RemoteControlCommand(kind="drive", direction=1))
    batch = relay.read_after(0)
    assert batch["controllerConnected"] is True
    assert batch["latestSequence"] == 1
    assert [event["sequence"] for event in batch["events"]] == [1]
    next_batch = relay.read_after(1)
    assert next_batch["events"][0]["sequence"] == 2
    assert drive["kind"] == "drive"


def test_remote_command_endpoint_requires_pin_and_validates_commands() -> None:
    app = create_app()
    client = TestClient(app)
    path = "/api/v1/robots/mobirdt-sim-01/remote/commands"
    unauthorized = client.post(path, json={"kind": "stop"})
    assert unauthorized.status_code == 401

    pin = app.state.remote_control_pin
    heartbeat = client.post(
        path,
        headers={"X-Remote-Control-Pin": pin},
        json={"kind": "heartbeat"},
    )
    assert heartbeat.status_code == 202
    accepted = client.post(
        path,
        headers={"X-Remote-Control-Pin": pin},
        json={"kind": "select_camera", "camera": "gripper"},
    )
    assert accepted.status_code == 202
    assert accepted.json()["accepted"] is True
    batch = client.get(path.replace("/commands", "/commands?after=1"))
    assert batch.status_code == 200
    assert batch.json()["events"][0]["kind"] == "select_camera"

    invalid = client.post(
        path,
        headers={"X-Remote-Control-Pin": pin},
        json={"kind": "select_camera", "camera": "unknown"},
    )
    assert invalid.status_code == 422
