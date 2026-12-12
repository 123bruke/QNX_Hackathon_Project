from __future__ import annotations

from datetime import datetime, timedelta
from enum import Enum
from typing import Annotated, Literal, Union

from pydantic import Field, field_validator, model_validator

from mobimind.domain.control_modes import ControlMode
from mobimind.schemas.robot import ArmJointPositions, ContractModel

MAX_COMMAND_TTL_SECONDS = 5


class CommandBase(ContractModel):
    command_id: str = Field(min_length=1, max_length=128)
    robot_id: str = Field(min_length=1, max_length=128)
    task_id: str = Field(min_length=1, max_length=128)
    owner_id: str = Field(min_length=1, max_length=128)
    sequence_number: int = Field(strict=True, ge=1, le=9_007_199_254_740_991)
    timestamp: datetime
    expires_at: datetime

    @field_validator("timestamp", "expires_at")
    @classmethod
    def timestamps_must_include_timezone(cls, value: datetime) -> datetime:
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("command timestamps must include a timezone")
        return value

    @model_validator(mode="after")
    def expiration_follows_timestamp_within_limit(self) -> CommandBase:
        if self.expires_at <= self.timestamp:
            raise ValueError("command expiration must follow its timestamp")
        if self.expires_at - self.timestamp > timedelta(
            seconds=MAX_COMMAND_TTL_SECONDS
        ):
            raise ValueError("command validity interval exceeds the five-second limit")
        return self


class DriveCommand(CommandBase):
    kind: Literal["drive"]
    drive_input: Literal[-1, 0, 1]
    duration_ms: int = Field(strict=True, ge=1, le=2000)


class SteeringCommand(CommandBase):
    kind: Literal["steer"]
    steering_angle_rad: float = Field(ge=-0.44, le=0.44)
    duration_ms: int = Field(strict=True, ge=1, le=2000)


class ArmJointCommand(CommandBase):
    kind: Literal["arm_joints"]
    joint_targets: ArmJointPositions
    duration_ms: int = Field(strict=True, ge=1, le=5000)


class GripperCommand(CommandBase):
    kind: Literal["gripper"]
    opening_ratio: float = Field(ge=0, le=1)
    duration_ms: int = Field(strict=True, ge=1, le=2000)


class StopCommand(CommandBase):
    kind: Literal["stop"]
    reason: str = Field(default="operator stop", max_length=256)


RobotCommand = Annotated[
    Union[
        DriveCommand,
        SteeringCommand,
        ArmJointCommand,
        GripperCommand,
        StopCommand,
    ],
    Field(discriminator="kind"),
]


class ControlModeRequest(ContractModel):
    mode: Literal[ControlMode.MANUAL, ControlMode.AUTONOMOUS]
    owner_id: str | None = Field(default=None, min_length=1, max_length=128)

    @model_validator(mode="after")
    def autonomous_mode_requires_owner(self) -> ControlModeRequest:
        if self.mode == ControlMode.AUTONOMOUS and self.owner_id is None:
            raise ValueError("owner ID is required for autonomous control")
        return self


class ControlStatus(ContractModel):
    robot_id: str
    mode: ControlMode
    owner_id: str | None
    state_fresh: bool
    reason: str | None
    active_command_id: str | None


class CommandStatus(str, Enum):
    QUEUED = "QUEUED"
    DISPATCHED = "DISPATCHED"
    EXECUTING = "EXECUTING"
    COMPLETED = "COMPLETED"
    REJECTED = "REJECTED"
    CANCELLED = "CANCELLED"
    EXPIRED = "EXPIRED"


class CommandAcknowledgement(ContractModel):
    command_id: str
    robot_id: str
    sequence_number: int
    status: CommandStatus
    timestamp: datetime
    detail: str | None = None


class CommandDispatchRequest(ContractModel):
    owner_id: str | None = Field(default=None, min_length=1, max_length=128)


class CommandDispatchResponse(ContractModel):
    mode: ControlMode
    command: RobotCommand | None
    acknowledgement: CommandAcknowledgement | None


class CommandExecutionUpdate(ContractModel):
    owner_id: str = Field(min_length=1, max_length=128)
    status: Literal[
        CommandStatus.EXECUTING,
        CommandStatus.COMPLETED,
        CommandStatus.REJECTED,
        CommandStatus.CANCELLED,
    ]
    detail: str | None = Field(default=None, max_length=256)