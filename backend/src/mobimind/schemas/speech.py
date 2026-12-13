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
