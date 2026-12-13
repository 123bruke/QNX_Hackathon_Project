from __future__ import annotations

import json
import socket
from dataclasses import dataclass
from typing import Protocol
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from mobimind.core.config import TextToSpeechSettings
from mobimind.domain.languages import SUPPORTED_LANGUAGE_CODES, normalize_language_code


class TtsProviderError(RuntimeError):
    pass


class TtsUnavailable(TtsProviderError):
    pass


class TtsTimeout(TtsProviderError):
    pass


class TtsUnsupportedLanguage(TtsProviderError):
    pass


class TtsInvalidResponse(TtsProviderError):
    pass


@dataclass(frozen=True)
class TtsResult:
    audio: bytes
    content_type: str
    language: str
    voice: str
    audio_format: str


class TextToSpeechProvider(Protocol):
    name: str
    model: str

    def synthesize(
        self,
        text: str,
        *,
        language: str,
        voice: str,
        speaking_rate: float,
        audio_format: str,
        timeout_seconds: float,
    ) -> TtsResult: ...


class DisabledTextToSpeechProvider:
    name = "disabled"
    model = "none"

    def synthesize(
        self,
        text: str,
        *,
        language: str,
        voice: str,
        speaking_rate: float,
        audio_format: str,
        timeout_seconds: float,
    ) -> TtsResult:
        raise TtsUnavailable(
            "No text-to-speech provider is configured; set MOBIMIND_TTS_PROVIDER"
        )


class OpenAICompatibleTextToSpeechProvider:
    name = "openai_compatible"

    def __init__(self, settings: TextToSpeechSettings) -> None:
        self.settings = settings
        self.model = settings.model
        self._voice_by_language = dict(settings.voice_by_language)

    def synthesize(
        self,
        text: str,
        *,
        language: str,
        voice: str,
        speaking_rate: float,
        audio_format: str,
        timeout_seconds: float,
    ) -> TtsResult:
        language = normalize_language_code(language) or ""
        if language not in SUPPORTED_LANGUAGE_CODES:
            raise TtsUnsupportedLanguage(
                f"Unsupported text-to-speech language: {language or 'unknown'}"
            )
        if language not in self.settings.supported_languages:
            raise TtsUnsupportedLanguage(
                f"TTS provider is not configured for language: {language}"
            )
        if not self.settings.base_url or not self.settings.model:
            raise TtsUnavailable(
                "OpenAI-compatible TTS requires MOBIMIND_TTS_BASE_URL "
                "and MOBIMIND_TTS_MODEL"
            )
        selected_voice = (
            self._voice_by_language.get(language)
            or voice.strip()
            or self.settings.default_voice
        )
        payload = json.dumps(
            {
                "model": self.settings.model,
                "input": text,
                "voice": selected_voice,
                "response_format": audio_format,
                "speed": max(0.25, min(4.0, speaking_rate)),
            },
            ensure_ascii=False,
        )
        request = Request(
            f"{self.settings.base_url.rstrip('/')}/audio/speech",
            data=payload.encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                **(
                    {"Authorization": f"Bearer {self.settings.api_key}"}
                    if self.settings.api_key
                    else {}
                ),
            },
            method="POST",
        )
        try:
            with urlopen(request, timeout=max(0.1, timeout_seconds)) as response:
                audio = response.read()
                content_type = response.headers.get_content_type()
        except HTTPError as error:
            raise TtsProviderError(
                f"TTS provider rejected the request with HTTP {error.code}"
            ) from error
        except (TimeoutError, socket.timeout) as error:
            raise TtsTimeout("Text-to-speech provider request timed out") from error
        except URLError as error:
            if isinstance(error.reason, (TimeoutError, socket.timeout)):
                raise TtsTimeout("Text-to-speech provider request timed out") from error
            raise TtsProviderError(
                f"TTS provider request failed: {error.reason}"
            ) from error
        except OSError as error:
            raise TtsProviderError(
                f"TTS provider request failed: {error}"
            ) from error
        if not audio:
            raise TtsInvalidResponse("TTS provider returned no audio")
        mime_type = content_type or {
            "mp3": "audio/mpeg",
            "wav": "audio/wav",
            "opus": "audio/ogg",
            "aac": "audio/aac",
            "flac": "audio/flac",
        }.get(audio_format, "application/octet-stream")
        return TtsResult(
            audio=audio,
            content_type=mime_type,
            language=language,
            voice=selected_voice,
            audio_format=audio_format,
        )


def create_tts_provider(settings: TextToSpeechSettings) -> TextToSpeechProvider:
    provider_name = settings.provider.strip().lower()
    if provider_name in {"", "disabled"}:
        return DisabledTextToSpeechProvider()
    if provider_name in {"openai", "openai_compatible"}:
        return OpenAICompatibleTextToSpeechProvider(settings)
    raise ValueError(f"Unsupported MOBIMIND_TTS_PROVIDER: {settings.provider}")