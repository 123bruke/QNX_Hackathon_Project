from __future__ import annotations

import math
from datetime import datetime
from typing import Annotated, Literal, Union

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

SCHEMA_VERSION = "1.0"
DEFAULT_ROBOT_ID = "mobirdt-sim-01"


def to_camel(value: str) -> str:
    first, *rest = value.split("_")
    return first + "".join(part.capitalize() for part in rest)


class ContractModel(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        extra="forbid",
        allow_inf_nan=False,
    )


class RobotPose(ContractModel):
    x: float
    z: float
    heading_rad: float
    wheel_spin_rad: float


class VehicleState(ContractModel):
    drive_input: Literal[-1, 0, 1]
    speed_mps: float = Field(ge=-2.4, le=2.4)
    steering_angle_rad: float = Field(ge=-0.44, le=0.44)


class ArmJointPositions(ContractModel):
    J1: float = Field(ge=-math.pi, le=math.pi)
    J2: float = Field(ge=-0.95, le=1.42)
    J3: float = Field(ge=-1.35, le=1.35)
    J4: float = Field(ge=-1.65, le=1.65)
    J5: float = Field(ge=-math.pi, le=math.pi)


class ArmState(ContractModel):
    joint_positions_rad: ArmJointPositions
    moving: bool


class GripperState(ContractModel):
    opening_ratio: float = Field(ge=0, le=1)
    held_object_id: str | None = Field(default=None, min_length=1)
    held_object_kind: Literal["box", "ball"] | None = None

    @model_validator(mode="after")
    def held_object_fields_agree(self) -> GripperState:
        if (self.held_object_id is None) != (self.held_object_kind is None):
            raise ValueError("held object ID and kind must both be set or both be null")
        return self


class BatteryState(ContractModel):
    percent: float = Field(ge=0, le=100)
    power_mode: Literal["std", "eco"]
    charging: bool
    depleted: bool
    remaining_runtime_sec: float = Field(ge=0)
    charge_remaining_sec: float = Field(ge=0)

    @model_validator(mode="after")
    def depleted_state_is_consistent(self) -> BatteryState:
        expected_depleted = self.percent <= 0.01 and not self.charging
        if self.depleted != expected_depleted:
            raise ValueError("depleted battery state conflicts with charge telemetry")
        return self


CameraFeed = Literal[
    "front",
    "frontLeft",
    "left",
    "rearLeft",
    "rear",
    "rearRight",
    "right",
    "frontRight",
    "gripper",
    "security",
]


class SensorState(ContractModel):
    lidar_enabled: bool
    lidar_max_range_m: float = Field(gt=0)
    lidar_ray_count: int = Field(gt=0)
    active_camera_feed: CameraFeed
    camera_frame_capture_available: Literal[False]


RobotMode = Literal["manual", "auto_charge"]


class Position3D(ContractModel):
    x: float
    y: float
    z: float


class Dimensions3D(ContractModel):
    width: float = Field(gt=0)
    height: float = Field(gt=0)
    depth: float = Field(gt=0)


class BoxWorldObject(ContractModel):
    id: str = Field(min_length=1)
    kind: Literal["box"]
    position: Position3D
    yaw_rad: float
    dimensions_m: Dimensions3D
    held: bool
    tone: Literal["light", "dark"]


BallColor = Literal["white", "green", "red", "yellow", "black"]


class BallWorldObject(ContractModel):
    id: str = Field(min_length=1)
    kind: Literal["ball"]
    position: Position3D
    radius_m: float = Field(gt=0)
    color: BallColor
    held: bool
    in_hole_id: str | None = None
    in_collection_box: bool


WorldObject = Annotated[
    Union[BoxWorldObject, BallWorldObject],
    Field(discriminator="kind"),
]


class StaticObstacleState(ContractModel):
    id: str = Field(min_length=1)
    min_x: float
    max_x: float
    min_z: float
    max_z: float
    height_m: float = Field(gt=0)
    kind: str = Field(min_length=1)

    @model_validator(mode="after")
    def bounds_are_ordered(self) -> StaticObstacleState:
        if self.min_x >= self.max_x or self.min_z >= self.max_z:
            raise ValueError("obstacle minimum bounds must be less than maximum bounds")
        return self


class TrackedWorldObject(ContractModel):
    track_id: str
    object_class: str
    camera_id: str
    lifecycle: Literal["OBSERVED", "TRACKED", "STALE", "LOST", "PICKED", "PLACED"]
    confidence: float = Field(ge=0, le=1)
    estimate: Position3D | None = None
    localization_source: Literal["camera_estimate", "raycast", "sim_ground_truth"] | None = None
    localization_quality: float | None = Field(default=None, ge=0, le=1)


class WorldState(ContractModel):
    objects: list[WorldObject]
    obstacles: list[StaticObstacleState]
    tracked_objects: list[TrackedWorldObject] = Field(default_factory=list)


class RobotState(ContractModel):
    pose: RobotPose
    vehicle: VehicleState
    arm: ArmState
    gripper: GripperState
    battery: BatteryState
    sensors: SensorState
    mode: RobotMode
    world: WorldState

    @model_validator(mode="after")
    def gripper_matches_held_world_object(self) -> RobotState:
        object_ids = [world_object.id for world_object in self.world.objects]
        if len(object_ids) != len(set(object_ids)):
            raise ValueError("world object IDs must be unique")

        held_objects = [
            world_object for world_object in self.world.objects if world_object.held
        ]
        if len(held_objects) > 1:
            raise ValueError("the simulated gripper cannot hold multiple objects")
        if not held_objects:
            if self.gripper.held_object_id is not None:
                raise ValueError("gripper reports an object that is not held in world state")
            return self

        held_object = held_objects[0]
        if (
            self.gripper.held_object_id != held_object.id
            or self.gripper.held_object_kind != held_object.kind
        ):
            raise ValueError("gripper-held object must match the world object state")
        return self


class StateUpdateMessage(ContractModel):
    schema_version: Literal["1.0"]
    robot_id: str = Field(min_length=1)
    source_session_id: str = Field(min_length=1)
    timestamp: datetime
    sequence_number: int = Field(ge=1)
    state: RobotState

    @field_validator("timestamp")
    @classmethod
    def timestamp_must_include_timezone(cls, value: datetime) -> datetime:
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("timestamp must include a timezone")
        return value


class StateUpdateAck(ContractModel):
    accepted: Literal[True]
    robot_id: str
    sequence_number: int
    received_at: datetime


class StateQueryResponse(ContractModel):
    robot_id: str
    status: Literal["connected", "stale", "disconnected"]
    age_ms: int | None
    last_received_at: datetime | None
    last_sequence_number: int | None
    message: StateUpdateMessage | None