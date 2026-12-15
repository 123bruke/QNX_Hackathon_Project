from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

router = APIRouter(prefix="/api/v1/robots", tags=["navigation"])


class NavigationGoal(BaseModel):
    model_config = ConfigDict(extra="forbid")
    x: float = Field(default=0.0, ge=-9.0, le=9.0)
    z: float = Field(default=0.0, ge=-7.0, le=7.0)
    track_id: str | None = Field(default=None, validation_alias="trackId")


@router.post("/{robot_id}/navigation/start")
def start_navigation(robot_id: str, goal: NavigationGoal, request: Request) -> dict[str, object]:
    service = request.app.state.navigation_service
    if robot_id != service.robot_id:
        raise HTTPException(status_code=404, detail="Unknown robot ID")
    try:
        if goal.track_id:
            tracks = service.tracking_service.status()["tracks"]
            selected = next(
                (track for track in tracks if track["trackId"] == goal.track_id),
                None,
            )
            if selected is None:
                raise ValueError("tracked object was lost")
            if selected["lifecycle"] not in {"OBSERVED", "TRACKED"}:
                raise ValueError("tracked object position is stale")
            estimate = selected.get("worldEstimate")
            if not isinstance(estimate, dict) or not estimate.get("localizationValid"):
                raise ValueError("tracked object localization is invalid")
            position = estimate.get("position")
            if not isinstance(position, dict):
                raise ValueError("tracked object has no valid world position")
            x = float(position["x"])
            z = float(position["z"])
        else:
            x, z = goal.x, goal.z
        return service.start(x, z)
    except (RuntimeError, ValueError) as error:
        raise HTTPException(status_code=409, detail=str(error)) from error


@router.post("/{robot_id}/navigation/stop")
def stop_navigation(robot_id: str, request: Request, reason: str = "navigation stopped") -> dict[str, object]:
    service = request.app.state.navigation_service
    if robot_id != service.robot_id:
        raise HTTPException(status_code=404, detail="Unknown robot ID")
    return service.stop(reason)


@router.post("/{robot_id}/navigation/tick")
def navigation_tick(robot_id: str, request: Request) -> dict[str, object]:
    service = request.app.state.navigation_service
    if robot_id != service.robot_id:
        raise HTTPException(status_code=404, detail="Unknown robot ID")
    return service.tick()


@router.post("/{robot_id}/navigation/replan")
def navigation_replan(robot_id: str, request: Request) -> dict[str, object]:
    service = request.app.state.navigation_service
    if robot_id != service.robot_id:
        raise HTTPException(status_code=404, detail="Unknown robot ID")
    return service.replan()


@router.get("/{robot_id}/navigation/status")
def navigation_status(robot_id: str, request: Request) -> dict[str, object]:
    service = request.app.state.navigation_service
    if robot_id != service.robot_id:
        raise HTTPException(status_code=404, detail="Unknown robot ID")
    return service.status()
