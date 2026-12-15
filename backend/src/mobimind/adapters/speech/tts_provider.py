from __future__ import annotations

import json
import re
import socket
import tempfile
from dataclasses import dataclass
from pathlib import Path
from threading import Lock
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


class SystemVoiceTextToSpeechProvider:
    name = "pyttsx3"
    model = "system-voice"

    def __init__(self, settings: TextToSpeechSettings) -> None:
        self.settings = settings
        self._lock = Lock()

    @staticmethod
    def _language_code(voice: object) -> str | None:
        language_values = getattr(voice, "languages", ())
        for value in language_values:
            raw_value = (
                value.decode("utf-8", errors="ignore")
                if isinstance(value, bytes)
                else str(value)
            )
            match = re.search(r"([a-z]{2,3})(?:[-_][a-z]{2,4})?", raw_value, re.I)
            if match:
                return normalize_language_code(match.group(1))
        return None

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
        del timeout_seconds
        language = normalize_language_code(language) or ""
        if language not in SUPPORTED_LANGUAGE_CODES:
            raise TtsUnsupportedLanguage(
                f"Unsupported text-to-speech language: {language or 'unknown'}"
            )
        if audio_format != "wav":
            raise TtsInvalidResponse("The local system voice provider supports WAV only")
        try:
            import pyttsx3
        except ImportError as error:
            raise TtsUnavailable(
                "Install the local-ai extra to use local system voices"
            ) from error

        with self._lock:
            engine = pyttsx3.init()
            voices = engine.getProperty("voices")
            requested_voice = voice.strip().casefold()
            selected = next(
                (
                    item
                    for item in voices
                    if requested_voice
                    and requested_voice
                    in {
                        str(getattr(item, "id", "")).casefold(),
                        str(getattr(item, "name", "")).casefold(),
                    }
                    and self._language_code(item) == language
                ),
                None,
            )
            if selected is None:
                selected = next(
                    (
                        item
                        for item in voices
                        if self._language_code(item) == language
                    ),
                    None,
                )
            if selected is None:
                raise TtsUnsupportedLanguage(
                    f"No installed system voice supports language: {language}"
                )

            with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as output:
                audio_path = Path(output.name)
            try:
                engine.setProperty("voice", selected.id)
                rate = max(50, round(200 * max(0.25, min(4.0, speaking_rate))))
                engine.setProperty("rate", rate)
                engine.save_to_file(text, str(audio_path))
                engine.runAndWait()
                audio = audio_path.read_bytes()
            finally:
                audio_path.unlink(missing_ok=True)
                engine.stop()

        if not audio:
            raise TtsInvalidResponse("The local system voice produced no audio")
        return TtsResult(
            audio=audio,
            content_type="audio/wav",
            language=language,
            voice=str(getattr(selected, "name", selected.id)),
            audio_format="wav",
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
    if provider_name in {"pyttsx3", "system", "local"}:
        return SystemVoiceTextToSpeechProvider(settings)
    if provider_name in {"openai", "openai_compatible"}:
        return OpenAICompatibleTextToSpeechProvider(settings)
    raise ValueError(f"Unsupported MOBIMIND_TTS_PROVIDER: {settings.provider}")