from __future__ import annotations

import json
import os
from typing import Any, Protocol
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


class LLMProviderError(RuntimeError):
    pass


class LLMProviderUnavailable(LLMProviderError):
    pass


class StructuredOutputProvider(Protocol):
    def generate(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        json_schema: dict[str, Any],
    ) -> object: ...


class DisabledLLMProvider:
    def generate(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        json_schema: dict[str, Any],
    ) -> object:
        raise LLMProviderUnavailable(
            "No LLM provider is configured; set MOBIMIND_LLM_PROVIDER"
        )


class OpenAICompatibleProvider:
    def __init__(
        self,
        base_url: str,
        api_key: str,
        model: str,
        timeout_seconds: float = 20.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.model = model
        self.timeout_seconds = timeout_seconds

    def generate(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        json_schema: dict[str, Any],
    ) -> object:
        if not self.base_url or not self.api_key or not self.model:
            raise LLMProviderUnavailable(
                "OpenAI-compatible provider requires base URL, API key, and model"
            )

        payload = {
            "model": self.model,
            "temperature": 0,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": system_prompt},
                {
                    "role": "user",
                    "content": (
                        f"{user_prompt}\n\nRequired JSON schema:\n"
                        f"{json.dumps(json_schema, ensure_ascii=False)}"
                    ),
                },
            ],
        }
        request = Request(
            f"{self.base_url}/chat/completions",
            data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {self.api_key}",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        try:
            with urlopen(request, timeout=self.timeout_seconds) as response:
                response_data = json.loads(response.read().decode("utf-8"))
        except HTTPError as error:
            raise LLMProviderError(
                f"LLM provider rejected the request with HTTP {error.code}"
            ) from error
        except (URLError, TimeoutError) as error:
            raise LLMProviderError(f"LLM provider request failed: {error}") from error
        except (UnicodeDecodeError, json.JSONDecodeError) as error:
            raise LLMProviderError("LLM provider returned invalid JSON") from error

        if not isinstance(response_data, dict):
            raise LLMProviderError("LLM provider response must be a JSON object")
        choices = response_data.get("choices")
        if not isinstance(choices, list) or not choices or not isinstance(choices[0], dict):
            raise LLMProviderError("LLM provider response contains no completion")
        message = choices[0].get("message")
        if not isinstance(message, dict) or not isinstance(message.get("content"), str):
            raise LLMProviderError("LLM provider completion has no text content")
        try:
            return json.loads(message["content"])
        except json.JSONDecodeError as error:
            raise LLMProviderError("LLM provider completion is not valid JSON") from error


def create_provider_from_environment() -> StructuredOutputProvider:
    provider_name = os.getenv("MOBIMIND_LLM_PROVIDER", "disabled").strip().lower()
    if provider_name == "disabled":
        return DisabledLLMProvider()
    if provider_name == "openai_compatible":
        return OpenAICompatibleProvider(
            base_url=os.getenv("MOBIMIND_LLM_BASE_URL", ""),
            api_key=os.getenv("MOBIMIND_LLM_API_KEY", ""),
            model=os.getenv("MOBIMIND_LLM_MODEL", ""),
        )
    raise ValueError(f"Unsupported MOBIMIND_LLM_PROVIDER: {provider_name}")