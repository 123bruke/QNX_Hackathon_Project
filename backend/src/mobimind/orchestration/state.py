from __future__ import annotations

from typing import TypedDict


class WorkflowState(TypedDict, total=False):
    taskId: str
    stage: str
    status: str
    progress: int
    message: str
    errorCode: str | None
    retries: int
    elapsedMs: float