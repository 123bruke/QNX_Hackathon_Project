from __future__ import annotations

from collections import deque
from datetime import datetime, timezone
from threading import Lock
from time import monotonic

from mobimind.schemas.remote_control import RemoteControlCommand


class RemoteControlRelay:
    def __init__(self, max_events: int = 256, controller_timeout_seconds: float = 1.5) -> None:
        self._events: deque[dict[str, object]] = deque(maxlen=max(1, max_events))
        self._controller_timeout_seconds = controller_timeout_seconds
        self._last_heartbeat: float | None = None
        self._sequence = 0
        self._lock = Lock()

    def publish(self, command: RemoteControlCommand) -> dict[str, object]:
        with self._lock:
            self._sequence += 1
            event: dict[str, object] = {
                "sequence": self._sequence,
                "timestamp": datetime.now(timezone.utc).isoformat(),
                **command.model_dump(exclude_none=True),
            }
            self._events.append(event)
            if command.kind == "heartbeat":
                self._last_heartbeat = monotonic()
            return event

    def read_after(self, sequence: int) -> dict[str, object]:
        with self._lock:
            now = monotonic()
            connected = (
                self._last_heartbeat is not None
                and now - self._last_heartbeat <= self._controller_timeout_seconds
            )
            if sequence < 0:
                return {
                    "events": [],
                    "latestSequence": self._sequence,
                    "controllerConnected": connected,
                }
            next_event = (
                next(
                    (
                        event for event in self._events
                        if int(event["sequence"]) > sequence
                    ),
                    None,
                )
                if connected
                else None
            )
            return {
                "events": [next_event] if next_event is not None else [],
                "latestSequence": (
                    int(next_event["sequence"])
                    if next_event is not None
                    else self._sequence
                ),
                "controllerConnected": connected,
            }
