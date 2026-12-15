from __future__ import annotations

import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from threading import Lock
from typing import Callable

from mobimind.schemas.robot import (
    DEFAULT_ROBOT_ID,
    StateQueryResponse,
    StateUpdateAck,
    StateUpdateMessage,
)


class RobotStateRejected(ValueError):
    pass


@dataclass(frozen=True)
class _StoredState:
    message: StateUpdateMessage
    received_at: datetime
    received_monotonic: float


class RobotStateManager:
    def __init__(
        self,
        robot_id: str = DEFAULT_ROBOT_ID,
        stale_after_seconds: float = 2.0,
        maximum_message_age_seconds: float = 10.0,
        future_tolerance_seconds: float = 5.0,
        monotonic_clock: Callable[[], float] = time.monotonic,
        utc_clock: Callable[[], datetime] = lambda: datetime.now(timezone.utc),
    ) -> None:
        if not robot_id.strip():
            raise ValueError("robot_id must not be empty")
        if stale_after_seconds <= 0:
            raise ValueError("stale_after_seconds must be positive")
        self.robot_id = robot_id
        self.stale_after_seconds = stale_after_seconds
        self.maximum_message_age_seconds = maximum_message_age_seconds
        self.future_tolerance_seconds = future_tolerance_seconds
        self._monotonic_clock = monotonic_clock
        self._utc_clock = utc_clock
        self.tracking_provider = None
        self._stored: _StoredState | None = None
        self._lock = Lock()

    def accept(self, message: StateUpdateMessage) -> StateUpdateAck:
        if message.robot_id != self.robot_id:
            raise RobotStateRejected(
                f"robot ID {message.robot_id!r} does not match configured robot {self.robot_id!r}"
            )

        received_at = self._utc_clock()
        if received_at.tzinfo is None or received_at.utcoffset() is None:
            raise RuntimeError("UTC clock must return a timezone-aware datetime")
        if message.timestamp < received_at - timedelta(
            seconds=self.maximum_message_age_seconds
        ):
            raise RobotStateRejected("state update timestamp is too old")
        if message.timestamp > received_at + timedelta(
            seconds=self.future_tolerance_seconds
        ):
            raise RobotStateRejected("state update timestamp is too far in the future")

        with self._lock:
            now_monotonic = self._monotonic_clock()
            stored = self._stored
            if stored is not None:
                same_session = (
                    message.source_session_id == stored.message.source_session_id
                )
                previous_is_stale = (
                    now_monotonic - stored.received_monotonic
                    > self.stale_after_seconds
                )
                if (
                    same_session
                    and message.sequence_number <= stored.message.sequence_number
                ):
                    raise RobotStateRejected(
                        "sequence number must be greater than the last accepted update"
                    )
                if not same_session and not previous_is_stale:
                    raise RobotStateRejected(
                        "a new source session cannot replace a fresh state publisher"
                    )

            self._stored = _StoredState(
                message=message.model_copy(deep=True),
                received_at=received_at,
                received_monotonic=now_monotonic,
            )
        return StateUpdateAck(
            accepted=True,
            robot_id=self.robot_id,
            sequence_number=message.sequence_number,
            received_at=received_at,
        )

    def query(self, robot_id: str) -> StateQueryResponse:
        if robot_id != self.robot_id:
            raise RobotStateRejected(
                f"robot ID {robot_id!r} does not match configured robot {self.robot_id!r}"
            )

        with self._lock:
            stored = self._stored
        if stored is None:
            return StateQueryResponse(
                robot_id=self.robot_id,
                status="disconnected",
                age_ms=None,
                last_received_at=None,
                last_sequence_number=None,
                message=None,
            )

        age_seconds = max(
            0.0, self._monotonic_clock() - stored.received_monotonic
        )
        is_fresh = age_seconds <= self.stale_after_seconds
        message = stored.message.model_copy(deep=True) if is_fresh else None
        if message is not None and self.tracking_provider is not None:
            ground_truth = [
                world_object.model_dump(by_alias=False)
                for world_object in message.state.world.objects
            ]
            self.tracking_provider.update_ground_truth(ground_truth)
            tracked_status = self.tracking_provider.status()
            tracked_objects = []
            for track in tracked_status["tracks"]:
                estimate = track.get("worldEstimate")
                position = None
                source = None
                quality = None
                if isinstance(estimate, dict) and estimate.get("localizationValid"):
                    position = estimate.get("position")
                    source = estimate.get("localizationSource")
                    quality = estimate.get("localizationQuality")
                tracked_objects.append({
                    "trackId": track["trackId"],
                    "objectClass": track["objectClass"],
                    "cameraId": track["cameraId"],
                    "lifecycle": track["lifecycle"],
                    "confidence": track["confidence"],
                    "estimate": position,
                    "localizationSource": source,
                    "localizationQuality": quality,
                })
            message = message.model_copy(
                update={
                    "state": message.state.model_copy(
                        update={
                            "world": message.state.world.model_copy(
                                update={"tracked_objects": tracked_objects}
                            )
                        }
                    )
                }
            )
        return StateQueryResponse(
            robot_id=self.robot_id,
            status="connected" if is_fresh else "stale",
            age_ms=round(age_seconds * 1000),
            last_received_at=stored.received_at,
            last_sequence_number=stored.message.sequence_number,
            message=message,
        )