from fastapi import APIRouter, HTTPException, Request, status

from mobimind.schemas.robot import StateQueryResponse, StateUpdateAck, StateUpdateMessage
from mobimind.services.robot_state.state_manager import (
    RobotStateManager,
    RobotStateRejected,
)

router = APIRouter(prefix="/api/v1/robots", tags=["robot-state"])


def _manager(request: Request) -> RobotStateManager:
    return request.app.state.robot_state_manager


@router.post(
    "/{robot_id}/state",
    response_model=StateUpdateAck,
    status_code=status.HTTP_202_ACCEPTED,
)
def receive_robot_state(
    robot_id: str,
    message: StateUpdateMessage,
    request: Request,
) -> StateUpdateAck:
    manager = _manager(request)
    if robot_id != manager.robot_id:
        raise HTTPException(status_code=404, detail="Unknown robot ID")
    try:
        return manager.accept(message)
    except RobotStateRejected as error:
        raise HTTPException(status_code=409, detail=str(error)) from error


@router.get(
    "/{robot_id}/state",
    response_model=StateQueryResponse,
)
def get_robot_state(robot_id: str, request: Request) -> StateQueryResponse:
    try:
        return _manager(request).query(robot_id)
    except RobotStateRejected as error:
        raise HTTPException(status_code=404, detail=str(error)) from error