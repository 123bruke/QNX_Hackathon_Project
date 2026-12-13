from __future__ import annotations

from datetime import datetime

from pydantic import Field, field_validator

from mobimind.schemas.instruction import NormalizedInstruction
from mobimind.schemas.robot import ContractModel


class SpeechTranscription(ContractModel):
    transcript: str
    language: str | None = None
    confidence: float | None = Field(default=None, ge=0, le=1)
    provider: str = Field(min_length=1)
    model: str = Field(min_length=1)
    processing_duration_ms: int = Field(ge=0)
    timestamp: datetime
    normalization: NormalizedInstruction | None = None

    @field_validator("timestamp")
    @classmethod
    def timestamp_must_include_timezone(cls, value: datetime) -> datetime:
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("timestamp must include a timezone")
        return value


class TextToSpeechRequest(ContractModel):
    text: str = Field(min_length=1, max_length=4000)
    language: str | None = None
    voice: str | None = Field(default=None, max_length=128)
    speaking_rate: float | None = Field(default=None, ge=0.25, le=4.0)
    audio_format: str | None = None

    @field_validator("text")
    @classmethod
    def text_must_contain_visible_content(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("text must contain visible content")
        return value

    @field_validator("language")
    @classmethod
    def language_must_be_supported(cls, value: str | None) -> str | None:
        if value is None:
            return None
        from mobimind.domain.languages import normalize_language_code

        normalized = normalize_language_code(value)
        if normalized is None:
            raise ValueError("Unsupported language")
        return normalized


class TextToSpeechResponse(ContractModel):
    text: str
    language: str
    voice: str
    provider: str
    model: str
    audio_format: str
    content_type: str
    audio_base64: str
