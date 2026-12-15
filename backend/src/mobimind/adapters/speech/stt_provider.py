from __future__ import annotations

import json
import socket
import tempfile
from dataclasses import dataclass
from pathlib import Path
from threading import Lock
from typing import Any, Protocol
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from uuid import uuid4

from mobimind.core.config import SpeechToTextSettings


class SttProviderError(RuntimeError):
    pass


class SttUnavailable(SttProviderError):
    pass


class SttTimeout(SttProviderError):
    pass


class SttInvalidResponse(SttProviderError):
    pass


@dataclass(frozen=True)
class SttResult:
    transcript: str
    language: str | None = None
    confidence: float | None = None


class SpeechToTextProvider(Protocol):
    name: str
    model: str

    def transcribe(
        self,
        audio: bytes,
        *,
        content_type: str,
        filename: str,
        timeout_seconds: float,
    ) -> SttResult: ...


class DisabledSpeechToTextProvider:
    name = "disabled"
    model = "none"

    def transcribe(
        self,
        audio: bytes,
        *,
        content_type: str,
        filename: str,
        timeout_seconds: float,
    ) -> SttResult:
        raise SttUnavailable(
            "No speech-to-text provider is configured; set MOBIMIND_STT_PROVIDER"
        )


class FasterWhisperSpeechToTextProvider:
    name = "faster_whisper"

    def __init__(
        self,
        model: str = "small",
        device: str = "cpu",
        compute_type: str = "int8",
    ) -> None:
        self.model = model
        self.device = device
        self.compute_type = compute_type
        self._whisper_model: Any = None
        self._lock = Lock()

    def _load_model(self) -> Any:
        if self._whisper_model is not None:
            return self._whisper_model
        try:
            from faster_whisper import WhisperModel
        except ImportError as error:
            raise SttUnavailable(
                "Install the local-ai extra to use faster-whisper"
            ) from error
        self._whisper_model = WhisperModel(
            self.model,
            device=self.device,
            compute_type=self.compute_type,
        )
        return self._whisper_model

    def transcribe(
        self,
        audio: bytes,
        *,
        content_type: str,
        filename: str,
        timeout_seconds: float,
    ) -> SttResult:
        del content_type, timeout_seconds
        suffix = Path(filename).suffix or ".audio"
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as audio_file:
            audio_file.write(audio)
            audio_path = Path(audio_file.name)
        try:
            with self._lock:
                model = self._load_model()
                segments, info = model.transcribe(str(audio_path), vad_filter=True)
                transcript = " ".join(
                    segment.text.strip()
                    for segment in segments
                    if segment.text.strip()
                )
            if not transcript:
                raise SttInvalidResponse("Speech recognition returned no transcript")
            return SttResult(
                transcript=transcript,
                language=getattr(info, "language", None),
            )
        finally:
            audio_path.unlink(missing_ok=True)


def _build_multipart(
    fields: dict[str, str],
    *,
    filename: str,
    content_type: str,
    content: bytes,
) -> tuple[bytes, str]:
    boundary = f"----MobiMind{uuid4().hex}"
    safe_filename = filename.replace('"', "").strip() or "audio.webm"
    parts: list[bytes] = []
    for field_name, field_value in fields.items():
        parts.append(
            (
                f'--{boundary}\r\nContent-Disposition: form-data; '
                f'name="{field_name}"\r\n\r\n{field_value}\r\n'
            ).encode("utf-8")
        )
    parts.append(
        (
            f'--{boundary}\r\nContent-Disposition: form-data; name="audio"; '
            f'filename="{safe_filename}"\r\nContent-Type: {content_type}\r\n\r\n'
        ).encode("utf-8")
    )
    parts.append(content)
    parts.append(f"\r\n--{boundary}--\r\n".encode("utf-8"))
    return b"".join(parts), boundary


def _coerce_confidence(value: object) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return max(0.0, min(1.0, float(value)))


class OpenAICompatibleSpeechToTextProvider:
    name = "openai_compatible"

    def __init__(self, base_url: str, api_key: str, model: str) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.model = model

    def transcribe(
        self,
        audio: bytes,
        *,
        content_type: str,
        filename: str,
        timeout_seconds: float,
    ) -> SttResult:
        if not self.base_url or not self.model:
            raise SttUnavailable(
                "OpenAI-compatible STT requires MOBIMIND_STT_BASE_URL and "
                "MOBIMIND_STT_MODEL"
            )
        body, boundary = _build_multipart(
            {"model": self.model, "response_format": "verbose_json"},
            filename=filename,
            content_type=content_type,
            content=audio,
        )
        headers = {"Content-Type": f"multipart/form-data; boundary={boundary}"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        request = Request(
            f"{self.base_url}/audio/transcriptions",
            data=body,
            headers=headers,
            method="POST",
        )
        try:
            with urlopen(request, timeout=max(0.1, timeout_seconds)) as response:
                raw = response.read()
        except HTTPError as error:
            raise SttProviderError(
                f"Speech provider rejected the request with HTTP {error.code}"
            ) from error
        except (TimeoutError, socket.timeout) as error:
            raise SttTimeout("Speech provider request timed out") from error
        except URLError as error:
            if isinstance(error.reason, (TimeoutError, socket.timeout)):
                raise SttTimeout("Speech provider request timed out") from error
            raise SttProviderError(
                f"Speech provider request failed: {error.reason}"
            ) from error
        except OSError as error:
            raise SttProviderError(
                f"Speech provider request failed: {error}"
            ) from error

        try:
            payload: Any = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as error:
            raise SttInvalidResponse("Speech provider returned invalid JSON") from error
        if not isinstance(payload, dict):
            raise SttInvalidResponse("Speech provider response must be a JSON object")
        transcript = payload.get("text")
        if not isinstance(transcript, str):
            raise SttInvalidResponse("Speech provider response has no transcript text")
        language = payload.get("language")
        if not isinstance(language, str):
            language = None
        return SttResult(
            transcript=transcript,
            language=language,
            confidence=_coerce_confidence(payload.get("confidence")),
        )


def create_stt_provider(settings: SpeechToTextSettings) -> SpeechToTextProvider:
    provider_name = settings.provider.strip().lower()
    if provider_name in {"", "disabled"}:
        return DisabledSpeechToTextProvider()
    if provider_name in {"faster_whisper", "local", "whisper_local"}:
        return FasterWhisperSpeechToTextProvider(
            model=settings.model,
            device=settings.device,
            compute_type=settings.compute_type,
        )
    if provider_name in {"openai", "openai_compatible", "whisper"}:
        return OpenAICompatibleSpeechToTextProvider(
            base_url=settings.base_url,
            api_key=settings.api_key,
            model=settings.model,
        )
    raise ValueError(f"Unsupported MOBIMIND_STT_PROVIDER: {settings.provider}")
