from __future__ import annotations

from typing import Sequence

import pytest

from mobimind.adapters.speech.language_detection_provider import (
    HeuristicLanguageDetectionProvider,
    LanguageDetectionProvider,
    create_language_detection_provider,
)
from mobimind.adapters.speech.language_types import (
    LanguageDetectionResult,
    LanguageProviderTimeout,
    LanguageProviderUnavailable,
    TranslationResult,
)
from mobimind.adapters.speech.translation_provider import (
    DisabledTranslationProvider,
    GlossaryTranslationProvider,
    TranslationProvider,
    create_translation_providers,
)
from mobimind.core.config import LanguageSettings
from mobimind.services.instructions.normalization import (
    InstructionNormalizationService,
)
from mobimind.services.speech.language_detection import LanguageDetectionService
from mobimind.services.speech.translation import InstructionTranslationService

ENGLISH = "Pick up the red box and place it in the blue bin."
MIXED = (
    "እባክህ ቀይ ሳጥኑን ወደ ሰማያዊ ሳጥን አስቀምጥ; "
    "balleessa diimaa sanduuqa cuqulisaatti geessi; "
    "dépose la boîte rouge dans le bac bleu; "
    "ضع الصندوق الأحمر في الحاوية الزرقاء."
)


class StaticDetectionProvider:
    name = "static"
    model = "static-1"

    def __init__(
        self,
        result: LanguageDetectionResult | None = None,
        error: Exception | None = None,
    ) -> None:
        self.result = result or LanguageDetectionResult(language=None)
        self.error = error

    def detect(
        self,
        text: str,
        *,
        allowed_languages: Sequence[str],
        timeout_seconds: float,
    ) -> LanguageDetectionResult:
        del text, allowed_languages, timeout_seconds
        if self.error is not None:
            raise self.error
        return self.result


class FakeTranslationProvider:
    name = "fake"
    model = "fake-1"

    def __init__(
        self,
        *,
        result: TranslationResult | None = None,
        error: Exception | None = None,
    ) -> None:
        self.result = result or TranslationResult(text="placeholder")
        self.error = error
        self.calls: list[str] = []

    def translate(
        self,
        text: str,
        *,
        source_language: str,
        target_language: str,
        timeout_seconds: float,
    ) -> TranslationResult:
        del source_language, target_language, timeout_seconds
        self.calls.append(text)
        if self.error is not None:
            raise self.error
        return self.result


def make_normalizer(
    detection: LanguageDetectionProvider | None = None,
    primary: TranslationProvider | None = None,
    fallback: TranslationProvider | None = None,
    settings: LanguageSettings | None = None,
) -> InstructionNormalizationService:
    return InstructionNormalizationService(
        LanguageDetectionService(detection or HeuristicLanguageDetectionProvider()),
        InstructionTranslationService(
            primary or GlossaryTranslationProvider(),
            fallback,
        ),
        settings or LanguageSettings(),
    )


@pytest.mark.parametrize(
    ("expected_language", "text", "canonical_terms"),
    [
        ("en", ENGLISH, ("red", "blue", "box")),
        (
            "am",
            "ቀይ ሳጥኑን ወደ ሰማያዊ ሳጥን አስቀምጥ",
            ("red", "blue", "box"),
        ),
        (
            "om",
            "balleessa diimaa sanduuqa cuqulisaatti geessi",
            ("red", "blue"),
        ),
        (
            "fr",
            "dépose la boîte rouge dans le bac bleu",
            ("red", "blue", "box"),
        ),
        (
            "ar",
            "ضع الصندوق الأحمر في الحاوية الزرقاء",
            ("red", "blue"),
        ),
    ],
)
def test_each_supported_language_normalizes_to_canonical_english(
    expected_language: str,
    text: str,
    canonical_terms: tuple[str, ...],
) -> None:
    normalizer = make_normalizer()

    result = normalizer.normalize(text)

    assert result.original_text == text
    assert result.detected_language == expected_language
    assert result.language_supported is True
    assert result.review_status == "accepted"
    assert result.error_code is None
    assert result.requires_confirmation is False
    assert result.canonical_english
    canonical = result.canonical_english.casefold()
    for term in canonical_terms:
        assert term in canonical


def test_english_input_is_passed_through_without_translation() -> None:
    result = make_normalizer().normalize(ENGLISH)

    assert result.canonical_english == ENGLISH
    assert result.detected_language == "en"
    assert result.translation_provider == "passthrough"
    assert result.translation_model == "none"
    assert result.review_status == "accepted"


def test_text_and_voice_normalization_agree_for_english() -> None:
    normalizer = make_normalizer()

    typed = normalizer.normalize(ENGLISH, modality="text")
    spoken = normalizer.normalize(
        ENGLISH,
        modality="voice",
        transcript_confidence=0.95,
    )

    assert typed.canonical_english == spoken.canonical_english == ENGLISH
    assert typed.requires_confirmation is False
    assert spoken.requires_confirmation is False


def test_mixed_language_input_requires_confirmation_and_preserves_original() -> None:
    result = make_normalizer().normalize(MIXED)

    assert result.original_text == MIXED
    assert result.detected_language in {"am", "ar"}
    assert result.canonical_english is not None
    assert result.review_status == "needs_confirmation"
    assert result.requires_confirmation is True
    assert "code_switching_detected" in result.notes


def test_unsupported_language_fails_without_partial_translation() -> None:
    result = make_normalizer().normalize("возьми красную коробку")

    assert result.detected_language == "ru"
    assert result.language_supported is False
    assert result.canonical_english is None
    assert result.review_status == "failed"
    assert result.error_code == "unsupported_language"


def test_authoritative_unsupported_language_hint_is_rejected() -> None:
    result = make_normalizer().normalize(ENGLISH, language_hint="es")

    assert result.detected_language == "es"
    assert result.canonical_english is None
    assert result.error_code == "unsupported_language"


def test_soft_unsupported_language_hint_is_ignored_for_voice() -> None:
    result = make_normalizer().normalize(
        "dépose la boîte rouge dans le bac bleu",
        modality="voice",
        language_hint="es",
        language_hint_authoritative=False,
    )

    assert result.detected_language == "fr"
    assert result.canonical_english is not None
    assert result.error_code is None
    assert "ignored_unsupported_language_hint" in result.notes


def test_low_detection_confidence_requires_confirmation() -> None:
    normalizer = make_normalizer(
        detection=StaticDetectionProvider(
            LanguageDetectionResult(
                language="fr",
                confidence=0.2,
                alternatives=(("fr", 1.0),),
            )
        )
    )

    result = normalizer.normalize("dépose la boîte rouge dans le bac bleu")

    assert result.detected_language == "fr"
    assert result.requires_confirmation is True
    assert result.review_status == "needs_confirmation"
    assert "low_detection_confidence" in result.notes


def test_low_transcript_confidence_requires_confirmation() -> None:
    result = make_normalizer().normalize(
        ENGLISH,
        modality="voice",
        transcript_confidence=0.1,
    )

    assert result.requires_confirmation is True
    assert "low_transcript_confidence" in result.notes


def test_empty_input_fails_cleanly() -> None:
    result = make_normalizer().normalize("   ")

    assert result.review_status == "failed"
    assert result.error_code == "empty_input"
    assert result.canonical_english is None


def test_translation_timeout_is_reported_as_failure() -> None:
    normalizer = make_normalizer(
        primary=FakeTranslationProvider(error=LanguageProviderTimeout("slow"))
    )

    result = normalizer.normalize("ضع الصندوق الأحمر في الحاوية الزرقاء")

    assert result.review_status == "failed"
    assert result.error_code == "translation_timeout"
    assert result.canonical_english is None


def test_detection_timeout_without_hint_is_reported_as_failure() -> None:
    normalizer = make_normalizer(
        detection=StaticDetectionProvider(error=LanguageProviderTimeout("slow"))
    )

    result = normalizer.normalize(ENGLISH)

    assert result.review_status == "failed"
    assert result.error_code == "detection_timeout"
    assert result.canonical_english is None


def test_detection_timeout_with_hint_requires_confirmation() -> None:
    normalizer = make_normalizer(
        detection=StaticDetectionProvider(error=LanguageProviderTimeout("slow"))
    )

    result = normalizer.normalize(ENGLISH, language_hint="en")

    assert result.detected_language == "en"
    assert result.canonical_english == ENGLISH
    assert result.requires_confirmation is True
    assert "detection_timeout" in result.notes


def test_translation_unavailable_falls_back_to_glossary() -> None:
    normalizer = make_normalizer(
        primary=DisabledTranslationProvider(),
        fallback=GlossaryTranslationProvider(),
    )

    result = normalizer.normalize("ضع الصندوق الأحمر في الحاوية الزرقاء")

    assert result.review_status == "accepted"
    assert result.canonical_english is not None
    assert result.translation_provider == "glossary"
    assert "fallback_translation_provider_used" in result.notes
    assert any(note.startswith("primary_error:") for note in result.notes)


def test_empty_translation_is_reported_as_failure() -> None:
    normalizer = make_normalizer(
        primary=FakeTranslationProvider(result=TranslationResult(text="   "))
    )

    result = normalizer.normalize("ضع الصندوق الأحمر في الحاوية الزرقاء")

    assert result.review_status == "failed"
    assert result.error_code == "empty_translation"
    assert result.canonical_english is None


def test_identifiers_colors_and_numbers_are_preserved() -> None:
    result = make_normalizer().normalize(
        "dépose le box-A12 rouge dans le bac bleu 3"
    )

    assert result.canonical_english is not None
    assert "box-A12" in result.canonical_english
    assert "red" in result.canonical_english
    assert "blue" in result.canonical_english
    assert "3" in result.canonical_english
    assert result.review_status == "accepted"


def test_default_factories_are_offline_and_deterministic() -> None:
    settings = LanguageSettings()

    detection = create_language_detection_provider(settings)
    primary, fallback = create_translation_providers(settings)

    assert isinstance(detection, HeuristicLanguageDetectionProvider)
    assert isinstance(primary, GlossaryTranslationProvider)
    assert fallback is None
    assert detection.model == "script-keyword-v1"
    assert primary.model == "glossary-v1"


def test_openai_compatible_provider_requires_configuration() -> None:
    settings = LanguageSettings(
        detection_provider="openai",
        detection_model="gpt-4o-mini",
        base_url="",
    )
    detection = create_language_detection_provider(settings)

    with pytest.raises(LanguageProviderUnavailable):
        detection.detect(
            ENGLISH,
            allowed_languages=("en",),
            timeout_seconds=1.0,
        )
