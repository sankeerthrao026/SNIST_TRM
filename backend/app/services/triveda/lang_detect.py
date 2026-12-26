import re
from typing import Optional

_TELUGU_SCRIPT_RE = re.compile(r"[\u0C00-\u0C7F]")
_DEVANAGARI_SCRIPT_RE = re.compile(r"[\u0900-\u097F]")

_EXPLICIT_TELUGU_PATTERNS = (
    re.compile(r"\bin\s+telugu\b", re.IGNORECASE),
    re.compile(r"\btelugu\s+lo\b", re.IGNORECASE),
    re.compile(r"తెలుగు\s*లో"),
)

_EXPLICIT_HINDI_PATTERNS = (
    re.compile(r"\bin\s+hindi\b", re.IGNORECASE),
    re.compile(r"\bhindi\s+mein\b", re.IGNORECASE),
    re.compile(r"हिंदी\s*में"),
    re.compile(r"हिन्दी\s*में"),
)

_EXPLICIT_ENGLISH_PATTERNS = (
    re.compile(r"\bin\s+english\b", re.IGNORECASE),
    re.compile(r"\benglish\s+lo\b", re.IGNORECASE),
    re.compile(r"ఇంగ్లీష్\s*లో"),
    re.compile(r"अंग्रेजी\s*में"),
    re.compile(r"अंग्रेज़ी\s*में"),
)

_LEAKED_RULE_LINE_RE = re.compile(
    r"(?:CRITICAL\s+MANDATORY\s+LANGUAGE\s+RULE|Do\s+not\s+include\s+Telugu,\s*Hindi)",
    re.IGNORECASE,
)


def normalize_language(raw: Optional[str]) -> str:
    """Normalize a language code or label to 'te', 'hi', or 'en'."""
    if not raw:
        return "en"
    val = str(raw).strip().lower()
    if val in ("te", "tel", "telugu") or val.startswith("te-") or val.startswith("te_"):
        return "te"
    if val in ("hi", "hin", "hindi") or val.startswith("hi-") or val.startswith("hi_"):
        return "hi"
    return "en"


def resolve_reply_language(query: Optional[str], app_language: Optional[str]) -> str:
    """Resolve the reply language using strict priority:
    1. Explicit language request in the query
    2. Unicode script detected in the query (Telugu / Devanagari)
    3. Normalized app language setting
    """
    text = (query or "").strip()
    if text:
        for pat in _EXPLICIT_TELUGU_PATTERNS:
            if pat.search(text):
                return "te"
        for pat in _EXPLICIT_HINDI_PATTERNS:
            if pat.search(text):
                return "hi"
        for pat in _EXPLICIT_ENGLISH_PATTERNS:
            if pat.search(text):
                return "en"

        if _TELUGU_SCRIPT_RE.search(text):
            return "te"
        if _DEVANAGARI_SCRIPT_RE.search(text):
            return "hi"

    return normalize_language(app_language)


def strip_leaked_language_rules(text: str) -> str:
    """Remove accidentally echoed internal language-rule instruction lines."""
    if not text:
        return text
    lines = text.splitlines()
    kept = [line for line in lines if not _LEAKED_RULE_LINE_RE.search(line)]
    cleaned = "\n".join(kept)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return cleaned.strip()
