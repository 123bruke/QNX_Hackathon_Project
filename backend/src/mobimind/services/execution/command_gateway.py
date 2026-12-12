from __future__ import annotations

from collections import OrderedDict, deque
from dataclasses import dataclass
from datetime import datetime, timezone
from threading import RLock
from typing import Callable

from mobimind.domain.control_modes import ControlMode
from mobimind.schemas.command import (
    ArmJointCommand,
    CommandAcknowledgement,
    CommandDispatchResponse,
    CommandExecutionUpdate,
    CommandStatus,
    ControlStatus,
    DriveCommand,
    GripperCommand,
    RobotCommand,
    StopCommand,
)
from mobimind.services.execution.command_validator import (
    CommandValidationError,
    CommandValidator,
)
from mobimind.services.robot_state.state_manager import RobotStateManager


class CommandGatewayError(ValueError):
    def __init__(self, detail: str, status_code: int = 409) -> None:
        super().__init__(detail)
        self.status_code = status_code


@dataclass
class _CommandRecord:
    command: RobotCommand
    status: CommandStatus
    detail: str | None = None


class CommandGateway:
    MAX_PENDING_COMMANDS = 32
    MAX_RETAINED_ACKNOWLEDGEMENTS = 512

    def __init__(
        self,
        robot_id: str,
        robot_state_manager: RobotStateManager,
        utc_clock: Callable[[], datetime] = lambda: datetime.now(timezone.utc),
    ) -> None:
        self.robot_id = robot_id
        self.robot_state_manager = robot_state_manager
        self.validator = CommandValidator(robot_id)
        self._utc_clock = utc_clock
        self._lock = RLock()
        self._mode = ControlMode.MANUAL
        self._owner_id: str | None = None
        self._reason: str | None = None
        self._queue: deque[str] = deque()
        self._active_command_id: str | None = None
        self._records: OrderedDict[str, _CommandRecord] = OrderedDict()
        self._last_sequence_by_owner: dict[str, int] = {}

    def get_status(self) -> ControlStatus:
        with self._lock:
            state_fresh = self._state_is_fresh()
            if self._mode == ControlMode.AUTONOMOUS and not state_fresh:
                self._enter_fault("Robot state is stale or disconnected")
            return self._status(state_fresh)

    def request_mode(
        self,
        robot_id: str,
        mode: ControlMode,
        owner_id: str | None = None,
    ) -> ControlStatus:
        self._check_robot_id(robot_id)
        with self._lock:
            if mode == ControlMode.MANUAL:
                self._cancel_all("Manual control takeover")
                self._mode = ControlMode.MANUAL
                self._owner_id = None
                self._reason = None
                return self._status(self._state_is_fresh())

            if mode != ControlMode.AUTONOMOUS:
                raise CommandGatewayError("Mode must be MANUAL or AUTONOMOUS", 422)
            if not owner_id:
                raise CommandGatewayError("Owner ID is required for autonomous mode", 422)
            if self._mode != ControlMode.MANUAL:
                raise CommandGatewayError(
                    f"Cannot enter AUTONOMOUS from {self._mode.value}"
                )
            if not self._state_is_fresh():
                self._enter_fault("Robot state is stale or disconnected")
                raise CommandGatewayError(
                    "Autonomous control requires a fresh robot state"
                )

            self._mode = ControlMode.AUTONOMOUS
            self._owner_id = owner_id
            self._reason = None
            return self._status(True)

    def submit(self, robot_id: str, command: RobotCommand) -> CommandAcknowledgement:
        self._check_robot_id(robot_id)
        try:
            self.validator.validate(command, self._utc_clock())
        except CommandValidationError as error:
            raise CommandGatewayError(str(error), 409) from error

        with self._lock:
            if command.command_id in self._records:
                raise CommandGatewayError("Duplicate command ID")
            self._check_sequence(command)

            if isinstance(command, StopCommand):
                self._cancel_all("Preempted by stop command")
                self._mode = ControlMode.STOPPED
                self._owner_id = None
                self._reason = command.reason
                self._remember(command, CommandStatus.QUEUED)
                self._queue.append(command.command_id)
                self._advance_sequence(command)
                return self._acknowledgement(self._records[command.command_id])

            self._require_autonomous_owner(command.owner_id)
            if len(self._queue) >= self.MAX_PENDING_COMMANDS:
                raise CommandGatewayError("Autonomous command queue is full", 429)
            state = self.robot_state_manager.query(self.robot_id)
            if state.status != "connected" or state.message is None:
                self._enter_fault("Robot state is stale or disconnected")
                raise CommandGatewayError(
                    "Autonomous command rejected because robot state is not fresh"
                )
            if state.message.state.battery.depleted and isinstance(
                command, (DriveCommand, ArmJointCommand, GripperCommand)
            ):
                raise CommandGatewayError(
                    "Movement and manipulation are disabled while the battery is depleted"
                )

            self._remember(command, CommandStatus.QUEUED)
            self._queue.append(command.command_id)
            self._advance_sequence(command)
            return self._acknowledgement(self._records[command.command_id])

    def dispatch_next(
        self,
        robot_id: str,
        owner_id: str | None,
    ) -> CommandDispatchResponse:
        self._check_robot_id(robot_id)
        with self._lock:
            state_fresh = self._state_is_fresh()
            if self._mode == ControlMode.AUTONOMOUS and not state_fresh:
                self._enter_fault("Robot state is stale or disconnected")
            if self._mode == ControlMode.AUTONOMOUS:
                self._require_autonomous_owner(owner_id)

            active = self._records.get(self._active_command_id or "")
            if active is not None:
                if active.command.expires_at <= self._utc_clock():
                    self._set_record_status(
                        active, CommandStatus.EXPIRED, "Command expired before completion"
                    )
                    self._active_command_id = None
                else:
                    return self._dispatch_response(active)

            while self._queue:
                command_id = self._queue.popleft()
                record = self._records[command_id]
                if record.command.expires_at <= self._utc_clock():
                    self._set_record_status(
                        record, CommandStatus.EXPIRED, "Command expired before dispatch"
                    )
                    continue
                if isinstance(record.command, StopCommand):
                    if self._mode != ControlMode.STOPPED:
                        self._set_record_status(
                            record, CommandStatus.CANCELLED, "Stop command was superseded"
                        )
                        continue
                elif (
                    self._mode != ControlMode.AUTONOMOUS
                    or record.command.owner_id != self._owner_id
                ):
                    self._set_record_status(
                        record, CommandStatus.CANCELLED, "Control ownership changed"
                    )
                    continue

                self._active_command_id = command_id
                self._set_record_status(record, CommandStatus.DISPATCHED)
                return self._dispatch_response(record)

            return CommandDispatchResponse(
                mode=self._mode,
                command=None,
                acknowledgement=None,
            )

    def acknowledge(
        self,
        robot_id: str,
        command_id: str,
        update: CommandExecutionUpdate,
    ) -> CommandAcknowledgement:
        self._check_robot_id(robot_id)
        with self._lock:
            record = self._records.get(command_id)
            if record is None:
                raise CommandGatewayError("Unknown command ID", 404)
            if record.command.owner_id != update.owner_id:
                raise CommandGatewayError("Command owner is not authorized", 403)
            if record.status in {
                CommandStatus.COMPLETED,
                CommandStatus.REJECTED,
                CommandStatus.CANCELLED,
                CommandStatus.EXPIRED,
            }:
                return self._acknowledgement(record)
            if command_id != self._active_command_id:
                raise CommandGatewayError("Command is not the active command")

            self._set_record_status(record, update.status, update.detail)
            if update.status != CommandStatus.EXECUTING:
                self._active_command_id = None
            if update.status == CommandStatus.REJECTED:
                self._enter_fault(update.detail or "Command execution failed")
            return self._acknowledgement(record)

    def _check_robot_id(self, robot_id: str) -> None:
        if robot_id != self.robot_id:
            raise CommandGatewayError("Unknown robot ID", 404)

    def _state_is_fresh(self) -> bool:
        return self.robot_state_manager.query(self.robot_id).status == "connected"

    def _require_autonomous_owner(self, owner_id: str | None) -> None:
        state_fresh = self._state_is_fresh()
        if self._mode == ControlMode.AUTONOMOUS and not state_fresh:
            self._enter_fault("Robot state is stale or disconnected")
            raise CommandGatewayError("Autonomous control requires fresh robot state")
        if self._mode != ControlMode.AUTONOMOUS:
            raise CommandGatewayError("Robot is not in AUTONOMOUS mode")
        if owner_id != self._owner_id:
            raise CommandGatewayError("Command owner is not authorized", 403)

    def _check_sequence(self, command: RobotCommand) -> None:
        previous = self._last_sequence_by_owner.get(command.owner_id, 0)
        if command.sequence_number <= previous:
            raise CommandGatewayError(
                "Command sequence number must increase for its owner"
            )

    def _advance_sequence(self, command: RobotCommand) -> None:
        self._last_sequence_by_owner[command.owner_id] = command.sequence_number

    def _cancel_all(self, detail: str) -> None:
        for command_id in list(self._queue):
            record = self._records.get(command_id)
            if record is not None:
                self._set_record_status(record, CommandStatus.CANCELLED, detail)
        self._queue.clear()
        if self._active_command_id is not None:
            active = self._records.get(self._active_command_id)
            if active is not None:
                self._set_record_status(active, CommandStatus.CANCELLED, detail)
            self._active_command_id = None

    def _enter_fault(self, detail: str) -> None:
        self._cancel_all(detail)
        self._mode = ControlMode.FAULT
        self._owner_id = None
        self._reason = detail

    def _status(self, state_fresh: bool) -> ControlStatus:
        return ControlStatus(
            robot_id=self.robot_id,
            mode=self._mode,
            owner_id=self._owner_id,
            state_fresh=state_fresh,
            reason=self._reason,
            active_command_id=self._active_command_id,
        )

    def _remember(self, command: RobotCommand, status: CommandStatus) -> None:
        self._records[command.command_id] = _CommandRecord(command, status)
        self._records.move_to_end(command.command_id)
        while len(self._records) > self.MAX_RETAINED_ACKNOWLEDGEMENTS:
            command_id, record = next(iter(self._records.items()))
            if (
                command_id == self._active_command_id
                or command_id in self._queue
            ):
                self._records.move_to_end(command_id)
                continue
            del self._records[command_id]

    def _set_record_status(
        self,
        record: _CommandRecord,
        status: CommandStatus,
        detail: str | None = None,
    ) -> None:
        record.status = status
        record.detail = detail

    def _acknowledgement(self, record: _CommandRecord) -> CommandAcknowledgement:
        return CommandAcknowledgement(
            command_id=record.command.command_id,
            robot_id=record.command.robot_id,
            sequence_number=record.command.sequence_number,
            status=record.status,
            timestamp=self._utc_clock(),
            detail=record.detail,
        )

    def _dispatch_response(self, record: _CommandRecord) -> CommandDispatchResponse:
        return CommandDispatchResponse(
            mode=self._mode,
            command=record.command,
            acknowledgement=self._acknowledgement(record),
        )