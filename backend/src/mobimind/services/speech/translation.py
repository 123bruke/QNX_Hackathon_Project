from __future__ import annotations

from dataclasses import dataclass

from mobimind.adapters.speech.language_types import (
    LanguageProviderError,
    LanguageProviderInvalidResponse,
    LanguageProviderTimeout,
    LanguageProviderUnavailable,
)
from mobimind.adapters.speech.translation_provider import TranslationProvider


@dataclass(frozen=True)
class TranslationOutcome:
    text: str | None
    provider: str
    model: str
    ambiguous: bool = False
    error_code: str | None = None
    notes: tuple[str, ...] = ()
    fallback_used: bool = False


class InstructionTranslationService:
    def __init__(
        self,
        primary: TranslationProvider,
        fallback: TranslationProvider | None = None,
    ) -> None:
        self.primary = primary
        self.fallback = fallback

    def translate(
        self,
        text: str,
        *,
        source_language: str,
        target_language: str = "en",
        timeout_seconds: float,
    ) -> TranslationOutcome:
        outcome = self._attempt(
            self.primary,
            text,
            source_language=source_language,
            target_language=target_language,
            timeout_seconds=timeout_seconds,
            fallback_used=False,
        )
        if outcome.error_code is None:
            return outcome
        if self.fallback is None:
            return outcome

        fallback_outcome = self._attempt(
            self.fallback,
            text,
            source_language=source_language,
            target_language=target_language,
            timeout_seconds=timeout_seconds,
            fallback_used=True,
        )
        if fallback_outcome.error_code is None:
            return TranslationOutcome(
                text=fallback_outcome.text,
                provider=fallback_outcome.provider,
                model=fallback_outcome.model,
                ambiguous=fallback_outcome.ambiguous,
                notes=(
                    outcome.notes
                    + fallback_outcome.notes
                    + (f"primary_error:{outcome.error_code}",)
                ),
                fallback_used=True,
            )
        return TranslationOutcome(
            text=None,
            provider=outcome.provider,
            model=outcome.model,
            error_code=outcome.error_code,
            notes=outcome.notes
            + fallback_outcome.notes
            + (f"fallback_error:{fallback_outcome.error_code}",),
            fallback_used=True,
        )

    def _attempt(
        self,
        provider: TranslationProvider,
        text: str,
        *,
        source_language: str,
        target_language: str,
        timeout_seconds: float,
        fallback_used: bool,
    ) -> TranslationOutcome:
        try:
            result = provider.translate(
                text,
                source_language=source_language,
                target_language=target_language,
                timeout_seconds=timeout_seconds,
            )
        except LanguageProviderUnavailable as error:
            return self._failure(
                provider, "translation_unavailable", error, fallback_used
            )
        except LanguageProviderTimeout as error:
            return self._failure(provider, "translation_timeout", error, fallback_used)
        except LanguageProviderInvalidResponse as error:
            return self._failure(
                provider, "invalid_translation_response", error, fallback_used
            )
        except LanguageProviderError as error:
            return self._failure(
                provider, "translation_provider_error", error, fallback_used
            )

        if not result.text.strip():
            return TranslationOutcome(
                text=None,
                provider=provider.name,
                model=provider.model,
                error_code="empty_translation",
                notes=("empty_translation",),
                fallback_used=fallback_used,
            )
        return TranslationOutcome(
            text=result.text,
            provider=provider.name,
            model=provider.model,
            ambiguous=result.ambiguous,
            notes=result.notes,
            fallback_used=fallback_used,
        )

    @staticmethod
    def _failure(
        provider: TranslationProvider,
        error_code: str,
        error: Exception,
        fallback_used: bool,
    ) -> TranslationOutcome:
        return TranslationOutcome(
            text=None,
            provider=provider.name,
            model=provider.model,
            error_code=error_code,
            notes=(str(error),),
            fallback_used=fallback_used,
        )
