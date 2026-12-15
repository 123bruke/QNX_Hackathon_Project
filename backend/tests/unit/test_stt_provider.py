from __future__ import annotations

import json
import socket
import sys
from pathlib import Path
from types import SimpleNamespace
from urllib.error import HTTPError, URLError

import pytest

from mobimind.adapters.speech import stt_provider as module
from mobimind.adapters.speech.stt_provider import (
    FasterWhisperSpeechToTextProvider,
    OpenAICompatibleSpeechToTextProvider,
    SttInvalidResponse,
    SttProviderError,
    SttTimeout,
    SttUnavailable,
    _coerce_confidence,
    create_stt_provider,
)
from mobimind.core.config import SpeechToTextSettings


class FakeResponse:
    def __init__(self, payload: bytes) -> None:
        self.payload = payload

    def __enter__(self) -> FakeResponse:
        return self

    def __exit__(self, *args: object) -> None:
        return None

    def read(self) -> bytes:
        return self.payload


def test_openai_compatible_provider_posts_multipart_and_parses_language(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured: dict[str, object] = {}

    def fake_urlopen(request: object, timeout: float) -> FakeResponse:
        captured["url"] = request.full_url  # type: ignore[attr-defined]
        captured["headers"] = dict(request.header_items())  # type: ignore[attr-defined]
        captured["body"] = request.data  # type: ignore[attr-defined]
        captured["timeout"] = timeout
        return FakeResponse(
            json.dumps(
                {"text": "  put the red box in the blue bin  ", "language": "english"}
            ).encode("utf-8")
        )

    monkeypatch.setattr(module, "urlopen", fake_urlopen)
    provider = OpenAICompatibleSpeechToTextProvider(
        "http://127.0.0.1:9000/v1", "secret", "whisper-1"
    )

    result = provider.transcribe(
        b"audio-bytes",
        content_type="audio/webm",
        filename="voice.webm",
        timeout_seconds=12.5,
    )

    assert result.transcript == "  put the red box in the blue bin  "
    assert result.language == "english"
    assert result.confidence is None
    assert captured["url"] == "http://127.0.0.1:9000/v1/audio/transcriptions"
    assert captured["timeout"] == 12.5
    body = captured["body"]
    assert isinstance(body, bytes)
    assert b'name="model"' in body
    assert b"whisper-1" in body
    assert b'filename="voice.webm"' in body
    assert b"audio-bytes" in body
    headers = captured["headers"]
    assert isinstance(headers, dict)
    assert headers.get("Authorization") == "Bearer secret"


def test_provider_requires_base_url_and_model() -> None:
    provider = OpenAICompatibleSpeechToTextProvider("", "", "whisper-1")

    with pytest.raises(SttUnavailable):
        provider.transcribe(
            b"audio",
            content_type="audio/webm",
            filename="voice.webm",
            timeout_seconds=1,
        )


def test_timeout_is_mapped(monkeypatch: pytest.MonkeyPatch) -> None:
    def fake_urlopen(request: object, timeout: float) -> FakeResponse:
        raise TimeoutError("slow")

    monkeypatch.setattr(module, "urlopen", fake_urlopen)
    provider = OpenAICompatibleSpeechToTextProvider("http://host/v1", "", "m")

    with pytest.raises(SttTimeout):
        provider.transcribe(
            b"audio",
            content_type="audio/webm",
            filename="voice.webm",
            timeout_seconds=1,
        )


def test_urlerror_with_timeout_reason_is_mapped(monkeypatch: pytest.MonkeyPatch) -> None:
    def fake_urlopen(request: object, timeout: float) -> FakeResponse:
        raise URLError(socket.timeout("timed out"))

    monkeypatch.setattr(module, "urlopen", fake_urlopen)
    provider = OpenAICompatibleSpeechToTextProvider("http://host/v1", "", "m")

    with pytest.raises(SttTimeout):
        provider.transcribe(
            b"audio",
            content_type="audio/webm",
            filename="voice.webm",
            timeout_seconds=1,
        )


def test_network_failure_is_mapped(monkeypatch: pytest.MonkeyPatch) -> None:
    def fake_urlopen(request: object, timeout: float) -> FakeResponse:
        raise URLError("connection refused")

    monkeypatch.setattr(module, "urlopen", fake_urlopen)
    provider = OpenAICompatibleSpeechToTextProvider("http://host/v1", "", "m")

    with pytest.raises(SttProviderError):
        provider.transcribe(
            b"audio",
            content_type="audio/webm",
            filename="voice.webm",
            timeout_seconds=1,
        )


def test_http_error_is_mapped(monkeypatch: pytest.MonkeyPatch) -> None:
    def fake_urlopen(request: object, timeout: float) -> FakeResponse:
        raise HTTPError("http://host", 500, "server error", {}, None)

    monkeypatch.setattr(module, "urlopen", fake_urlopen)
    provider = OpenAICompatibleSpeechToTextProvider("http://host/v1", "", "m")

    with pytest.raises(SttProviderError):
        provider.transcribe(
            b"audio",
            content_type="audio/webm",
            filename="voice.webm",
            timeout_seconds=1,
        )


def test_invalid_json_and_missing_text_are_rejected(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    provider = OpenAICompatibleSpeechToTextProvider("http://host/v1", "", "m")

    monkeypatch.setattr(
        module,
        "urlopen",
        lambda request, timeout: FakeResponse(b"not json"),
    )
    with pytest.raises(SttInvalidResponse):
        provider.transcribe(
            b"audio",
            content_type="audio/webm",
            filename="voice.webm",
            timeout_seconds=1,
        )

    monkeypatch.setattr(
        module,
        "urlopen",
        lambda request, timeout: FakeResponse(b'{"language": "english"}'),
    )
    with pytest.raises(SttInvalidResponse):
        provider.transcribe(
            b"audio",
            content_type="audio/webm",
            filename="voice.webm",
            timeout_seconds=1,
        )


def test_confidence_is_clamped_to_unit_interval() -> None:
    assert _coerce_confidence(0.5) == 0.5
    assert _coerce_confidence(2) == 1.0
    assert _coerce_confidence(-1) == 0.0
    assert _coerce_confidence(True) is None
    assert _coerce_confidence("high") is None


def test_factory_selects_disabled_and_openai_providers() -> None:
    disabled = create_stt_provider(SpeechToTextSettings(provider="disabled"))
    assert disabled.name == "disabled"

    provider = create_stt_provider(
        SpeechToTextSettings(
            provider="openai_compatible",
            base_url="http://host/v1",
            model="whisper-1",
        )
    )
    assert isinstance(provider, OpenAICompatibleSpeechToTextProvider)

    with pytest.raises(ValueError):
        create_stt_provider(SpeechToTextSettings(provider="mystery"))


def test_faster_whisper_transcribes_locally_and_removes_temporary_audio(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured: dict[str, object] = {}

    class FakeWhisperModel:
        def __init__(self, model: str, *, device: str, compute_type: str) -> None:
            captured["model"] = model
            captured["device"] = device
            captured["compute_type"] = compute_type

        def transcribe(self, audio_path: str, *, vad_filter: bool):
            captured["audio_path"] = audio_path
            captured["audio"] = Path(audio_path).read_bytes()
            captured["vad_filter"] = vad_filter
            return (
                iter(
                    [
                        SimpleNamespace(text=" Move box "),
                        SimpleNamespace(text="to shelf."),
                    ]
                ),
                SimpleNamespace(language="en"),
            )

    monkeypatch.setitem(
        sys.modules,
        "faster_whisper",
        SimpleNamespace(WhisperModel=FakeWhisperModel),
    )
    provider = FasterWhisperSpeechToTextProvider()

    result = provider.transcribe(
        b"audio-bytes",
        content_type="audio/webm",
        filename="recording.webm",
        timeout_seconds=5,
    )

    assert result.transcript == "Move box to shelf."
    assert result.language == "en"
    assert captured["model"] == "small"
    assert captured["device"] == "cpu"
    assert captured["compute_type"] == "int8"
    assert captured["audio"] == b"audio-bytes"
    assert captured["vad_filter"] is True
    assert not Path(str(captured["audio_path"])).exists()


def test_stt_factory_defaults_to_faster_whisper() -> None:
    provider = create_stt_provider(SpeechToTextSettings())

    assert isinstance(provider, FasterWhisperSpeechToTextProvider)
