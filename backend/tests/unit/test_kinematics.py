from __future__ import annotations

from mobimind.services.arm_manipulation import forward_kinematics


def test_phase13_fk_returns_finite_world_tip() -> None:
    result = forward_kinematics({
        "J1": 0.0,
        "J2": 0.0,
        "J3": 0.0,
        "J4": 0.0,
        "J5": 0.0,
    })
    position = result["position"]
    assert isinstance(position, dict)
    assert result["jointCount"] == 5
    assert all(isinstance(position[key], float) for key in ("x", "y", "z"))