from __future__ import annotations

from datetime import datetime, timezone

from mobimind.core.config import LanguageSettings
from mobimind.domain.languages import (
    DEFAULT_TARGET_LANGUAGE,
    normalize_language_code,
)
from mobimind.domain.robotics_glossary import (
    expected_canonical_terms,
    identifier_tokens,
)
from mobimind.schemas.instruction import InputModality, NormalizedInstruction
from mobimind.services.speech.language_detection import (
    DetectionOutcome,
    LanguageDetectionService,
)
from mobimind.services.speech.translation import (
    InstructionTranslationService,
    TranslationOutcome,
)

_COLOR_CATEGORY = "color"
_EVIDENCE_CATEGORIES = frozenset(
    {"command", "object", "color", "number", "direction"}
)


class InstructionNormalizationService:
    def __init__(
        self,
        detection_service: LanguageDetectionService,
        translation_service: InstructionTranslationService,
        settings: LanguageSettings,
    ) -> None:
        self.detection_service = detection_service
        self.translation_service = translation_service
        self.settings = settings

    def normalize(
        self,
        text: str,
        *,
        modality: InputModality = "text",
        language_hint: str | None = None,
        language_hint_authoritative: bool = True,
        transcript_confidence: float | None = None,
    ) -> NormalizedInstruction:
        timestamp = datetime.now(timezone.utc)
        supported = set(self.settings.supported_languages)
        notes: list[str] = []
        hint = normalize_language_code(language_hint)
        ignored_hint: str | None = None

        if hint is not None and hint not in supported:
            if language_hint_authoritative:
                return self._failed(
                    text,
                    modality,
                    timestamp,
                    detected_language=hint,
                    language_supported=False,
                    provider=None,
                    notes=["unsupported_language_hint"],
                    error_code="unsupported_language",
                )
            notes.append("ignored_unsupported_language_hint")
            ignored_hint = hint
            hint = None
        if not text.strip():
            return self._failed(
                text,
                modality,
                timestamp,
                detected_language=hint,
                language_supported=hint in supported if hint else False,
                provider=None,
                notes=["empty_input"],
                error_code="empty_input",
            )

        detection = self.detection_service.detect(
            text,
            language_hint=hint,
            timeout_seconds=self.settings.timeout_seconds,
        )
        notes.extend(detection.notes)
        detected = detection.language
        if (
            ignored_hint is not None
            and detected == ignored_hint
            and detection.error_code is not None
        ):
            detected = None

        if hint is not None and hint in supported:
            if detected is None:
                detected = hint
                notes.append("language_hint_used")
            elif detected != hint and language_hint_authoritative:
                notes.append("language_hint_conflict")
                detected = hint
            elif (
                detected != hint
                and detection.confidence is not None
                and detection.confidence < self.settings.min_detection_confidence
            ):
                detected = hint
                notes.append("language_hint_used_low_confidence")

        if detected is None:
            if detection.error_code is not None:
                return self._failed(
                    text,
                    modality,
                    timestamp,
                    detected_language=None,
                    language_supported=False,
                    detection=detection,
                    provider=None,
                    notes=notes + [detection.error_code],
                    error_code=detection.error_code,
                )
            return self._failed(
                text,
                modality,
                timestamp,
                detected_language=None,
                language_supported=False,
                detection=detection,
                provider=None,
                notes=notes + ["language_undetermined"],
                error_code="language_undetermined",
            )

        detected = normalize_language_code(detected)
        language_supported = detected in supported
        if not language_supported:
            return self._failed(
                text,
                modality,
                timestamp,
                detected_language=detected,
                language_supported=False,
                detection=detection,
                provider=None,
                notes=notes + ["unsupported_language"],
                error_code="unsupported_language",
            )

        confidence = _clamped_confidence(detection.confidence)
        requires_confirmation = False
        if confidence is not None and confidence < self.settings.min_detection_confidence:
            requires_confirmation = True
            notes.append("low_detection_confidence")
        if detection.error_code is not None:
            requires_confirmation = True
            notes.append(detection.error_code)
        if (
            self.settings.require_confirmation_on_code_switching
            and _is_code_switching(detection, supported)
        ):
            requires_confirmation = True
            notes.append("code_switching_detected")
        if modality == "voice":
            transcript_confidence = _clamped_confidence(transcript_confidence)
            if (
                transcript_confidence is not None
                and transcript_confidence
                < self.settings.min_transcript_confidence
            ):
                requires_confirmation = True
                notes.append("low_transcript_confidence")

        canonical: str | None
        if detected == "en":
            canonical = text
            translation_provider = "passthrough"
            translation_model = "none"
        else:
            translation = self.translation_service.translate(
                text,
                source_language=detected,
                target_language=DEFAULT_TARGET_LANGUAGE,
                timeout_seconds=self.settings.timeout_seconds,
            )
            if translation.error_code is not None:
                return self._failed(
                    text,
                    modality,
                    timestamp,
                    detected_language=detected,
                    language_supported=True,
                    detection=detection,
                    provider=translation,
                    notes=notes + [translation.error_code],
                    error_code=translation.error_code,
                )
            canonical = (translation.text or "").strip()
            translation_provider = translation.provider
            translation_model = translation.model
            notes.extend(translation.notes)
            if translation.ambiguous:
                requires_confirmation = True
                notes.append("ambiguous_translation")
            if translation.fallback_used:
                notes.append("fallback_translation_provider_used")
            missing = _missing_preserved_terms(text, detected, canonical)
            if missing:
                requires_confirmation = True
                notes.append("translation_lost_terms:" + ",".join(missing))

        if not canonical:
            return self._failed(
                text,
                modality,
                timestamp,
                detected_language=detected,
                language_supported=True,
                detection=detection,
                provider=None,
                notes=notes + ["empty_translation"],
                error_code="empty_translation",
            )

        return NormalizedInstruction(
            original_text=text,
            input_modality=modality,
            detected_language=detected,
            detection_confidence=confidence,
            language_supported=True,
            canonical_english=canonical,
            detection_provider=detection.provider,
            detection_model=detection.model,
            translation_provider=translation_provider,
            translation_model=translation_model,
            timestamp=timestamp,
            requires_confirmation=requires_confirmation,
            review_status="needs_confirmation" if requires_confirmation else "accepted",
            notes=_dedupe(notes),
            error_code=None,
        )

    def _failed(
        self,
        text: str,
        modality: InputModality,
        timestamp: datetime,
        *,
        detected_language: str | None,
        language_supported: bool,
        provider: TranslationOutcome | None = None,
        detection: DetectionOutcome | None = None,
        notes: list[str],
        error_code: str,
    ) -> NormalizedInstruction:
        return NormalizedInstruction(
            original_text=text,
            input_modality=modality,
            detected_language=detected_language,
            detection_confidence=(
                _clamped_confidence(detection.confidence)
                if detection is not None
                else None
            ),
            language_supported=language_supported,
            canonical_english=None,
            detection_provider=detection.provider if detection is not None else None,
            detection_model=detection.model if detection is not None else None,
            translation_provider=provider.provider if provider is not None else None,
            translation_model=provider.model if provider is not None else None,
            timestamp=timestamp,
            requires_confirmation=False,
            review_status="failed",
            notes=_dedupe(notes),
            error_code=error_code,
        )


def _clamped_confidence(value: float | None) -> float | None:
    if value is None:
        return None
    return max(0.0, min(1.0, float(value)))


def _is_code_switching(
    detection: DetectionOutcome,
    supported: set[str],
) -> bool:
    significant = [
        code
        for code, confidence in detection.alternatives
        if confidence >= 0.2 and code in supported
    ]
    return len(set(significant)) >= 2


def _missing_preserved_terms(
    original: str,
    source_language: str,
    canonical: str,
) -> list[str]:
    canonical_lower = canonical.casefold()
    missing: list[str] = []
    for identifier in identifier_tokens(original):
        if identifier.casefold() not in canonical_lower:
            missing.append(identifier)
    expected = expected_canonical_terms(original, source_language)
    for term, category in expected.items():
        if category not in _EVIDENCE_CATEGORIES:
            continue
        if category != _COLOR_CATEGORY and category not in {"number", "direction"}:
            continue
        if term.casefold() not in canonical_lower:
            missing.append(term)
    return list(dict.fromkeys(missing))


def _dedupe(notes: list[str]) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for note in notes:
        if not note or note in seen:
            continue
        seen.add(note)
        result.append(note)
    return result[:32]
