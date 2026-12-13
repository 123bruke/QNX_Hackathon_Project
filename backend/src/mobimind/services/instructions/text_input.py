from __future__ import annotations

from datetime import datetime, timezone
from threading import RLock
from uuid import UUID, uuid4

from mobimind.llm.client import LLMProviderError, LLMProviderUnavailable
from mobimind.llm.structured_output import (
    InvalidStructuredOutput,
    StructuredTaskInterpreter,
)
from mobimind.schemas.instruction import NormalizedInstruction
from mobimind.schemas.task import (
    TaskInterpretation,
    TaskPlan,
    TaskRecord,
    TaskStatus,
)
from mobimind.services.instructions.normalization import (
    InstructionNormalizationService,
)

MAX_CLARIFICATION_RESPONSES = 10


class TaskNotFound(LookupError):
    pass


class TaskStateConflict(ValueError):
    pass


class TaskRegistry:
    def __init__(self) -> None:
        self._tasks: dict[UUID, TaskRecord] = {}
        self._lock = RLock()

    def save(self, task: TaskRecord) -> TaskRecord:
        with self._lock:
            self._tasks[task.task_id] = task.model_copy(deep=True)
            return task.model_copy(deep=True)

    def get(self, task_id: UUID) -> TaskRecord:
        with self._lock:
            task = self._tasks.get(task_id)
            if task is None:
                raise TaskNotFound(f"Task {task_id} was not found")
            return task.model_copy(deep=True)


class TextTaskService:
    def __init__(
        self,
        robot_id: str,
        interpreter: StructuredTaskInterpreter,
        registry: TaskRegistry | None = None,
        normalizer: InstructionNormalizationService | None = None,
    ) -> None:
        self.robot_id = robot_id
        self.interpreter = interpreter
        self.registry = registry or TaskRegistry()
        self.normalizer = normalizer

    def submit(
        self,
        robot_id: str,
        instruction: str,
        *,
        modality: str = "text",
        language: str | None = None,
    ) -> TaskRecord:
        self._check_robot(robot_id)
        now = datetime.now(timezone.utc)
        task = TaskRecord(
            task_id=uuid4(),
            robot_id=self.robot_id,
            original_instruction=instruction,
            clarification_responses=[],
            status=TaskStatus.RECEIVED,
            created_at=now,
            updated_at=now,
        )
        if self.normalizer is not None:
            normalization = self.normalizer.normalize(
                instruction,
                modality="voice" if modality == "voice" else "text",
                language_hint=language,
                language_hint_authoritative=modality != "voice",
            )
            task.normalization = normalization
            if normalization.review_status == "failed":
                task.status = TaskStatus.FAILED
                task.error_code = normalization.error_code or "normalization_failed"
                task.updated_at = datetime.now(timezone.utc)
                return self.registry.save(task)
            if normalization.requires_confirmation:
                task.status = TaskStatus.NEEDS_CLARIFICATION
                task.clarification_question = _confirmation_question(normalization)
                task.updated_at = datetime.now(timezone.utc)
                return self.registry.save(task)
        self.registry.save(task)
        return self._interpret(task)

    def clarify(self, robot_id: str, task_id: UUID, response: str) -> TaskRecord:
        self._check_robot(robot_id)
        task = self.registry.get(task_id)
        if task.robot_id != robot_id:
            raise TaskNotFound(f"Task {task_id} was not found")
        if task.status != TaskStatus.NEEDS_CLARIFICATION:
            raise TaskStateConflict("Task is not waiting for clarification")
        if task.normalization is not None and task.normalization.requires_confirmation:
            raise TaskStateConflict(
                "Confirm the English normalization before answering clarifications"
            )
        if len(task.clarification_responses) >= MAX_CLARIFICATION_RESPONSES:
            raise TaskStateConflict("Task has reached its clarification limit")
        task.clarification_responses.append(response)
        task.status = TaskStatus.UNDERSTANDING
        task.clarification_question = None
        task.error_code = None
        task.updated_at = datetime.now(timezone.utc)
        self.registry.save(task)
        return self._interpret(task)

    def confirm_normalization(
        self,
        robot_id: str,
        task_id: UUID,
        canonical_english: str | None = None,
    ) -> TaskRecord:
        task = self._get_for_robot(robot_id, task_id)
        normalization = task.normalization
        if (
            task.status != TaskStatus.NEEDS_CLARIFICATION
            or normalization is None
            or not normalization.requires_confirmation
        ):
            raise TaskStateConflict("Task is not waiting for normalization confirmation")
        canonical = (canonical_english or normalization.canonical_english or "").strip()
        if not canonical:
            raise TaskStateConflict(
                "No English normalization is available to confirm"
            )
        task.normalization = normalization.model_copy(
            update={
                "canonical_english": canonical,
                "requires_confirmation": False,
                "review_status": "accepted",
                "notes": [*normalization.notes, "reviewer_confirmed"][:32],
            }
        )
        task.status = TaskStatus.UNDERSTANDING
        task.clarification_question = None
        task.error_code = None
        task.updated_at = datetime.now(timezone.utc)
        self.registry.save(task)
        return self._interpret(task, canonical)

    def approve(self, robot_id: str, task_id: UUID) -> TaskRecord:
        task = self._get_for_robot(robot_id, task_id)
        if task.status != TaskStatus.READY_FOR_APPROVAL or task.plan is None:
            raise TaskStateConflict("Only a reviewed, ready task can be approved")
        task.status = TaskStatus.APPROVED
        task.updated_at = datetime.now(timezone.utc)
        return self.registry.save(task)

    def cancel(self, robot_id: str, task_id: UUID) -> TaskRecord:
        task = self._get_for_robot(robot_id, task_id)
        if task.status in {
            TaskStatus.SUCCEEDED,
            TaskStatus.FAILED,
            TaskStatus.CANCELLED,
        }:
            raise TaskStateConflict("Task is already in a terminal state")
        task.status = TaskStatus.CANCELLED
        task.updated_at = datetime.now(timezone.utc)
        return self.registry.save(task)

    def get(self, robot_id: str, task_id: UUID) -> TaskRecord:
        return self._get_for_robot(robot_id, task_id)

    def _interpret(
        self,
        task: TaskRecord,
        instruction: str | None = None,
    ) -> TaskRecord:
        task.status = TaskStatus.UNDERSTANDING
        task.updated_at = datetime.now(timezone.utc)
        self.registry.save(task)
        interpretation_instruction = instruction or _instruction_for(task)
        try:
            interpretation = self.interpreter.interpret(
                interpretation_instruction,
                task.clarification_responses,
            )
        except LLMProviderUnavailable:
            task.status = TaskStatus.FAILED
            task.error_code = "llm_provider_unavailable"
            task.updated_at = datetime.now(timezone.utc)
            return self.registry.save(task)
        except InvalidStructuredOutput:
            task.status = TaskStatus.FAILED
            task.error_code = "invalid_llm_output"
            task.updated_at = datetime.now(timezone.utc)
            return self.registry.save(task)
        except LLMProviderError:
            task.status = TaskStatus.FAILED
            task.error_code = "llm_provider_error"
            task.updated_at = datetime.now(timezone.utc)
            return self.registry.save(task)

        if interpretation.task_type != "pick_and_place":
            task.status = TaskStatus.FAILED
            task.error_code = "unsupported_task"
            task.updated_at = datetime.now(timezone.utc)
            return self.registry.save(task)

        clarification_question = self._clarification_question(interpretation)
        if clarification_question is not None:
            task.status = TaskStatus.NEEDS_CLARIFICATION
            task.clarification_question = clarification_question
            task.updated_at = datetime.now(timezone.utc)
            return self.registry.save(task)

        if (
            interpretation.target_object is None
            or interpretation.destination_object is None
        ):
            raise RuntimeError("Task clarification invariant was violated")
        task.plan = TaskPlan(
            target_object=interpretation.target_object,
            destination_object=interpretation.destination_object,
            requested_actions=interpretation.requested_actions,
            ordered_steps=interpretation.ordered_steps,
        )
        task.status = TaskStatus.READY_FOR_APPROVAL
        task.error_code = None
        task.updated_at = datetime.now(timezone.utc)
        return self.registry.save(task)

    @staticmethod
    def _clarification_question(
        interpretation: TaskInterpretation,
    ) -> str | None:
        if interpretation.clarification_question:
            return interpretation.clarification_question
        if interpretation.target_object is None:
            return "Which object should the robot pick up?"
        if interpretation.destination_object is None:
            return "Where should the robot place the object?"
        if not interpretation.requested_actions or not interpretation.ordered_steps:
            return "Please clarify the requested pick-and-place actions."
        return None

    def _get_for_robot(self, robot_id: str, task_id: UUID) -> TaskRecord:
        self._check_robot(robot_id)
        task = self.registry.get(task_id)
        if task.robot_id != robot_id:
            raise TaskNotFound(f"Task {task_id} was not found")
        return task

    def _check_robot(self, robot_id: str) -> None:
        if robot_id != self.robot_id:
            raise TaskNotFound(f"Robot {robot_id} was not found")


def _instruction_for(task: TaskRecord) -> str:
    normalization = task.normalization
    if (
        normalization is not None
        and normalization.review_status == "accepted"
        and normalization.canonical_english
    ):
        return normalization.canonical_english
    return task.original_instruction


def _confirmation_question(normalization: NormalizedInstruction) -> str:
    language = normalization.detected_language or "unknown"
    english = normalization.canonical_english or "(no English text available)"
    return (
        "Language detection or translation needs confirmation. "
        f"Detected language: {language}. "
        f"Suggested English: {english}. "
        "Confirm or edit the English instruction before I continue."
    )