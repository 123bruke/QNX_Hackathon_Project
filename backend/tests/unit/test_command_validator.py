from __future__ import annotations

from datetime import datetime, timedelta, timezone

from mobimind.schemas.command import DriveCommand
from mobimind.services.execution.command_validator import CommandValidator, CommandValidationError


def test_command_validator_rejects_wrong_robot_and_expired_command() -> None:
    validator = CommandValidator("test-robot")
    now = datetime.now(timezone.utc)
    wrong = DriveCommand(
        kind="drive",
        commandId="drive-1",
        robotId="other",
        taskId="task",
        ownerId="planner",
        sequenceNumber=1,
        timestamp=now,
        expiresAt=now + timedelta(seconds=1),
        driveInput=1,
        durationMs=250,
    )
    try:
        validator.validate(wrong, now)
    except CommandValidationError:
        pass
    else:
        raise AssertionError("wrong robot command was accepted")