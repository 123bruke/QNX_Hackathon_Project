from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, HTTPException, Request, status

from mobimind.schemas.instruction import NormalizationConfirmation
from mobimind.schemas.task import TaskClarification, TaskRecord, TaskSubmission
from mobimind.services.instructions.text_input import (
    TaskNotFound,
    TaskStateConflict,
    TextTaskService,
)

router = APIRouter(prefix="/api/v1/robots", tags=["robot-tasks"])


def _service(request: Request) -> TextTaskService:
    return request.app.state.text_task_service


def _raise_service_error(error: TaskNotFound | TaskStateConflict) -> None:
    status_code = 404 if isinstance(error, TaskNotFound) else 409
    raise HTTPException(status_code=status_code, detail=str(error)) from error


@router.post(
    "/{robot_id}/tasks",
    response_model=TaskRecord,
    status_code=status.HTTP_201_CREATED,
)
def submit_task(
    robot_id: str,
    submission: TaskSubmission,
    request: Request,
) -> TaskRecord:
    try:
        return _service(request).submit(
            robot_id,
            submission.instruction,
            modality=submission.input_modality,
            language=submission.language,
        )
    except (TaskNotFound, TaskStateConflict) as error:
        _raise_service_error(error)


@router.get("/{robot_id}/tasks/{task_id}", response_model=TaskRecord)
def get_task(robot_id: str, task_id: UUID, request: Request) -> TaskRecord:
    try:
        return _service(request).get(robot_id, task_id)
    except (TaskNotFound, TaskStateConflict) as error:
        _raise_service_error(error)


@router.post(
    "/{robot_id}/tasks/{task_id}/clarifications",
    response_model=TaskRecord,
)
def clarify_task(
    robot_id: str,
    task_id: UUID,
    clarification: TaskClarification,
    request: Request,
) -> TaskRecord:
    try:
        return _service(request).clarify(
            robot_id,
            task_id,
            clarification.response,
        )
    except (TaskNotFound, TaskStateConflict) as error:
        _raise_service_error(error)


@router.post(
    "/{robot_id}/tasks/{task_id}/confirm-normalization",
    response_model=TaskRecord,
)
def confirm_normalization(
    robot_id: str,
    task_id: UUID,
    request: Request,
    confirmation: NormalizationConfirmation | None = None,
) -> TaskRecord:
    if confirmation is not None and not confirmation.confirmed:
        raise HTTPException(
            status_code=409,
            detail="Normalization confirmation was not accepted",
        )
    try:
        return _service(request).confirm_normalization(
            robot_id,
            task_id,
            confirmation.canonical_english if confirmation else None,
        )
    except (TaskNotFound, TaskStateConflict) as error:
        _raise_service_error(error)


@router.post("/{robot_id}/tasks/{task_id}/approve", response_model=TaskRecord)
def approve_task(robot_id: str, task_id: UUID, request: Request) -> TaskRecord:
    try:
        return _service(request).approve(robot_id, task_id)
    except (TaskNotFound, TaskStateConflict) as error:
        _raise_service_error(error)


@router.post("/{robot_id}/tasks/{task_id}/cancel", response_model=TaskRecord)
def cancel_task(robot_id: str, task_id: UUID, request: Request) -> TaskRecord:
    try:
        return _service(request).cancel(robot_id, task_id)
    except (TaskNotFound, TaskStateConflict) as error:
        _raise_service_error(error)