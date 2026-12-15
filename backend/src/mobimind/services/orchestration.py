from __future__ import annotations

import math
import time
from datetime import datetime, timezone
from threading import RLock
from typing import TypedDict
from uuid import UUID

from mobimind.schemas.task import TaskStatus
from mobimind.services.instructions.text_input import TextTaskService


class WorkflowState(TypedDict, total=False):
    taskId: str
    stage: str
    status: str
    progress: int
    message: str
    errorCode: str | None
    retries: int
    elapsedMs: float


class AgenticTaskOrchestrator:
    ALLOWED_RECOVERY_STAGES = {
        "object_not_found",
        "localization_uncertain",
        "path_blocked",
        "ik_unreachable",
        "collision_risk",
        "grasp_failure",
        "command_rejected",
        "stale_state",
        "charging_fault",
    }

    def __init__(
        self,
        robot_id: str,
        task_service: TextTaskService,
        state_manager,
        gateway,
        navigation_service,
        manipulation_service,
        energy_manager,
        detection_service,
        tracking_service,
    ) -> None:
        self.robot_id = robot_id
        self.task_service = task_service
        self.state_manager = state_manager
        self.gateway = gateway
        self.navigation_service = navigation_service
        self.manipulation_service = manipulation_service
        self.energy_manager = energy_manager
        self.detection_service = detection_service
        self.tracking_service = tracking_service
        self._lock = RLock()
        self._runs: dict[str, WorkflowState] = {}
        self._attempts: dict[str, int] = {}
        self._max_retries = 2

    def _base_state(self, task_id: str) -> WorkflowState:
        return {
            "taskId": task_id,
            "stage": "VALIDATING",
            "status": "RUNNING",
            "progress": 0,
            "message": "Validating approved task and robot readiness.",
            "errorCode": None,
            "retries": 0,
            "elapsedMs": 0.0,
        }

    def start(self, task_id: str) -> WorkflowState:
        started = time.perf_counter()
        try:
            task_uuid = UUID(task_id)
        except (TypeError, ValueError):
            return self._terminal(task_id, "FAILED", "invalid_task_id", "Invalid task ID.")
        try:
            task = self.task_service.get(self.robot_id, task_uuid)
        except Exception as error:
            return self._terminal(task_id, "FAILED", "task_not_found", str(error))
        if task.status != TaskStatus.APPROVED or task.plan is None:
            return self._terminal(
                task_id,
                "FAILED",
                "task_not_approved",
                "Only an approved deterministic task plan may execute.",
            )
        state = self._base_state(task_id)
        state["elapsedMs"] = (time.perf_counter() - started) * 1000.0
        with self._lock:
            self._runs[task_id] = state
            self._attempts.setdefault(task_id, 0)
        return self.tick(task_id)

    def _terminal(
        self,
        task_id: str,
        status: str,
        error_code: str,
        message: str,
    ) -> WorkflowState:
        result: WorkflowState = {
            "taskId": task_id,
            "stage": "STOPPED",
            "status": status,
            "progress": 100 if status == "SUCCEEDED" else 0,
            "message": message,
            "errorCode": error_code,
            "retries": self._attempts.get(task_id, 0),
            "elapsedMs": 0.0,
        }
        with self._lock:
            self._runs[task_id] = result
        return dict(result)

    def cancel(self, task_id: str) -> WorkflowState:
        try:
            task_uuid = UUID(task_id)
            self.task_service.cancel(self.robot_id, task_uuid)
        except Exception:
            pass
        result = self._terminal(task_id, "CANCELLED", "cancelled", "Task cancelled.")
        try:
            self.manipulation_service.stop("task orchestration cancelled")
            self.navigation_service.stop("task orchestration cancelled")
            self.gateway.request_mode(
                self.robot_id,
                __import__("mobimind.domain.control_modes", fromlist=["ControlMode"]).ControlMode.MANUAL,
            )
        except Exception:
            pass
        return result

    def pause(self, task_id: str) -> WorkflowState:
        with self._lock:
            state = dict(self._runs.get(task_id, self._base_state(task_id)))
        state["stage"] = "PAUSED"
        state["status"] = "PAUSED"
        state["message"] = "Task paused. No movement will resume until reauthorized."
        state["errorCode"] = "paused"
        with self._lock:
            self._runs[task_id] = state
        try:
            self.navigation_service.stop("task paused")
            self.manipulation_service.stop("task paused")
        except Exception:
            pass
        return state

    def recover(self, task_id: str, stage: str) -> WorkflowState:
        if stage not in self.ALLOWED_RECOVERY_STAGES:
            return self._terminal(task_id, "FAILED", "invalid_recovery", "Recovery stage is not registered.")
        with self._lock:
            state = dict(self._runs.get(task_id, self._base_state(task_id)))
            attempts = self._attempts.get(task_id, 0)
        if attempts >= self._max_retries:
            return self._terminal(
                task_id,
                "FAILED",
                stage,
                f"Recovery limit reached for {stage}.",
            )
        attempts += 1
        with self._lock:
            self._attempts[task_id] = attempts
            state["retries"] = attempts
            state["stage"] = "RECOVERING"
            state["status"] = "RUNNING"
            state["message"] = f"Retrying bounded recovery: {stage}."
            state["errorCode"] = stage
            self._runs[task_id] = state
        return state

    def tick(self, task_id: str) -> WorkflowState:
        started = time.perf_counter()
        with self._lock:
            state = dict(self._runs.get(task_id, self._base_state(task_id)))
        if state["status"] in {"SUCCEEDED", "FAILED", "CANCELLED", "PAUSED"}:
            return state

        robot_state = self.state_manager.query(self.robot_id)
        if robot_state.status != "connected" or robot_state.message is None:
            return self._terminal(
                task_id,
                "FAILED",
                "stale_state",
                "Autonomous execution blocked by stale robot state.",
            )
        control = self.gateway.get_status()
        if control.mode.value != "AUTONOMOUS":
            try:
                self.gateway.request_mode(
                    self.robot_id,
                    __import__("mobimind.domain.control_modes", fromlist=["ControlMode"]).ControlMode.AUTONOMOUS,
                    "mobimind-agentic",
                )
            except Exception:
                return self._terminal(
                    task_id,
                    "FAILED",
                    "manual_takeover",
                    "Manual control ownership prevented autonomous execution.",
                )

        energy = self.energy_manager.status()
        if energy["state"] in {"CHARGE_REQUIRED", "PAUSING_TASK", "NAVIGATING_TO_STATION",
                               "APPROACHING_DOCK", "VERIFYING_DOCK", "CHARGING",
                               "CHARGE_COMPLETE", "UNDOCKING", "RESUMING_TASK"}:
            state["stage"] = "CHARGING"
            state["status"] = "PAUSED"
            state["progress"] = min(65, int(state["progress"]))
            state["message"] = f"Battery workflow active: {energy['state']}."
            state["errorCode"] = None
            with self._lock:
                self._runs[task_id] = state
            return state
        if energy["state"] == "CHARGE_FAULT":
            return self._terminal(
                task_id,
                "FAILED",
                "charging_fault",
                "Charging workflow entered fault state.",
            )

        battery = robot_state.message.state.battery
        if battery.percent <= 10.0:
            state["stage"] = "CHARGING"
            state["status"] = "PAUSED"
            state["message"] = "Critical battery threshold reached."
            state["errorCode"] = "charging_required"
            with self._lock:
                self._runs[task_id] = state
            self.energy_manager.update()
            return state

        stage = str(state["stage"])
        if stage == "VALIDATING":
            state.update({
                "stage": "DETECTING",
                "status": "RUNNING",
                "progress": 10,
                "message": "Capturing and filtering camera detections.",
            })
        elif stage == "DETECTING":
            detection_status = self.detection_service.status()
            latest = detection_status["latest"]
            if not latest:
                return self.recover(task_id, "object_not_found")
            chosen = None
            for camera_id, result in latest.items():
                detections = result.get("detections", [])
                if detections:
                    chosen = detections[0]
                    chosen = dict(chosen)
                    chosen["cameraId"] = camera_id
                    break
            if chosen is None:
                return self.recover(task_id, "object_not_found")
            state.update({
                "stage": "LOCALIZING",
                "status": "RUNNING",
                "progress": 25,
                "message": f"Detected {chosen['objectClass']} with model prediction.",
            })
        elif stage == "LOCALIZING":
            tracks = self.tracking_service.status()["tracks"]
            valid_tracks = [
                track for track in tracks
                if track["lifecycle"] in {"OBSERVED", "TRACKED"}
                and isinstance(track.get("worldEstimate"), dict)
                and track["worldEstimate"].get("localizationValid")
            ]
            if not valid_tracks:
                return self.recover(task_id, "localization_uncertain")
            track = valid_tracks[0]
            estimate = track["worldEstimate"]
            position = estimate["position"]
            quality = float(estimate["localizationQuality"])
            if quality < 0.05:
                return self.recover(task_id, "localization_uncertain")
            state.update({
                "stage": "NAVIGATING",
                "status": "RUNNING",
                "progress": 40,
                "message": "Navigating to the validated localization estimate.",
            })
            try:
                self.navigation_service.start(
                    float(position["x"]) - 0.65,
                    float(position["z"]),
                )
            except Exception:
                return self.recover(task_id, "path_blocked")
        elif stage == "NAVIGATING":
            nav = self.navigation_service.status()
            if nav["status"] == "active":
                state["message"] = "Navigation active; avoiding obstacles."
            else:
                state.update({
                    "stage": "MANIPULATING",
                    "status": "RUNNING",
                    "progress": 60,
                    "message": "Navigation complete; preparing grasp.",
                })
                try:
                    result = self.manipulation_service.start(object_kind="ball")
                    state["message"] = f"Manipulation stage: {result['stage']}."
                except RuntimeError as error:
                    return self.recover(task_id, "ik_unreachable")
        elif stage == "MANIPULATING":
            result = self.manipulation_service.tick()
            stage_name = str(result["stage"])
            if stage_name in {"CANCELLED"}:
                return self._terminal(
                    task_id,
                    "FAILED",
                    "collision_risk",
                    str(result["reason"] or "Manipulation stopped."),
                )
            if stage_name == "COMPLETE":
                state.update({
                    "stage": "VERIFYING",
                    "status": "RUNNING",
                    "progress": 95,
                    "message": "Verifying object placement.",
                })
            else:
                state["message"] = f"Manipulation stage: {stage_name}."
        elif stage == "VERIFYING":
            manipulation = self.manipulation_service.status()
            if manipulation["placementVerified"]:
                state.update({
                    "stage": "SUCCEEDED",
                    "status": "SUCCEEDED",
                    "progress": 100,
                    "message": "Red ball placed and placement verified.",
                    "errorCode": None,
                })
            else:
                state["message"] = "Placement verification is pending."
        elif stage == "RECOVERING":
            if state["errorCode"] in {"object_not_found", "localization_uncertain"}:
                state.update({
                    "stage": "DETECTING",
                    "status": "RUNNING",
                    "progress": 15,
                    "message": "Reobserving with existing cameras.",
                })
            elif state["errorCode"] in {"path_blocked", "ik_unreachable"}:
                state.update({
                    "stage": "LOCALIZING",
                    "status": "RUNNING",
                    "progress": 25,
                    "message": "Trying a bounded alternative localization or grasp.",
                })
            else:
                return self._terminal(
                    task_id,
                    "FAILED",
                    str(state["errorCode"] or "recovery_failed"),
                    "Safe recovery stopped execution.",
                )

        state["elapsedMs"] = (time.perf_counter() - started) * 1000.0
        with self._lock:
            self._runs[task_id] = state
        return dict(state)

    def status(self, task_id: str) -> WorkflowState:
        with self._lock:
            existing = self._runs.get(task_id)
        if existing is None:
            state = self._terminal(
                task_id,
                "FAILED",
                "not_started",
                "Workflow not started.",
            )
        else:
            state = dict(existing)
        return state
