from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request

router = APIRouter(prefix="/api/v1/robo  ts", tags=["task-orchestration"])


@router.post("/{robot_id}/tasks/{task_id}/execute")
def execute_task(robot_id: str, task_id: str, request: Request) -> dict[str, object]:
    service = request.app.state.orchestrator
    if robot_id != service.robot_id:
        raise HTTPException(status_code=404, detail="Unknown robot ID")
    graph = request.app.state.workflow_graph
    return graph.invoke(task_id)


@router.post("/{robot_id}/tasks/{task_id}/tick")
def tick_task(robot_id: str, task_id: str, request: Request) -> dict[str, object]:
    service = request.app.state.orchestrator
    if robot_id != service.robot_id:
        raise HTTPException(status_code=404, detail="Unknown robot ID")
    return service.tick(task_id)


@router.post("/{robot_id}/tasks/{task_id}/pause")
def pause_task(robot_id: str, task_id: str, request: Request) -> dict[str, object]:
    service = request.app.state.orchestrator
    if robot_id != service.robot_id:
        raise HTTPException(status_code=404, detail="Unknown robot ID")
    return service.pause(task_id)


@router.post("/{robot_id}/tasks/{task_id}/cancel")
def cancel_orchestrated_task(robot_id: str, task_id: str, request: Request) -> dict[str, object]:
    service = request.app.state.orchestrator
    if robot_id != service.robot_id:
        raise HTTPException(status_code=404, detail="Unknown robot ID")
    return service.cancel(task_id)


@router.get("/{robot_id}/tasks/{task_id}/workflow")
def workflow_status(robot_id: str, task_id: str, request: Request) -> dict[str, object]:
    service = request.app.state.orchestrator
    if robot_id != service.robot_id:
        raise HTTPException(status_code=404, detail="Unknown robot ID")
    return service.status(task_id)
