from __future__ import annotations

from fastapi import APIRouter, Header, HTTPException, Query, Request

from mobimind.api.remote_auth import validate_remote_control_pin
from mobimind.schemas.remote_control import RemoteControlCommand
from mobimind.services.remote_control import RemoteControlRelay

router = APIRouter(prefix="/api/v1/robots", tags=["remote-control"])


def _relay(request: Request) -> RemoteControlRelay:
    return request.app.state.remote_control_relay


@router.post("/{robot_id}/remote/commands", status_code=202)
def publish_remote_command(
    robot_id: str,
    command: RemoteControlCommand,
    request: Request,
    x_remote_control_pin: str | None = Header(default=None),
) -> dict[str, object]:
    if robot_id != request.app.state.robot_state_manager.robot_id:
        raise HTTPException(status_code=404, detail="Robot not found")
    validate_remote_control_pin(request, x_remote_control_pin)
    return {"accepted": True, **_relay(request).publish(command)}


@router.get("/{robot_id}/remote/commands")
def read_remote_commands(
    robot_id: str,
    request: Request,
    after: int = Query(default=-1, ge=-1),
) -> dict[str, object]:
    if robot_id != request.app.state.robot_state_manager.robot_id:
        raise HTTPException(status_code=404, detail="Robot not found")
    return _relay(request).read_after(after)
