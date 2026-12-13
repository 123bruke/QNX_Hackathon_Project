from __future__ import annotations

from datetime import datetime, timezone
from threading import RLock
from uuid import UUID, uuid4

from mobimind.llm.client import LLMProviderError, LLMProviderUnavailable
from mobimind.llm.structured_output import (
    InvalidStructuredOutput,
    StructuredTaskInterpreter,
)
from mobimind.schemas.task import (
    TaskInterpretation,
    TaskPlan,
    TaskRecord,
    TaskStatus,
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
    ) -> None:
        self.robot_id = robot_id
        self.interpreter = interpreter
        self.registry = registry or TaskRegistry()

    def submit(self, robot_id: str, instruction: str) -> TaskRecord:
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
        self.registry.save(task)
        return self._interpret(task)

    def clarify(self, robot_id: str, task_id: UUID, response: str) -> TaskRecord:
        self._check_robot(robot_id)
        task = self.registry.get(task_id)
        if task.robot_id != robot_id:
            raise TaskNotFound(f"Task {task_id} was not found")
        if task.status != TaskStatus.NEEDS_CLARIFICATION:
            raise TaskStateConflict("Task is not waiting for clarification")
        if len(task.clarification_responses) >= MAX_CLARIFICATION_RESPONSES:
            raise TaskStateConflict("Task has reached its clarification limit")
        task.clarification_responses.append(response)
        task.status = TaskStatus.UNDERSTANDING
        task.clarification_question = None
        task.error_code = None
        task.updated_at = datetime.now(timezone.utc)
        self.registry.save(task)
        return self._interpret(task)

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

    def _interpret(self, task: TaskRecord) -> TaskRecord:
        task.status = TaskStatus.UNDERSTANDING
        task.updated_at = datetime.now(timezone.utc)
        self.registry.save(task)
        try:
            interpretation = self.interpreter.interpret(
                task.original_instruction,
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