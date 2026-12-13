from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import Field, field_validator

from mobimind.schemas.robot import ContractModel

InputModality = Literal["text", "voice"]
NormalizationReviewStatus = Literal["accepted", "needs_confirmation", "failed"]


class NormalizedInstruction(ContractModel):
    original_text: str
    input_modality: InputModality
    detected_language: str | None = None
    detection_confidence: float | None = Field(default=None, ge=0, le=1)
    language_supported: bool = True
    canonical_english: str | None = None
    detection_provider: str | None = None
    detection_model: str | None = None
    translation_provider: str | None = None
    translation_model: str | None = None
    timestamp: datetime
    requires_confirmation: bool = False
    review_status: NormalizationReviewStatus = "accepted"
    notes: list[str] = Field(default_factory=list, max_length=32)
    error_code: str | None = None

    @field_validator("timestamp")
    @classmethod
    def timestamp_must_include_timezone(cls, value: datetime) -> datetime:
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("timestamp must include a timezone")
        return value


class NormalizationConfirmation(ContractModel):
    canonical_english: str | None = Field(default=None, max_length=4000)
    confirmed: bool = True

    @field_validator("canonical_english")
    @classmethod
    def canonical_english_must_contain_text(cls, value: str | None) -> str | None:
        if value is not None and not value.strip():
            raise ValueError("canonicalEnglish must contain non-whitespace text")
        return value
