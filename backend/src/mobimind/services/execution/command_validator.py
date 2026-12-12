from datetime import datetime, timedelta, timezone

from mobimind.schemas.command import CommandBase


class CommandValidationError(ValueError):
    pass


class CommandValidator:
    def __init__(
        self,
        robot_id: str,
        maximum_age_seconds: float = 10.0,
        future_tolerance_seconds: float = 5.0,
    ) -> None:
        self.robot_id = robot_id
        self.maximum_age_seconds = maximum_age_seconds
        self.future_tolerance_seconds = future_tolerance_seconds

    def validate(self, command: CommandBase, now: datetime | None = None) -> None:
        current_time = now or datetime.now(timezone.utc)
        if current_time.tzinfo is None or current_time.utcoffset() is None:
            raise RuntimeError("command validator clock must be timezone-aware")
        if command.robot_id != self.robot_id:
            raise CommandValidationError("command robot ID does not match this robot")
        if command.timestamp < current_time - timedelta(
            seconds=self.maximum_age_seconds
        ):
            raise CommandValidationError("command timestamp is too old")
        if command.timestamp > current_time + timedelta(
            seconds=self.future_tolerance_seconds
        ):
            raise CommandValidationError("command timestamp is too far in the future")
        if command.expires_at <= current_time:
            raise CommandValidationError("command has expired")