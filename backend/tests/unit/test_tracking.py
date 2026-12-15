from __future__ import annotations

from datetime import datetime, timedelta, timezone

from mobimind.services.tracking import (
    ByteTrackTrackingService,
    GroundPlaneRaycastLocalizer,
)


def timestamp(seconds: int = 0) -> datetime:
    return datetime(2026, 12, 13, 12, 0, seconds, tzinfo=timezone.utc)


def metadata(camera_id: str = "front", seconds: int = 0) -> dict[str, object]:
    return {
        "cameraId": camera_id,
        "cameraPose": {
            "position": [0, 1, 2],
            "quaternion": [0, 0, 0, 1],
        },
        "projection": {
            "available": True,
            "type": "perspective",
            "fov": 74,
            "aspect": 320 / 180,
            "near": 0.03,
            "far": 28,
        },
        "width": 320,
        "height": 180,
        "timestamp": timestamp(seconds).isoformat(),
        "frameId": f"{camera_id}-{seconds}",
    }


def detection(x: float, y: float, confidence: float = 0.9) -> dict[str, object]:
    return {
        "objectClass": "sports ball",
        "confidence": confidence,
        "bbox": {"xMin": x, "yMin": y, "xMax": x + 20, "yMax": y + 20},
    }


def test_bytetrack_style_tracks_moving_objects_and_duplicate_detections() -> None:
    now = timestamp()
    tracker = ByteTrackTrackingService(
        lost_frames=3,
        stale_seconds=1,
        utc_clock=lambda: now,
    )
    first = tracker.update("front", metadata("front", 0), [detection(100, 100)])
    second = tracker.update(
        "front",
        metadata("front", 1),
        [detection(105, 100), detection(106, 101)],
    )
    assert len(first["tracks"]) == 1
    assert len(second["tracks"]) == 2
    track = second["tracks"][0]
    assert track["cameraId"] == "front"
    assert track["objectClass"] == "sports ball"
    assert track["trackAge"] >= 1
    assert track["imageWidth"] == 320
    assert track["imageHeight"] == 180
    assert len({item["trackId"] for item in second["tracks"]}) == 2


def test_track_preserves_detection_frame_dimensions() -> None:
    tracker = ByteTrackTrackingService(utc_clock=lambda: timestamp())
    observed = detection(100, 100)
    observed.update({"imageWidth": 640, "imageHeight": 360})

    result = tracker.update("front", metadata(), [observed])

    assert result["tracks"][0]["imageWidth"] == 640
    assert result["tracks"][0]["imageHeight"] == 360


def test_lost_stale_tracks_and_camera_switch_are_camera_specific() -> None:
    now = timestamp()
    tracker = ByteTrackTrackingService(
        lost_frames=2,
        stale_seconds=1,
        utc_clock=lambda: now,
    )
    tracker.update("front", metadata("front", 0), [detection(100, 100)])
    tracker.update("front", metadata("front", 1), [])
    stale = tracker.status("front")
    assert stale["cameraSpecific"] is True
    assert stale["tracks"][0]["lifecycle"] in {"STALE", "LOST"}

    tracker.update("security", metadata("security", 2), [detection(80, 80)])
    security = tracker.status("security")
    front = tracker.status("front")
    assert security["tracks"][0]["cameraId"] == "security"
    assert front["tracks"][0]["cameraId"] == "front"


def test_ground_plane_raycast_accepts_valid_and_rejects_parallel_or_invalid() -> None:
    localizer = GroundPlaneRaycastLocalizer(plane_y=0)
    valid = localizer.localize(
        metadata("front", 0),
        {"xMin": 150, "yMin": 130, "xMax": 170, "yMax": 150},
    )
    assert valid is not None
    assert valid["localizationSource"] == "raycast"
    assert valid["localizationValid"] is True
    assert set(valid["position"]) == {"x", "y", "z"}

    parallel = dict(metadata("front", 0))
    parallel["cameraPose"] = {
        "position": [0, 0, 2],
        "quaternion": [0, 1, 0, 1],
    }
    invalid = localizer.localize(
        parallel,
        {"xMin": 150, "yMin": 130, "xMax": 170, "yMax": 150},
    )
    assert invalid is None or invalid["localizationValid"] is False


def test_ground_truth_evaluation_and_marked_lifecycle() -> None:
    now = timestamp()
    tracker = ByteTrackTrackingService(
        lost_frames=5,
        utc_clock=lambda: now,
    )
    tracker.update("front", metadata("front", 0), [detection(150, 130)])
    track_id = tracker.status("front")["tracks"][0]["trackId"]
    assert tracker.mark("front", track_id, "PICKED") is True
    assert tracker.status("front")["tracks"][0]["lifecycle"] == "PICKED"
    assert tracker.mark("front", "missing", "PLACED") is False

    tracker.update_ground_truth(
        [{"id": "ball-1", "kind": "ball", "position": {"x": 0, "y": 0, "z": 0}}]
    )
    assert isinstance(tracker.status("front")["localizationErrors"], list)
