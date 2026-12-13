from __future__ import annotations

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile

from mobimind.adapters.speech.stt_provider import (
    SttInvalidResponse,
    SttProviderError,
    SttTimeout,
    SttUnavailable,
)
from mobimind.schemas.speech import SpeechTranscription
from mobimind.schemas.speech import TextToSpeechRequest, TextToSpeechResponse
from mobimind.services.speech.synthesis import SpeechSynthesisService
from mobimind.adapters.speech.tts_provider import (
    TtsInvalidResponse,
    TtsProviderError,
    TtsTimeout,
    TtsUnavailable,
    TtsUnsupportedLanguage,
)
from mobimind.services.speech.transcription import (
    AudioValidationError,
    SpeechTranscriptionService,
)

router = APIRouter(prefix="/api/v1/speech", tags=["speech"])


def _service(request: Request) -> SpeechTranscriptionService:
    return request.app.state.speech_transcription_service


def _tts_service(request: Request) -> SpeechSynthesisService:
    return request.app.state.speech_synthesis_service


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


@router.post("/synthesis", response_model=TextToSpeechResponse)
def create_synthesis(
    request: Request,
    synthesis: TextToSpeechRequest,
) -> TextToSpeechResponse:
    try:
        return _tts_service(request).synthesize(
            synthesis.text,
            language=synthesis.language,
            voice=synthesis.voice,
            speaking_rate=synthesis.speaking_rate,
            audio_format=synthesis.audio_format,
        )
    except TtsUnsupportedLanguage as error:
        raise HTTPException(
            status_code=422,
            detail={"code": "unsupported_tts_language", "message": str(error)},
        ) from error
    except TtsUnavailable as error:
        raise HTTPException(
            status_code=503,
            detail={"code": "tts_unavailable", "message": str(error)},
        ) from error
    except TtsTimeout as error:
        raise HTTPException(
            status_code=504,
            detail={"code": "tts_timeout", "message": str(error)},
        ) from error
    except TtsInvalidResponse as error:
        raise HTTPException(
            status_code=502,
            detail={"code": "invalid_tts_response", "message": str(error)},
        ) from error
    except TtsProviderError as error:
        raise HTTPException(
            status_code=502,
            detail={"code": "tts_provider_error", "message": str(error)},
        ) from error
