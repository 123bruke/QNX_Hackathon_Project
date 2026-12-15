from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

from mobimind.domain.languages import (
    SUPPORTED_LANGUAGE_CODES,
    normalize_language_code,
)

DEFAULT_STT_MAX_AUDIO_BYTES = 10 * 1024 * 1024
DEFAULT_STT_MIN_DURATION_MS = 250
DEFAULT_STT_MAX_DURATION_MS = 60_000
DEFAULT_SUPPORTED_LANGUAGES = SUPPORTED_LANGUAGE_CODES


BACKEND_ENV_FILE = Path(__file__).resolve().parents[3] / ".env"
load_dotenv(BACKEND_ENV_FILE, override=False)


@dataclass(frozen=True)
class TextToSpeechSettings:
    provider: str = "pyttsx3"
    base_url: str = ""
    api_key: str = ""
    model: str = "system-voice"
    default_voice: str = ""
    voice_by_language: tuple[tuple[str, str], ...] = ()
    speaking_rate: float = 1.0
    audio_format: str = "wav"
    timeout_seconds: float = 20.0
    supported_languages: tuple[str, ...] = SUPPORTED_LANGUAGE_CODES


@dataclass(frozen=True)
class SpeechToTextSettings:
    provider: str = "faster_whisper"
    base_url: str = ""
    api_key: str = ""
    model: str = "small"
    device: str = "cpu"
    compute_type: str = "int8"
    timeout_seconds: float = 30.0
    max_audio_bytes: int = DEFAULT_STT_MAX_AUDIO_BYTES
    min_duration_ms: int = DEFAULT_STT_MIN_DURATION_MS
    max_duration_ms: int = DEFAULT_STT_MAX_DURATION_MS


def _env_int(env: Mapping[str, str], name: str, default: int) -> int:
    raw = env.get(name)
    if raw is None or not raw.strip():
        return default
    try:
        return int(raw)
    except ValueError:
        return default


def _env_float(env: Mapping[str, str], name: str, default: float) -> float:
    raw = env.get(name)
    if raw is None or not raw.strip():
        return default
    try:
        return float(raw)
    except ValueError:
        return default


def _env_bool(env: Mapping[str, str], name: str, default: bool) -> bool:
    raw = env.get(name)
    if raw is None or not raw.strip():
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class LanguageSettings:
    supported_languages: tuple[str, ...] = DEFAULT_SUPPORTED_LANGUAGES
    detection_provider: str = "heuristic"
    detection_model: str = "script-keyword-v1"
    translation_provider: str = "glossary"
    translation_model: str = "glossary-v1"
    fallback_translation_provider: str = ""
    fallback_translation_model: str = ""
    base_url: str = ""
    api_key: str = ""
    timeout_seconds: float = 15.0
    min_detection_confidence: float = 0.55
    min_transcript_confidence: float = 0.35
    require_confirmation_on_code_switching: bool = True


def _parse_supported_languages(raw: str) -> tuple[str, ...]:
    codes: list[str] = []
    for part in raw.split(","):
        code = normalize_language_code(part)
        if (
            code is not None
            and code in SUPPORTED_LANGUAGE_CODES
            and code not in codes
        ):
            codes.append(code)
    return tuple(codes) or DEFAULT_SUPPORTED_LANGUAGES


def load_language_settings(
    env: Mapping[str, str] | None = None,
) -> LanguageSettings:
    source = os.environ if env is None else env
    translation_provider = (
        source.get("MOBIMIND_TRANSLATION_PROVIDER", "glossary").strip().lower()
        or "glossary"
    )
    translation_model = (
        source.get("MOBIMIND_TRANSLATION_MODEL", "glossary-v1").strip()
        or "glossary-v1"
    )
    return LanguageSettings(
        supported_languages=_parse_supported_languages(
            source.get("MOBIMIND_SUPPORTED_LANGUAGES", ",".join(DEFAULT_SUPPORTED_LANGUAGES))
        ),
        detection_provider=(
            source.get("MOBIMIND_LANGUAGE_DETECTION_PROVIDER", "heuristic")
            .strip()
            .lower()
            or "heuristic"
        ),
        detection_model=(
            source.get("MOBIMIND_LANGUAGE_DETECTION_MODEL", "script-keyword-v1")
            .strip()
            or "script-keyword-v1"
        ),
        translation_provider=translation_provider,
        translation_model=translation_model,
        fallback_translation_provider=(
            source.get("MOBIMIND_TRANSLATION_FALLBACK_PROVIDER", "").strip().lower()
        ),
        fallback_translation_model=(
            source.get("MOBIMIND_TRANSLATION_FALLBACK_MODEL", "glossary-v1").strip()
            or "glossary-v1"
        ),
        base_url=source.get("MOBIMIND_LANGUAGE_BASE_URL", "").strip(),
        api_key=source.get("MOBIMIND_LANGUAGE_API_KEY", "").strip(),
        timeout_seconds=max(
            0.1,
            _env_float(source, "MOBIMIND_LANGUAGE_TIMEOUT_SECONDS", 15.0),
        ),
        min_detection_confidence=_env_float(
            source, "MOBIMIND_MIN_DETECTION_CONFIDENCE", 0.55
        ),
        min_transcript_confidence=_env_float(
            source, "MOBIMIND_MIN_TRANSCRIPT_CONFIDENCE", 0.35
        ),
        require_confirmation_on_code_switching=_env_bool(
            source, "MOBIMIND_REQUIRE_CONFIRMATION_ON_CODE_SWITCHING", True
        ),
    )


def load_speech_settings(
    env: Mapping[str, str] | None = None,
) -> SpeechToTextSettings:
    source = os.environ if env is None else env
    provider = source.get("MOBIMIND_STT_PROVIDER", "faster_whisper").strip().lower()
    return SpeechToTextSettings(
        provider=provider or "disabled",
        base_url=source.get("MOBIMIND_STT_BASE_URL", "").strip(),
        api_key=source.get("MOBIMIND_STT_API_KEY", "").strip(),
        model=source.get("MOBIMIND_STT_MODEL", "small").strip() or "small",
        device=source.get("MOBIMIND_STT_DEVICE", "cpu").strip() or "cpu",
        compute_type=(
            source.get("MOBIMIND_STT_COMPUTE_TYPE", "int8").strip() or "int8"
        ),
        timeout_seconds=max(
            0.1,
            _env_float(source, "MOBIMIND_STT_TIMEOUT_SECONDS", 30.0),
        ),
        max_audio_bytes=max(
            1,
            _env_int(source, "MOBIMIND_STT_MAX_AUDIO_BYTES", DEFAULT_STT_MAX_AUDIO_BYTES),
        ),
        min_duration_ms=max(
            0,
            _env_int(source, "MOBIMIND_STT_MIN_DURATION_MS", DEFAULT_STT_MIN_DURATION_MS),
        ),
        max_duration_ms=max(
            0,
            _env_int(source, "MOBIMIND_STT_MAX_DURATION_MS", DEFAULT_STT_MAX_DURATION_MS),
        ),
    )


def load_tts_settings(
    env: Mapping[str, str] | None = None,
) -> TextToSpeechSettings:
    source = os.environ if env is None else env
    supported = _parse_supported_languages(
        source.get(
            "MOBIMIND_TTS_SUPPORTED_LANGUAGES",
            ",".join(DEFAULT_SUPPORTED_LANGUAGES),
        )
    )
    voice_by_language: list[tuple[str, str]] = []
    for code in supported:
        voice = source.get(
            f"MOBIMIND_TTS_VOICE_{code.upper()}",
            "",
        ).strip()
        if voice:
            voice_by_language.append((code, voice))

    audio_format = (
        source.get("MOBIMIND_TTS_AUDIO_FORMAT", "wav").strip().lower()
        or "wav"
    )
    supported_format_types = {"mp3", "wav", "opus", "aac", "flac"}
    if audio_format not in supported_format_types:
        audio_format = "mp3"
    return TextToSpeechSettings(
        provider=(
            source.get("MOBIMIND_TTS_PROVIDER", "pyttsx3").strip().lower()
            or "pyttsx3"
        ),
        base_url=source.get("MOBIMIND_TTS_BASE_URL", "").strip(),
        api_key=source.get("MOBIMIND_TTS_API_KEY", "").strip(),
        model=source.get("MOBIMIND_TTS_MODEL", "system-voice").strip()
        or "system-voice",
        default_voice=(
            source.get("MOBIMIND_TTS_VOICE", "").strip()
        ),
        voice_by_language=tuple(voice_by_language),
        speaking_rate=max(
            0.25,
            min(4.0, _env_float(source, "MOBIMIND_TTS_SPEAKING_RATE", 1.0)),
        ),
        audio_format=audio_format,
        timeout_seconds=max(
            0.1,
            _env_float(source, "MOBIMIND_TTS_TIMEOUT_SECONDS", 20.0),
        ),
        supported_languages=supported,
    )
