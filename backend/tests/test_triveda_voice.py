"""Mocked unit tests for TriVeda Voice (TTS/STT) and API limits tracking."""

from __future__ import annotations

import base64
import json
from typing import Any, Dict, List

import pytest

from app.config import settings
from app.services.triveda.voice import (
    DEFAULT_ELEVENLABS_TTS_MODEL,
    DEFAULT_SARVAM_TTS_MODEL,
    get_api_limits,
    record_provider_usage,
    reset_usage_state,
    synthesize_speech,
    transcribe_audio,
)


class _FakeResponse:
    def __init__(
        self,
        status_code: int = 200,
        content: bytes = b"",
        json_data: Dict[str, Any] | None = None,
        headers: Dict[str, str] | None = None,
    ) -> None:
        self.status_code = status_code
        self.content = content
        self._json = json_data or {}
        self.headers = headers or {}

    def json(self) -> Dict[str, Any]:
        return self._json


@pytest.fixture(autouse=True)
def _clean_state(monkeypatch: pytest.MonkeyPatch) -> None:
    reset_usage_state()
    monkeypatch.setattr(settings, "ELEVENLABS_API_KEY", "")
    monkeypatch.setattr(settings, "ELEVENLABS_TTS_MODEL", "eleven_v4_turbo")
    monkeypatch.setattr(settings, "ELEVENLABS_VOICE_ID", "")
    monkeypatch.setattr(settings, "SARVAM_API_KEY", "")
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "")
    monkeypatch.setattr(settings, "NVIDIA_API_KEY", "")
    monkeypatch.delenv("ELEVENLABS_API_KEY", raising=False)
    monkeypatch.delenv("ELEVENLABS_TTS_MODEL", raising=False)
    monkeypatch.delenv("ELEVENLABS_VOICE_ID", raising=False)
    monkeypatch.delenv("SARVAM_API_KEY", raising=False)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("NVIDIA_API_KEY", raising=False)


@pytest.mark.parametrize("lang", ["en", "te", "hi"])
def test_elevenlabs_tts_primary_respects_model_and_voice_id(
    monkeypatch: pytest.MonkeyPatch,
    lang: str,
) -> None:
    fake_secret = "el-test-placeholder-not-real"
    custom_voice = "voice_custom_123"
    monkeypatch.setattr(settings, "ELEVENLABS_API_KEY", fake_secret)
    monkeypatch.setattr(settings, "ELEVENLABS_VOICE_ID", custom_voice)

    calls: List[Dict[str, Any]] = []

    def fake_post(url: str, **kwargs: Any) -> _FakeResponse:
        calls.append({"url": url, **kwargs})
        return _FakeResponse(status_code=200, content=b"FAKE_MP3_BYTES")

    result = synthesize_speech("Namaste test", language=lang, http_post=fake_post)

    assert len(calls) == 1
    assert custom_voice in calls[0]["url"]
    assert calls[0]["json"]["model_id"] == DEFAULT_ELEVENLABS_TTS_MODEL == "eleven_v4_turbo"
    assert result["provider"] == "elevenlabs"
    assert result["model"] == "eleven_v4_turbo"
    assert result["fallback"] is False
    assert result["mime_type"] == "audio/mpeg"
    assert base64.b64decode(result["audio_base64"]) == b"FAKE_MP3_BYTES"
    assert result["estimated"] is True
    assert fake_secret not in json.dumps(result)


def test_elevenlabs_tts_failure_falls_back_to_sarvam(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "ELEVENLABS_API_KEY", "el-test-key")
    monkeypatch.setattr(settings, "SARVAM_API_KEY", "sv-test-key")

    sarvam_wav_b64 = base64.b64encode(b"FAKE_WAV_BYTES").decode("ascii")
    calls: List[Dict[str, Any]] = []

    def fake_post(url: str, **kwargs: Any) -> _FakeResponse:
        calls.append({"url": url, **kwargs})
        if "elevenlabs.io" in url:
            return _FakeResponse(status_code=503, content=b"")
        return _FakeResponse(status_code=200, json_data={"audios": [sarvam_wav_b64]})

    result = synthesize_speech("నమస్కారం", language="te", http_post=fake_post)

    assert len(calls) == 2
    assert "elevenlabs.io" in calls[0]["url"]
    assert "sarvam.ai" in calls[1]["url"]
    assert calls[1]["json"]["model"] == DEFAULT_SARVAM_TTS_MODEL == "bulbul:v4-flash"
    assert calls[1]["json"]["language_code"] == "te-IN"
    assert calls[1]["json"]["text"] == "నమస్కారం"
    assert calls[1]["json"]["speaker"] == "shubh_enhi_ads"
    assert result["provider"] == "sarvam"
    assert result["model"] == "bulbul:v4-flash"
    assert result["fallback"] is False
    assert result["audio_base64"] == sarvam_wav_b64
    assert result["mime_type"] == "audio/wav"


def test_tts_both_keys_missing_returns_browser_text_fallback() -> None:
    result = synthesize_speech("Hello farmer", language="en")

    assert result["success"] is True
    assert result["audio_base64"] is None
    assert result["provider"] == "browser_text"
    assert result["fallback"] is True
    assert result["text"] == "Hello farmer"
    assert result["language"] == "en"


def test_stt_elevenlabs_primary_then_sarvam_then_fallback(monkeypatch: pytest.MonkeyPatch) -> None:
    # 1. ElevenLabs primary
    monkeypatch.setattr(settings, "ELEVENLABS_API_KEY", "el-test-key")
    monkeypatch.setattr(settings, "SARVAM_API_KEY", "sv-test-key")

    def fake_el_ok(url: str, **kwargs: Any) -> _FakeResponse:
        assert "elevenlabs.io/v1/speech-to-text" in url
        assert kwargs["data"]["model_id"] == "scribe_v1"
        return _FakeResponse(status_code=200, json_data={"text": "Sold milk for ₹1,200"})

    res_el = transcribe_audio(b"AUDIO", filename="note.webm", language="te", http_post=fake_el_ok)
    assert res_el["provider"] == "elevenlabs"
    assert res_el["fallback"] is False
    assert res_el["requires_confirmation"] is True
    assert res_el["extracted_amount"] == 1200.0
    assert res_el["amount_unclear"] is False

    # 2. ElevenLabs fails -> Sarvam STT fallback
    def fake_el_fail_sv_ok(url: str, **kwargs: Any) -> _FakeResponse:
        if "elevenlabs.io" in url:
            raise TimeoutError("timeout")
        assert "sarvam.ai/speech-to-text" in url
        assert kwargs["data"]["model"] == "saaras:v4"
        return _FakeResponse(status_code=200, json_data={"transcript": "Paid Rs 450 for feed"})

    res_sv = transcribe_audio(b"AUDIO", filename="note.wav", language="hi", http_post=fake_el_fail_sv_ok)
    assert res_sv["provider"] == "sarvam"
    assert res_sv["fallback"] is False
    assert res_sv["requires_confirmation"] is True
    assert res_sv["extracted_amount"] == 450.0
    assert res_sv["amount_unclear"] is False

    # 3. Both missing -> structured fallback with requires_confirmation=True
    monkeypatch.setattr(settings, "ELEVENLABS_API_KEY", "")
    monkeypatch.setattr(settings, "SARVAM_API_KEY", "")
    res_fb = transcribe_audio(b"AUDIO", filename="note.webm", language="en")
    assert res_fb["provider"] == "browser_text"
    assert res_fb["fallback"] is True
    assert res_fb["requires_confirmation"] is True
    assert res_fb["transcript"] == ""


def test_stt_unclear_amount_flagged(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "ELEVENLABS_API_KEY", "el-test-key")

    def fake_unclear(url: str, **kwargs: Any) -> _FakeResponse:
        return _FakeResponse(status_code=200, json_data={"text": "Spent around 500 maybe on seeds"})

    res = transcribe_audio(b"AUDIO", filename="note.webm", language="en", http_post=fake_unclear)
    assert res["requires_confirmation"] is True
    assert res["extracted_amount"] == 500.0
    assert res["amount_unclear"] is True

    def fake_no_number(url: str, **kwargs: Any) -> _FakeResponse:
        return _FakeResponse(status_code=200, json_data={"text": "Bought fertilizer today"})

    res2 = transcribe_audio(b"AUDIO", filename="note.webm", language="en", http_post=fake_no_number)
    assert res2["requires_confirmation"] is True
    assert res2["extracted_amount"] is None
    assert res2["amount_unclear"] is True


def test_get_api_limits_estimated_and_zero_secrets_leaked(monkeypatch: pytest.MonkeyPatch) -> None:
    el_secret = "super-secret-elevenlabs-token"
    gm_secret = "super-secret-gemini-token"
    monkeypatch.setattr(settings, "ELEVENLABS_API_KEY", el_secret)
    monkeypatch.setattr(settings, "GEMINI_API_KEY", gm_secret)

    record_provider_usage("elevenlabs", units=2, headers={})
    limits = get_api_limits()

    assert set(limits.keys()) == {"gemini", "nvidia", "elevenlabs", "sarvam"}
    assert limits["elevenlabs"]["estimated"] is True
    assert limits["elevenlabs"]["used"] == 2
    assert limits["elevenlabs"]["remaining"] == limits["elevenlabs"]["limit"] - 2
    assert limits["elevenlabs"]["configured"] is True
    assert limits["gemini"]["configured"] is True
    assert limits["sarvam"]["configured"] is False
    assert limits["nvidia"]["configured"] is False

    # Live quota header switches estimated -> False
    record_provider_usage(
        "elevenlabs",
        units=1,
        headers={"x-ratelimit-limit": "100", "x-ratelimit-remaining": "75"},
    )
    limits_live = get_api_limits()
    assert limits_live["elevenlabs"]["estimated"] is False
    assert limits_live["elevenlabs"]["limit"] == 100
    assert limits_live["elevenlabs"]["remaining"] == 75
    assert limits_live["elevenlabs"]["pct_remaining"] == 75.0

    serialized = json.dumps(limits_live)
    assert el_secret not in serialized
    assert gm_secret not in serialized
