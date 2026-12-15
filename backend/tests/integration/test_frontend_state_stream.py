from __future__ import annotations

from datetime import datetime, timezone

from fastapi.testclient import TestClient

from mobimind.main import create_app


def test_robot_state_and_navigation_status_are_queryable() -> None:
    client = TestClient(create_app())
    health = client.get("/healthz")
    assert health.status_code == 200
    state = client.get("/api/v1/robots/mobirdt-sim-01/state")
    assert state.status_code == 200
    navigation = client.get("/api/v1/robots/mobirdt-sim-01/navigation/status")
    assert navigation.status_code == 200