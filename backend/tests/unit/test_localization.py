from __future__ import annotations

from mobimind.services.tracking import GroundPlaneRaycastLocalizer


def test_localizer_rejects_missing_projection_and_accepts_valid_pose() -> None:
    localizer = GroundPlaneRaycastLocalizer()
    invalid = localizer.localize(
        {"width": 320, "height": 180},
        {"xMin": 100, "yMin": 100, "xMax": 120, "yMax": 120},
    )
    assert invalid is None
    valid = localizer.localize(
        {
            "cameraPose": {"position": [0, 1, 2], "quaternion": [0, 0, 0, 1]},
            "projection": {"fov": 74, "aspect": 320 / 180, "near": 0.03, "far": 28},
            "width": 320,
            "height": 180,
        },
        {"xMin": 100, "yMin": 100, "xMax": 120, "yMax": 120},
    )
    assert valid is not None
    assert valid["localizationValid"] is True