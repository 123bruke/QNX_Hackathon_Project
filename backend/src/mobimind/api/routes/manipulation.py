from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

router = APIRouter(prefix="/api/v1/robots", tags=["manipulation"])


class ManipulationStart(BaseModel):
    model_config = ConfigDict(extra="forbid")
    track_id: str | None = Field(default=None, validation_alias="trackId")
    object_kind: str = Field(default="ball", validation_alias="objectKind")


@router.post("/{robot_id}/manipulation/start")
def start_manipulation(robot_id: str, request: Request, goal: ManipulationStart) -> dict[str, object]:
    service = request.app.state.manipulation_service
    if robot_id != service.robot_id:
        raise HTTPException(status_code=404, detail="Unknown robot ID")
    try:
        return service.start(goal.track_id, goal.object_kind)
    except (RuntimeError, ValueError) as error:
        raise HTTPException(status_code=409, detail=str(error)) from error


@router.post("/{robot_id}/manipulation/tick")
def tick_manipulation(robot_id: str, request: Request) -> dict[str, object]:
    service = request.app.state.manipulation_service
    if robot_id != service.robot_id:
        raise HTTPException(status_code=404, detail="Unknown robot ID")
    return service.tick()


@router.post("/{robot_id}/manipulation/stop")
def stop_manipulation(robot_id: str, request: Request, reason: str = "manipulation stopped") -> dict[str, object]:
    service = request.app.state.manipulation_service
    if robot_id != service.robot_id:
        raise HTTPException(status_code=404, detail="Unknown robot ID")
    return service.stop(reason)


@router.get("/{robot_id}/manipulation/status")
def manipulation_status(robot_id: str, request: Request) -> dict[str, object]:
    service = request.app.state.manipulation_service
    if robot_id != service.robot_id:
        raise HTTPException(status_code=404, detail="Unknown robot ID")
    return service.status()
