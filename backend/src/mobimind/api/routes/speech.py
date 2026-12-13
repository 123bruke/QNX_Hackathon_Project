from __future__ import annotations

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile

from mobimind.adapters.speech.stt_provider import (
    SttInvalidResponse,
    SttProviderError,
    SttTimeout,
    SttUnavailable,
)
from mobimind.schemas.speech import SpeechTranscription
from mobimind.services.speech.transcription import (
    AudioValidationError,
    SpeechTranscriptionService,
)

router = APIRouter(prefix="/api/v1/speech", tags=["speech"])


def _service(request: Request) -> SpeechTranscriptionService:
    return request.app.state.speech_transcription_service


def _validation_error(error: AudioValidationError) -> HTTPException:
    return HTTPException(
        status_code=error.status_code,
        detail={"code": error.code, "message": str(error)},
    )


@router.post("/transcriptions", response_model=SpeechTranscription)
async def create_transcription(
    request: Request,
    audio: UploadFile = File(...),
    duration_ms: int = Form(..., alias="durationMs", ge=0),
) -> SpeechTranscription:
    service = _service(request)
    content = await audio.read(service.settings.max_audio_bytes + 1)
    try:
        return service.transcribe(
            content,
            content_type=audio.content_type or "",
            filename=audio.filename or "audio",
            duration_ms=duration_ms,
        )
    except AudioValidationError as error:
        raise _validation_error(error) from error
    except SttUnavailable as error:
        raise HTTPException(
            status_code=503,
            detail={"code": "stt_unavailable", "message": str(error)},
        ) from error
    except SttTimeout as error:
        raise HTTPException(
            status_code=504,
            detail={"code": "stt_timeout", "message": str(error)},
        ) from error
    except SttInvalidResponse as error:
        raise HTTPException(
            status_code=502,
            detail={"code": "invalid_stt_response", "message": str(error)},
        ) from error
    except SttProviderError as error:
        raise HTTPException(
            status_code=502,
            detail={"code": "stt_provider_error", "message": str(error)},
        ) from error
