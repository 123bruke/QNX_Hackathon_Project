from __future__ import annotations

import base64

import pytest
from fastapi.testclient import TestClient

from mobimind.adapters.speech.translation_provider import (
    GlossaryTranslationProvider,
)
from mobimind.adapters.speech.tts_provider import (
    TextToSpeechProvider,
    TtsTimeout,
    TtsUnavailable,
    TtsUnsupportedLanguage,
)
from mobimind.core.config import TextToSpeechSettings
from mobimind.main import create_app
from mobimind.services.robot_state.state_manager import RobotStateManager
from mobimind.services.speech.synthesis import SpeechSynthesisService
from mobimind.services.speech.translation import InstructionTranslationService


class FakeTtsProvider:
    name = "fake"
    model = "fake-tts-v1"

    def __init__(self, error: Exception | None = None) -> None:
        self.error = error
        self.calls: list[dict[str, object]] = []

    def synthesize(
        self,
        text: str,
        *,
        language: str,
        voice: str,
        speaking_rate: float,
        audio_format: str,
        timeout_seconds: float,
    ) -> object:
        self.calls.append(
            {
                "text": text,
                "language": language,
                "voice": voice,
                "speakingRate": speaking_rate,
                "audioFormat": audio_format,
                "timeout": timeout_seconds,
            }
        )
        if self.error is not None:
            raise self.error
        from mobimind.adapters.speech.tts_provider import TtsResult

        return TtsResult(
            audio=b"fake-audio",
            content_type="audio/mpeg",
            language=language,
            voice=voice,
            audio_format=audio_format,
        )


def make_service(
    provider: TextToSpeechProvider | None = None,
) -> SpeechSynthesisService:
    provider = provider or FakeTtsProvider()
    settings = TextToSpeechSettings(
        provider="fake",
        default_voice="alloy",
        voice_by_language=(
            ("en", "alloy"),
            ("am", "nova"),
            ("om", "nova"),
            ("fr", "shimmer"),
            ("ar", "onyx"),
        ),
        speaking_rate=1.0,
        audio_format="mp3",
        timeout_seconds=5.0,
        supported_languages=("en", "am", "om", "fr", "ar"),
    )
    return SpeechSynthesisService(
        provider,
        settings,
        InstructionTranslationService(
            GlossaryTranslationProvider(),
        ),
    )


@pytest.mark.parametrize(
    ("language", "expected_text"),
    [
        ("en", "Instruction received."),
        ("am", "መመሪያ ተቀብሏል።"),
        ("om", "Qajeelfamni fudhatameera."),
        ("fr", "Instruction reçue."),
        ("ar", "تم استلام التعليمات."),
    ],
)
def test_supported_languages_translate_and_synthesize(
    language: str,
    expected_text: str,
) -> None:
    provider = FakeTtsProvider()
    response = make_service(provider).synthesize(
        "Instruction received.",
        language=language,
    )

    assert response.language == language
    assert response.text == expected_text
    assert response.audio_base64 == base64.b64encode(b"fake-audio").decode("ascii")
    assert provider.calls[0]["language"] == language


def test_voice_selection_and_settings_are_forwarded() -> None:
    provider = FakeTtsProvider()
    response = make_service(provider).synthesize(
        "Low battery.",
        language="fr",
        voice="custom-fr",
        speaking_rate=1.25,
        audio_format="wav",
    )

    assert response.voice == "custom-fr"
    assert provider.calls[0]["speakingRate"] == 1.25
    assert provider.calls[0]["audioFormat"] == "wav"


def test_provider_unavailable_and_timeout_are_reported() -> None:
    with pytest.raises(TtsUnavailable):
        make_service(FakeTtsProvider(TtsUnavailable("offline"))).synthesize(
            "Task failed.",
            language="en",
        )
    with pytest.raises(TtsTimeout):
        make_service(FakeTtsProvider(TtsTimeout("slow"))).synthesize(
            "Task failed.",
            language="en",
        )


def test_unsupported_language_is_rejected() -> None:
    with pytest.raises(TtsUnsupportedLanguage):
        make_service().synthesize("Task failed.", language="de")


def test_backend_synthesis_endpoint_returns_base64_audio_and_text() -> None:
    provider = FakeTtsProvider()
    settings = TextToSpeechSettings(
        provider="fake",
        supported_languages=("en",),
        default_voice="alloy",
    )
    manager = RobotStateManager(robot_id="test-robot")
    client = TestClient(
        create_app(
            manager,
            tts_provider=provider,
            tts_settings=settings,
        )
    )
    response = client.post(
        "/api/v1/speech/synthesis",
        json={"text": "Instruction received.", "language": "en"},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["text"] == "Instruction received."
    assert body["language"] == "en"
    assert body["audioBase64"] == "ZmFrZS1hdWRpbw=="
