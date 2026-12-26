import re
from app.models.schemas import AdvisorAnalyzeRequest, FinanceAdviceRequest
from app.services.finance_service import generate_finance_advice
from app.services.gemini_service import gemini_service
from app.services.rag_service import rag_service, _format_inr_indian, _district_matches_meta


def _has_devanagari(text: str) -> bool:
    return bool(re.search(r"[\u0900-\u097F]", text or ""))


def test_format_inr_indian_adds_lakh_wording():
    assert _format_inr_indian(150000) == "₹1,50,000 (1.5 lakh rupees)"
    assert _format_inr_indian(50000) == "₹50,000"
    assert _format_inr_indian(1500000) == "₹15,00,000 (15 lakh rupees)"


def test_district_matches_meta_strict():
    lucknow_meta = {"name": "Lucknow Rural (लखनऊ ग्रामीण)", "district": "Lucknow", "key": "lucknow"}
    warangal_meta = {"name": "Warangal (వరంగల్)", "district": "Warangal", "key": "warangal"}
    assert _district_matches_meta("Warangal, Telangana", warangal_meta) is True
    assert _district_matches_meta("Warangal, Telangana", lucknow_meta) is False
    assert _district_matches_meta("Imaginaryville, Telangana", lucknow_meta) is False
    assert _district_matches_meta("Imaginaryville, Telangana", warangal_meta) is False


def test_hindi_query_for_anita_never_uses_lucknow_and_formats_margin_indian(monkeypatch):
    captured = {}

    def spy_advice(user_query, retrieved_context, language="en", history=None, triveda_context=""):
        captured["user_query"] = user_query
        captured["retrieved_context"] = retrieved_context
        captured["language"] = language
        return {
            "reply": "वारंगल में डेयरी के लिए आपकी ₹1,50,000 मार्जिन पूंजी के साथ ₹50,000 का लोन संभव है।",
            "marketReach": {"headline": "वारंगल", "details": "स्थानीय मांग", "targetSegment": "परिवार", "estimatedLocalDemand": "स्थिर"},
            "opportunityAnalysis": {"overview": "डेयरी अवसर", "primaryDrivers": ["मांग"], "seasonalOpportunity": "त्योहार"},
            "swot": {"strengths": ["अनुभव"], "weaknesses": ["पूंजी"], "opportunities": ["बाज़ार"], "threats": ["मौसम"]},
            "competitorDensity": {"densityLevel": "Moderate", "description": "मध्यम", "mitigationStrategy": "गुणवत्ता"},
            "pricingSuggestion": {"recommendedBand": "₹55/L", "benchmarkComparison": "समान", "marginTarget": "20%"},
            "risks": ["चारा"],
            "assumptions": ["अनुमान"],
        }

    monkeypatch.setattr(gemini_service, "is_available", lambda: True)
    monkeypatch.setattr(gemini_service, "generate_grounded_advice", spy_advice)

    req = AdvisorAnalyzeRequest(
        location="Warangal, Telangana",
        category="Dairy Farming",
        marginCapital=150000.0,
        language="hi",
        userQuery="क्या मैं 50000 का लोन ले सकता हूं?",
    )
    res = rag_service.analyze_business_opportunity(req)

    assert "warangal" in res.groundedFacts.district.lower()
    assert "lucknow" not in res.groundedFacts.district.lower()
    assert captured["language"] == "hi"
    assert "₹1,50,000 (1.5 lakh rupees)" in captured["user_query"]
    assert "₹1,500,000" not in captured["user_query"]
    assert "₹15,00,000" not in captured["user_query"]
    assert "lucknow" not in captured["user_query"].lower()
    assert "lucknow" not in captured["retrieved_context"].lower()
    assert "mahabubnagar" not in captured["retrieved_context"].lower()
    joined_sources = " ".join(res.sourcesUsed or []).lower()
    assert "lucknow" not in joined_sources
    assert "mahabubnagar" not in joined_sources
    assert _has_devanagari(res.reply or "")


def test_unmatched_district_never_falls_back_to_lucknow(monkeypatch):
    monkeypatch.setattr(gemini_service, "is_available", lambda: False)

    req = AdvisorAnalyzeRequest(
        location="Imaginaryville, Telangana",
        category="Dairy Farming",
        marginCapital=150000.0,
        language="hi",
        userQuery="क्या मैं 50000 का लोन ले सकता हूं?",
    )
    res = rag_service.analyze_business_opportunity(req)

    assert "lucknow" not in res.groundedFacts.district.lower()
    assert "imaginaryville" in res.groundedFacts.district.lower()
    assert "lucknow" not in (res.reply or "").lower()
    assert _has_devanagari(res.reply or "")
    assert "₹1,50,000" in (res.reply or "")


def test_finance_advisor_offline_hindi_returns_devanagari(monkeypatch):
    monkeypatch.setattr(gemini_service, "is_available", lambda: False)

    req = FinanceAdviceRequest(
        marginCapital=150000.0,
        loanAmount=1350000.0,
        projectCost=1500000.0,
        quarterlyEmi=63000.0,
        category="Dairy Farming",
        gender="female",
        socialCategory="OBC",
        location="Warangal, Telangana",
        language="hi",
        profile={"name": "Anita Sharma", "category": "Dairy Farming", "location": "Warangal, Telangana"},
        aggregates={"totalIncome": 87700.0, "totalExpenses": 24700.0, "netCashFlow": 63000.0},
        userQuery="क्या मैं 50000 का लोन ले सकता हूं?",
    )
    res = generate_finance_advice(req)
    assert _has_devanagari(res.reply)
    assert _has_devanagari(res.loanExplanation)
