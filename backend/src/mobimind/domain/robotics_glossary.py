from __future__ import annotations

import re
import unicodedata
from collections.abc import Mapping
from dataclasses import dataclass

from mobimind.domain.languages import SUPPORTED_LANGUAGE_CODES

TATWEEL = "\u0640"
_ARABIC_DEFINITE_ARTICLE = "ال"

_WORD_RE = re.compile(r"[^\W_]+(?:[-_][^\W_]+)*", re.UNICODE)
_IDENTIFIER_RE = re.compile(
    r"\b[A-Za-z][A-Za-z0-9_-]*\d[A-Za-z0-9_-]*\b|\b[A-Z]{2,}[A-Z0-9_-]*\b",
    re.UNICODE,
)
_NON_LATIN_RE = re.compile(
    r"[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\u1200-\u137f\ufb50-\ufdff\ufe70-\ufeff]",
    re.UNICODE,
)


@dataclass(frozen=True)
class GlossaryTerm:
    canonical: str
    category: str
    translations: Mapping[str, tuple[str, ...]]
    preserve: bool = False


def _tr(
    *,
    en: tuple[str, ...],
    am: tuple[str, ...],
    om: tuple[str, ...],
    fr: tuple[str, ...],
    ar: tuple[str, ...],
) -> Mapping[str, tuple[str, ...]]:
    return {"en": en, "am": am, "om": om, "fr": fr, "ar": ar}


ROBOTICS_GLOSSARY: tuple[GlossaryTerm, ...] = (
    # Commands
    GlossaryTerm(
        "pick",
        "command",
        _tr(
            en=("pick", "pick up", "grab", "take", "lift"),
            am=("አንሳ", "አንሳው", "ውሰድ", "ውሰደው", "አነሳ"),
            om=("fudhadhu", "fudhachuu", "fudhii", "kaa'i"),
            fr=("prends", "prendre", "ramasse", "ramasser", "attrape", "attraper"),
            ar=("التقط", "امسك", "خذ", "ارفع", "التقطي"),
        ),
    ),
    GlossaryTerm(
        "place",
        "command",
        _tr(
            en=("place", "put", "set down", "drop", "deposit"),
            am=("አስቀምጥ", "አስቀምጭ", "አስቀመጥ", "አስገባ"),
            om=("geessi", "kaa'i", "kaa'ii", "buusi", "buusii"),
            fr=("dépose", "deposer", "déposer", "mets", "mettre", "pose", "poser"),
            ar=("ضع", "ضعي", "أنزل", "انزل", "ضعها"),
        ),
    ),
    GlossaryTerm(
        "stop",
        "command",
        _tr(
            en=("stop", "halt"),
            am=("ቁም", "ተወ", "አቁም", "ቁሚ"),
            om=("dhaabbadhu", "tursiisi", "dhaabi", "dhaabbi"),
            fr=("arrête", "arrete", "arrêter", "stopper", "stop"),
            ar=("توقف", "قف", "توقفي", "أوقف"),
        ),
    ),
    GlossaryTerm(
        "move",
        "command",
        _tr(
            en=("move", "go", "navigate", "drive"),
            am=("ተንቀሳቀስ", "ሂድ", "አንቀሳቅስ", "አስንቀሳቅስ"),
            om=("sochoosi", "deemi", "deemii", "sochii"),
            fr=("avance", "déplace", "deplace", "va", "aller", "bouge", "bouger"),
            ar=("تحرك", "اذهب", "حرك", "انتقل"),
        ),
    ),
    # Objects
    GlossaryTerm(
        "box",
        "object",
        _tr(
            en=("box", "crate", "carton"),
            am=("ሳጥን", "ሳጥኑን", "ሳጥንን", "ካርቶን"),
            om=("sanduuqa", "sanduqa", "saanduqa", "sanduuqaa"),
            fr=("boîte", "boite", "caisse", "carton"),
            ar=("صندوق", "الصندوق", "علبة", "العلبة"),
        ),
    ),
    GlossaryTerm(
        "ball",
        "object",
        _tr(
            en=("ball",),
            am=("ኳስ", "ኳሱን"),
            om=("balleessa", "balleessaa", "kubbaa", "kubba"),
            fr=("balle", "ballon"),
            ar=("كرة", "الكرة", "كره"),
        ),
    ),
    GlossaryTerm(
        "container",
        "object",
        _tr(
            en=("container", "bin", "basket", "receptacle"),
            am=("ማስቀመጫ", "ኮንቴነር", "መጣያ"),
            om=("qabaa", "meeshaa", "sanduuqa guddaa"),
            fr=("conteneur", "bac", "récipient", "recipient", "poubelle"),
            ar=("حاوية", "الحاوية", "سلة", "السلة"),
        ),
    ),
    GlossaryTerm(
        "charging station",
        "object",
        _tr(
            en=("charging station", "charger", "charging dock", "dock"),
            am=("የመሙያ ጣቢያ", "መሙያ ጣቢያ", "ቻርጅ ጣቢያ"),
            om=("buufata chaaajii", "buufata chaarjii", "iddoo baattarii"),
            fr=("station de recharge", "borne de recharge", "chargeur"),
            ar=("محطة الشحن", "محطة شحن", "شاحن"),
        ),
    ),
    GlossaryTerm(
        "table",
        "object",
        _tr(
            en=("table", "desk"),
            am=("ጠረጴዛ", "ጠረጴዛው"),
            om=("minjaala", "minjaalaa"),
            fr=("table", "bureau"),
            ar=("طاولة", "الطاولة", "مكتب"),
        ),
    ),
    GlossaryTerm(
        "object",
        "object",
        _tr(
            en=("object", "item", "thing"),
            am=("ነገር", "እቃ"),
            om=("meeshaa", "wanta"),
            fr=("objet", "chose", "article"),
            ar=("شيء", "الشيء", "عنصر"),
        ),
    ),
    GlossaryTerm(
        "robot",
        "object",
        _tr(
            en=("robot",),
            am=("ሮቦት",),
            om=("robootii", "robotii"),
            fr=("robot",),
            ar=("روبوت", "الروبوت"),
        ),
    ),
    # Colors
    GlossaryTerm(
        "red",
        "color",
        _tr(
            en=("red",),
            am=("ቀይ", "ቀዩን"),
            om=("diimaa", "diima"),
            fr=("rouge",),
            ar=("أحمر", "الأحمر", "حمراء", "الحمراء"),
        ),
    ),
    GlossaryTerm(
        "blue",
        "color",
        _tr(
            en=("blue",),
            am=("ሰማያዊ", "ሰማያዊውን"),
            om=("cuquliisa", "cuqulisa", "cuqulisaatti"),
            fr=("bleu", "bleue"),
            ar=("أزرق", "الأزرق", "زرقاء", "الزرقاء"),
        ),
    ),
    GlossaryTerm(
        "green",
        "color",
        _tr(
            en=("green",),
            am=("አረንጓዴ",),
            om=("magariisa", "magariisaa"),
            fr=("vert", "verte"),
            ar=("أخضر", "الأخضر", "خضراء"),
        ),
    ),
    GlossaryTerm(
        "yellow",
        "color",
        _tr(
            en=("yellow",),
            am=("ቢጫ",),
            om=("keelloo",),
            fr=("jaune",),
            ar=("أصفر", "الأصفر", "صفراء"),
        ),
    ),
    GlossaryTerm(
        "black",
        "color",
        _tr(
            en=("black",),
            am=("ጥቁር",),
            om=("gurraacha", "gurraachaa"),
            fr=("noir", "noire"),
            ar=("أسود", "الأسود", "سوداء"),
        ),
    ),
    GlossaryTerm(
        "white",
        "color",
        _tr(
            en=("white",),
            am=("ነጭ",),
            om=("adii",),
            fr=("blanc", "blanche"),
            ar=("أبيض", "الأبيض", "بيضاء"),
        ),
    ),
    # Numbers
    GlossaryTerm(
        "one",
        "number",
        _tr(
            en=("one",),
            am=("አንድ",),
            om=("tokko",),
            fr=("un", "une"),
            ar=("واحد", "واحدة", "١"),
        ),
    ),
    GlossaryTerm(
        "two",
        "number",
        _tr(
            en=("two",),
            am=("ሁለት",),
            om=("lama",),
            fr=("deux",),
            ar=("اثنان", "اثنين", "٢"),
        ),
    ),
    GlossaryTerm(
        "three",
        "number",
        _tr(
            en=("three",),
            am=("ሶስት",),
            om=("sadii",),
            fr=("trois",),
            ar=("ثلاثة", "ثلاث", "٣"),
        ),
    ),
    GlossaryTerm(
        "four",
        "number",
        _tr(
            en=("four",),
            am=("አራት",),
            om=("afur",),
            fr=("quatre",),
            ar=("أربعة", "اربعة", "٤"),
        ),
    ),
    GlossaryTerm(
        "five",
        "number",
        _tr(
            en=("five",),
            am=("አምስት",),
            om=("shan",),
            fr=("cinq",),
            ar=("خمسة", "٥"),
        ),
    ),
    GlossaryTerm(
        "six",
        "number",
        _tr(
            en=("six",),
            am=("ስድስት",),
            om=("ja'a", "jaa"),
            fr=("six",),
            ar=("ستة", "٦"),
        ),
    ),
    GlossaryTerm(
        "seven",
        "number",
        _tr(
            en=("seven",),
            am=("ሰባት",),
            om=("torba",),
            fr=("sept",),
            ar=("سبعة", "٧"),
        ),
    ),
    GlossaryTerm(
        "eight",
        "number",
        _tr(
            en=("eight",),
            am=("ስምንት",),
            om=("saddeet",),
            fr=("huit",),
            ar=("ثمانية", "٨"),
        ),
    ),
    GlossaryTerm(
        "nine",
        "number",
        _tr(
            en=("nine",),
            am=("ዘጠኝ",),
            om=("sagal",),
            fr=("neuf",),
            ar=("تسعة", "٩"),
        ),
    ),
    GlossaryTerm(
        "ten",
        "number",
        _tr(
            en=("ten",),
            am=("አስር",),
            om=("kudhan",),
            fr=("dix",),
            ar=("عشرة", "١٠"),
        ),
    ),
    # Directions
    GlossaryTerm(
        "left",
        "direction",
        _tr(
            en=("left",),
            am=("ግራ", "ግራው"),
            om=("bitaa", "gara bitaa"),
            fr=("gauche", "à gauche"),
            ar=("يسار", "اليسار", "يسرى"),
        ),
    ),
    GlossaryTerm(
        "right",
        "direction",
        _tr(
            en=("right",),
            am=("ቀኝ", "ቀኙ"),
            om=("mirgaa", "mirga", "gara mirgaa"),
            fr=("droite", "à droite"),
            ar=("يمين", "اليمين", "يمنى"),
        ),
    ),
    GlossaryTerm(
        "forward",
        "direction",
        _tr(
            en=("forward", "ahead", "straight"),
            am=("ወደፊት", "ቀጥታ"),
            om=("fuuldura", "gara fuulduraa", "qajeelaa"),
            fr=("avant", "tout droit", "en avant"),
            ar=("أمام", "الأمام", "إلى الأمام"),
        ),
    ),
    GlossaryTerm(
        "backward",
        "direction",
        _tr(
            en=("backward", "back", "reverse"),
            am=("ወደኋላ", "ኋላ"),
            om=("duuba", "gara duubaa", "deebi'i"),
            fr=("arrière", "arriere", "reculer", "en arrière"),
            ar=("خلف", "الخلف", "إلى الخلف"),
        ),
    ),
    GlossaryTerm(
        "up",
        "direction",
        _tr(
            en=("up",),
            am=("ወደላይ", "ላይ"),
            om=("ol", "gara ol"),
            fr=("haut", "en haut", "monte"),
            ar=("أعلى", "فوق"),
        ),
    ),
    GlossaryTerm(
        "down",
        "direction",
        _tr(
            en=("down",),
            am=("ወደታች", "ታች"),
            om=("gad", "gara gad"),
            fr=("bas", "en bas", "descends"),
            ar=("أسفل", "تحت"),
        ),
    ),
    # Connectors and polite words
    GlossaryTerm(
        "the",
        "connector",
        _tr(
            en=("the", "a", "an"),
            am=(),
            om=(),
            fr=("le", "la", "les", "des", "du", "de"),
            ar=(),
        ),
    ),
    GlossaryTerm(
        "in",
        "connector",
        _tr(
            en=("in", "into", "to", "inside", "onto", "on"),
            am=("ወደ", "ውስጥ", "በ", "ላይ", "በላይ"),
            om=("gara", "keessa", "keessatti", "itti", "irra", "irratti"),
            fr=("dans", "à", "a", "au", "aux", "vers", "en", "sur"),
            ar=("في", "إلى", "الى", "داخل", "على"),
        ),
    ),
    GlossaryTerm(
        "and",
        "connector",
        _tr(
            en=("and",),
            am=("እና", "እናም"),
            om=("fi", "akkasumas"),
            fr=("et",),
            ar=("و",),
        ),
    ),
    GlossaryTerm(
        "please",
        "connector",
        _tr(
            en=("please",),
            am=("እባክህ", "እባክሽ", "እባክዎ"),
            om=("maaloo", "maa"),
            fr=("s'il vous plaît", "s'il te plaît", "svp"),
            ar=("من فضلك", "رجاء", "أرجوك"),
        ),
    ),
)

_CANONICAL_CATEGORIES = frozenset(
    {"command", "object", "color", "number", "direction"}
)


def normalize_glossary_token(token: str, language: str) -> str:
    decomposed = unicodedata.normalize("NFKD", token)
    stripped = "".join(
        character for character in decomposed if not unicodedata.combining(character)
    )
    stripped = stripped.replace(TATWEEL, "").casefold()
    stripped = "".join(
        character for character in stripped if character.isalnum()
    )
    if not stripped:
        return ""
    if language == "ar" and len(stripped) > 2 and stripped.startswith(
        _ARABIC_DEFINITE_ARTICLE
    ):
        stripped = stripped[len(_ARABIC_DEFINITE_ARTICLE) :]
    return stripped


def _build_lookup() -> dict[str, dict[str, str]]:
    lookup: dict[str, dict[str, str]] = {
        code: {} for code in SUPPORTED_LANGUAGE_CODES
    }
    for term in ROBOTICS_GLOSSARY:
        for language, phrases in term.translations.items():
            target = lookup.setdefault(language, {})
            for phrase in phrases:
                tokens = _WORD_RE.findall(phrase)
                key = " ".join(
                    normalized
                    for normalized in (
                        normalize_glossary_token(token, language) for token in tokens
                    )
                    if normalized
                )
                if key:
                    target.setdefault(key, term.canonical)
    return lookup


_GLOSSARY_LOOKUP = _build_lookup()
_MAX_PHRASE_TOKENS = max(
    (len(key.split(" ")) for entries in _GLOSSARY_LOOKUP.values() for key in entries),
    default=1,
)


def glossary_lookup(language: str) -> Mapping[str, str]:
    return _GLOSSARY_LOOKUP.get(language, {})


def word_tokens(text: str) -> list[str]:
    return _WORD_RE.findall(text)


def identifier_tokens(text: str) -> list[str]:
    return [match.group(0) for match in _IDENTIFIER_RE.finditer(text)]


def contains_non_latin_script(text: str) -> bool:
    return _NON_LATIN_RE.search(text) is not None


def language_evidence(text: str, language: str) -> int:
    lookup = _GLOSSARY_LOOKUP.get(language, {})
    if not lookup:
        return 0
    tokens = [
        normalize_glossary_token(token, language) for token in word_tokens(text)
    ]
    tokens = [token for token in tokens if token]
    evidence = 0
    index = 0
    while index < len(tokens):
        matched = False
        for size in range(min(_MAX_PHRASE_TOKENS, len(tokens) - index), 0, -1):
            key = " ".join(tokens[index : index + size])
            if key in lookup:
                evidence += 1
                index += size
                matched = True
                break
        if not matched:
            index += 1
    return evidence


@dataclass(frozen=True)
class GlossaryMatch:
    canonical: str
    category: str
    start: int
    end: int


@dataclass(frozen=True)
class GlossaryTranslation:
    text: str
    matched_terms: tuple[str, ...]
    untranslated_terms: tuple[str, ...]
    ambiguous: bool


def match_terms(text: str, language: str) -> list[GlossaryMatch]:
    lookup = _GLOSSARY_LOOKUP.get(language, {})
    if not lookup:
        return []
    categories = {
        term.canonical: term.category for term in ROBOTICS_GLOSSARY
    }
    words = list(_WORD_RE.finditer(text))
    normalized = [
        normalize_glossary_token(match.group(0), language) for match in words
    ]
    matches: list[GlossaryMatch] = []
    index = 0
    while index < len(words):
        matched = False
        for size in range(min(_MAX_PHRASE_TOKENS, len(words) - index), 0, -1):
            key_parts = normalized[index : index + size]
            if any(not part for part in key_parts):
                continue
            key = " ".join(key_parts)
            canonical = lookup.get(key)
            if canonical is not None:
                matches.append(
                    GlossaryMatch(
                        canonical=canonical,
                        category=categories.get(canonical, "unknown"),
                        start=words[index].start(),
                        end=words[index + size - 1].end(),
                    )
                )
                index += size
                matched = True
                break
        if not matched:
            index += 1
    return matches


def expected_canonical_terms(
    text: str,
    language: str,
) -> dict[str, str]:
    return {
        match.canonical: match.category
        for match in match_terms(text, language)
        if match.category in _CANONICAL_CATEGORIES
    }


def _is_preservable_identifier(raw: str) -> bool:
    return bool(_IDENTIFIER_RE.fullmatch(raw))


def translate_glossary(text: str, source_language: str) -> GlossaryTranslation:
    lookup = _GLOSSARY_LOOKUP.get(source_language, {})
    words = list(_WORD_RE.finditer(text))
    normalized = [
        normalize_glossary_token(match.group(0), source_language) for match in words
    ]
    output: list[str] = []
    matched: list[str] = []
    untranslated: list[str] = []
    ambiguous = False
    index = 0
    while index < len(words):
        matched_here = False
        for size in range(min(_MAX_PHRASE_TOKENS, len(words) - index), 0, -1):
            key_parts = normalized[index : index + size]
            if any(not part for part in key_parts):
                continue
            key = " ".join(key_parts)
            canonical = lookup.get(key)
            if canonical is not None:
                output.append(canonical)
                matched.append(canonical)
                index += size
                matched_here = True
                break
        if matched_here:
            continue

        raw = words[index].group(0)
        if _is_preservable_identifier(raw) or raw[0].isupper():
            output.append(raw)
            index += 1
            continue
        if contains_non_latin_script(raw):
            untranslated.append(raw)
            ambiguous = True
            index += 1
            continue
        if raw.isdigit():
            output.append(raw)
            index += 1
            continue

        output.append(raw)
        untranslated.append(raw)
        ambiguous = True
        index += 1

    translated = " ".join(part for part in output if part)
    return GlossaryTranslation(
        text=translated,
        matched_terms=tuple(dict.fromkeys(matched)),
        untranslated_terms=tuple(untranslated),
        ambiguous=ambiguous,
    )
