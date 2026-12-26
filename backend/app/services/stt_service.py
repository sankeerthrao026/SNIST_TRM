import io
import json
import os
from typing import Dict, Any, Optional
import httpx
from app.config import settings
from app.services.gemini_service import gemini_service

# Whisper models are expensive to load (hundreds of MB). Cache the singleton
# process-wide instead of re-loading it on every transcription request.
_whisper_model_cache: Any = None

_MIME_TO_SUFFIX = {
    "audio/webm": ".webm",
    "audio/wav": ".wav",
    "audio/wave": ".wav",
    "audio/mpeg": ".mp3",
    "audio/mp4": ".m4a",
    "audio/x-m4a": ".m4a",
    "audio/ogg": ".ogg",
    "audio/x-wav": ".wav",
}

def _get_whisper_model():
    """Lazily load the Whisper model once and reuse it across requests."""
    global _whisper_model_cache
    if _whisper_model_cache is None:
        import whisper
        _whisper_model_cache = whisper.load_model("base")
    return _whisper_model_cache

def _audio_suffix(content_type: str) -> str:
    """Derive a temp-file suffix from the real MIME type instead of hardcoding .webm."""
    base = (content_type or "").split(";")[0].strip().lower()
    return _MIME_TO_SUFFIX.get(base, ".bin")

class STTService:
    def transcribe_audio(
        self,
        audio_bytes: bytes,
        content_type: str = "audio/webm",
        language: str = "en",
    ) -> Dict[str, Any]:
        """
        Multilingual Speech-to-Text transcriber supporting English (en-IN), Telugu (te-IN), and Hindi (hi-IN).
        Primary: Uses Groq Whisper (whisper-large-v3-turbo) when GROQ_API_KEY is configured.
        Secondary: Google Gemini multimodal audio transcription.
        Tertiary: Optional local Whisper fallback if installed.
        """
        lang = language if language in ("en", "te", "hi") else "en"
        clean_mime = (content_type or "audio/webm").split(";")[0].strip().lower() or "audio/webm"
        groq_api_key = (settings.GROQ_API_KEY or os.getenv("GROQ_API_KEY", "")).strip()
        groq_model = (
            settings.GROQ_WHISPER_MODEL
            or os.getenv("GROQ_WHISPER_MODEL", "whisper-large-v3-turbo")
        ).strip() or "whisper-large-v3-turbo"

        if groq_api_key:
            try:
                suffix = _audio_suffix(clean_mime)
                filename = f"audio{suffix if suffix != '.bin' else '.webm'}"
                resp = httpx.post(
                    "https://api.groq.com/openai/v1/audio/transcriptions",
                    headers={"Authorization": f"Bearer {groq_api_key}"},
                    files={"file": (filename, audio_bytes, clean_mime)},
                    data={
                        "model": groq_model,
                        "language": lang,
                        "response_format": "json",
                    },
                    timeout=20.0,
                )
                if resp.status_code == 200:
                    payload = resp.json()
                    transcript = (payload.get("text") or "").strip()
                    if transcript:
                        return {
                            "success": True,
                            "transcript": transcript,
                            "structured": None,
                            "provider": f"Groq Whisper ({groq_model})",
                        }
                else:
                    print(f"[WARN] Groq Whisper STT failed with status {resp.status_code}")
            except Exception as groq_err:
                print(f"[WARN] Groq Whisper STT error: {type(groq_err).__name__}")

        lang_names = {
            "te": "Telugu (తెలుగు)",
            "hi": "Hindi (हिन्दी)",
            "en": "English (Indian English)",
        }
        target_lang = lang_names.get(language, "Indian English, Telugu, or Hindi")

        if gemini_service.is_available():
            try:
                from google.genai import types
                prompt = (
                    f"You are the RuralCred Advisor multilingual STT engine. "
                    f"Listen to the attached audio clip carefully. The speaker is speaking in {target_lang}. "
                    f"1. Accurately transcribe the spoken words into text.\n"
                    f"2. If the user is stating a rural business or financial transaction (e.g., selling milk, buying feed, paying rent), "
                    f"extract the amount, type ('income' or 'expense'), category, and note.\n\n"
                    f"Output strictly valid JSON with this schema:\n"
                    f"{{\n"
                    f'  "transcript": "string",\n'
                    f'  "structured": {{\n'
                    f'    "amount": number or null,\n'
                    f'    "type": "income" or "expense",\n'
                    f'    "category": "string",\n'
                    f'    "note": "string"\n'
                    f"  }}\n"
                    f"}}"
                )

                candidate_models = [
                    "gemini-3.8-flash",
                    "gemini-flash-latest",
                ]

                for model in candidate_models:
                    try:
                        response = gemini_service.client.models.generate_content(
                            model=model,
                            contents=[
                                types.Part.from_bytes(
                                    data=audio_bytes,
                                    mime_type=clean_mime,
                                ),
                                prompt,
                            ],
                            config=types.GenerateContentConfig(
                                response_mime_type="application/json",
                                temperature=0.1,
                            ),
                        )

                        raw_text = (response.text or "").strip()
                        if raw_text.startswith("```"):
                            lines = raw_text.split("\n")
                            if lines[0].startswith("```"):
                                lines = lines[1:]
                            if lines and lines[-1].startswith("```"):
                                lines = lines[:-1]
                            raw_text = "\n".join(lines).strip()

                        parsed = json.loads(raw_text)
                        return {
                            "success": True,
                            "transcript": parsed.get("transcript", ""),
                            "structured": parsed.get("structured"),
                            "provider": f"Google Gemini ({model}) Audio STT",
                        }
                    except Exception as model_err:
                        print(f"[WARN] Gemini STT with {model} failed: {type(model_err).__name__}")
            except Exception as e:
                print(f"[WARN] Gemini audio STT transcription failed: {type(e).__name__}")

        # Fallback to local whisper if installed (model is cached process-wide)
        try:
            import os
            import tempfile
            with tempfile.TemporaryDirectory() as tmp_dir:
                tmp_path = os.path.join(tmp_dir, f"audio{_audio_suffix(clean_mime)}")
                with open(tmp_path, "wb") as tmp:
                    tmp.write(audio_bytes)

                model = _get_whisper_model()
                result = model.transcribe(tmp_path, language=language if language in ["te", "hi", "en"] else None)
                return {
                    "success": True,
                    "transcript": result.get("text", "").strip(),
                    "provider": "Local Whisper Base",
                }
        except Exception as whisper_err:
            print(f"[WARN] Local Whisper STT error: {type(whisper_err).__name__}")

        return {
            "success": False,
            "transcript": "",
            "error": "STT fallback requires GROQ_API_KEY or GEMINI_API_KEY for audio transcription, or Web Speech API support in browser.",
        }

stt_service = STTService()
