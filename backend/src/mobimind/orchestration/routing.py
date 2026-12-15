from __future__ import annotations


TERMINAL_STATES = {"SUCCEEDED", "FAILED", "CANCELLED", "PAUSED"}


def route_next(state: dict[str, object]) -> str:
    status = str(state.get("status", "RUNNING"))
    if status in TERMINAL_STATES:
        return "END"
    stage = str(state.get("stage", "VALIDATING"))
    if stage in {"DETECTING", "LOCALIZING", "NAVIGATING", "MANIPULATING", "VERIFYING"}:
        return stage.lower()
    if stage == "RECOVERING":
        return "recover"
    if stage == "CHARGING":
        return "energy"
    return "validate"