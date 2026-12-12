from fastapi import APIRouter, HTTPException, Request

from mobimind.domain.control_modes import ControlMode
from mobimind.schemas.command import (
    CommandAcknowledgement,
    CommandDispatchRequest,
    CommandDispatchResponse,
    CommandExecutionUpdate,
    ControlModeRequest,
    ControlStatus,
    RobotCommand,
)
from mobimind.services.execution.command_gateway import (
    CommandGateway,
    CommandGatewayError,
)

router = APIRouter(prefix="/api/v1/robots", tags=["robot-control"])


def _gateway(request: Request) -> CommandGateway:
    return request.app.state.command_gateway


def _raise_gateway_error(error: CommandGatewayError) -> None:
    raise HTTPException(status_code=error.status_code, detail=str(error)) from error


@router.get("/{robot_id}/control", response_model=ControlStatus)
def get_control_status(robot_id: str, request: Request) -> ControlStatus:
    try:
        return _gateway(request).get_status()
    except CommandGatewayError as error:
        _raise_gateway_error(error)


@router.post("/{robot_id}/control-mode", response_model=ControlStatus)
def request_control_mode(
    robot_id: str,
    mode_request: ControlModeRequest,
    request: Request,
) -> ControlStatus:
    try:
        return _gateway(request).request_mode(
            robot_id,
            mode_request.mode,
            mode_request.owner_id,
        )
    except CommandGatewayError as error:
        _raise_gateway_error(error)


@router.post(
    "/{robot_id}/commands",
    response_model=CommandAcknowledgement,
    status_code=202,
)
def submit_command(
    robot_id: str,
    command: RobotCommand,
    request: Request,
) -> CommandAcknowledgement:
    try:
        return _gateway(request).submit(robot_id, command)
    except CommandGatewayError as error:
        _raise_gateway_error(error)


@router.post(
    "/{robot_id}/commands/dispatch",
    response_model=CommandDispatchResponse,
)
def dispatch_command(
    robot_id: str,
    dispatch_request: CommandDispatchRequest,
    request: Request,
) -> CommandDispatchResponse:
    try:
        return _gateway(request).dispatch_next(robot_id, dispatch_request.owner_id)
    except CommandGatewayError as error:
        _raise_gateway_error(error)


@router.post(
    "/{robot_id}/commands/{command_id}/ack",
    response_model=CommandAcknowledgement,
)
def acknowledge_command(
    robot_id: str,
    command_id: str,
    update: CommandExecutionUpdate,
    request: Request,
) -> CommandAcknowledgement:
    try:
        return _gateway(request).acknowledge(robot_id, command_id, update)
    except CommandGatewayError as error:
        _raise_gateway_error(error)