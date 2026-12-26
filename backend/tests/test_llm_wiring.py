import json
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from app.models.schemas import AdvisorAnalyzeRequest, FinanceAdviceRequest
from app.services.finance_service import generate_finance_advice
from app.services.gemini_service import GeminiService
from app.services.rag_service import rag_service


def _make_mock_httpx_response(status_code: int, payload: dict):
    resp = MagicMock()
    resp.status_code = status_code
    resp.json.return_value = payload
    resp.text = json.dumps(payload)
    return resp


def test_gemini_first_with_default_3_8_flash_and_25s_http_options():
    with patch("google.genai.Client") as mock_client_cls:
        with patch("app.services.gemini_service.settings") as mock_settings:
            mock_settings.OPENAI_API_KEY = "test-openai-key"
            mock_settings.NVIDIA_API_KEY = "test-nvidia-key"
            mock_settings.NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1"
            mock_settings.NVIDIA_MODEL = "nvidia/nemotron-3-ultra-550b-a55b"
            mock_settings.GEMINI_API_KEY = "test-gemini-key"
            mock_settings.GEMINI_MODEL = "gemini-3.8-flash"

            mock_client_instance = MagicMock()
            mock_client_cls.return_value = mock_client_instance

            svc = GeminiService()
            assert svc.is_available() is True
            http_opts = mock_client_cls.call_args.kwargs["http_options"]
            assert http_opts.timeout == 25000

            mock_client_instance.models.generate_content.return_value = SimpleNamespace(
                text=json.dumps({"reply": "Gemini 3.8 dairy answer"}),
                usage_metadata=SimpleNamespace(prompt_token_count=8, candidates_token_count=12, total_token_count=20),
            )

            with patch("httpx.post") as mock_post:
                res = svc.generate_grounded_advice("Dairy demand?", "Warangal context", language="en")
                assert res is not None
                assert res["reply"] == "Gemini 3.8 dairy answer"
                assert svc.last_model_used == "Google Gemini • gemini-3.8-flash"
                mock_post.assert_not_called()

                mock_client_instance.models.generate_content.return_value = SimpleNamespace(
                    text="Gemini conversational finance answer",
                    usage_metadata=None,
                )
                fin_reply = svc.generate_conversational_finance_reply("EMI?", {"loanAmount": 900000}, language="en")
                assert fin_reply == "Gemini conversational finance answer"
                mock_post.assert_not_called()


def test_gemini_failure_falls_back_to_nvidia_and_never_calls_openai():
    with patch("google.genai.Client") as mock_client_cls:
        with patch("app.services.gemini_service.settings") as mock_settings:
            mock_settings.OPENAI_API_KEY = "test-openai-key"
            mock_settings.NVIDIA_API_KEY = "test-nvidia-key"
            mock_settings.NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1"
            mock_settings.NVIDIA_MODEL = "nvidia/nemotron-3-ultra-550b-a55b"
            mock_settings.GEMINI_API_KEY = "test-gemini-key"
            mock_settings.GEMINI_MODEL = "gemini-3.8-flash"

            mock_client_instance = MagicMock()
            mock_client_instance.models.generate_content.side_effect = RuntimeError("429 quota exceeded")
            mock_client_cls.return_value = mock_client_instance

            svc = GeminiService()
            assert svc.is_available() is True

            mock_payload = {
                "choices": [{"message": {"content": "NVIDIA finance answer"}}],
                "usage": {"prompt_tokens": 11, "completion_tokens": 14, "total_tokens": 25},
            }

            with patch("httpx.post", return_value=_make_mock_httpx_response(200, mock_payload)) as mock_post:
                reply = svc.generate_conversational_finance_reply("What is my EMI?", {"loanAmount": 900000}, language="en")
                assert reply == "NVIDIA finance answer"
                assert svc.last_model_used == "NVIDIA NIM • nvidia/nemotron-3-ultra-550b-a55b"
                called_url = mock_post.call_args.args[0]
                assert "integrate.api.nvidia.com" in called_url
                assert "openai.com" not in called_url
                timeout_arg = mock_post.call_args.kwargs["timeout"]
                assert timeout_arg.read == 25.0
                assert timeout_arg.connect == 5.0


def test_openai_only_is_ignored_and_offline_fallback_used():
    with patch("app.services.gemini_service.settings") as mock_settings:
        mock_settings.OPENAI_API_KEY = "test-openai-key"
        mock_settings.NVIDIA_API_KEY = ""
        mock_settings.NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1"
        mock_settings.NVIDIA_MODEL = "nvidia/nemotron-3-ultra-550b-a55b"
        mock_settings.GEMINI_API_KEY = ""
        mock_settings.GEMINI_MODEL = "gemini-3.8-flash"

        svc = GeminiService()
        assert svc.is_available() is False
        with patch("httpx.post") as mock_post:
            assert svc.generate_grounded_advice("Hello", "Context") is None
            assert svc.generate_conversational_finance_reply("Hello", {}) is None
            mock_post.assert_not_called()


def test_fallback_when_keys_missing_or_providers_fail():
    svc = GeminiService()
    svc.nvidia_api_key = ""
    svc.api_key = ""
    svc.client = None
    assert svc.is_available() is False
    assert svc.generate_grounded_advice("Hello", "Context") is None
    assert svc.generate_conversational_finance_reply("Hello", {}) is None

    # All providers fail -> returns None cleanly without raising
    svc.nvidia_api_key = "test-nvidia-key"
    with patch("httpx.post", side_effect=RuntimeError("Network timeout")):
        assert svc.generate_grounded_advice("Hello", "Context") is None
        assert svc.generate_conversational_finance_reply("Hello", {}) is None


def test_live_ai_vs_offline_rules_labels_and_exact_scheme_rates():
    # Finance advisor: Live AI label + exact scheme rate/tenure passed to LLM
    fin_req = FinanceAdviceRequest(
        marginCapital=100000.0,  # Project cost 10L -> Term Loan 8.0%, 7 Years
        loanAmount=900000.0,
        projectCost=1000000.0,
        quarterlyEmi=42000.0,
        category="Dairy Farming",
        gender="female",
        socialCategory="OBC",
        location="Warangal, Telangana",
        language="en",
        userQuery="What is my interest rate and EMI?",
    )

    captured_context = {}

    def fake_fin_reply(user_query, loan_context, language="en", history=None):
        captured_context.update(loan_context)
        return "Mocked Live AI finance answer"

    with patch("app.services.finance_service.gemini_service") as mock_gs:
        mock_gs.is_available.return_value = True
        mock_gs.last_model_used = "Google Gemini • gemini-3.8-flash"
        mock_gs.generate_conversational_finance_reply.side_effect = fake_fin_reply

        live_res = generate_finance_advice(fin_req)
        assert live_res.providerUsed == "Live AI (Google Gemini • gemini-3.8-flash)"
        assert captured_context["interestRate"] == 8.0
        assert captured_context["tenureYears"] == 7

    with patch("app.services.finance_service.gemini_service") as mock_gs:
        mock_gs.is_available.return_value = False
        offline_res = generate_finance_advice(fin_req)
        assert offline_res.providerUsed.startswith("Offline rules")

    # Business advisor: Live AI vs Offline rules label
    biz_req = AdvisorAnalyzeRequest(
        location="Warangal, Telangana",
        category="Dairy Farming",
        marginCapital=100000.0,
        language="en",
        userQuery="What is the milk market outlook in Warangal?",
    )

    with patch("app.services.rag_service.gemini_service") as mock_gs:
        mock_gs.is_available.return_value = True
        mock_gs.last_model_used = "Google Gemini • gemini-3.8-flash"
        mock_gs.generate_grounded_advice.return_value = {
            "reply": "Warangal has steady milk demand.",
            "marketReach": {"headline": "Warangal", "details": "Steady", "targetSegment": "Urban", "estimatedLocalDemand": "High"},
            "opportunityAnalysis": {"overview": "Good", "primaryDrivers": ["Demand"], "seasonalOpportunity": "Summer"},
            "swot": {"strengths": ["S"], "weaknesses": ["W"], "opportunities": ["O"], "threats": ["T"]},
            "competitorDensity": {"densityLevel": "Moderate", "description": "Moderate", "mitigationStrategy": "Quality"},
            "pricingSuggestion": {"recommendedBand": "₹60/L", "benchmarkComparison": "Aligned", "marginTarget": "22%"},
            "risks": ["Feed cost"],
            "assumptions": ["10% margin"],
        }
        live_biz = rag_service.analyze_business_opportunity(biz_req)
        assert live_biz.providerUsed.startswith("Live AI (Google Gemini • gemini-3.8-flash")

    biz_req_offline = AdvisorAnalyzeRequest(
        location="Warangal, Telangana",
        category="Dairy Farming",
        marginCapital=100000.0,
        language="en",
        userQuery="Offline milk market outlook test query",
    )
    with patch("app.services.rag_service.gemini_service") as mock_gs:
        mock_gs.is_available.return_value = False
        offline_biz = rag_service.analyze_business_opportunity(biz_req_offline)
        assert offline_biz.providerUsed.startswith("Offline rules")
