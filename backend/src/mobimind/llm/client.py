from __future__ import annotations

import json
import os
from threading import Lock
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


class LocalTransformersProvider:
    name = "huggingface_transformers"

    def __init__(
        self,
        model: str = "Qwen/Qwen3.5-0.8B",
        device: str = "cpu",
        max_new_tokens: int = 512,
    ) -> None:
        self.model = model
        self.device = device
        self.max_new_tokens = max_new_tokens
        self._tokenizer: Any = None
        self._model: Any = None
        self._lock = Lock()

    def _load_model(self) -> None:
        if self._model is not None:
            return
        try:
            from transformers import AutoModelForCausalLM, AutoTokenizer
        except ImportError as error:
            raise LLMProviderUnavailable(
                "Install the local-ai extra to use the Hugging Face LLM provider"
            ) from error

        self._tokenizer = AutoTokenizer.from_pretrained(self.model)
        self._model = AutoModelForCausalLM.from_pretrained(self.model).to(self.device)
        self._model.eval()

    def generate(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        json_schema: dict[str, Any],
    ) -> object:
        try:
            import torch
        except ImportError as error:
            raise LLMProviderUnavailable(
                "Install the local-ai extra to use the Hugging Face LLM provider"
            ) from error

        messages = [
            {"role": "system", "content": system_prompt},
            {
                "role": "user",
                "content": (
                    f"{user_prompt}\n\nRequired JSON schema:\n"
                    f"{json.dumps(json_schema, ensure_ascii=False)}"
                ),
            },
        ]
        with self._lock:
            self._load_model()
            inputs = self._tokenizer.apply_chat_template(
                messages,
                tokenize=True,
                add_generation_prompt=True,
                enable_thinking=False,
                return_tensors="pt",
                return_dict=True,
            ).to(self.device)
            prompt_length = inputs["input_ids"].shape[-1]
            with torch.inference_mode():
                output = self._model.generate(
                    **inputs,
                    max_new_tokens=self.max_new_tokens,
                    do_sample=False,
                )
            text = self._tokenizer.decode(
                output[0][prompt_length:],
                skip_special_tokens=True,
            )

        try:
            return json.loads(text)
        except json.JSONDecodeError as error:
            raise LLMProviderError(
                "Local Hugging Face model did not return valid JSON"
            ) from error


class OpenAICompatibleProvider:
    def __init__(
        self,
        base_url: str,
        api_key: str,
        model: str,
        timeout_seconds: float = 300.0,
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


class GoogleGeminiProvider:
    def __init__(
        self,
        api_key: str,
        model: str = "gemini-2.5-flash",
        timeout_seconds: float = 20.0,
    ) -> None:
        self.api_key = api_key
        self.model = model or "gemini-2.5-flash"
        self.timeout_seconds = timeout_seconds

    def generate(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        json_schema: dict[str, Any],
    ) -> object:
        if not self.api_key:
            raise LLMProviderUnavailable(
                "Google Gemini provider requires MOBIMIND_LLM_API_KEY"
            )

        payload = {
            "systemInstruction": {
                "parts": [{"text": system_prompt}],
            },
            "contents": [
                {
                    "role": "user",
                    "parts": [
                        {
                            "text": (
                                f"{user_prompt}\n\nRequired JSON schema:\n"
                                f"{json.dumps(json_schema, ensure_ascii=False)}"
                            )
                        }
                    ],
                }
            ],
            "generationConfig": {
                "temperature": 0,
                "responseMimeType": "application/json",
                "responseSchema": json_schema,
            },
        }
        model_name = self.model.strip().replace("models/", "")
        url = (
            "https://generativelanguage.googleapis.com/v1beta/models/"
            f"{model_name}:generateContent"
        )
        request = Request(
            url,
            data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            headers={
                "x-goog-api-key": self.api_key,
                "Content-Type": "application/json",
            },
            method="POST",
        )
        try:
            with urlopen(request, timeout=self.timeout_seconds) as response:
                response_data = json.loads(response.read().decode("utf-8"))
        except HTTPError as error:
            raise LLMProviderError(
                f"Gemini provider rejected the request with HTTP {error.code}"
            ) from error
        except (URLError, TimeoutError) as error:
            raise LLMProviderError(f"Gemini provider request failed: {error}") from error
        except (UnicodeDecodeError, json.JSONDecodeError) as error:
            raise LLMProviderError("Gemini provider returned invalid JSON") from error

        if not isinstance(response_data, dict):
            raise LLMProviderError("Gemini provider response must be a JSON object")
        candidates = response_data.get("candidates")
        if not isinstance(candidates, list) or not candidates:
            raise LLMProviderError("Gemini provider returned no candidates")
        candidate = candidates[0]
        if not isinstance(candidate, dict):
            raise LLMProviderError("Gemini candidate is invalid")
        content = candidate.get("content")
        if not isinstance(content, dict):
            raise LLMProviderError("Gemini completion has no content")
        parts = content.get("parts")
        if not isinstance(parts, list) or not parts:
            raise LLMProviderError("Gemini completion has no text parts")
        text = next(
            (
                part.get("text")
                for part in parts
                if isinstance(part, dict) and isinstance(part.get("text"), str)
            ),
            None,
        )
        if text is None:
            raise LLMProviderError("Gemini completion has no text content")
        try:
            return json.loads(text)
        except json.JSONDecodeError as error:
            raise LLMProviderError("Gemini completion is not valid JSON") from error


def create_provider_from_environment() -> StructuredOutputProvider:
    provider_name = os.getenv(
        "MOBIMIND_LLM_PROVIDER", "local_transformers"
    ).strip().lower()
    if provider_name == "disabled":
        return DisabledLLMProvider()
    if provider_name in {"local", "transformers", "huggingface", "local_transformers"}:
        return LocalTransformersProvider(
            model=os.getenv(
                "MOBIMIND_LLM_MODEL",
                "Qwen/Qwen3.5-0.8B",
            ),
            device=os.getenv("MOBIMIND_LLM_DEVICE", "cpu"),
        )
    if provider_name == "openai_compatible":
        return OpenAICompatibleProvider(
            base_url=os.getenv("MOBIMIND_LLM_BASE_URL", ""),
            api_key=os.getenv("MOBIMIND_LLM_API_KEY", ""),
            model=os.getenv("MOBIMIND_LLM_MODEL", ""),
            timeout_seconds=float(os.getenv("MOBIMIND_LLM_TIMEOUT_SECONDS", "300")),
        )
    if provider_name in {"google", "google_gemini", "gemini"}:
        return GoogleGeminiProvider(
            api_key=os.getenv("MOBIMIND_LLM_API_KEY", ""),
            model=os.getenv(
                "MOBIMIND_LLM_MODEL",
                "gemini-2.5-flash",
            ),
        )
    raise ValueError(f"Unsupported MOBIMIND_LLM_PROVIDER: {provider_name}")