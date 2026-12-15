from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi.testclient import TestClient

from mobimind.main import create_app
from mobimind.services.robot_state.state_manager import RobotStateManager


class FakeTaskProvider:
    def generate(self, **kwargs: Any) -> dict[str, object]:
        return {
            "taskType": "pick_and_place",
            "targetObject": {
                "name": "red ball",
                "description": "red ball",
                "color": "red",
                "objectClass": "sports ball",
            },
            "destinationObject": {
                "name": "blue container",
                "description": "blue container",
                "color": "blue",
                "objectClass": "bowl",
            },
            "requestedActions": [
                "locate_target",
                "grasp_target",
                "navigate_to_destination",
                "place_target",
                "verify_placement",
            ],
            "orderedSteps": [
                {"action": "locate_target", "description": "Locate red ball", "objectRole": "target"},
                {"action": "grasp_target", "description": "Grasp red ball", "objectRole": "target"},
                {"action": "navigate_to_destination", "description": "Navigate to blue container", "objectRole": "destination"},
                {"action": "place_target", "description": "Place ball", "objectRole": "destination"},
                {"action": "verify_placement", "description": "Verify placement", "objectRole": "none"},
            ],
        }


def test_typed_task_preview_and_approval() -> None:
    manager = RobotStateManager(
        robot_id="test-robot",
        stale_after_seconds=2.0,
        monotonic_clock=lambda: 100.0,
    )
    client = TestClient(create_app(manager, task_provider=FakeTaskProvider()))
    response = client.post(
        "/api/v1/robots/test-robot/tasks",
        json={
            "instruction": "Find the red ball, pick it up, and place it in the blue container.",
            "inputModality": "text",
            "language": "en",
        },
    )
    assert response.status_code == 201
    body = response.json()
    assert body["status"] == "READY_FOR_APPROVAL"
    assert body["plan"]["targetObject"]["color"] == "red"
    approved = client.post(
        f"/api/v1/robots/test-robot/tasks/{body['taskId']}/approve"
    )
    assert approved.status_code == 200
    assert approved.json()["status"] == "APPROVED"