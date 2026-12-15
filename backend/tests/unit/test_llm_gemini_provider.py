from __future__ import annotations

import json
import sys
from contextlib import nullcontext
from types import SimpleNamespace

import pytest

from mobimind.llm import client as module
from mobimind.llm.client import (
    GoogleGeminiProvider,
    LLMProviderUnavailable,
    LocalTransformersProvider,
    OpenAICompatibleProvider,
    create_provider_from_environment,
)


class FakeResponse:
    def __init__(self, payload: dict[str, object]) -> None:
        self.payload = payload

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False

    def read(self) -> bytes:
        return json.dumps(self.payload).encode("utf-8")


def test_gemini_provider_requires_api_key() -> None:
    provider = GoogleGeminiProvider(api_key="")
    with pytest.raises(LLMProviderUnavailable):
        provider.generate(
            system_prompt="system",
            user_prompt="user",
            json_schema={"type": "object"},
        )


def test_gemini_provider_parses_structured_output(monkeypatch: pytest.MonkeyPatch) -> None:
    captured: dict[str, object] = {}

    def fake_urlopen(request, timeout):
        captured["url"] = request.full_url
        captured["header"] = request.get_header("X-goog-api-key")
        captured["body"] = json.loads(request.data.decode("utf-8"))
        return FakeResponse({
            "candidates": [{
                "content": {
                    "parts": [{
                        "text": '{"taskType":"pick_and_place","targetObject":null,"destinationObject":null,"requestedActions":[],"orderedSteps":[],"clarificationQuestion":"Which object?"}'
                    }]
                }
            }]
        })

    monkeypatch.setattr(module, "urlopen", fake_urlopen)
    provider = GoogleGeminiProvider(
        api_key="test-secret",
        model="gemini-2.5-flash",
    )
    result = provider.generate(
        system_prompt="return json",
        user_prompt="find object",
        json_schema={"type": "object"},
    )
    assert result["taskType"] == "pick_and_place"
    assert "gemini-2.5-flash:generateContent" in str(captured["url"])
    assert captured["header"] == "test-secret"


def test_gemini_environment_factory(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("MOBIMIND_LLM_PROVIDER", "google_gemini")
    monkeypatch.setenv("MOBIMIND_LLM_API_KEY", "test-secret")
    monkeypatch.setenv("MOBIMIND_LLM_MODEL", "gemini-2.5-flash")
    provider = create_provider_from_environment()
    assert isinstance(provider, GoogleGeminiProvider)
    assert provider.model == "gemini-2.5-flash"


def test_default_factory_selects_local_qwen_provider(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("MOBIMIND_LLM_PROVIDER", raising=False)
    monkeypatch.delenv("MOBIMIND_LLM_MODEL", raising=False)

    provider = create_provider_from_environment()

    assert isinstance(provider, LocalTransformersProvider)
    assert provider.model == "Qwen/Qwen3.5-0.8B"


def test_openai_compatible_factory_uses_configurable_timeout(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("MOBIMIND_LLM_PROVIDER", "openai_compatible")
    monkeypatch.setenv("MOBIMIND_LLM_BASE_URL", "http://127.0.0.1:11434/v1")
    monkeypatch.setenv("MOBIMIND_LLM_API_KEY", "ollama")
    monkeypatch.setenv("MOBIMIND_LLM_MODEL", "qwen3.5:4b")
    monkeypatch.delenv("MOBIMIND_LLM_TIMEOUT_SECONDS", raising=False)

    provider = create_provider_from_environment()

    assert isinstance(provider, OpenAICompatibleProvider)
    assert provider.timeout_seconds == 300.0

    monkeypatch.setenv("MOBIMIND_LLM_TIMEOUT_SECONDS", "180")
    provider = create_provider_from_environment()

    assert isinstance(provider, OpenAICompatibleProvider)
    assert provider.timeout_seconds == 180.0


def test_local_qwen_provider_generates_structured_output(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class FakeTensor:
        shape = (1, 3)

        def __getitem__(self, key):
            return self

    class FakeInputs(dict):
        def to(self, device: str):
            assert device == "cpu"
            return self

    class FakeTokenizer:
        @classmethod
        def from_pretrained(cls, model: str):
            assert model == "Qwen/Qwen3.5-0.8B"
            return cls()

        def apply_chat_template(self, messages, **kwargs):
            assert messages[0]["role"] == "system"
            assert kwargs["enable_thinking"] is False
            return FakeInputs(input_ids=FakeTensor())

        def decode(self, tokens, skip_special_tokens: bool):
            assert skip_special_tokens
            return '{"taskType":"pick_and_place"}'

    class FakeModel:
        @classmethod
        def from_pretrained(cls, model: str):
            assert model == "Qwen/Qwen3.5-0.8B"
            return cls()

        def to(self, device: str):
            assert device == "cpu"
            return self

        def eval(self) -> None:
            return None

        def generate(self, **kwargs):
            assert kwargs["max_new_tokens"] == 512
            return [FakeTensor()]

    monkeypatch.setitem(
        sys.modules,
        "transformers",
        SimpleNamespace(
            AutoModelForCausalLM=FakeModel,
            AutoTokenizer=FakeTokenizer,
        ),
    )
    monkeypatch.setitem(
        sys.modules,
        "torch",
        SimpleNamespace(inference_mode=nullcontext),
    )
    provider = LocalTransformersProvider()

    result = provider.generate(
        system_prompt="Return a task.",
        user_prompt="Move the box.",
        json_schema={"type": "object"},
    )

    assert result == {"taskType": "pick_and_place"}
