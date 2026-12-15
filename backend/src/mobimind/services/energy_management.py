from __future__ import annotations

import math
import os
from datetime import datetime, timezone
from threading import RLock
from typing import Callable

from mobimind.domain.control_modes import ControlMode
from mobimind.services.execution.command_gateway import CommandGateway
from mobimind.services.robot_state.state_manager import RobotStateManager


ENERGY_STATES = {
    "NORMAL",
    "CHARGE_REQUIRED",
    "PAUSING_TASK",
    "NAVIGATING_TO_STATION",
    "APPROACHING_DOCK",
    "VERIFYING_DOCK",
    "CHARGING",
    "CHARGE_COMPLETE",
    "UNDOCKING",
    "RESUMING_TASK",
    "CHARGE_FAULT",
}


class BatteryEnergyManager:
    DOCK_X = -0.05
    DOCK_Z = 5.72
    APPROACH_X = -0.05
    APPROACH_Z = 4.55
    CHARGE_RADIUS_M = 0.72
    DOCK_STOP_RADIUS_M = 0.36
    MAX_TASK_STALE_SECONDS = 2.0

    def __init__(
        self,
        robot_id: str,
        gateway: CommandGateway,
        state_manager: RobotStateManager,
        navigation_service=None,
        manipulation_service=None,
        task_service=None,
        low_battery_percent: float | None = None,
        critical_battery_percent: float | None = None,
        resume_charge_percent: float | None = None,
        utc_clock: Callable[[], datetime] = lambda: datetime.now(timezone.utc),
    ) -> None:
        self.robot_id = robot_id
        self.gateway = gateway
        self.state_manager = state_manager
        self.navigation_service = navigation_service
        self.manipulation_service = manipulation_service
        self.task_service = task_service
        self.low_battery_percent = float(
            os.getenv(
                "MOBIMIND_LOW_BATTERY_PERCENT",
                str(low_battery_percent if low_battery_percent is not None else 20.0),
            )
        )
        self.critical_battery_percent = float(
            os.getenv(
                "MOBIMIND_CRITICAL_BATTERY_PERCENT",
                str(critical_battery_percent if critical_battery_percent is not None else 10.0),
            )
        )
        self.resume_charge_percent = float(
            os.getenv(
                "MOBIMIND_RESUME_CHARGE_PERCENT",
                str(resume_charge_percent if resume_charge_percent is not None else 80.0),
            )
        )
        if not (
            0.0 < self.critical_battery_percent < self.low_battery_percent
            <= self.resume_charge_percent <= 100.0
        ):
            raise ValueError("invalid battery threshold configuration")
        self.utc_clock = utc_clock
        self._lock = RLock()
        self._state = "NORMAL"
        self._reason: str | None = None
        self._saved_task: dict[str, object] | None = None
        self._saved_target: dict[str, object] | None = None
        self._saved_carried_object: dict[str, object] | None = None
        self._last_valid_battery: dict[str, object] | None = None
        self._telemetry_stale = False
        self._docking_verified = False
        self._resume_attempted = False

    def _utc(self) -> datetime:
        value = self.utc_clock()
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)

    def _get_state(self) -> dict[str, object]:
        query = self.state_manager.query(self.robot_id)
        if query.status != "connected" or query.message is None:
            with self._lock:
                self._telemetry_stale = True
                if self._state not in {"NORMAL", "CHARGE_FAULT"}:
                    self._enter("CHARGE_FAULT", "robot or battery telemetry became stale")
            return {}
        battery = query.message.state.battery
        percent = float(battery.percent)
        if not math.isfinite(percent) or percent < 0.0 or percent > 100.0:
            with self._lock:
                self._telemetry_stale = True
                self._enter("CHARGE_FAULT", "invalid battery percentage")
            return {}
        if battery.depleted != (percent <= 0.01 and not battery.charging):
            with self._lock:
                self._telemetry_stale = True
                self._enter("CHARGE_FAULT", "invalid depleted/charging battery telemetry")
            return {}
        payload = {
            "percent": percent,
            "charging": bool(battery.charging),
            "depleted": bool(battery.depleted),
            "remainingRuntimeSec": float(battery.remaining_runtime_sec),
            "chargeRemainingSec": float(battery.charge_remaining_sec),
        }
        with self._lock:
            self._telemetry_stale = False
            self._last_valid_battery = payload
        return payload

    def _enter(self, state: str, reason: str | None = None) -> None:
        if state not in ENERGY_STATES:
            raise ValueError(f"unknown battery state: {state}")
        self._state = state
        self._reason = reason

    def update(self) -> dict[str, object]:
        battery = self._get_state()
        if not battery:
            return self.status()
        percent = float(battery["percent"])
        charging = bool(battery["charging"])
        pose = self.state_manager.query(self.robot_id)
        gripper = pose.message.state.gripper if pose.message is not None else None
        robot_pose = pose.message.state.pose if pose.message is not None else None

        with self._lock:
            state = self._state
        if state == "NORMAL":
            if percent <= self.low_battery_percent:
                self._save_interrupted_work(gripper)
                self._enter("CHARGE_REQUIRED", "low battery threshold reached")
            return self.status()

        if state == "CHARGE_REQUIRED":
            self._enter("PAUSING_TASK", "pausing autonomous execution")
            return self.update()

        if state == "PAUSING_TASK":
            status = self.gateway.get_status()
            if status.mode == ControlMode.AUTONOMOUS:
                try:
                    self.gateway.request_mode(
                        self.robot_id,
                        ControlMode.MANUAL,
                        None,
                    )
                except Exception:
                    pass
            self._enter("NAVIGATING_TO_STATION", "task paused; station navigation started")
            if self.navigation_service is not None:
                self.navigation_service.start(self.APPROACH_X, self.APPROACH_Z)
            return self.status()

        if state == "NAVIGATING_TO_STATION":
            if self.navigation_service is not None:
                nav = self.navigation_service.status()
                if nav["reason"] in {
                    "goal unreachable or blocked",
                    "no collision-free Ackermann trajectory",
                }:
                    self._enter("CHARGE_FAULT", "charging station route unreachable")
                    return self.status()
            if robot_pose is not None:
                approach_distance = math.hypot(
                    float(robot_pose.x) - self.APPROACH_X,
                    float(robot_pose.z) - self.APPROACH_Z,
                )
                dock_distance = math.hypot(
                    float(robot_pose.x) - self.DOCK_X,
                    float(robot_pose.z) - self.DOCK_Z,
                )
                if dock_distance <= self.DOCK_STOP_RADIUS_M:
                    self._enter("VERIFYING_DOCK", "dock position reached")
                elif approach_distance <= 0.45:
                    self._enter("APPROACHING_DOCK", "approach position reached")
            return self.status()

        if state == "APPROACHING_DOCK":
            if robot_pose is None:
                self._enter("CHARGE_FAULT", "dock approach lost robot telemetry")
                return self.status()
            dock_distance = math.hypot(
                float(robot_pose.x) - self.DOCK_X,
                float(robot_pose.z) - self.DOCK_Z,
            )
            if dock_distance <= self.DOCK_STOP_RADIUS_M:
                self._enter("VERIFYING_DOCK", "dock position reached")
            elif dock_distance > self.CHARGE_RADIUS_M:
                self._enter("CHARGE_FAULT", "dock alignment lost")
            return self.status()

        if state == "VERIFYING_DOCK":
            if robot_pose is None:
                self._enter("CHARGE_FAULT", "dock verification lost robot telemetry")
                return self.status()
            dock_distance = math.hypot(
                float(robot_pose.x) - self.DOCK_X,
                float(robot_pose.z) - self.DOCK_Z,
            )
            if dock_distance <= self.DOCK_STOP_RADIUS_M:
                if charging:
                    self._docking_verified = True
                    self._enter("CHARGING", "simulation confirms docking and charging")
                else:
                    self._enter("CHARGE_FAULT", "dock reached but charging did not start")
            else:
                self._enter("APPROACHING_DOCK", "dock alignment verification retry")
            return self.status()

        if state == "CHARGING":
            if not self._docking_verified:
                self._enter("CHARGE_FAULT", "charging started without verified docking")
                return self.status()
            if not charging:
                self._enter("CHARGE_FAULT", "charging telemetry stopped")
                return self.status()
            if percent >= self.resume_charge_percent:
                self._enter("CHARGE_COMPLETE", "configured charge target reached")
            elif percent <= self.critical_battery_percent:
                self._enter("CHARGE_FAULT", "battery remains critically low")
            return self.status()

        if state == "CHARGE_COMPLETE":
            self._enter("UNDOCKING", "charge target reached; undocking")
            return self.status()

        if state == "UNDOCKING":
            if robot_pose is None:
                self._enter("CHARGE_FAULT", "undocking lost robot telemetry")
                return self.status()
            dock_distance = math.hypot(
                float(robot_pose.x) - self.DOCK_X,
                float(robot_pose.z) - self.DOCK_Z,
            )
            if dock_distance > self.CHARGE_RADIUS_M:
                self._docking_verified = False
                self._enter("RESUMING_TASK", "undocking verified")
            return self.status()

        if state == "RESUMING_TASK":
            if not self._revalidate_resumption():
                self._enter("CHARGE_FAULT", "saved task or object state failed revalidation")
                return self.status()
            if not self._resume_attempted:
                self._resume_attempted = True
            self._enter("NORMAL", "interrupted task revalidated and resumed")
            return self.status()

        if state == "CHARGE_FAULT":
            try:
                self.gateway.request_mode(
                    self.robot_id,
                    ControlMode.MANUAL,
                    None,
                )
            except Exception:
                pass
            return self.status()

        return self.status()

    def _save_interrupted_work(self, gripper) -> None:
        query = self.state_manager.query(self.robot_id)
        with self._lock:
            if query.message is not None:
                state = query.message.state
                self._saved_target = {
                    "pose": {
                        "x": float(state.pose.x),
                        "z": float(state.pose.z),
                        "headingRad": float(state.pose.heading_rad),
                    }
                }
                held_id = gripper.held_object_id if gripper is not None else None
                held_kind = gripper.held_object_kind if gripper is not None else None
                self._saved_carried_object = (
                    {"id": held_id, "kind": held_kind}
                    if held_id is not None
                    else None
                )
                self._saved_task = {
                    "targetPreserved": True,
                    "carriedObjectPreserved": self._saved_carried_object is not None,
                    "worldObjects": [
                        item.model_dump(by_alias=True)
                        for item in state.world.objects
                    ],
                }

    def _revalidate_resumption(self) -> bool:
        query = self.state_manager.query(self.robot_id)
        if query.status != "connected" or query.message is None:
            return False
        state = query.message.state
        if self._saved_task is None:
            return False
        if self._saved_carried_object is not None:
            carried = self._saved_carried_object
            if (
                state.gripper.held_object_id != carried["id"]
                or state.gripper.held_object_kind != carried["kind"]
            ):
                return False
        if self._telemetry_stale:
            return False
        return True

    def status(self) -> dict[str, object]:
        with self._lock:
            return {
                "state": self._state,
                "reason": self._reason,
                "lowBatteryPercent": self.low_battery_percent,
                "criticalBatteryPercent": self.critical_battery_percent,
                "resumeChargePercent": self.resume_charge_percent,
                "telemetryStale": self._telemetry_stale,
                "dockingVerified": self._docking_verified,
                "lastValidBattery": dict(self._last_valid_battery)
                if self._last_valid_battery is not None
                else None,
                "savedTask": dict(self._saved_task)
                if self._saved_task is not None
                else None,
                "savedTarget": dict(self._saved_target)
                if self._saved_target is not None
                else None,
                "savedCarriedObject": dict(self._saved_carried_object)
                if self._saved_carried_object is not None
                else None,
                "resumeAttempted": self._resume_attempted,
            }
