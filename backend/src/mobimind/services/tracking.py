from __future__ import annotations

import math
import os
from datetime import datetime, timedelta, timezone
from threading import Lock
from typing import Callable

import lap
import numpy as np


LifecycleState = str


def iou(a: dict[str, float], b: dict[str, float]) -> float:
    ax1, ay1, ax2, ay2 = a["xMin"], a["yMin"], a["xMax"], a["yMax"]
    bx1, by1, bx2, by2 = b["xMin"], b["yMin"], b["xMax"], b["yMax"]
    iw = max(0.0, min(ax2, bx2) - max(ax1, bx1))
    ih = max(0.0, min(ay2, by2) - max(ay1, by1))
    intersection = iw * ih
    area_a = max(0.0, ax2 - ax1) * max(0.0, ay2 - ay1)
    area_b = max(0.0, bx2 - bx1) * max(0.0, by2 - by1)
    union = area_a + area_b - intersection
    return intersection / union if union > 0 else 0.0


def parse_timestamp(value: str) -> datetime:
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


class GroundPlaneRaycastLocalizer:
    def __init__(self, plane_y: float = 0.0) -> None:
        self.plane_y = plane_y

    def localize(
        self,
        metadata: dict[str, object],
        bbox: dict[str, float],
    ) -> dict[str, object] | None:
        pose = metadata.get("cameraPose")
        projection = metadata.get("projection")
        if not isinstance(pose, dict) or not isinstance(projection, dict):
            return None
        position = pose.get("position")
        quaternion = pose.get("quaternion")
        if (
            not isinstance(position, list)
            or len(position) != 3
            or not isinstance(quaternion, list)
            or len(quaternion) != 4
        ):
            return None
        try:
            px, py, pz = (float(value) for value in position)
            qx, qy, qz, qw = (float(value) for value in quaternion)
        except (TypeError, ValueError):
            return None
        norm = math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw)
        if norm < 1e-8:
            return None
        qx, qy, qz, qw = qx / norm, qy / norm, qz / norm, qw / norm

        xx = 1 - 2 * (qy * qy + qz * qz)
        xy = 2 * (qx * qy - qz * qw)
        xz = 2 * (qx * qz + qy * qw)
        yx = 2 * (qx * qy + qz * qw)
        yy = 1 - 2 * (qx * qx + qz * qz)
        yz = 2 * (qy * qz - qx * qw)
        zx = 2 * (qx * qz - qy * qw)
        zy = 2 * (qy * qz + qx * qw)
        zz = 1 - 2 * (qx * qx + qy * qy)

        width = int(metadata["width"])
        height = int(metadata["height"])
        fov = float(projection.get("fov", 0.0))
        aspect = float(projection.get("aspect", width / height))
        if width <= 0 or height <= 0 or fov <= 0 or fov >= 180 or aspect <= 0:
            return None
        near = float(projection.get("near", 0.03))
        far = float(projection.get("far", 100.0))
        if not (0 < near < far):
            return None

        pixel_x = (bbox["xMin"] + bbox["xMax"]) * 0.5
        pixel_y = bbox["yMax"]
        ndc_x = (2 * pixel_x / width) - 1
        ndc_y = 1 - (2 * pixel_y / height)
        tan_half_fov = math.tan(math.radians(fov) * 0.5)
        local_x = ndc_x * aspect * tan_half_fov
        local_y = ndc_y * tan_half_fov
        local_z = -1.0

        dx = xx * local_x + xy * local_y + xz * local_z
        dy = yx * local_x + yy * local_y + yz * local_z
        dz = zx * local_x + zy * local_y + zz * local_z
        length = math.sqrt(dx * dx + dy * dy + dz * dz)
        if length < 1e-8:
            return None
        dx, dy, dz = dx / length, dy / length, dz / length
        if abs(dy) < 1e-5:
            return None
        distance = (self.plane_y - py) / dy
        if distance <= 0:
            return None
        x = px + dx * distance
        y = self.plane_y
        z = pz + dz * distance
        if not all(math.isfinite(value) for value in (x, y, z)):
            return None
        quality = max(0.05, min(1.0, abs(dy) * 2.0))
        return {
            "position": {"x": x, "y": y, "z": z},
            "localizationSource": "raycast",
            "localizationQuality": quality,
            "calibrationRevision": "threejs-frame-v1",
            "localizationValid": True,
        }


class ByteTrackTrackingService:
    def __init__(
        self,
        *,
        lost_frames: int = 5,
        stale_seconds: float = 1.0,
        high_threshold: float = 0.5,
        low_threshold: float = 0.2,
        match_threshold: float = 0.25,
        localizer: GroundPlaneRaycastLocalizer | None = None,
        utc_clock: Callable[[], datetime] | None = None,
    ) -> None:
        self.lost_frames = max(1, lost_frames)
        self.stale_seconds = float(
            os.getenv("MOBIMIND_TRACK_STALE_SECONDS", str(stale_seconds))
        )
        self.high_threshold = float(
            os.getenv("MOBIMIND_TRACK_HIGH_CONF", str(high_threshold))
        )
        self.low_threshold = float(
            os.getenv("MOBIMIND_TRACK_LOW_CONF", str(low_threshold))
        )
        self.match_threshold = match_threshold
        self.localizer = localizer or GroundPlaneRaycastLocalizer()
        self.utc_clock = utc_clock or (lambda: datetime.now(timezone.utc))
        self._tracks: dict[str, dict[str, dict[str, object]]] = {}
        self._next_id = 1
        self._lock = Lock()
        self._ground_truth: list[dict[str, object]] = []
        self._localization_errors: list[dict[str, object]] = []

    def _now(self) -> datetime:
        value = self.utc_clock()
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)

    def update(
        self,
        camera_id: str,
        metadata: dict[str, object],
        detections: list[dict[str, object]],
    ) -> dict[str, object]:
        timestamp = parse_timestamp(str(metadata["timestamp"]))
        now = self._now()
        high = [item for item in detections if float(item["confidence"]) >= self.high_threshold]
        low = [item for item in detections if float(item["confidence"]) < self.high_threshold]
        with self._lock:
            camera_tracks = self._tracks.setdefault(camera_id, {})
            matched, unmatched_tracks, unmatched_detections = self._associate(
                camera_tracks, high
            )
            for track_id, detection_index in matched:
                track = camera_tracks[track_id]
                detection = high[detection_index]
                self._update_track(track, detection, timestamp, metadata)
            rematched, unmatched_tracks, unmatched_low = self._associate(
                {track_id: camera_tracks[track_id] for track_id in unmatched_tracks},
                low,
            )
            for track_id, detection_index in rematched:
                track = camera_tracks[track_id]
                detection = low[detection_index]
                self._update_track(track, detection, timestamp, metadata)
                if track_id in unmatched_tracks:
                    unmatched_tracks.remove(track_id)
            unmatched_tracks_set = set(unmatched_tracks)
            for track_id in unmatched_tracks_set:
                track = camera_tracks[track_id]
                track["missedFrameCount"] = int(track["missedFrameCount"]) + 1
                track["lifecycle"] = (
                    "LOST"
                    if int(track["missedFrameCount"]) >= self.lost_frames
                    else "STALE"
                )
            for index in unmatched_detections:
                detection = high[index]
                self._create_track(camera_tracks, detection, timestamp, metadata)
            for index in unmatched_low:
                detection = low[index]
                if float(detection["confidence"]) >= self.low_threshold:
                    self._create_track(camera_tracks, detection, timestamp, metadata)
            expired = []
            for track_id, track in camera_tracks.items():
                last_seen = parse_timestamp(str(track["lastSeenTimestamp"]))
                if now - last_seen > timedelta(seconds=self.stale_seconds):
                    track["lifecycle"] = "LOST"
                if int(track["missedFrameCount"]) >= self.lost_frames:
                    expired.append(track_id)
            for track_id in expired:
                camera_tracks.pop(track_id, None)
            result_tracks = [dict(track) for track in camera_tracks.values()]
        return {"cameraId": camera_id, "tracks": result_tracks}

    def _associate(
        self,
        tracks: dict[str, dict[str, object]],
        detections: list[dict[str, object]],
    ) -> tuple[list[tuple[str, int]], list[str], list[int]]:
        track_ids = list(tracks.keys())
        if not track_ids or not detections:
            return [], track_ids, list(range(len(detections)))
        cost = np.zeros((len(track_ids), len(detections)), dtype=np.float32)
        for row, track_id in enumerate(track_ids):
            track_bbox = tracks[track_id]["bbox"]
            assert isinstance(track_bbox, dict)
            for column, detection in enumerate(detections):
                bbox = detection["bbox"]
                assert isinstance(bbox, dict)
                score = iou(track_bbox, bbox)
                same_class = tracks[track_id]["objectClass"] == detection["objectClass"]
                cost[row, column] = 1.0 - score if same_class else 2.0
        cost[cost < 0] = 0
        _, column_for_row, _ = lap.lapjv(cost, extend_cost=True)
        matched: list[tuple[str, int]] = []
        matched_tracks: set[str] = set()
        matched_detections: set[int] = set()
        for row, column in enumerate(column_for_row):
            if column < 0:
                continue
            score = 1.0 - float(cost[row, column])
            if score >= self.match_threshold:
                track_id = track_ids[row]
                matched.append((track_id, int(column)))
                matched_tracks.add(track_id)
                matched_detections.add(int(column))
        unmatched_tracks = [track_id for track_id in track_ids if track_id not in matched_tracks]
        unmatched_detections = [
            index for index in range(len(detections)) if index not in matched_detections
        ]
        return matched, unmatched_tracks, unmatched_detections

    def _create_track(
        self,
        camera_tracks: dict[str, dict[str, object]],
        detection: dict[str, object],
        timestamp: datetime,
        metadata: dict[str, object],
    ) -> None:
        track_id = f"{metadata['cameraId']}-track-{self._next_id}"
        self._next_id += 1
        track = self._new_track(track_id, detection, timestamp, metadata)
        camera_tracks[track_id] = track

    def _new_track(
        self,
        track_id: str,
        detection: dict[str, object],
        timestamp: datetime,
        metadata: dict[str, object],
    ) -> dict[str, object]:
        bbox = detection["bbox"]
        assert isinstance(bbox, dict)
        estimate = self.localizer.localize(metadata, bbox)
        return {
            "trackId": track_id,
            "objectClass": detection["objectClass"],
            "confidence": float(detection["confidence"]),
            "bbox": dict(bbox),
            "cameraId": metadata["cameraId"],
            "imageWidth": int(detection.get("imageWidth", metadata["width"])),
            "imageHeight": int(detection.get("imageHeight", metadata["height"])),
            "firstSeenTimestamp": timestamp.isoformat(),
            "lastSeenTimestamp": timestamp.isoformat(),
            "trackAge": 1,
            "missedFrameCount": 0,
            "lifecycle": "OBSERVED",
            "worldEstimate": estimate,
        }

    def _update_track(
        self,
        track: dict[str, object],
        detection: dict[str, object],
        timestamp: datetime,
        metadata: dict[str, object],
    ) -> None:
        bbox = detection["bbox"]
        assert isinstance(bbox, dict)
        estimate = self.localizer.localize(metadata, bbox)
        track["bbox"] = dict(bbox)
        track["confidence"] = float(detection["confidence"])
        track["objectClass"] = detection["objectClass"]
        track["imageWidth"] = int(detection.get("imageWidth", metadata["width"]))
        track["imageHeight"] = int(detection.get("imageHeight", metadata["height"]))
        track["lastSeenTimestamp"] = timestamp.isoformat()
        track["trackAge"] = int(track["trackAge"]) + 1
        track["missedFrameCount"] = 0
        track["lifecycle"] = "TRACKED" if int(track["trackAge"]) >= 2 else "OBSERVED"
        track["worldEstimate"] = estimate

    def mark(
        self,
        camera_id: str,
        track_id: str,
        lifecycle: LifecycleState,
    ) -> bool:
        if lifecycle not in {"PICKED", "PLACED"}:
            raise ValueError("unsupported lifecycle state")
        with self._lock:
            track = self._tracks.get(camera_id, {}).get(track_id)
            if track is None:
                return False
            track["lifecycle"] = lifecycle
            return True

    def status(self, camera_id: str | None = None) -> dict[str, object]:
        with self._lock:
            if camera_id:
                tracks = [
                    dict(track)
                    for track in self._tracks.get(camera_id, {}).values()
                ]
            else:
                tracks = [
                    dict(track)
                    for camera_tracks in self._tracks.values()
                    for track in camera_tracks.values()
                ]
            return {
                "status": "ready",
                "tracks": tracks,
                "cameraSpecific": True,
                "localizationErrors": list(self._localization_errors[-100:]),
            }

    def update_ground_truth(self, objects: list[dict[str, object]]) -> None:
        with self._lock:
            self._ground_truth = [dict(item) for item in objects]
            self._evaluate_localization()

    def _evaluate_localization(self) -> None:
        now = self._now()
        for camera_tracks in self._tracks.values():
            for track in camera_tracks.values():
                estimate = track.get("worldEstimate")
                if not isinstance(estimate, dict) or not estimate.get("localizationValid"):
                    continue
                position = estimate.get("position")
                if not isinstance(position, dict):
                    continue
                nearest = None
                nearest_error = float("inf")
                track_class = str(track["objectClass"]).lower()
                for ground_object in self._ground_truth:
                    kind = str(ground_object.get("kind", "")).lower()
                    if track_class not in {
                        kind,
                        "sports ball" if kind == "ball" else "",
                        "bowl" if kind == "bowl" else "",
                        "chair" if kind == "box" else "",
                    }:
                        continue
                    ground_position = ground_object.get("position")
                    if not isinstance(ground_position, dict):
                        continue
                    dx = float(position["x"]) - float(ground_position["x"])
                    dy = float(position["y"]) - float(ground_position["y"])
                    dz = float(position["z"]) - float(ground_position["z"])
                    error = math.sqrt(dx * dx + dy * dy + dz * dz)
                    if error < nearest_error:
                        nearest_error = error
                        nearest = ground_object
                if nearest is not None:
                    self._localization_errors.append(
                        {
                            "trackId": track["trackId"],
                            "cameraId": track["cameraId"],
                            "timestamp": now.isoformat(),
                            "errorMeters": nearest_error,
                            "groundTruthObjectId": nearest.get("id"),
                            "source": "sim_ground_truth",
                        }
                    )
