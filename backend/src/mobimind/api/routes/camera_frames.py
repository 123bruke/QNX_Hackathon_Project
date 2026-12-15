from __future__ import annotations

import json
from typing import Annotated

from fastapi import APIRouter, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.responses import Response

from mobimind.api.remote_auth import validate_remote_control_pin
from mobimind.services.camera_frames import CameraFrameReceiver

router = APIRouter(prefix="/api/v1/robots", tags=["camera-frames"])


def _receiver(request: Request) -> CameraFrameReceiver:
    return request.app.state.camera_frame_receiver


@router.post("/{robot_id}/camera-frames")
async def receive_camera_frame(
    robot_id: str,
    request: Request,
    metadata_text: Annotated[str, Form(alias="metadata")],
    image: Annotated[UploadFile, File()],
) -> dict[str, object]:
    try:
        metadata = json.loads(metadata_text)
    except json.JSONDecodeError as error:
        raise HTTPException(status_code=422, detail="metadata must be valid JSON") from error
    if not isinstance(metadata, dict):
        raise HTTPException(status_code=422, detail="metadata must be an object")
    if metadata.get("robotId") != robot_id:
        raise HTTPException(status_code=422, detail="camera frame robot identity does not match path")
    content_type = image.content_type or ""
    payload = await image.read()
    try:
        return _receiver(request).receive(metadata, payload, content_type)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@router.get("/{robot_id}/camera-frames/status")
def camera_frame_status(robot_id: str, request: Request) -> dict[str, object]:
    return _receiver(request).status()


@router.get("/{robot_id}/camera-frames/latest/{camera_id}")
def latest_camera_frame(
    robot_id: str,
    camera_id: str,
    request: Request,
    x_remote_control_pin: str | None = Header(default=None),
) -> Response:
    receiver = _receiver(request)
    if robot_id != receiver.robot_id:
        raise HTTPException(status_code=404, detail="Robot not found")
    validate_remote_control_pin(request, x_remote_control_pin)
    try:
        image = receiver.latest_image(camera_id)
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    if image is None:
        raise HTTPException(status_code=404, detail="No recent frame for this camera")
    payload, content_type = image
    return Response(
        content=payload,
        media_type=content_type,
        headers={"Cache-Control": "no-store"},
    )


@router.get("/{robot_id}/detections")
def detection_status(
    robot_id: str,
    request: Request,
    camera_id: str | None = None,
    object_class: str | None = None,
    color: str | None = None,
) -> dict[str, object]:
    service = request.app.state.object_detection_service
    if object_class is not None or color is not None:
        return service.query(object_class=object_class, color=color)
    return service.status(camera_id=camera_id)


@router.get("/{robot_id}/tracks")
def tracking_status(robot_id: str, request: Request, camera_id: str | None = None) -> dict[str, object]:
    return request.app.state.tracking_service.status(camera_id=camera_id)


@router.post("/{robot_id}/tracks/{track_id}/lifecycle")
def mark_track_lifecycle(
    robot_id: str,
    track_id: str,
    request: Request,
    camera_id: str,
    lifecycle: str,
) -> dict[str, object]:
    accepted = request.app.state.tracking_service.mark(camera_id, track_id, lifecycle)
    if not accepted:
        raise HTTPException(status_code=404, detail="Track not found")
    return {"accepted": True, "trackId": track_id, "lifecycle": lifecycle}
