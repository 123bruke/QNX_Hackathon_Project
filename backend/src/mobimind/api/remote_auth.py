from __future__ import annotations

import secrets

from fastapi import HTTPException, Request


def validate_remote_control_pin(request: Request, supplied_pin: str | None) -> None:
    if supplied_pin is None or not secrets.compare_digest(
        supplied_pin,
        request.app.state.remote_control_pin,
    ):
        raise HTTPException(status_code=401, detail="Invalid remote-control PIN")
