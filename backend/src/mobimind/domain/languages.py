from __future__ import annotations

SUPPORTED_LANGUAGE_CODES: tuple[str, ...] = ("en", "am", "om", "fr", "ar")
DEFAULT_TARGET_LANGUAGE = "en"

LANGUAGE_DISPLAY_NAMES: dict[str, str] = {
    "en": "English",
    "am": "Amharic",
    "om": "Afaan Oromo",
    "fr": "French",
    "ar": "Arabic",
}

_LANGUAGE_ALIASES: dict[str, str] = {
    "en": "en",
    "eng": "en",
    "english": "en",
    "en-us": "en",
    "en-gb": "en",
    "am": "am",
    "amh": "am",
    "amharic": "am",
    "am-et": "am",
    "om": "om",
    "orm": "om",
    "oromo": "om",
    "afaan oromo": "om",
    "afaan-oromo": "om",
    "om-et": "om",
    "fr": "fr",
    "fra": "fr",
    "fre": "fr",
    "french": "fr",
    "fr-fr": "fr",
    "ar": "ar",
    "ara": "ar",
    "arabic": "ar",
    "ar-sa": "ar",
    "ar-eg": "ar",
}

_UNKNOWN_CODES = frozenset(
    {
        "de",
        "el",
        "es",
        "he",
        "hi",
        "it",
        "ja",
        "ko",
        "nl",
        "pt",
        "ru",
        "th",
        "tr",
        "uk",
        "vi",
        "zh",
    }
)


def normalize_language_code(value: str | None) -> str | None:
    if value is None:
        return None
    candidate = value.strip().lower().replace("_", "-")
    if not candidate:
        return None
    if candidate in _LANGUAGE_ALIASES:
        return _LANGUAGE_ALIASES[candidate]
    base = candidate.split("-", 1)[0]
    if base in _LANGUAGE_ALIASES:
        return _LANGUAGE_ALIASES[base]
    if base in _UNKNOWN_CODES:
        return base
    return None


def is_supported_language(value: str | None) -> bool:
    return normalize_language_code(value) in SUPPORTED_LANGUAGE_CODES


def language_display_name(value: str | None) -> str:
    code = normalize_language_code(value)
    if code is None:
        return "Unknown"
    return LANGUAGE_DISPLAY_NAMES.get(code, code)
