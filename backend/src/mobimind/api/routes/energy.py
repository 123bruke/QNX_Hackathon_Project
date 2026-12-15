from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request

router = APIRouter(prefix="/api/v1/robots", tags=["battery-management"])


@router.post("/{robot_id}/energy/update")
def update_energy(robot_id: str, request: Request) -> dict[str, object]:
    service = request.app.state.energy_manager
    if robot_id != service.robot_id:
        raise HTTPException(status_code=404, detail="Unknown robot ID")
    return service.update()


@router.get("/{robot_id}/energy/status")
def energy_status(robot_id: str, request: Request) -> dict[str, object]:
    service = request.app.state.energy_manager
    if robot_id != service.robot_id:
        raise HTTPException(status_code=404, detail="Unknown robot ID")
    return service.status()