from __future__ import annotations

from datetime import datetime

from fastapi.testclient import TestClient

from mobimind.adapters.speech.stt_provider import (
    SpeechToTextProvider,
    SttInvalidResponse,
    SttProviderError,
    SttResult,
    SttTimeout,
    SttUnavailable,
)
from mobimind.core.config import SpeechToTextSettings
from mobimind.main import create_app
from mobimind.services.robot_state.state_manager import RobotStateManager

EXACT_TRANSCRIPT = "  ሰላም، ضع الصندوق الأحمر في الحاوية الزرقاء  "


class FakeSttProvider:
    name = "fake"
    model = "fake-stt-1"

    def __init__(
        self,
        result: SttResult | None = None,
        error: Exception | None = None,
    ) -> None:
        self.result = result or SttResult(
            transcript=EXACT_TRANSCRIPT,
            language="en",
            confidence=0.92,
        )
        self.error = error
        self.calls: list[dict[str, object]] = []

    def transcribe(
        self,
        audio: bytes,
        *,
        content_type: str,
        filename: str,
        timeout_seconds: float,
    ) -> SttResult:
        self.calls.append(
            {
                "audio": audio,
                "content_type": content_type,
                "filename": filename,
                "timeout_seconds": timeout_seconds,
            }
        )
        if self.error is not None:
            raise self.error
        return self.result


def make_settings(**overrides: object) -> SpeechToTextSettings:
    values: dict[str, object] = {
        "provider": "fake",
        "timeout_seconds": 5.0,
        "max_audio_bytes": 1024,
        "min_duration_ms": 250,
        "max_duration_ms": 60_000,
    }
    values.update(overrides)
    return SpeechToTextSettings(**values)  # type: ignore[arg-type]


def make_client(
    provider: SpeechToTextProvider,
    settings: SpeechToTextSettings | None = None,
) -> TestClient:
    manager = RobotStateManager(robot_id="test-robot")
    return TestClient(
        create_app(
            manager,
            stt_provider=provider,
            speech_settings=settings or make_settings(),
        )
    )


def upload(
    audio: bytes = b"webm-audio-bytes",
    *,
    content_type: str = "audio/webm",
    filename: str = "recording.webm",
    duration_ms: int = 1500,
) -> dict[str, object]:
    return {
        "files": {"audio": (filename, audio, content_type)},
        "data": {"durationMs": str(duration_ms)},
    }


def test_transcription_returns_exact_transcript_and_metadata() -> None:
    provider = FakeSttProvider()
    client = make_client(provider)

    response = client.post("/api/v1/speech/transcriptions", **upload())

    assert response.status_code == 200
    body = response.json()
    assert body["transcript"] == EXACT_TRANSCRIPT
    assert body["language"] == "en"
    assert body["confidence"] == 0.92
    assert body["provider"] == "fake"
    assert body["model"] == "fake-stt-1"
    assert body["processingDurationMs"] >= 0
    assert datetime.fromisoformat(body["timestamp"].replace("Z", "+00:00")).tzinfo
    normalization = body["normalization"]
    assert normalization["originalText"] == EXACT_TRANSCRIPT
    assert normalization["inputModality"] == "voice"
    assert normalization["detectedLanguage"] in {"am", "ar"}
    assert normalization["canonicalEnglish"]
    assert normalization["languageSupported"] is True
    assert provider.calls[0]["audio"] == b"webm-audio-bytes"
    assert provider.calls[0]["filename"] == "recording.webm"


def test_low_transcript_confidence_requires_normalization_confirmation() -> None:
    provider = FakeSttProvider(
        SttResult(
            transcript="Pick up the red box and place it in the blue bin.",
            language="en",
            confidence=0.1,
        )
    )
    client = make_client(provider)

    response = client.post("/api/v1/speech/transcriptions", **upload())

    assert response.status_code == 200
    normalization = response.json()["normalization"]
    assert normalization["requiresConfirmation"] is True
    assert normalization["reviewStatus"] == "needs_confirmation"
    assert "low_transcript_confidence" in normalization["notes"]


def test_codec_parameters_are_normalized_before_provider_call() -> None:
    provider = FakeSttProvider()
    client = make_client(provider)

    response = client.post(
        "/api/v1/speech/transcriptions",
        **upload(content_type="audio/webm;codecs=opus"),
    )

    assert response.status_code == 200
    assert provider.calls[0]["content_type"] == "audio/webm"


def test_empty_audio_is_rejected_without_calling_provider() -> None:
    provider = FakeSttProvider()
    client = make_client(provider)

    response = client.post("/api/v1/speech/transcriptions", **upload(audio=b""))

    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "empty_audio"
    assert provider.calls == []


def test_unsupported_audio_format_is_rejected() -> None:
    provider = FakeSttProvider()
    client = make_client(provider)

    response = client.post(
        "/api/v1/speech/transcriptions",
        **upload(content_type="text/plain", filename="notes.txt"),
    )

    assert response.status_code == 415
    assert response.json()["detail"]["code"] == "unsupported_audio_type"
    assert provider.calls == []


def test_audio_larger_than_limit_is_rejected() -> None:
    provider = FakeSttProvider()
    client = make_client(provider, make_settings(max_audio_bytes=8))

    response = client.post(
        "/api/v1/speech/transcriptions",
        **upload(audio=b"0123456789"),
    )

    assert response.status_code == 413
    assert response.json()["detail"]["code"] == "audio_too_large"
    assert provider.calls == []


def test_recording_duration_bounds_are_enforced() -> None:
    provider = FakeSttProvider()
    client = make_client(provider)

    short = client.post(
        "/api/v1/speech/transcriptions",
        **upload(duration_ms=10),
    )
    long = client.post(
        "/api/v1/speech/transcriptions",
        **upload(duration_ms=120_000),
    )

    assert short.status_code == 422
    assert short.json()["detail"]["code"] == "recording_too_short"
    assert long.status_code == 422
    assert long.json()["detail"]["code"] == "recording_too_long"
    assert provider.calls == []


def test_missing_audio_upload_is_rejected() -> None:
    client = make_client(FakeSttProvider())

    response = client.post(
        "/api/v1/speech/transcriptions",
        data={"durationMs": "1500"},
    )

    assert response.status_code == 422


def test_invalid_duration_upload_is_rejected() -> None:
    client = make_client(FakeSttProvider())

    response = client.post(
        "/api/v1/speech/transcriptions",
        files={"audio": ("recording.webm", b"webm-audio-bytes", "audio/webm")},
        data={"durationMs": "not-a-number"},
    )

    assert response.status_code == 422


def test_disabled_provider_reports_unavailable() -> None:
    client = make_client(FakeSttProvider(error=SttUnavailable("not configured")))

    response = client.post("/api/v1/speech/transcriptions", **upload())

    assert response.status_code == 503
    assert response.json()["detail"]["code"] == "stt_unavailable"


def test_provider_timeout_is_reported_as_gateway_timeout() -> None:
    client = make_client(FakeSttProvider(error=SttTimeout("timed out")))

    response = client.post("/api/v1/speech/transcriptions", **upload())

    assert response.status_code == 504
    assert response.json()["detail"]["code"] == "stt_timeout"


def test_provider_failure_is_reported_as_bad_gateway() -> None:
    client = make_client(FakeSttProvider(error=SttProviderError("network down")))

    response = client.post("/api/v1/speech/transcriptions", **upload())

    assert response.status_code == 502
    assert response.json()["detail"]["code"] == "stt_provider_error"


def test_invalid_provider_response_is_reported_as_bad_gateway() -> None:
    client = make_client(FakeSttProvider(error=SttInvalidResponse("bad json")))

    response = client.post("/api/v1/speech/transcriptions", **upload())

    assert response.status_code == 502
    assert response.json()["detail"]["code"] == "invalid_stt_response"
