from __future__ import annotations

from base64 import b64encode

from mobimind.adapters.speech.tts_provider import (
    TextToSpeechProvider,
    TtsInvalidResponse,
    TtsProviderError,
    TtsTimeout,
    TtsUnavailable,
    TtsUnsupportedLanguage,
)
from mobimind.core.config import TextToSpeechSettings
from mobimind.domain.languages import SUPPORTED_LANGUAGE_CODES, normalize_language_code
from mobimind.schemas.speech import TextToSpeechResponse
from mobimind.services.speech.translation import InstructionTranslationService


class SpeechSynthesisService:
    def __init__(
        self,
        provider: TextToSpeechProvider,
        settings: TextToSpeechSettings,
        translation_service: InstructionTranslationService,
    ) -> None:
        self.provider = provider
        self.settings = settings
        self.translation_service = translation_service

    def synthesize(
        self,
        text: str,
        *,
        language: str | None = None,
        voice: str | None = None,
        speaking_rate: float | None = None,
        audio_format: str | None = None,
    ) -> TextToSpeechResponse:
        target_language = normalize_language_code(language) or "en"
        if target_language not in SUPPORTED_LANGUAGE_CODES:
            raise TtsUnsupportedLanguage(
                f"Unsupported text-to-speech language: {target_language}"
            )
        if target_language not in self.settings.supported_languages:
            raise TtsUnsupportedLanguage(
                f"TTS provider is not configured for language: {target_language}"
            )

        spoken_text = text
        if target_language != "en":
            translation = self.translation_service.translate(
                text,
                source_language="en",
                target_language=target_language,
                timeout_seconds=self.settings.timeout_seconds,
            )
            if translation.error_code is None and translation.text:
                spoken_text = translation.text

        selected_format = (
            audio_format or self.settings.audio_format
        ).strip().lower()
        if selected_format not in {"mp3", "wav", "opus", "aac", "flac"}:
            raise TtsInvalidResponse(
                f"Unsupported audio format: {selected_format}"
            )
        result = self.provider.synthesize(
            spoken_text,
            language=target_language,
            voice=(
                voice.strip()
                if voice and voice.strip()
                else dict(self.settings.voice_by_language).get(
                    target_language,
                    self.settings.default_voice,
                )
            ),
            speaking_rate=speaking_rate or self.settings.speaking_rate,
            audio_format=selected_format,
            timeout_seconds=self.settings.timeout_seconds,
        )
        return TextToSpeechResponse(
            text=spoken_text,
            language=target_language,
            voice=result.voice,
            provider=self.provider.name,
            model=self.provider.model,
            audio_format=result.audio_format,
            content_type=result.content_type,
            audio_base64=b64encode(result.audio).decode("ascii"),
        )