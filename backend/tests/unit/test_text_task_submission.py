from __future__ import annotations

from typing import Any

from fastapi.testclient import TestClient

from mobimind.main import create_app
from mobimind.services.robot_state.state_manager import RobotStateManager


def valid_interpretation() -> dict[str, Any]:
    return {
        "taskType": "pick_and_place",
        "targetObject": {
            "name": "red box",
            "description": "small red box on the packing table",
            "color": "red",
            "objectClass": "box",
        },
        "destinationObject": {
            "name": "blue bin",
            "description": "blue collection bin",
            "color": "blue",
            "objectClass": "bin",
        },
        "requestedActions": ["locate_target", "grasp_target", "place_target"],
        "orderedSteps": [
            {
                "action": "locate_target",
                "description": "Find the small red box",
                "objectRole": "target",
            },
            {
                "action": "grasp_target",
                "description": "Pick up the red box",
                "objectRole": "target",
            },
            {
                "action": "navigate_to_destination",
                "description": "Move the box to the blue bin",
                "objectRole": "destination",
            },
            {
                "action": "place_target",
                "description": "Place the box inside the blue bin",
                "objectRole": "target",
            },
        ],
        "clarificationQuestion": None,
    }


class FakeProvider:
    def __init__(self, *outputs: object) -> None:
        self.outputs = list(outputs)
        self.prompts: list[str] = []
        self.schemas: list[dict[str, Any]] = []

    def generate(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        json_schema: dict[str, Any],
    ) -> object:
        self.prompts.append(user_prompt)
        self.schemas.append(json_schema)
        if not self.outputs:
            raise AssertionError("Unexpected extra LLM invocation")
        return self.outputs.pop(0)


def make_client(provider: FakeProvider) -> TestClient:
    manager = RobotStateManager(robot_id="test-robot")
    return TestClient(create_app(manager, task_provider=provider))


def test_valid_pick_and_place_plan_preserves_exact_unicode_instruction() -> None:
    instruction = (
        "   እባክህ ቀይ ሳጥኑን ወደ ሰማያዊ ሳጥን አስቀምጥ; "
        "balleessa diimaa sanduuqa cuqulisaatti geessi; "
        "dépose la boîte rouge dans le bac bleu; "
        "ضع الصندوق الأحمر في الحاوية الزرقاء.  "
    )
    canonical = "Pick up the red box and place it in the blue bin."
    provider = FakeProvider(valid_interpretation())
    client = make_client(provider)

    response = client.post(
        "/api/v1/robots/test-robot/tasks",
        json={"instruction": instruction},
    )

    assert response.status_code == 201
    body = response.json()
    assert body["originalInstruction"] == instruction
    normalization = body["normalization"]
    assert normalization["originalText"] == instruction
    assert normalization["detectedLanguage"] in {"am", "ar"}
    assert normalization["requiresConfirmation"] is True
    assert normalization["reviewStatus"] == "needs_confirmation"
    assert "code_switching_detected" in normalization["notes"]
    assert body["status"] == "NEEDS_CLARIFICATION"
    assert provider.prompts == []

    confirmed = client.post(
        f"/api/v1/robots/test-robot/tasks/{body['taskId']}/confirm-normalization",
        json={"canonicalEnglish": canonical, "confirmed": True},
    )

    assert confirmed.status_code == 200
    task = confirmed.json()
    assert task["status"] == "READY_FOR_APPROVAL"
    assert task["originalInstruction"] == instruction
    assert task["normalization"]["canonicalEnglish"] == canonical
    assert task["normalization"]["reviewStatus"] == "accepted"
    assert task["normalization"]["requiresConfirmation"] is False
    assert task["plan"]["targetObject"]["color"] == "red"
    assert task["plan"]["targetObject"]["objectClass"] == "box"
    assert task["plan"]["destinationObject"]["name"] == "blue bin"
    assert len(task["plan"]["orderedSteps"]) == 4
    assert canonical in provider.prompts[0]
    assert instruction not in provider.prompts[0]
    assert "grasp_target" in repr(provider.schemas[0])


def test_ambiguous_instruction_requests_clarification_then_becomes_reviewable() -> None:
    ambiguous = valid_interpretation()
    ambiguous["destinationObject"] = None
    ambiguous["clarificationQuestion"] = "Which destination should I use?"
    provider = FakeProvider(ambiguous, valid_interpretation())
    client = make_client(provider)
    instruction = "Pick up the red box and put it somewhere safe."

    submitted = client.post(
        "/api/v1/robots/test-robot/tasks",
        json={"instruction": instruction},
    )
    task = submitted.json()
    assert task["status"] == "NEEDS_CLARIFICATION"
    assert task["clarificationQuestion"] == "Which destination should I use?"

    clarified = client.post(
        f"/api/v1/robots/test-robot/tasks/{task['taskId']}/clarifications",
        json={"response": "Use the blue collection bin"},
    )
    assert clarified.status_code == 200
    assert clarified.json()["status"] == "READY_FOR_APPROVAL"
    assert clarified.json()["originalInstruction"] == instruction
    assert clarified.json()["clarificationResponses"] == [
        "Use the blue collection bin"
    ]
    assert "Original instruction:" in provider.prompts[1]
    assert instruction in provider.prompts[1]


def test_invalid_provider_output_is_reported_as_failed_task() -> None:
    client = make_client(FakeProvider({"taskType": "pick_and_place", "extra": "bad"}))

    response = client.post(
        "/api/v1/robots/test-robot/tasks",
        json={"instruction": "Move the red box to the blue bin"},
    )

    assert response.status_code == 201
    assert response.json()["status"] == "FAILED"
    assert response.json()["errorCode"] == "invalid_llm_output"


def test_unsupported_task_is_not_approved_or_executed() -> None:
    unsupported = valid_interpretation()
    unsupported["taskType"] = "clean_the_floor"
    client = make_client(FakeProvider(unsupported))

    response = client.post(
        "/api/v1/robots/test-robot/tasks",
        json={"instruction": "Clean the floor"},
    )
    task = response.json()

    assert task["status"] == "FAILED"
    assert task["errorCode"] == "unsupported_task"
    assert task["plan"] is None
    assert client.post(
        f"/api/v1/robots/test-robot/tasks/{task['taskId']}/approve"
    ).status_code == 409


def test_approval_only_changes_task_status_and_does_not_change_control_mode() -> None:
    client = make_client(FakeProvider(valid_interpretation()))
    task = client.post(
        "/api/v1/robots/test-robot/tasks",
        json={"instruction": "Put the red box in the blue bin"},
    ).json()

    approved = client.post(
        f"/api/v1/robots/test-robot/tasks/{task['taskId']}/approve"
    )

    assert approved.status_code == 200
    assert approved.json()["status"] == "APPROVED"
    assert client.get("/api/v1/robots/test-robot/control").json()["mode"] == "MANUAL"
