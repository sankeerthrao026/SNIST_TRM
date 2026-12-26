import httpx
import pytest
from app.config import settings
from app.services.stt_service import STTService


class _MockResponse:
    def __init__(self, status_code: int, payload: dict):
        self.status_code = status_code
        self._payload = payload

    def json(self):
        return self._payload


def test_config_groq_defaults():
    assert hasattr(settings, "GROQ_API_KEY")
    assert settings.GROQ_WHISPER_MODEL == "whisper-large-v3-turbo"


@pytest.mark.parametrize(
    "lang,expected_text",
    [
        ("en", "Can I expand my dairy farm to 6 cows?"),
        ("te", "నా పాడి వ్యాపారానికి ఎంత లాభం వస్తుంది?"),
        ("hi", "मेरे डेयरी व्यवसाय के लिए कितना लाभ होगा?"),
    ],
)
def test_stt_service_groq_primary_multilingual(monkeypatch, lang, expected_text):
    captured = {}

    def fake_post(url, headers=None, files=None, data=None, timeout=None):
        captured["url"] = url
        captured["headers"] = headers
        captured["files"] = files
        captured["data"] = data
        captured["timeout"] = timeout
        return _MockResponse(200, {"text": expected_text})

    monkeypatch.setattr(settings, "GROQ_API_KEY", "mock-groq-key")
    monkeypatch.setattr(settings, "GROQ_WHISPER_MODEL", "whisper-large-v3-turbo")
    monkeypatch.setattr(httpx, "post", fake_post)

    svc = STTService()
    res = svc.transcribe_audio(b"fake-webm-bytes", content_type="audio/webm", language=lang)

    assert res["success"] is True
    assert res["transcript"] == expected_text
    assert res["provider"] == "Groq Whisper (whisper-large-v3-turbo)"
    assert captured["url"] == "https://api.groq.com/openai/v1/audio/transcriptions"
    assert captured["headers"]["Authorization"] == "Bearer mock-groq-key"
    assert captured["data"] == {
        "model": "whisper-large-v3-turbo",
        "language": lang,
        "response_format": "json",
    }
    assert "file" in captured["files"]


def test_stt_service_groq_failure_falls_back(monkeypatch):
    def failing_post(url, headers=None, files=None, data=None, timeout=None):
        return _MockResponse(503, {"error": "unavailable"})

    monkeypatch.setattr(settings, "GROQ_API_KEY", "mock-groq-key")
    monkeypatch.setattr(httpx, "post", failing_post)

    # Ensure Gemini and local whisper are not invoked as live calls
    from app.services import stt_service as stt_mod

    monkeypatch.setattr(stt_mod.gemini_service, "is_available", lambda: False)
    monkeypatch.setattr(stt_mod, "_get_whisper_model", lambda: (_ for _ in ()).throw(RuntimeError("no local whisper")))

    svc = STTService()
    res = svc.transcribe_audio(b"fake-webm-bytes", content_type="audio/webm", language="en")

    assert res["success"] is False
    assert res["transcript"] == ""
    assert "GROQ_API_KEY" in res["error"]
