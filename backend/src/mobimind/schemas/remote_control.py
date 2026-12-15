from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, model_validator


JointId = Literal["J1", "J2", "J3", "J4", "J5", "G"]
CameraId = Literal[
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


class RemoteControlCommand(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal[
        "heartbeat",
        "drive",
        "steer",
        "stop",
        "joint_hold_start",
        "security_hold_start",
        "hold_end",
        "select_joint",
        "select_camera",
        "toggle_headlights",
        "toggle_room_lights",
        "toggle_lidar",
        "reset_home",
    ]
    direction: Literal[-1, 0, 1] | None = None
    joint: JointId | None = None
    camera: CameraId | None = None
    axis: Literal["pan", "tilt"] | None = None

    @model_validator(mode="after")
    def fields_match_command(self) -> RemoteControlCommand:
        expected_fields: dict[str, set[str]] = {
            "heartbeat": set(),
            "drive": {"direction"},
            "steer": {"direction"},
            "stop": set(),
            "joint_hold_start": {"direction", "joint"},
            "security_hold_start": {"axis", "direction"},
            "hold_end": set(),
            "select_joint": {"joint"},
            "select_camera": {"camera"},
            "toggle_headlights": set(),
            "toggle_room_lights": set(),
            "toggle_lidar": set(),
            "reset_home": set(),
        }
        provided_fields = {
            name
            for name in ("direction", "joint", "camera", "axis")
            if getattr(self, name) is not None
        }
        if provided_fields != expected_fields[self.kind]:
            raise ValueError(f"fields do not match remote command {self.kind}")
        if self.kind == "steer" and self.direction == 0:
            raise ValueError("steering direction must be -1 or 1")
        if self.kind in {"joint_hold_start", "security_hold_start"} and self.direction == 0:
            raise ValueError("hold direction must be -1 or 1")
        return self
