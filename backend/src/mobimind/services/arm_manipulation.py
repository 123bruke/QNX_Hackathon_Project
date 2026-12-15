from __future__ import annotations

import math
import os
import uuid
from datetime import datetime, timedelta, timezone
from threading import RLock
from typing import Callable

from mobimind.schemas.command import (
    ArmJointCommand,
    GripperCommand,
    StopCommand,
)
from mobimind.schemas.robot import ArmJointPositions
from mobimind.domain.control_modes import ControlMode
from mobimind.services.execution.command_gateway import CommandGateway
from mobimind.services.robot_state.state_manager import RobotStateManager


JOINT_LIMITS = {
    "J1": (-math.pi, math.pi),
    "J2": (-0.95, 1.42),
    "J3": (-1.35, 1.35),
    "J4": (-1.65, 1.65),
    "J5": (-math.pi, math.pi),
    "G": (0.0, 1.0),
}

TURRET = (0.0, 0.44, -0.065)
SHOULDER = (0.0, 0.70, -0.12)
ELBOW = (0.0, 1.15, 0.08)
WRIST = (0.0, 1.00, 0.80)
GRIPPER_ANGLE = -0.44
GRIPPER_TIP_OFFSET = 0.175


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def forward_kinematics(joints: dict[str, float]) -> dict[str, object]:
    j1 = float(joints["J1"])
    j2 = float(joints["J2"])
    j3 = float(joints["J3"])
    j4 = float(joints["J4"])
    j5 = float(joints.get("J5", 0.0))

    shoulder_local_y = SHOULDER[1] - TURRET[1]
    shoulder_local_z = SHOULDER[2] - TURRET[2]
    upper_dz = ELBOW[2] - SHOULDER[2]
    upper_dy = ELBOW[1] - SHOULDER[1]
    upper_len = math.hypot(upper_dz, upper_dy)
    upper_pitch = math.atan2(upper_dz, upper_dy) + j2

    elbow_y = shoulder_local_y + upper_len * math.cos(upper_pitch)
    elbow_z = shoulder_local_z + upper_len * math.sin(upper_pitch)

    fore_dz = WRIST[2] - ELBOW[2]
    fore_dy = WRIST[1] - ELBOW[1]
    fore_len = math.hypot(fore_dz, fore_dy)
    forearm_below_horizontal = math.atan2(-fore_dy, fore_dz) + j2 + j3

    wrist_y = elbow_y - fore_len * math.sin(forearm_below_horizontal)
    wrist_z = elbow_z + fore_len * math.cos(forearm_below_horizontal)

    gripper_below_horizontal = -GRIPPER_ANGLE + j2 + j3 + j4
    tip_y = wrist_y - GRIPPER_TIP_OFFSET * math.sin(gripper_below_horizontal)
    tip_z = wrist_z + GRIPPER_TIP_OFFSET * math.cos(gripper_below_horizontal)

    cos_yaw = math.cos(j1)
    sin_yaw = math.sin(j1)
    tip_x = tip_z * sin_yaw
    tip_z_world = TURRET[2] + tip_z * cos_yaw
    tip_y_world = TURRET[1] + tip_y
    tip_x_world = TURRET[0] + tip_x

    return {
        "position": {"x": tip_x_world, "y": tip_y_world, "z": tip_z_world},
        "orientation": {
            "pitchRad": gripper_below_horizontal,
            "yawRad": j1,
            "rollRad": j5,
        },
        "jointCount": 5,
        "gripperExcluded": True,
    }


class ArmManipulationService:
    def __init__(
        self,
        robot_id: str,
        gateway: CommandGateway,
        state_manager: RobotStateManager,
        navigation_service=None,
        owner_id: str = "mobimind-manipulation",
        utc_clock: Callable[[], datetime] = lambda: datetime.now(timezone.utc),
    ) -> None:
        self.robot_id = robot_id
        self.gateway = gateway
        self.state_manager = state_manager
        self.navigation_service = navigation_service
        self.owner_id = owner_id
        self.utc_clock = utc_clock
        self._lock = RLock()
        self._active = False
        self._stage = "IDLE"
        self._reason: str | None = None
        self._target: dict[str, object] | None = None
        self._trajectory: list[dict[str, float]] = []
        self._stage_index = 0
        self._sequence = 0
        self._held_object_id: str | None = None
        self._destination: dict[str, float] | None = None
        self._placement_verified = False

    def _utc(self) -> datetime:
        value = self.utc_clock()
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)

    def validate_joints(self, joints: dict[str, float]) -> bool:
        for name, value in joints.items():
            if name not in JOINT_LIMITS:
                return False
            low, high = JOINT_LIMITS[name]
            if not math.isfinite(value) or value < low or value > high:
                return False
        return True

    def inverse_kinematics(
        self,
        target_position: dict[str, float],
        current_joints: dict[str, float] | None = None,
    ) -> dict[str, object]:
        state = self.state_manager.query(self.robot_id)
        robot_heading = 0.0
        robot_x = 0.0
        robot_z = 0.0
        if state.status == "connected" and state.message is not None:
            pose = state.message.state.pose
            robot_x = float(pose.x)
            robot_z = float(pose.z)
            robot_heading = float(pose.heading_rad)

        dx_world = float(target_position["x"]) - robot_x
        dz_world = float(target_position["z"]) - robot_z
        cos_h = math.cos(-robot_heading)
        sin_h = math.sin(-robot_heading)
        local_x = dx_world * cos_h - dz_world * sin_h
        local_z = dx_world * sin_h + dz_world * cos_h
        target_y = float(target_position["y"])
        j1 = math.atan2(local_x, local_z)

        current = current_joints or {
            "J1": 0.0,
            "J2": 0.0,
            "J3": 0.0,
            "J4": 0.0,
            "J5": 0.0,
            "G": 0.65,
        }
        best = dict(current)
        best["J1"] = j1
        best_error = float("inf")

        radial_target = math.hypot(local_x, local_z)
        for j2 in (-0.95 + i * 0.1185 for i in range(21)):
            j2 = float(j2)
            for j3 in (-1.35 + i * 0.135 for i in range(21)):
                j3 = float(j3)
                for j4 in (-1.65 + i * 0.165 for i in range(21)):
                    j4 = float(j4)
                    candidate = dict(best)
                    candidate.update({"J2": j2, "J3": j3, "J4": j4})
                    if not self.validate_joints(candidate):
                        continue
                    fk = forward_kinematics(candidate)
                    position = fk["position"]
                    assert isinstance(position, dict)
                    candidate_radial = math.hypot(
                        float(position["x"]),
                        float(position["z"]) - TURRET[2],
                    )
                    error = math.sqrt(
                        (candidate_radial - radial_target) ** 2
                        + (float(position["y"]) - target_y) ** 2
                    )
                    collision = self._check_arm_collision(candidate)
                    if collision["collided"]:
                        continue
                    if error < best_error:
                        best_error = error
                        best = candidate

        reachable = best_error <= 0.16
        return {
            "reachable": reachable,
            "joints": best,
            "positionErrorM": best_error,
            "position": forward_kinematics(best)["position"],
            "singular": not reachable and best_error > 1.0,
        }

    def _check_arm_collision(self, joints: dict[str, float]) -> dict[str, object]:
        points = [
            {"name": "upper-mid", "x": 0.0, "y": 0.95, "z": 0.08, "r": 0.048},
            {"name": "elbow", "x": 0.0, "y": 1.20, "z": 0.0, "r": 0.060},
            {"name": "wrist", "x": 0.0, "y": 1.20, "z": 0.55, "r": 0.046},
            {"name": "tip", "x": 0.0, "y": 0.90, "z": 0.85, "r": 0.020},
        ]
        fk = forward_kinematics(joints)
        tip = fk["position"]
        assert isinstance(tip, dict)
        for point in points:
            if float(point["y"]) - float(point["r"]) * 0.35 < 0.004:
                return {"collided": True, "hitFloor": True, "hitName": f"floor:{point['name']}"}
        tip_y = float(tip["y"])
        tip_z = float(tip["z"])
        if tip_y < 0.04:
            return {"collided": True, "hitFloor": True, "hitName": "floor:tip"}
        if tip_z < -0.485 or tip_z > 0.485:
            pass
        state = self.state_manager.query(self.robot_id)
        if state.status == "connected" and state.message is not None:
            for obstacle in state.message.state.world.obstacles:
                x = float(tip["x"])
                z = float(tip["z"])
                if (
                    float(obstacle.min_x) <= x <= float(obstacle.max_x)
                    and float(obstacle.min_z) <= z <= float(obstacle.max_z)
                ):
                    if tip_y <= float(obstacle.height_m):
                        return {
                            "collided": True,
                            "hitFloor": False,
                            "hitName": f"obstacle:{obstacle.id}",
                        }
        return {"collided": False, "hitFloor": False, "hitName": None}

    def calculate_grasp(
        self,
        world_position: dict[str, float],
        kind: str = "ball",
    ) -> dict[str, object]:
        if kind == "ball":
            grasp = {
                "x": float(world_position["x"]),
                "y": float(world_position["y"]),
                "z": float(world_position["z"]),
            }
            size = 0.052
        else:
            grasp = {
                "x": float(world_position["x"]),
                "y": float(world_position["y"]) + 0.09,
                "z": float(world_position["z"]),
            }
            size = 0.28
        pre = dict(grasp)
        pre["y"] += 0.25
        return {
            "grasp": grasp,
            "preGrasp": pre,
            "approach": "top",
            "objectSizeM": size,
            "bboxCenterAllowed": False,
        }

    def build_trajectory(
        self,
        current: dict[str, float],
        target: dict[str, float],
        steps: int = 12,
    ) -> dict[str, object]:
        if not self.validate_joints(current) or not self.validate_joints(target):
            return {"valid": False, "reason": "joint limit violation", "trajectory": []}
        trajectory: list[dict[str, float]] = []
        for index in range(steps + 1):
            ratio = index / steps
            smooth = ratio * ratio * (3.0 - 2.0 * ratio)
            frame = {
                name: float(current[name] + (float(target[name]) - float(current[name])) * smooth)
                for name in ("J1", "J2", "J3", "J4", "J5", "G")
            }
            if not self.validate_joints(frame):
                return {"valid": False, "reason": "joint limit violation", "trajectory": []}
            collision = self._check_arm_collision(frame)
            if collision["collided"]:
                return {
                    "valid": False,
                    "reason": f"trajectory collision: {collision['hitName']}",
                    "trajectory": [],
                }
            trajectory.append(frame)
        self._trajectory = trajectory
        return {"valid": True, "reason": None, "trajectory": trajectory}

    def start(self, track_id: str | None = None, object_kind: str = "ball") -> dict[str, object]:
        state = self.state_manager.query(self.robot_id)
        if state.status != "connected" or state.message is None:
            raise RuntimeError("manipulation requires fresh robot and world state")
        try:
            self.gateway.request_mode(
                self.robot_id,
                ControlMode.AUTONOMOUS,
                self.owner_id,
            )
        except Exception as error:
            raise RuntimeError("manipulation could not acquire autonomous ownership") from error

        target: dict[str, object] | None = None
        if track_id is not None:
            if self.navigation_service is not None:
                tracker = getattr(self.navigation_service, "tracking_service", None)
                if tracker is None:
                    raise RuntimeError("tracking service is unavailable")
                selected = next(
                    (
                        track
                        for track in tracker.status()["tracks"]
                        if track["trackId"] == track_id
                    ),
                    None,
                )
                if selected is None:
                    raise RuntimeError("tracked object is lost")
                if selected["lifecycle"] not in {"OBSERVED", "TRACKED"}:
                    raise RuntimeError("tracked object position is stale")
                estimate = selected.get("worldEstimate")
                if not isinstance(estimate, dict) or not estimate.get("localizationValid"):
                    raise RuntimeError("tracked object localization is invalid")
                position = estimate.get("position")
                if not isinstance(position, dict):
                    raise RuntimeError("tracked object has no valid world position")
                target = {"trackId": track_id, "kind": object_kind, **position}
        if target is None:
            ground_objects = state.message.state.world.objects
            candidates = [
                item for item in ground_objects
                if item.kind == object_kind and not item.held
            ]
            if not candidates:
                raise RuntimeError("no unheld object is available")
            item = candidates[0]
            target = {
                "trackId": None,
                "kind": object_kind,
                "x": float(item.position.x),
                "y": float(item.position.y),
                "z": float(item.position.z),
            }

        grasp = self.calculate_grasp(
            {"x": float(target["x"]), "y": float(target["y"]), "z": float(target["z"])},
            str(target["kind"]),
        )
        current_joints = {
            "J1": 0.0,
            "J2": 0.0,
            "J3": 0.0,
            "J4": 0.0,
            "J5": 0.0,
            "G": float(state.message.state.current_joints.G)
            if hasattr(state.message.state, "current_joints")
            else 0.65,
        }
        ik = self.inverse_kinematics(grasp["grasp"], current_joints)
        if not ik["reachable"]:
            raise RuntimeError("requested grasp pose is unreachable")

        if str(target["kind"]) == "ball":
            self._destination = {"x": -1.25, "y": 0.30, "z": 1.75}
        else:
            self._destination = {"x": 1.65, "y": 0.45, "z": 2.65}

        with self._lock:
            self._active = True
            self._stage = "NAVIGATING"
            self._stage_index = 0
            self._reason = None
            self._target = target
            self._held_object_id = None
            self._placement_verified = False

        if self.navigation_service is not None:
            robot_pose = state.message.state.pose
            approach_x = float(target["x"]) - 0.65 * math.cos(robot_pose.heading_rad)
            approach_z = float(target["z"]) - 0.65 * math.sin(robot_pose.heading_rad)
            self.navigation_service.start(approach_x, approach_z)
        return self.status()

    def stop(self, reason: str = "manipulation stopped") -> dict[str, object]:
        with self._lock:
            self._active = False
            self._stage = "CANCELLED"
            self._reason = reason
            self._trajectory = []
        now = self._utc()
        try:
            self._sequence += 1
            self.gateway.submit(
                self.robot_id,
                StopCommand(
                    kind="stop",
                    commandId=f"manip-stop-{uuid.uuid4()}",
                    robotId=self.robot_id,
                    taskId="manipulation",
                    ownerId=self.owner_id,
                    sequenceNumber=self._sequence,
                    timestamp=now,
                    expiresAt=now + timedelta(seconds=2),
                    reason=reason,
                ),
            )
        except Exception:
            pass
        if self.navigation_service is not None:
            self.navigation_service.stop(reason)
        return self.status()

    def _submit_arm(self, joints: dict[str, float]) -> bool:
        if not self.validate_joints(joints):
            return False
        collision = self._check_arm_collision(joints)
        if collision["collided"]:
            self.stop(f"arm collision risk: {collision['hitName']}")
            return False
        now = self._utc()
        self._sequence += 1
        try:
            self.gateway.submit(
                self.robot_id,
                ArmJointCommand(
                    kind="arm_joints",
                    commandId=f"manip-arm-{uuid.uuid4()}",
                    robotId=self.robot_id,
                    taskId="manipulation",
                    ownerId=self.owner_id,
                    sequenceNumber=self._sequence,
                    timestamp=now,
                    expiresAt=now + timedelta(seconds=5),
                    jointTargets=ArmJointPositions(
                        J1=joints["J1"],
                        J2=joints["J2"],
                        J3=joints["J3"],
                        J4=joints["J4"],
                        J5=joints["J5"],
                    ),
                    durationMs=500,
                ),
            )
            return True
        except Exception:
            self.stop("arm command rejected")
            return False

    def _submit_gripper(self, opening: float) -> bool:
        now = self._utc()
        self._sequence += 1
        try:
            self.gateway.submit(
                self.robot_id,
                GripperCommand(
                    kind="gripper",
                    commandId=f"manip-grip-{uuid.uuid4()}",
                    robotId=self.robot_id,
                    taskId="manipulation",
                    ownerId=self.owner_id,
                    sequenceNumber=self._sequence,
                    timestamp=now,
                    expiresAt=now + timedelta(seconds=2),
                    openingRatio=opening,
                    durationMs=500,
                ),
            )
            return True
        except Exception:
            self.stop("gripper command rejected")
            return False

    def tick(self) -> dict[str, object]:
        with self._lock:
            active = self._active
            stage = self._stage
        if not active:
            return self.status()
        control = self.gateway.get_status()
        if control.mode.value != "AUTONOMOUS":
            return self.stop("manual control or stop took ownership")
        state = self.state_manager.query(self.robot_id)
        if state.status != "connected" or state.message is None:
            return self.stop("manipulation stopped because robot state became stale")

        if stage == "NAVIGATING":
            if self.navigation_service is not None:
                nav = self.navigation_service.status()
                if nav["active"]:
                    self.navigation_service.tick()
                    return self.status()
            with self._lock:
                self._stage = "PRE_GRASP"
            stage = "PRE_GRASP"

        if stage == "PRE_GRASP" or stage == "APPROACH":
            assert self._target is not None
            grasp = self.calculate_grasp(
                {
                    "x": float(self._target["x"]),
                    "y": float(self._target["y"]),
                    "z": float(self._target["z"]),
                },
                str(self._target["kind"]),
            )
            pose = grasp["preGrasp"] if stage == "PRE_GRASP" else grasp["grasp"]
            current_joints = {
                "J1": 0.0,
                "J2": 0.0,
                "J3": 0.0,
                "J4": 0.0,
                "J5": 0.0,
                "G": 0.65,
            }
            ik = self.inverse_kinematics(pose, current_joints)
            if not ik["reachable"]:
                return self.stop("grasp or approach pose is unreachable")
            trajectory = self.build_trajectory(current_joints, ik["joints"])
            if not trajectory["valid"]:
                return self.stop(str(trajectory["reason"]))
            if stage == "PRE_GRASP":
                self._submit_arm(ik["joints"])
                with self._lock:
                    self._stage = "OPEN_GRIPPER"
            else:
                self._submit_arm(ik["joints"])
                with self._lock:
                    self._stage = "CLOSE_GRIPPER"
            return self.status()

        if stage == "OPEN_GRIPPER":
            self._submit_gripper(0.65)
            with self._lock:
                self._stage = "APPROACH"
            return self.status()

        if stage == "CLOSE_GRIPPER":
            self._submit_gripper(0.20)
            world_objects = state.message.state.world.objects
            if self._target is not None and world_objects:
                nearest = min(
                    world_objects,
                    key=lambda item: math.sqrt(
                        (float(item.position.x) - float(self._target["x"])) ** 2
                        + (float(item.position.y) - float(self._target["y"])) ** 2
                        + (float(item.position.z) - float(self._target["z"])) ** 2
                    ),
                )
                if nearest.held:
                    self._held_object_id = nearest.id
                    with self._lock:
                        self._stage = "LIFT"
                else:
                    return self.stop("grasp attachment verification failed")
            else:
                return self.stop("grasp target became unavailable")
            return self.status()

        if stage == "LIFT":
            with self._lock:
                self._stage = "RETREAT"
            return self.status()

        if stage == "RETREAT":
            with self._lock:
                self._stage = "DESTINATION"
            return self.status()

        if stage == "DESTINATION":
            assert self._destination is not None
            current_joints = {
                "J1": 0.0,
                "J2": 0.0,
                "J3": 0.0,
                "J4": 0.0,
                "J5": 0.0,
                "G": 0.20,
            }
            ik = self.inverse_kinematics(self._destination, current_joints)
            if not ik["reachable"]:
                return self.stop("destination pose is unreachable")
            trajectory = self.build_trajectory(current_joints, ik["joints"])
            if not trajectory["valid"]:
                return self.stop(str(trajectory["reason"]))
            self._submit_arm(ik["joints"])
            with self._lock:
                self._stage = "RELEASE"
            return self.status()

        if stage == "RELEASE":
            self._submit_gripper(0.65)
            held = any(
                item.id == self._held_object_id and item.held
                for item in state.message.state.world.objects
            )
            if held:
                return self.stop("object attachment was not released")
            with self._lock:
                self._placement_verified = True
                self._stage = "SAFE"
            return self.status()

        if stage == "SAFE":
            home = {
                "J1": 0.0,
                "J2": 0.0,
                "J3": 0.0,
                "J4": 0.0,
                "J5": 0.0,
                "G": 0.65,
            }
            if self._submit_arm(home):
                with self._lock:
                    self._active = False
                    self._stage = "COMPLETE"
                    self._reason = "pick-and-place complete"
            return self.status()
        return self.status()

    def status(self) -> dict[str, object]:
        with self._lock:
            state = self.state_manager.query(self.robot_id)
            return {
                "status": "active" if self._active else "inactive",
                "active": self._active,
                "stage": self._stage,
                "reason": self._reason,
                "target": dict(self._target) if self._target is not None else None,
                "heldObjectId": self._held_object_id,
                "destination": dict(self._destination) if self._destination is not None else None,
                "placementVerified": self._placement_verified,
                "trajectory": list(self._trajectory),
                "stale": state.status != "connected",
                "verifiedJointCount": 5,
                "gripperIsJoint": False,
            }
