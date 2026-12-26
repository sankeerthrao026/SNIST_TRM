import json
from unittest.mock import MagicMock

import pytest

from app.services.gemini_service import GeminiService
from app.services.triveda.lang_detect import (
    normalize_language,
    resolve_reply_language,
    strip_leaked_language_rules,
)


def _make_mocked_service() -> GeminiService:
    svc = GeminiService.__new__(GeminiService)
    svc.api_key = "test-key"
    svc.gemini_model = "gemini-test"
    svc.nvidia_api_key = None
    svc.nvidia_base_url = "https://example.invalid/v1"
    svc.nvidia_model = "nvidia-test"
    svc.client = object()
    svc.last_model_used = None
    svc.last_failure_reason = None
    svc._last_gemini_error = None
    svc._last_nvidia_error = None
    return svc


class TestNormalizeLanguage:
    @pytest.mark.parametrize(
        "raw,expected",
        [
            ("te", "te"),
            ("TE", "te"),
            ("te-IN", "te"),
            ("Telugu", "te"),
            ("hi", "hi"),
            ("HI", "hi"),
            ("hi-IN", "hi"),
            ("Hindi", "hi"),
            ("en", "en"),
            ("en-IN", "en"),
            ("", "en"),
            (None, "en"),
            ("fr", "en"),
        ],
    )
    def test_normalize_language(self, raw, expected):
        assert normalize_language(raw) == expected


class TestResolveReplyLanguagePriority:
    @pytest.mark.parametrize(
        "query,app_lang,expected",
        [
            # Explicit requests override script AND app setting
            ("मेरे लोन के बारे में बताएं in english", "hi", "en"),
            ("నా వ్యాపారం గురించి చెప్పండి in hindi", "te", "hi"),
            ("Explain profit margins in telugu", "en", "te"),
            ("Loan EMI telugu lo cheppandi", "hi", "te"),
            ("తెలుగులో చెప్పండి", "en", "te"),
            ("Tell me about dairy farming in hindi", "en", "hi"),
            ("Profit kitna hai hindi mein batao", "te", "hi"),
            ("हिंदी में समझाइए", "en", "hi"),
            ("हिन्दी में बताइए", "te", "hi"),
            ("Explain dairy unit english lo", "te", "en"),
            ("ఇంగ్లీష్ లో చెప్పండి", "te", "en"),
            ("अंग्रेजी में बताइए", "hi", "en"),
            # Script overrides app setting when no explicit request is present
            ("मेरा मासिक मुनाफा कितना है?", "en", "hi"),
            ("मेरा मासिक मुनाफा कितना है?", "te", "hi"),
            ("నా నెలవారీ లాభం ఎంత?", "en", "te"),
            ("నా నెలవారీ లాభం ఎంత?", "hi", "te"),
            # App setting used for ASCII English or ambiguous text
            ("What is my monthly profit?", "hi", "hi"),
            ("What is my monthly profit?", "te", "te"),
            ("What is my monthly profit?", "en", "en"),
            ("What is my monthly profit?", None, "en"),
            ("", "hi", "hi"),
            ("12345", "te", "te"),
        ],
    )
    def test_resolve_priority(self, query, app_lang, expected):
        assert resolve_reply_language(query, app_lang) == expected


class TestStripLeakedLanguageRules:
    def test_removes_leaked_rule_lines(self):
        raw = (
            "CRITICAL MANDATORY LANGUAGE RULE:\n"
            "Do not include Telugu, Hindi, or any other regional-language translations.\n"
            "Your monthly surplus is ₹18,000.\n"
            "\n\n\n"
            "Keep working capital reserves for 2 months."
        )
        cleaned = strip_leaked_language_rules(raw)
        assert "CRITICAL MANDATORY LANGUAGE RULE" not in cleaned
        assert "Do not include Telugu, Hindi" not in cleaned
        assert "Your monthly surplus is ₹18,000." in cleaned
        assert "Keep working capital reserves for 2 months." in cleaned
        assert "\n\n\n" not in cleaned

    def test_preserves_clean_text(self):
        text = "మీ నెలవారీ లాభం ₹15,000."
        assert strip_leaked_language_rules(text) == text


class TestGeminiServiceLanguagePrompts:
    @pytest.mark.parametrize(
        "lang,expected_marker",
        [
            ("hi", "Hindi"),
            ("te", "Telugu"),
            ("en", "English"),
        ],
    )
    def test_generate_grounded_advice_prompt_language(self, lang, expected_marker):
        svc = _make_mocked_service()
        payload = {
            "reply": (
                "CRITICAL MANDATORY LANGUAGE RULE:\n"
                "Do not include Telugu, Hindi, or any other regional-language translations.\n"
                "Grounded advice with ₹12,000."
            ),
            "risks": ["Risk 1"],
        }
        mock_call = MagicMock(return_value=json.dumps(payload))
        svc._call_gemini = mock_call

        result = svc.generate_grounded_advice(
            user_query="Should I expand?",
            retrieved_context="Local dairy demand is stable.",
            language=lang,
        )

        assert mock_call.called
        sys_prompt, user_prompt = mock_call.call_args.args[0], mock_call.call_args.args[1]
        assert f"Active reply language: {expected_marker}" in sys_prompt
        assert f"Reply language: {expected_marker}" in user_prompt

        if lang == "hi":
            assert "Devanagari" in sys_prompt
            assert "Do not include Hindi" not in sys_prompt
            assert "Do not include Telugu, Hindi" not in sys_prompt
            assert "Do not include Hindi" not in user_prompt
            assert "Do not include Telugu, Hindi" not in user_prompt

        assert result is not None
        assert "CRITICAL MANDATORY LANGUAGE RULE" not in result["reply"]
        assert "Do not include Telugu, Hindi" not in result["reply"]
        assert "₹12,000" in result["reply"]

    @pytest.mark.parametrize(
        "lang,expected_marker",
        [
            ("hi", "Hindi"),
            ("te", "Telugu"),
            ("en", "English"),
        ],
    )
    def test_generate_conversational_finance_reply_prompt_language(self, lang, expected_marker):
        svc = _make_mocked_service()
        mock_call = MagicMock(
            return_value=(
                "CRITICAL MANDATORY LANGUAGE RULE:\n"
                "Do not include Telugu, Hindi, or any other translations.\n"
                "EMI is ₹4,500 per quarter."
            )
        )
        svc._call_gemini = mock_call

        reply = svc.generate_conversational_finance_reply(
            user_query="What is my EMI?",
            loan_context={"loanAmount": 100000, "quarterlyEmi": 4500},
            language=lang,
        )

        assert mock_call.called
        sys_prompt, user_prompt = mock_call.call_args.args[0], mock_call.call_args.args[1]
        assert f"Active reply language: {expected_marker}" in sys_prompt
        assert f"Reply language: {expected_marker}" in user_prompt

        if lang == "hi":
            assert "Devanagari" in sys_prompt
            assert "Do not include Hindi" not in sys_prompt
            assert "Do not include Telugu, Hindi" not in sys_prompt
            assert "Do not include Hindi" not in user_prompt
            assert "Do not include Telugu, Hindi" not in user_prompt

        assert reply is not None
        assert "CRITICAL MANDATORY LANGUAGE RULE" not in reply
        assert "Do not include Telugu, Hindi" not in reply
        assert "₹4,500" in reply
