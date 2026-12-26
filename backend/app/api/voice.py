import base64
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from app.auth import AuthContext, get_auth_context
from app.services.stt_service import stt_service
from app.services.triveda.voice import (
    get_api_limits,
    synthesize_speech,
    transcribe_audio as triveda_transcribe_audio,
)

router = APIRouter(prefix="/voice", tags=["Voice STT & Parsing"])

# Upper bound on decoded audio size to avoid unbounded base64 payloads.
# A ~40-second webm voice note is typically well under 10 MB; 16 MB is generous.
MAX_AUDIO_BYTES = 16 * 1024 * 1024


class TranscribeJsonRequest(BaseModel):
    audioBase64: str
    mimeType: Optional[str] = "audio/webm"
    language: Optional[str] = "en"


class TranscribeResponse(BaseModel):
    success: bool
    transcript: str
    structured: Optional[dict] = None
    provider: Optional[str] = None
    error: Optional[str] = None
    fallback: Optional[bool] = False
    requires_confirmation: bool = True
    extracted_amount: Optional[float] = None
    amount_unclear: Optional[bool] = None
    limits: Optional[dict] = None


class SpeakRequest(BaseModel):
    text: str
    language: Optional[str] = "en"


def _filename_from_mime(mime_type: str) -> str:
    base = (mime_type or "").split(";")[0].strip().lower()
    if "wav" in base:
        return "audio.wav"
    if "mp3" in base or "mpeg" in base:
        return "audio.mp3"
    if "ogg" in base:
        return "audio.ogg"
    if "mp4" in base or "m4a" in base:
        return "audio.m4a"
    return "audio.webm"


def _run_transcribe_pipeline(audio_bytes: bytes, mime_type: str, language: str) -> TranscribeResponse:
    """Try ElevenLabs -> Sarvam -> legacy stt_service -> browser_text fallback.

    Always preview-only (`requires_confirmation=True`).
    """
    filename = _filename_from_mime(mime_type)
    primary = triveda_transcribe_audio(
        audio_bytes=audio_bytes,
        filename=filename,
        language=language or "en",
    )
    if not primary.get("fallback"):
        return TranscribeResponse(
            success=True,
            transcript=primary.get("transcript", ""),
            structured=None,
            provider=primary.get("provider"),
            fallback=False,
            requires_confirmation=True,
            extracted_amount=primary.get("extracted_amount"),
            amount_unclear=primary.get("amount_unclear"),
            limits=get_api_limits(),
        )

    legacy = stt_service.transcribe_audio(
        audio_bytes=audio_bytes,
        content_type=mime_type or "audio/webm",
        language=language or "en",
    )
    if legacy.get("success") and legacy.get("transcript"):
        return TranscribeResponse(
            success=True,
            transcript=legacy.get("transcript", ""),
            structured=legacy.get("structured"),
            provider=legacy.get("provider"),
            fallback=False,
            requires_confirmation=True,
            limits=get_api_limits(),
        )

    return TranscribeResponse(
        success=True,
        transcript="",
        structured=None,
        provider="browser_text",
        fallback=True,
        requires_confirmation=True,
        extracted_amount=None,
        amount_unclear=True,
        limits=get_api_limits(),
    )


@router.post("/transcribe-json", response_model=TranscribeResponse)
def transcribe_audio_json(
    req: TranscribeJsonRequest,
    auth: AuthContext = Depends(get_auth_context),
):
    """Multilingual Audio Transcription from Base64 JSON payload.

    Tries ElevenLabs -> Sarvam -> existing STT fallback and always returns
    `requires_confirmation: True`.
    """
    try:
        raw_b64 = req.audioBase64
        if "," in raw_b64:
            raw_b64 = raw_b64.split(",", 1)[1]
        audio_bytes = base64.b64decode(raw_b64)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Invalid base64 audio: {e}")

    if len(audio_bytes) > MAX_AUDIO_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"Audio payload too large: {len(audio_bytes)} bytes exceeds the {MAX_AUDIO_BYTES} byte limit.",
        )

    return _run_transcribe_pipeline(audio_bytes, req.mimeType or "audio/webm", req.language or "en")


@router.post("/transcribe", response_model=TranscribeResponse)
def transcribe_audio_endpoint(
    req: TranscribeJsonRequest,
    auth: AuthContext = Depends(get_auth_context),
):
    """Preview-only STT endpoint (ElevenLabs -> Sarvam -> legacy STT -> browser_text)."""
    try:
        raw_b64 = req.audioBase64
        if "," in raw_b64:
            raw_b64 = raw_b64.split(",", 1)[1]
        audio_bytes = base64.b64decode(raw_b64)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Invalid base64 audio: {e}")

    if len(audio_bytes) > MAX_AUDIO_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"Audio payload too large: {len(audio_bytes)} bytes exceeds the {MAX_AUDIO_BYTES} byte limit.",
        )

    return _run_transcribe_pipeline(audio_bytes, req.mimeType or "audio/webm", req.language or "en")


@router.post("/speak")
def speak_text(req: SpeakRequest):
    """Text-to-speech endpoint (ElevenLabs `eleven_v4_turbo` -> Sarvam `bulbul:v4-flash` -> browser_text).

    Always returns HTTP 200 cleanly, including on fallback.
    """
    result = synthesize_speech(text=req.text, language=req.language or "en")
    result["limits"] = get_api_limits()
    return result


@router.get("/limits")
def voice_api_limits():
    """Return remaining usage and estimated quota flags per AI/voice provider."""
    return get_api_limits()
