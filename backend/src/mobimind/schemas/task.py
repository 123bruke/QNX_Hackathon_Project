from __future__ import annotations

from datetime import datetime
from enum import Enum
from typing import Literal
from uuid import UUID

from pydantic import Field, field_validator

from mobimind.schemas.instruction import NormalizedInstruction
from mobimind.schemas.robot import ContractModel


class TaskStatus(str, Enum):
    RECEIVED = "RECEIVED"
    UNDERSTANDING = "UNDERSTANDING"
    NEEDS_CLARIFICATION = "NEEDS_CLARIFICATION"
    READY_FOR_APPROVAL = "READY_FOR_APPROVAL"
    APPROVED = "APPROVED"
    RUNNING = "RUNNING"
    SUCCEEDED = "SUCCEEDED"
    FAILED = "FAILED"
    CANCELLED = "CANCELLED"


TaskAction = Literal[
    "locate_target",
    "grasp_target",
    "navigate_to_destination",
    "place_target",
    "verify_placement",
]


class TaskObject(ContractModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(min_length=1, max_length=500)
    color: str | None = Field(default=None, max_length=80)
    object_class: str | None = Field(default=None, max_length=120)


class TaskStep(ContractModel):
    action: TaskAction
    description: str = Field(min_length=1, max_length=500)
    object_role: Literal["target", "destination", "none"] = "none"


class TaskInterpretation(ContractModel):
    task_type: str = Field(min_length=1, max_length=80)
    target_object: TaskObject | None = None
    destination_object: TaskObject | None = None
    requested_actions: list[TaskAction] = Field(default_factory=list, max_length=8)
    ordered_steps: list[TaskStep] = Field(default_factory=list, max_length=12)
    clarification_question: str | None = Field(default=None, max_length=500)


class TaskPlan(ContractModel):
    task_type: Literal["pick_and_place"] = "pick_and_place"
    target_object: TaskObject
    destination_object: TaskObject
    requested_actions: list[TaskAction] = Field(min_length=1, max_length=8)
    ordered_steps: list[TaskStep] = Field(min_length=1, max_length=12)


class TaskSubmission(ContractModel):
    instruction: str = Field(min_length=1, max_length=4000)
    input_modality: Literal["text", "voice"] = "text"
    language: str | None = Field(default=None, max_length=40)

    @field_validator("instruction")
    @classmethod
    def instruction_must_contain_text(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("instruction must contain non-whitespace text")
        return value

    @field_validator("language")
    @classmethod
    def language_must_contain_text(cls, value: str | None) -> str | None:
        if value is not None and not value.strip():
            return None
        return value


class TaskClarification(ContractModel):
    response: str = Field(min_length=1, max_length=2000)

    @field_validator("response")
    @classmethod
    def response_must_contain_text(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("clarification response must contain non-whitespace text")
        return value


class TaskRecord(ContractModel):
    task_id: UUID
    robot_id: str
    original_instruction: str
    clarification_responses: list[str]
    status: TaskStatus
    plan: TaskPlan | None = None
    normalization: NormalizedInstruction | None = None
    clarification_question: str | None = None
    error_code: str | None = None
    created_at: datetime
    updated_at: datetime