from __future__ import annotations

from collections import deque
from datetime import datetime, timedelta, timezone
from threading import Lock
from typing import Deque


ALLOWED_CAMERA_IDS = {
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
}


def parse_iso_timestamp(value: str) -> datetime:
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def jpeg_dimensions(payload: bytes) -> tuple[int, int] | None:
    if len(payload) < 4 or payload[:2] != b"\xff\xd8":
        return None
    sof_markers = {
        0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7,
        0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF,
    }
    offset = 2
    while offset + 10 <= len(payload):
        if payload[offset] == 0xFF:
            marker = payload[offset + 1]
            if marker in sof_markers:
                length_offset = offset + 2
                segment_length = int.from_bytes(
                    payload[length_offset:length_offset + 2],
                    "big",
                )
                if segment_length >= 7 and length_offset + 7 <= len(payload):
                    height = int.from_bytes(
                        payload[length_offset + 3:length_offset + 5],
                        "big",
                    )
                    width = int.from_bytes(
                        payload[length_offset + 5:length_offset + 7],
                        "big",
                    )
                    return width, height
                return None
        offset += 1
    return None


def png_dimensions(payload: bytes) -> tuple[int, int] | None:
    if len(payload) < 24 or payload[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    if payload[12:16] != b"IHDR":
        return None
    width = int.from_bytes(payload[16:20], "big")
    height = int.from_bytes(payload[20:24], "big")
    return width, height


class CameraFrameReceiver:
    def __init__(
        self,
        robot_id: str,
        max_frames: int = 6,
        stale_after_seconds: float = 10.0,
        utc_clock=None,
        detection_service=None,
    ) -> None:
        self.robot_id = robot_id
        self.max_frames = max(1, max_frames)
        self.stale_after_seconds = stale_after_seconds
        self.utc_clock = utc_clock or (lambda: datetime.now(timezone.utc))
        self.detection_service = detection_service
        self._frames: Deque[dict[str, object]] = deque(maxlen=self.max_frames)
        self._last_timestamp: dict[str, datetime] = {}
        self._latest_images: dict[str, tuple[datetime, bytes, str]] = {}
        self._lock = Lock()

    def receive(self, metadata: dict[str, object], payload: bytes, content_type: str) -> dict[str, object]:
        if metadata.get("robotId") != self.robot_id:
            raise ValueError("camera frame robot identity does not match")
        if metadata.get("schemaVersion") != "1.0":
            raise ValueError("unsupported camera frame schema")
        camera_id = metadata.get("cameraId")
        if not isinstance(camera_id, str) or camera_id not in ALLOWED_CAMERA_IDS:
            raise ValueError("unknown camera identity")
        frame_id = metadata.get("frameId")
        if not isinstance(frame_id, str) or not frame_id.strip():
            raise ValueError("frameId is required")
        if content_type not in {"image/jpeg", "image/png"}:
            raise ValueError("unsupported image type")
        if len(payload) < 1 or len(payload) > 1_000_000:
            raise ValueError("image size is outside the bounded transport limit")

        width = metadata.get("width")
        height = metadata.get("height")
        if not isinstance(width, int) or isinstance(width, bool) or not 16 <= width <= 4096:
            raise ValueError("invalid image width")
        if not isinstance(height, int) or isinstance(height, bool) or not 16 <= height <= 4096:
            raise ValueError("invalid image height")
        image_format = metadata.get("imageFormat")
        if image_format != content_type:
            raise ValueError("image format and content type disagree")
        if metadata.get("frameSource") != "three-webgl-existing-camera":
            raise ValueError("invalid rendered camera frame source")
        if metadata.get("simGroundTruth") != "excluded":
            raise ValueError("sim ground truth must remain excluded from camera frames")
        decoded_dimensions = (
            jpeg_dimensions(payload)
            if content_type == "image/jpeg"
            else png_dimensions(payload)
        )
        if decoded_dimensions is None:
            raise ValueError("payload is not a valid supported image")
        if decoded_dimensions != (width, height):
            raise ValueError("metadata dimensions disagree with image dimensions")

        timestamp_value = metadata.get("timestamp")
        if not isinstance(timestamp_value, str):
            raise ValueError("timestamp is required")
        try:
            timestamp = parse_iso_timestamp(timestamp_value)
        except (TypeError, ValueError) as error:
            raise ValueError("invalid timestamp") from error
        now = self.utc_clock()
        if now.tzinfo is None:
            now = now.replace(tzinfo=timezone.utc)
        else:
            now = now.astimezone(timezone.utc)
        if timestamp < now - timedelta(seconds=self.stale_after_seconds):
            raise ValueError("stale camera frame timestamp")
        if timestamp > now + timedelta(seconds=5):
            raise ValueError("camera frame timestamp is in the future")

        with self._lock:
            previous = self._last_timestamp.get(camera_id)
            if previous is not None and timestamp < previous:
                raise ValueError("out-of-order camera frame timestamp")
            self._last_timestamp[camera_id] = timestamp
            frame = {
                "cameraId": camera_id,
                "frameId": frame_id,
                "timestamp": timestamp.isoformat(),
                "width": width,
                "height": height,
                "imageFormat": content_type,
                "frameSource": metadata.get("frameSource"),
                "simGroundTruth": metadata.get("simGroundTruth"),
                "cameraPose": metadata.get("cameraPose"),
                "projection": metadata.get("projection"),
                "coordinateFrameId": metadata.get("coordinateFrameId"),
            }
            self._frames.append(frame)
            self._latest_images[camera_id] = (timestamp, payload, content_type)
            if self.detection_service is not None:
                self.detection_service.submit(frame | {
                    "payloadSize": len(payload),
                    "width": width,
                    "height": height,
                }, payload, content_type)
            return {"accepted": True, "frameId": frame_id, "cameraId": camera_id}

    def status(self) -> dict[str, object]:
        now = self.utc_clock()
        if now.tzinfo is None:
            now = now.replace(tzinfo=timezone.utc)
        else:
            now = now.astimezone(timezone.utc)
        with self._lock:
            recent = [
                frame for frame in self._frames
                if parse_iso_timestamp(str(frame["timestamp"])) >= now - timedelta(seconds=self.stale_after_seconds)
            ]
            latest: dict[str, dict[str, object]] = {}
            for frame in recent:
                camera_id = str(frame["cameraId"])
                previous = latest.get(camera_id)
                if previous is None or str(frame["timestamp"]) > str(previous["timestamp"]):
                    latest[camera_id] = frame
            return {
                "status": "connected" if recent else "idle",
                "robotId": self.robot_id,
                "queuedFrames": len(recent),
                "availableCameraIds": sorted(ALLOWED_CAMERA_IDS),
                "latestFrames": latest,
                "frameSource": "three-webgl-existing-camera",
            }

    def latest_image(self, camera_id: str) -> tuple[bytes, str] | None:
        if camera_id not in ALLOWED_CAMERA_IDS:
            raise ValueError("unknown camera identity")
        now = self.utc_clock()
        if now.tzinfo is None:
            now = now.replace(tzinfo=timezone.utc)
        else:
            now = now.astimezone(timezone.utc)
        with self._lock:
            image = self._latest_images.get(camera_id)
            image_max_age = min(self.stale_after_seconds, 2.0)
            if image is None or image[0] < now - timedelta(seconds=image_max_age):
                return None
            return image[1], image[2]
