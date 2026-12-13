from __future__ import annotations

from dataclasses import dataclass

from mobimind.adapters.speech.language_detection_provider import (
    LanguageDetectionProvider,
)
from mobimind.adapters.speech.language_types import (
    LanguageProviderError,
    LanguageProviderInvalidResponse,
    LanguageProviderTimeout,
    LanguageProviderUnavailable,
)
from mobimind.domain.languages import (
    SUPPORTED_LANGUAGE_CODES,
    normalize_language_code,
)


@dataclass(frozen=True)
class DetectionOutcome:
    language: str | None
    confidence: float | None
    alternatives: tuple[tuple[str, float], ...]
    provider: str
    model: str
    error_code: str | None = None
    notes: tuple[str, ...] = ()


class LanguageDetectionService:
    def __init__(self, provider: LanguageDetectionProvider) -> None:
        self.provider = provider

    def detect(
        self,
        text: str,
        *,
        language_hint: str | None = None,
        timeout_seconds: float,
    ) -> DetectionOutcome:
        hint = normalize_language_code(language_hint)
        try:
            result = self.provider.detect(
                text,
                allowed_languages=SUPPORTED_LANGUAGE_CODES,
                timeout_seconds=timeout_seconds,
            )
        except LanguageProviderUnavailable as error:
            return self._failure(
                "detection_unavailable",
                error,
                hint=hint,
            )
        except LanguageProviderTimeout as error:
            return self._failure("detection_timeout", error, hint=hint)
        except LanguageProviderInvalidResponse as error:
            return self._failure(
                "invalid_detection_response",
                error,
                hint=hint,
            )
        except LanguageProviderError as error:
            return self._failure("detection_provider_error", error, hint=hint)

        return DetectionOutcome(
            language=normalize_language_code(result.language),
            confidence=result.confidence,
            alternatives=tuple(
                (code, confidence)
                for code, confidence in result.alternatives
                if normalize_language_code(code) is not None
            ),
            provider=self.provider.name,
            model=self.provider.model,
        )

    def _failure(
        self,
        error_code: str,
        error: Exception,
        *,
        hint: str | None,
    ) -> DetectionOutcome:
        notes: list[str] = [str(error)]
        language = None
        if hint is not None:
            language = hint
            notes.append("language_hint_used")
        return DetectionOutcome(
            language=language,
            confidence=None,
            alternatives=(),
            provider=self.provider.name,
            model=self.provider.model,
            error_code=error_code,
            notes=tuple(notes),
        )
