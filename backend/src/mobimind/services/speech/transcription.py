from __future__ import annotations

from datetime import datetime, timezone
from time import perf_counter

from mobimind.adapters.speech.stt_provider import SpeechToTextProvider
from mobimind.core.config import SpeechToTextSettings
from mobimind.schemas.speech import SpeechTranscription
from mobimind.services.instructions.normalization import (
    InstructionNormalizationService,
)

ALLOWED_AUDIO_CONTENT_TYPES = frozenset(
    {
        "audio/aac",
        "audio/flac",
        "audio/m4a",
        "audio/mp3",
        "audio/mp4",
        "audio/mpeg",
        "audio/ogg",
        "audio/wav",
        "audio/wave",
        "audio/webm",
        "audio/x-flac",
        "audio/x-m4a",
        "audio/x-wav",
    }
)


class AudioValidationError(ValueError):
    def __init__(self, code: str, message: str, status_code: int) -> None:
        super().__init__(message)
        self.code = code
        self.status_code = status_code


def normalize_content_type(content_type: str) -> str:
    return (content_type or "").split(";", 1)[0].strip().lower()


class SpeechTranscriptionService:
    def __init__(
        self,
        provider: SpeechToTextProvider,
        settings: SpeechToTextSettings | None = None,
        normalizer: InstructionNormalizationService | None = None,
    ) -> None:
        self.provider = provider
        self.settings = settings or SpeechToTextSettings()
        self.normalizer = normalizer

    def transcribe(
        self,
        audio: bytes,
        *,
        content_type: str,
        filename: str,
        duration_ms: int,
    ) -> SpeechTranscription:
        normalized_type = normalize_content_type(content_type)
        self._validate_audio(
            audio,
            normalized_type=normalized_type,
            duration_ms=duration_ms,
        )
        started = perf_counter()
        result = self.provider.transcribe(
            audio,
            content_type=normalized_type,
            filename=filename,
            timeout_seconds=self.settings.timeout_seconds,
        )
        elapsed_ms = max(0, round((perf_counter() - started) * 1000))
        normalization = None
        if self.normalizer is not None:
            normalization = self.normalizer.normalize(
                result.transcript,
                modality="voice",
                language_hint=result.language,
                language_hint_authoritative=False,
                transcript_confidence=result.confidence,
            )
        return SpeechTranscription(
            transcript=result.transcript,
            language=result.language,
            confidence=result.confidence,
            provider=self.provider.name,
            model=self.provider.model,
            processing_duration_ms=elapsed_ms,
            timestamp=datetime.now(timezone.utc),
            normalization=normalization,
        )

    def _validate_audio(
        self,
        audio: bytes,
        *,
        normalized_type: str,
        duration_ms: int,
    ) -> None:
        if normalized_type not in ALLOWED_AUDIO_CONTENT_TYPES:
            raise AudioValidationError(
                "unsupported_audio_type",
                f"Unsupported audio content type: {normalized_type or 'missing'}",
                415,
            )
        if not audio:
            raise AudioValidationError(
                "empty_audio",
                "Audio upload is empty",
                422,
            )
        if len(audio) > self.settings.max_audio_bytes:
            raise AudioValidationError(
                "audio_too_large",
                (
                    "Audio upload exceeds the "
                    f"{self.settings.max_audio_bytes} byte limit"
                ),
                413,
            )
        if duration_ms < self.settings.min_duration_ms:
            raise AudioValidationError(
                "recording_too_short",
                (
                    "Recording is shorter than the "
                    f"{self.settings.min_duration_ms} ms minimum"
                ),
                422,
            )
        if duration_ms > self.settings.max_duration_ms:
            raise AudioValidationError(
                "recording_too_long",
                (
                    "Recording exceeds the "
                    f"{self.settings.max_duration_ms} ms maximum"
                ),
                422,
            )
