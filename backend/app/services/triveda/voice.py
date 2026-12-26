"""TriVeda Voice (TTS/STT) and API Quota/Limits Tracking Service.

Provider order for Voice (Telugu `te`, Hindi `hi`, English `en`):
1. Primary: ElevenLabs (`ELEVENLABS_API_KEY`, TTS model default `eleven_v4_turbo`,
   optional `ELEVENLABS_VOICE_ID`; STT model `scribe_v1`).
2. Fallback 1: Sarvam AI (`SARVAM_API_KEY`, Bulbul TTS `bulbul:v4-flash`,
   Saaras STT `saaras:v4`).
3. Fallback 2: Browser / text structured fallback (`fallback: True`, HTTP 200 cleanly).

STT is strictly preview-only: it never writes to the ledger and always returns
`requires_confirmation: True` plus extracted amount metadata.
"""

from __future__ import annotations

import base64
import os
import re
import threading
from typing import Any, Callable, Dict, Optional

import httpx

from app.config import settings

DEFAULT_ELEVENLABS_TTS_MODEL = "eleven_v4_turbo"
DEFAULT_ELEVENLABS_STT_MODEL = "scribe_v1"
DEFAULT_ELEVENLABS_VOICE_ID = "21m00Tcm4TlvDq8ikWAM"

DEFAULT_SARVAM_TTS_MODEL = "bulbul:v4-flash"
DEFAULT_SARVAM_STT_MODEL = "saaras:v4"
DEFAULT_SARVAM_SPEAKER = "shubh_enhi_ads"

ELEVENLABS_TTS_URL = "https://api.elevenlabs.io/v1/text-to-speech/{voice_id}"
ELEVENLABS_STT_URL = "https://api.elevenlabs.io/v1/speech-to-text"
SARVAM_TTS_URL = "https://api.sarvam.ai/text-to-speech"
SARVAM_STT_URL = "https://api.sarvam.ai/speech-to-text"

SARVAM_LANGUAGE_MAP = {
    "te": "te-IN",
    "hi": "hi-IN",
    "en": "en-IN",
}

_EXT_TO_MIME = {
    ".webm": "audio/webm",
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".ogg": "audio/ogg",
    ".m4a": "audio/mp4",
    ".mp4": "audio/mp4",
}

_DEFAULT_BUDGETS = {
    "gemini": 1500,
    "nvidia": 500,
    "elevenlabs": 1000,
    "sarvam": 500,
}

_USAGE_LOCK = threading.Lock()
_USAGE_STATE: Dict[str, Dict[str, Any]] = {}


def _init_provider_state(provider: str) -> Dict[str, Any]:
    env_limit_key = f"{provider.upper()}_DAILY_LIMIT"
    raw_limit = os.getenv(env_limit_key, "")
    try:
        limit = int(raw_limit) if raw_limit else _DEFAULT_BUDGETS.get(provider, 500)
    except ValueError:
        limit = _DEFAULT_BUDGETS.get(provider, 500)
    if limit <= 0:
        limit = _DEFAULT_BUDGETS.get(provider, 500)
    return {
        "used": 0,
        "limit": limit,
        "live_remaining": None,
        "live_limit": None,
        "estimated": True,
    }


def _get_state(provider: str) -> Dict[str, Any]:
    if provider not in _USAGE_STATE:
        _USAGE_STATE[provider] = _init_provider_state(provider)
    return _USAGE_STATE[provider]


def reset_usage_state() -> None:
    """Reset in-memory quota counters (primarily for tests)."""
    with _USAGE_LOCK:
        _USAGE_STATE.clear()


def _parse_int_header(headers: Dict[str, str], names: tuple[str, ...]) -> Optional[int]:
    lowered = {str(k).lower(): str(v).strip() for k, v in headers.items()}
    for name in names:
        raw = lowered.get(name)
        if raw is None or raw == "":
            continue
        try:
            return int(float(raw))
        except ValueError:
            continue
    return None


def record_provider_usage(
    provider: str,
    units: int = 1,
    headers: Optional[Dict[str, Any]] = None,
) -> None:
    """Record usage for a provider and incorporate live quota headers if supplied."""
    key = provider.lower().strip()
    with _USAGE_LOCK:
        state = _get_state(key)
        state["used"] += max(0, int(units))
        if headers:
            live_limit = _parse_int_header(
                headers,
                ("x-ratelimit-limit", "x-ratelimit-limit-requests", "xi-character-limit", "character-limit"),
            )
            live_remaining = _parse_int_header(
                headers,
                ("x-ratelimit-remaining", "x-ratelimit-remaining-requests"),
            )
            if live_remaining is None and live_limit is not None:
                used_header = _parse_int_header(
                    headers,
                    ("xi-character-count", "character-count"),
                )
                if used_header is not None:
                    live_remaining = max(0, live_limit - used_header)
            if live_limit is not None and live_limit > 0 and live_remaining is not None:
                state["live_limit"] = live_limit
                state["live_remaining"] = max(0, live_remaining)
                state["estimated"] = False


def _provider_configured(provider: str) -> bool:
    if provider == "gemini":
        return bool((settings.GEMINI_API_KEY or os.getenv("GEMINI_API_KEY", "")).strip())
    if provider == "nvidia":
        return bool((settings.NVIDIA_API_KEY or os.getenv("NVIDIA_API_KEY", "")).strip())
    if provider == "elevenlabs":
        return bool((settings.ELEVENLABS_API_KEY or os.getenv("ELEVENLABS_API_KEY", "")).strip())
    if provider == "sarvam":
        return bool((settings.SARVAM_API_KEY or os.getenv("SARVAM_API_KEY", "")).strip())
    return False


def get_api_limits() -> Dict[str, Dict[str, Any]]:
    """Return quota/usage status for gemini, nvidia, elevenlabs, and sarvam.

    Never exposes API keys or secrets.
    """
    result: Dict[str, Dict[str, Any]] = {}
    with _USAGE_LOCK:
        for provider in ("gemini", "nvidia", "elevenlabs", "sarvam"):
            state = _get_state(provider)
            if not state["estimated"] and state["live_limit"] is not None and state["live_remaining"] is not None:
                limit = int(state["live_limit"])
                remaining = int(state["live_remaining"])
                used = max(0, limit - remaining)
                estimated = False
            else:
                limit = int(state["limit"])
                used = int(state["used"])
                remaining = max(0, limit - used)
                estimated = True
            pct_remaining = round((remaining / limit) * 100.0, 1) if limit > 0 else 0.0
            result[provider] = {
                "used": used,
                "limit": limit,
                "remaining": remaining,
                "pct_remaining": pct_remaining,
                "estimated": estimated,
                "configured": _provider_configured(provider),
            }
    return result


def normalize_language(language: Optional[str]) -> str:
    raw = (language or "en").strip().lower()
    if raw.startswith("te"):
        return "te"
    if raw.startswith("hi"):
        return "hi"
    return "en"


def _mime_from_filename(filename: str) -> str:
    lower = (filename or "audio.webm").lower()
    for ext, mime in _EXT_TO_MIME.items():
        if lower.endswith(ext):
            return mime
    return "audio/webm"


def _extract_amount_info(transcript: str) -> Dict[str, Any]:
    """Extract numeric rupee amount and flag ambiguity for human confirmation."""
    text = (transcript or "").strip()
    if not text:
        return {"extracted_amount": None, "amount_unclear": True}

    unclear_cues = (
        "around",
        "approx",
        "approximately",
        "maybe",
        "about",
        "some",
        "unclear",
        "??",
        "...",
        "సుమారు",
        "కొన్ని",
        "लगभग",
        "कुछ",
        "शायद",
    )
    lowered = text.lower()
    has_unclear_cue = any(cue in lowered for cue in unclear_cues)

    # Match currency-prefixed or standalone rupee numbers
    currency_matches = re.findall(
        r"(?:₹|rs\.?|inr|rupees?)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)",
        lowered,
    )
    if currency_matches:
        values = []
        for m in currency_matches:
            try:
                values.append(float(m.replace(",", "")))
            except ValueError:
                continue
        if len(values) == 1:
            return {
                "extracted_amount": values[0],
                "amount_unclear": has_unclear_cue,
            }
        if len(values) > 1:
            return {
                "extracted_amount": values[0],
                "amount_unclear": True,
            }

    # Match standalone numeric amounts (excluding tiny punctuation artifacts)
    number_matches = re.findall(r"\b([0-9][0-9,]*(?:\.[0-9]{1,2})?)\b", text)
    values = []
    for m in number_matches:
        try:
            values.append(float(m.replace(",", "")))
        except ValueError:
            continue

    if len(values) == 1:
        return {
            "extracted_amount": values[0],
            "amount_unclear": has_unclear_cue,
        }
    if len(values) > 1:
        return {
            "extracted_amount": values[0],
            "amount_unclear": True,
        }

    return {"extracted_amount": None, "amount_unclear": True}


def _browser_tts_fallback(text: str, lang: str) -> Dict[str, Any]:
    return {
        "success": True,
        "audio_base64": None,
        "mime_type": None,
        "provider": "browser_text",
        "model": None,
        "language": lang,
        "text": text,
        "estimated_remaining": None,
        "estimated": True,
        "fallback": True,
    }


def _browser_stt_fallback(lang: str) -> Dict[str, Any]:
    return {
        "success": True,
        "transcript": "",
        "provider": "browser_text",
        "model": None,
        "language": lang,
        "fallback": True,
        "requires_confirmation": True,
        "extracted_amount": None,
        "amount_unclear": True,
    }


def synthesize_speech(
    text: str,
    language: str = "en",
    timeout_s: float = 15.0,
    http_post: Optional[Callable[..., Any]] = None,
) -> Dict[str, Any]:
    """Synthesize speech: ElevenLabs (`eleven_v4_turbo`) -> Sarvam (`bulbul:v4-flash`) -> browser_text fallback."""
    lang = normalize_language(language)
    clean_text = (text or "").strip()
    if not clean_text:
        return _browser_tts_fallback(clean_text, lang)

    post = http_post or httpx.post

    eleven_key = (settings.ELEVENLABS_API_KEY or os.getenv("ELEVENLABS_API_KEY", "")).strip()
    eleven_model = (
        settings.ELEVENLABS_TTS_MODEL
        or os.getenv("ELEVENLABS_TTS_MODEL", DEFAULT_ELEVENLABS_TTS_MODEL)
    ).strip() or DEFAULT_ELEVENLABS_TTS_MODEL
    eleven_voice_id = (
        settings.ELEVENLABS_VOICE_ID
        or os.getenv("ELEVENLABS_VOICE_ID", "")
    ).strip() or DEFAULT_ELEVENLABS_VOICE_ID

    # 1. Primary: ElevenLabs TTS
    if eleven_key:
        try:
            url = ELEVENLABS_TTS_URL.format(voice_id=eleven_voice_id)
            resp = post(
                url,
                headers={
                    "xi-api-key": eleven_key,
                    "Content-Type": "application/json",
                    "Accept": "audio/mpeg",
                },
                json={
                    "text": clean_text,
                    "model_id": eleven_model,
                    "voice_settings": {"stability": 0.5, "similarity_boost": 0.75},
                },
                timeout=timeout_s,
            )
            status = getattr(resp, "status_code", 0)
            audio_content = getattr(resp, "content", b"")
            if status == 200 and audio_content:
                record_provider_usage(
                    "elevenlabs",
                    units=1,
                    headers=dict(getattr(resp, "headers", {}) or {}),
                )
                limits = get_api_limits()["elevenlabs"]
                return {
                    "success": True,
                    "audio_base64": base64.b64encode(audio_content).decode("ascii"),
                    "mime_type": "audio/mpeg",
                    "provider": "elevenlabs",
                    "model": eleven_model,
                    "voice_id": eleven_voice_id,
                    "language": lang,
                    "estimated_remaining": limits["remaining"],
                    "estimated": limits["estimated"],
                    "fallback": False,
                }
        except Exception:
            pass

    # 2. Fallback 1: Sarvam AI TTS
    sarvam_key = (settings.SARVAM_API_KEY or os.getenv("SARVAM_API_KEY", "")).strip()
    if sarvam_key:
        try:
            sarvam_lang = SARVAM_LANGUAGE_MAP.get(lang, "en-IN")
            resp = post(
                SARVAM_TTS_URL,
                headers={
                    "api-subscription-key": sarvam_key,
                    "Content-Type": "application/json",
                },
                json={
                    "text": clean_text,
                    "language_code": sarvam_lang,
                    "model": DEFAULT_SARVAM_TTS_MODEL,
                    "speaker": DEFAULT_SARVAM_SPEAKER,
                },
                timeout=timeout_s,
            )
            status = getattr(resp, "status_code", 0)
            if status == 200:
                payload = resp.json() or {}
                audios = payload.get("audios") or []
                audio_b64 = audios[0] if isinstance(audios, list) and audios else None
                if isinstance(audio_b64, str) and audio_b64.strip():
                    record_provider_usage(
                        "sarvam",
                        units=1,
                        headers=dict(getattr(resp, "headers", {}) or {}),
                    )
                    limits = get_api_limits()["sarvam"]
                    return {
                        "success": True,
                        "audio_base64": audio_b64.strip(),
                        "mime_type": "audio/wav",
                        "provider": "sarvam",
                        "model": DEFAULT_SARVAM_TTS_MODEL,
                        "language": lang,
                        "estimated_remaining": limits["remaining"],
                        "estimated": limits["estimated"],
                        "fallback": False,
                    }
        except Exception:
            pass

    # 3. Fallback 2: Browser / text structured fallback
    return _browser_tts_fallback(clean_text, lang)


def transcribe_audio(
    audio_bytes: bytes,
    filename: str = "audio.webm",
    language: str = "te",
    timeout_s: float = 15.0,
    http_post: Optional[Callable[..., Any]] = None,
) -> Dict[str, Any]:
    """Preview-only STT: ElevenLabs (`scribe_v1`) -> Sarvam (`saaras:v4`) -> browser_text fallback.

    Never writes to the ledger and always sets `requires_confirmation: True`.
    """
    lang = normalize_language(language)
    if not audio_bytes:
        return _browser_stt_fallback(lang)

    post = http_post or httpx.post
    safe_name = filename or "audio.webm"
    mime_type = _mime_from_filename(safe_name)

    # 1. Primary: ElevenLabs STT
    eleven_key = (settings.ELEVENLABS_API_KEY or os.getenv("ELEVENLABS_API_KEY", "")).strip()
    if eleven_key:
        try:
            resp = post(
                ELEVENLABS_STT_URL,
                headers={"xi-api-key": eleven_key},
                files={"file": (safe_name, audio_bytes, mime_type)},
                data={
                    "model_id": DEFAULT_ELEVENLABS_STT_MODEL,
                    "language_code": lang,
                },
                timeout=timeout_s,
            )
            status = getattr(resp, "status_code", 0)
            if status == 200:
                payload = resp.json() or {}
                transcript = str(payload.get("text") or payload.get("transcript") or "").strip()
                if transcript:
                    record_provider_usage(
                        "elevenlabs",
                        units=1,
                        headers=dict(getattr(resp, "headers", {}) or {}),
                    )
                    amount_info = _extract_amount_info(transcript)
                    limits = get_api_limits()["elevenlabs"]
                    return {
                        "success": True,
                        "transcript": transcript,
                        "provider": "elevenlabs",
                        "model": DEFAULT_ELEVENLABS_STT_MODEL,
                        "language": lang,
                        "fallback": False,
                        "requires_confirmation": True,
                        "extracted_amount": amount_info["extracted_amount"],
                        "amount_unclear": amount_info["amount_unclear"],
                        "estimated_remaining": limits["remaining"],
                        "estimated": limits["estimated"],
                    }
        except Exception:
            pass

    # 2. Fallback 1: Sarvam AI STT
    sarvam_key = (settings.SARVAM_API_KEY or os.getenv("SARVAM_API_KEY", "")).strip()
    if sarvam_key:
        try:
            sarvam_lang = SARVAM_LANGUAGE_MAP.get(lang, "te-IN")
            resp = post(
                SARVAM_STT_URL,
                headers={"api-subscription-key": sarvam_key},
                files={"file": (safe_name, audio_bytes, mime_type)},
                data={
                    "model": DEFAULT_SARVAM_STT_MODEL,
                    "language_code": sarvam_lang,
                    "mode": "transcribe",
                },
                timeout=timeout_s,
            )
            status = getattr(resp, "status_code", 0)
            if status == 200:
                payload = resp.json() or {}
                transcript = str(payload.get("transcript") or payload.get("text") or "").strip()
                if transcript:
                    record_provider_usage(
                        "sarvam",
                        units=1,
                        headers=dict(getattr(resp, "headers", {}) or {}),
                    )
                    amount_info = _extract_amount_info(transcript)
                    limits = get_api_limits()["sarvam"]
                    return {
                        "success": True,
                        "transcript": transcript,
                        "provider": "sarvam",
                        "model": DEFAULT_SARVAM_STT_MODEL,
                        "language": lang,
                        "fallback": False,
                        "requires_confirmation": True,
                        "extracted_amount": amount_info["extracted_amount"],
                        "amount_unclear": amount_info["amount_unclear"],
                        "estimated_remaining": limits["remaining"],
                        "estimated": limits["estimated"],
                    }
        except Exception:
            pass

    # 3. Fallback 2: Structured fallback
    return _browser_stt_fallback(lang)
