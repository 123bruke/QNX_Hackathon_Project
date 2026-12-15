from __future__ import annotations

import heapq
import math
import os
import time
import uuid
from datetime import datetime, timedelta, timezone
from threading import RLock
from typing import Callable

from mobimind.schemas.command import (
    DriveCommand,
    SteeringCommand,
    StopCommand,
)
from mobimind.services.execution.command_gateway import CommandGateway
from mobimind.services.robot_state.state_manager import RobotStateManager


FREE = "FREE"
OCCUPIED = "OCCUPIED"
UNKNOWN = "UNKNOWN"


class AckermannNavigationService:
    WHEELBASE_M = 0.75
    MAX_STEER_RAD = 0.44
    MAX_SPEED_MPS = 2.4
    FOOTPRINT_RADIUS_M = 0.48
    RESOLUTION_M = 0.25
    HALF_WIDTH_M = 9.0
    HALF_DEPTH_M = 7.0
    WALL_THICKNESS_M = 0.24

    def __init__(
        self,
        robot_id: str,
        gateway: CommandGateway,
        state_manager: RobotStateManager,
        tracking_service=None,
        owner_id: str = "mobimind-navigation",
        utc_clock: Callable[[], datetime] = lambda: datetime.now(timezone.utc),
    ) -> None:
        self.robot_id = robot_id
        self.gateway = gateway
        self.state_manager = state_manager
        self.tracking_service = tracking_service
        self.owner_id = owner_id
        self.utc_clock = utc_clock
        self._lock = RLock()
        self._active = False
        self._target: dict[str, float] | None = None
        self._route: list[dict[str, float]] = []
        self._selected_trajectory: list[dict[str, float]] = []
        self._dynamic_obstacles: list[dict[str, float]] = []
        self._reason: str | None = None
        self._last_replan = 0.0
        self._sequence = 0
        self._dropped_commands = 0
        self._replans = 0
        self._planning_ms = 0.0
        self._grid_cache: tuple[tuple[int, int], dict[tuple[int, int], str]] | None = None

    def start(self, x: float, z: float) -> dict[str, object]:
        if not math.isfinite(x) or not math.isfinite(z):
            raise ValueError("navigation target must contain finite coordinates")
        if abs(x) > 8.28 or abs(z) > 6.28:
            raise ValueError("navigation target is outside the facility collision boundary")
        state = self.state_manager.query(self.robot_id)
        if state.status != "connected" or state.message is None:
            raise RuntimeError("navigation requires fresh robot and world state")
        control = self.gateway.get_status()
        if control.mode.value == "MANUAL":
            status = self.gateway.request_mode(
                self.robot_id,
                __import__("mobimind.domain.control_modes", fromlist=["ControlMode"]).ControlMode.AUTONOMOUS,
                self.owner_id,
            )
            if status.owner_id != self.owner_id:
                raise RuntimeError("navigation could not acquire autonomous ownership")
        elif control.mode.value == "AUTONOMOUS" and control.owner_id:
            self.owner_id = control.owner_id
        with self._lock:
            self._active = True
            self._target = {"x": float(x), "z": float(z)}
            self._reason = None
        self.replan()
        return self.status()

    def stop(self, reason: str = "navigation stopped") -> dict[str, object]:
        with self._lock:
            self._active = False
            self._selected_trajectory = []
            self._reason = reason
        now = self._utc()
        self.gateway.request_mode(
            self.robot_id,
            __import__("mobimind.domain.control_modes", fromlist=["ControlMode"]).ControlMode.MANUAL,
        )
        return self.status()

    def _utc(self) -> datetime:
        value = self.utc_clock()
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)

    def _world_to_grid(self, x: float, z: float) -> tuple[int, int]:
        gx = round((x + self.HALF_WIDTH_M) / self.RESOLUTION_M)
        gz = round((z + self.HALF_DEPTH_M) / self.RESOLUTION_M)
        return gx, gz

    def _grid_to_world(self, gx: int, gz: int) -> dict[str, float]:
        return {
            "x": gx * self.RESOLUTION_M - self.HALF_WIDTH_M,
            "z": gz * self.RESOLUTION_M - self.HALF_DEPTH_M,
        }

    def _build_grid(self) -> dict[tuple[int, int], str]:
        max_x = int((2 * self.HALF_WIDTH_M) / self.RESOLUTION_M)
        max_z = int((2 * self.HALF_DEPTH_M) / self.RESOLUTION_M)
        grid: dict[tuple[int, int], str] = {}
        state = self.state_manager.query(self.robot_id)
        obstacles: list[dict[str, object]] = []
        if state.status == "connected" and state.message is not None:
            obstacles.extend(
                {
                    "minX": float(item.min_x),
                    "maxX": float(item.max_x),
                    "minZ": float(item.min_z),
                    "maxZ": float(item.max_z),
                }
                for item in state.message.state.world.obstacles
            )
        for obstacle in obstacles:
            gx1 = max(0, int((float(obstacle["minX"]) + self.HALF_WIDTH_M) / self.RESOLUTION_M) - 1)
            gx2 = min(max_x, int((float(obstacle["maxX"]) + self.HALF_WIDTH_M) / self.RESOLUTION_M) + 2)
            gz1 = max(0, int((float(obstacle["minZ"]) + self.HALF_DEPTH_M) / self.RESOLUTION_M) - 1)
            gz2 = min(max_z, int((float(obstacle["maxZ"]) + self.HALF_DEPTH_M) / self.RESOLUTION_M) + 2)
            for gx in range(gx1, gx2 + 1):
                for gz in range(gz1, gz2 + 1):
                    grid[(gx, gz)] = OCCUPIED
        for gx in range(max_x + 1):
            for gz in range(max_z + 1):
                grid.setdefault((gx, gz), FREE)

        dynamic: list[dict[str, float]] = []
        if self.tracking_service is not None:
            status = self.tracking_service.status()
            for track in status["tracks"]:
                if track["lifecycle"] not in {"OBSERVED", "TRACKED"}:
                    continue
                estimate = track.get("worldEstimate")
                if not isinstance(estimate, dict) or not estimate.get("localizationValid"):
                    continue
                position = estimate.get("position")
                if not isinstance(position, dict):
                    continue
                dynamic.append({
                    "x": float(position["x"]),
                    "z": float(position["z"]),
                    "radius": 0.35,
                })
        self._dynamic_obstacles = dynamic
        for item in dynamic:
            gx, gz = self._world_to_grid(item["x"], item["z"])
            radius_cells = max(1, int((item["radius"] + self.FOOTPRINT_RADIUS_M) / self.RESOLUTION_M))
            for dx in range(-radius_cells, radius_cells + 1):
                for dz in range(-radius_cells, radius_cells + 1):
                    if dx * dx + dz * dz <= radius_cells * radius_cells:
                        grid[(gx + dx, gz + dz)] = OCCUPIED
        self._grid_cache = ((max_x, max_z), grid)
        return grid

    def _a_star(
        self,
        start: dict[str, float],
        goal: dict[str, float],
        grid: dict[tuple[int, int], str],
    ) -> list[dict[str, float]] | None:
        start_cell = self._world_to_grid(start["x"], start["z"])
        goal_cell = self._world_to_grid(goal["x"], goal["z"])
        if grid.get(start_cell) == OCCUPIED or grid.get(goal_cell) == OCCUPIED:
            return None
        open_heap: list[tuple[float, int, tuple[int, int]]] = []
        heapq.heappush(open_heap, (0.0, 0, start_cell))
        came_from: dict[tuple[int, int], tuple[int, int] | None] = {start_cell: None}
        cost: dict[tuple[int, int], float] = {start_cell: 0.0}
        while open_heap:
            _, _, current = heapq.heappop(open_heap)
            if current == goal_cell:
                break
            cx, cz = current
            for dx, dz, step_cost in (
                (-1, 0, 1.0), (1, 0, 1.0), (0, -1, 1.0), (0, 1, 1.0),
                (-1, -1, 1.414), (1, -1, 1.414), (-1, 1, 1.414), (1, 1, 1.414),
            ):
                neighbor = (cx + dx, cz + dz)
                if neighbor not in grid or grid[neighbor] != FREE:
                    continue
                new_cost = cost[current] + step_cost
                if new_cost < cost.get(neighbor, float("inf")):
                    cost[neighbor] = new_cost
                    heuristic = math.hypot(neighbor[0] - goal_cell[0], neighbor[1] - goal_cell[1])
                    came_from[neighbor] = current
                    heapq.heappush(open_heap, (new_cost + heuristic, len(came_from), neighbor))
        if goal_cell not in came_from:
            return None
        cells: list[tuple[int, int]] = []
        current: tuple[int, int] | None = goal_cell
        while current is not None:
            cells.append(current)
            current = came_from[current]
        cells.reverse()
        return [self._grid_to_world(gx, gz) for gx, gz in cells]

    def replan(self) -> dict[str, object]:
        started = time.perf_counter()
        state = self.state_manager.query(self.robot_id)
        if state.status != "connected" or state.message is None:
            self.stop("navigation stopped because robot state became stale")
            return self.status()
        pose = state.message.state.pose
        start = {"x": float(pose.x), "z": float(pose.z)}
        with self._lock:
            target = dict(self._target) if self._target is not None else None
        if target is None:
            return self.status()
        grid = self._build_grid()
        route = self._a_star(start, target, grid)
        elapsed = (time.perf_counter() - started) * 1000.0
        with self._lock:
            self._planning_ms = elapsed
            self._replans += 1
            if route is None:
                self._route = []
                self._active = False
                self._reason = "goal unreachable or blocked"
                self.gateway.request_mode(
                    self.robot_id,
                    __import__("mobimind.domain.control_modes", fromlist=["ControlMode"]).ControlMode.MANUAL,
                )
            else:
                self._route = route
                self._selected_trajectory = self._sample_ackermann_trajectory(start, target, grid)
                if not self._selected_trajectory:
                    self._active = False
                    self._reason = "no collision-free Ackermann trajectory"
        return self.status()

    def _sample_ackermann_trajectory(
        self,
        start: dict[str, float],
        goal: dict[str, float],
        grid: dict[tuple[int, int], str],
    ) -> list[dict[str, float]]:
        state = self.state_manager.query(self.robot_id)
        heading = 0.0
        if state.status == "connected" and state.message is not None:
            heading = float(state.message.state.pose.heading_rad)
        candidates: list[tuple[float, list[dict[str, float]]]] = []
        speeds = (0.45, 0.9, 1.35)
        steers = (-0.44, -0.22, 0.0, 0.22, 0.44)
        for speed in speeds:
            for steer in steers:
                x, z, h = start["x"], start["z"], heading
                trajectory: list[dict[str, float]] = [{"x": x, "z": z, "heading": h}]
                collision = False
                for _ in range(8):
                    angular = speed / self.WHEELBASE_M * math.tan(steer)
                    h_mid = h + angular * 0.125
                    x += math.sin(h_mid) * speed * 0.125
                    z += math.cos(h_mid) * speed * 0.125
                    h += angular * 0.125
                    gx, gz = self._world_to_grid(x, z)
                    if grid.get((gx, gz), UNKNOWN) != FREE:
                        collision = True
                        break
                    trajectory.append({"x": x, "z": z, "heading": h})
                if collision:
                    continue
                distance = math.hypot(goal["x"] - x, goal["z"] - z)
                smoothness = abs(steer) * 0.15
                clearance = self._trajectory_clearance(trajectory, grid)
                score = distance - speed * 0.08 - clearance * 0.2 + smoothness
                candidates.append((score, trajectory))
        if not candidates:
            return []
        candidates.sort(key=lambda item: item[0])
        return candidates[0][1]

    def _trajectory_clearance(
        self,
        trajectory: list[dict[str, float]],
        grid: dict[tuple[int, int], str],
    ) -> float:
        clearance = 0.0
        for point in trajectory:
            gx, gz = self._world_to_grid(point["x"], point["z"])
            local = 0
            for radius in range(1, 5):
                occupied = False
                for dx in range(-radius, radius + 1):
                    for dz in range(-radius, radius + 1):
                        if grid.get((gx + dx, gz + dz), UNKNOWN) == OCCUPIED:
                            occupied = True
                if occupied:
                    break
                local = radius
            clearance += local
        return clearance

    def tick(self) -> dict[str, object]:
        with self._lock:
            active = self._active
            target = dict(self._target) if self._target is not None else None
            route = list(self._route)
        if not active or target is None:
            return self.status()
        control = self.gateway.get_status()
        if control.mode != __import__("mobimind.domain.control_modes", fromlist=["ControlMode"]).ControlMode.AUTONOMOUS:
            with self._lock:
                self._active = False
                self._reason = "manual control or stop took ownership"
            return self.status()
        state = self.state_manager.query(self.robot_id)
        if state.status != "connected" or state.message is None:
            return self.stop("navigation stopped because robot state became stale")
        pose = state.message.state.pose
        if route:
            waypoint = min(
                route,
                key=lambda item: math.hypot(item["x"] - pose.x, item["z"] - pose.z),
            )
            distance = math.hypot(target["x"] - pose.x, target["z"] - pose.z)
            if distance <= 0.45:
                self.gateway.request_mode(
                    self.robot_id,
                    __import__("mobimind.domain.control_modes", fromlist=["ControlMode"]).ControlMode.MANUAL,
                )
                with self._lock:
                    self._active = False
                    self._reason = "goal reached"
                return self.status()
            dx = waypoint["x"] - pose.x
            dz = waypoint["z"] - pose.z
            desired_heading = math.atan2(dx, dz)
            heading_error = (desired_heading - pose.heading_rad + math.pi) % (2 * math.pi) - math.pi
            steer = max(-0.44, min(0.44, heading_error * 1.5))
            drive = 1
            if abs(heading_error) > 2.2:
                steer = max(-0.44, min(0.44, heading_error * 1.5))
                drive = -1
        else:
            return self.replan()
        now = time.monotonic()
        if now - self._last_replan > 0.5:
            self._last_replan = now
            grid = self._build_grid()
            gx, gz = self._world_to_grid(pose.x, pose.z)
            if grid.get((gx, gz), UNKNOWN) != FREE:
                return self.stop("navigation stopped due to collision risk")
        try:
            self._sequence += 1
            now_utc = self._utc()
            steering = SteeringCommand(
                kind="steer",
                commandId=f"nav-{uuid.uuid4()}",
                robotId=self.robot_id,
                taskId="autonomous-navigation",
                ownerId=self.owner_id,
                sequenceNumber=self._sequence * 2 - 1,
                timestamp=now_utc,
                expiresAt=now_utc + timedelta(seconds=2),
                steeringAngleRad=steer,
                durationMs=250,
            )
            self.gateway.submit(self.robot_id, steering)
            drive_command = DriveCommand(
                kind="drive",
                commandId=f"nav-{uuid.uuid4()}",
                robotId=self.robot_id,
                taskId="autonomous-navigation",
                ownerId=self.owner_id,
                sequenceNumber=self._sequence * 2,
                timestamp=now_utc,
                expiresAt=now_utc + timedelta(seconds=2),
                driveInput=drive,
                durationMs=250,
            )
            self.gateway.submit(self.robot_id, drive_command)
        except Exception:
            self._dropped_commands += 1
            self.stop("navigation command rejected")
        return self.status()

    def status(self) -> dict[str, object]:
        with self._lock:
            state = self.state_manager.query(self.robot_id)
            stale = state.status != "connected"
            return {
                "status": "active" if self._active else "inactive",
                "active": self._active,
                "robotId": self.robot_id,
                "target": dict(self._target) if self._target is not None else None,
                "route": list(self._route),
                "selectedTrajectory": list(self._selected_trajectory),
                "detectedObstacles": list(self._dynamic_obstacles),
                "gridResolutionM": self.RESOLUTION_M,
                "planningMs": round(self._planning_ms, 3),
                "replans": self._replans,
                "droppedCommands": self._dropped_commands,
                "stale": stale,
                "reason": self._reason,
                "vehicle": {
                    "wheelbaseM": self.WHEELBASE_M,
                    "trackHalfWidthM": 0.375,
                    "maxSteerRad": self.MAX_STEER_RAD,
                    "maxSpeedMps": self.MAX_SPEED_MPS,
                    "footprintRadiusM": self.FOOTPRINT_RADIUS_M,
                },
            }
