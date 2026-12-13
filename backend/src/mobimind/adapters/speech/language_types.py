from __future__ import annotations

from dataclasses import dataclass


class LanguageProviderError(RuntimeError):
    pass


class LanguageProviderUnavailable(LanguageProviderError):
    pass


class LanguageProviderTimeout(LanguageProviderError):
    pass


class LanguageProviderInvalidResponse(LanguageProviderError):
    pass


@dataclass(frozen=True)
class LanguageDetectionResult:
    language: str | None
    confidence: float | None = None
    alternatives: tuple[tuple[str, float], ...] = ()


@dataclass(frozen=True)
class TranslationResult:
    text: str
    ambiguous: bool = False
    notes: tuple[str, ...] = ()


def coerce_confidence(value: object) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return max(0.0, min(1.0, float(value)))
