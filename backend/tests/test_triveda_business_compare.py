"""Tests for TriVeda Business Comparison engine and POST /api/triveda/business-compare."""

from __future__ import annotations

import math

import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.main import app
from app.services.schemes_calculator import calculate_reducing_emi
from app.services.triveda.business_comparison import (
    DEFAULT_INTEREST_RATE_FEMALE_PERCENT,
    DEFAULT_TENURE_MONTHS,
    compare_businesses,
)

ANITA_PROFILE = {
    "name": "Anita Sharma",
    "businessName": "Sharma Dairy Farm",
    "location": "Warangal",
    "category": "Dairy",
    "gender": "female",
    "marginCapital": 50000,
    "hasActiveLoan": False,
}

# Mirrors lib/demo-session.ts PRESET_PROFILES.dairy
ANITA_DEMO_PROFILE = {
    "name": "Anita Sharma",
    "businessName": "Sharma Dairy Farm",
    "location": "Warangal, Telangana",
    "category": "Dairy Farming",
    "gender": "female",
    "marginCapital": 150000,
    "hasActiveLoan": False,
    "isNewEnterprise": False,
}

PROFIT_GUARANTEE_PHRASES = (
    "guaranteed profit",
    "guaranteed return",
    "assured profit",
    "assured return",
    "sure profit",
    "100% profit",
    "will definitely earn",
    "risk-free profit",
)


def _assert_strict_int(val, name: str) -> None:
    assert type(val) is int, f"{name} must be strict int, got {type(val).__name__} ({val!r})"


def _collect_strings(obj) -> str:
    if isinstance(obj, str):
        return obj
    if isinstance(obj, dict):
        return " ".join(_collect_strings(v) for v in obj.values())
    if isinstance(obj, list):
        return " ".join(_collect_strings(v) for v in obj)
    return ""


def test_anita_dairy_comparison_deterministic_math():
    result = compare_businesses(
        profile=ANITA_PROFILE,
        requested_category="best plan to start a dairy farm",
        cash_flow_monthly_paise=0,
    )

    assert result["profile_modified"] is False
    assert result["synthetic"] is True
    assert 2 <= len(result["top_options"]) <= 3
    assert result["requested_option"] is not None
    assert result["requested_option"]["domain"] == "dairy_farming"
    assert result["margin_capital_paise"] == 5_000_000
    assert result["has_active_loan"] is False
    assert result["assumed_interest_rate_percent"] == DEFAULT_INTEREST_RATE_FEMALE_PERCENT
    assert result["assumed_tenure_months"] == DEFAULT_TENURE_MONTHS

    all_options = list(result["top_options"])
    if result["requested_option"]["domain"] not in {o["domain"] for o in all_options}:
        all_options.append(result["requested_option"])

    for opt in all_options:
        _assert_strict_int(opt["startup_cost_paise"], "startup_cost_paise")
        _assert_strict_int(opt["margin_used_paise"], "margin_used_paise")
        _assert_strict_int(opt["loan_needed_paise"], "loan_needed_paise")
        _assert_strict_int(opt["monthly_emi_paise"], "monthly_emi_paise")
        _assert_strict_int(opt["profit_after_emi_year1_paise"], "profit_after_emi_year1_paise")
        _assert_strict_int(opt["profit_after_emi_year3_paise"], "profit_after_emi_year3_paise")
        _assert_strict_int(opt["profit_after_emi_year5_paise"], "profit_after_emi_year5_paise")

        # Emergency reserve math (25% of margin capital, min ₹25,000, capped at margin)
        expected_reserve = min(5_000_000, max(5_000_000 * 25 // 100, 2_500_000))
        expected_deployable = 5_000_000 - expected_reserve
        expected_own = min(opt["startup_cost_paise"], expected_deployable)
        expected_loan = max(0, opt["startup_cost_paise"] - expected_own)
        expected_left = 5_000_000 - expected_own
        assert opt["emergency_reserve_paise"] == expected_reserve
        assert opt["deployable_capital_paise"] == expected_deployable
        assert opt["own_money_used_paise"] == expected_own
        assert opt["margin_used_paise"] == expected_own
        assert opt["loan_needed_paise"] == expected_loan
        assert opt["money_left_after_starting_paise"] == expected_left
        assert opt["money_left_after_starting_paise"] >= opt["emergency_reserve_paise"]
        assert "25%" in opt["reserve_assumption"]
        assert opt["margin_explanation"]
        assert opt["estimate_label"] == "Estimate, based on assumed figures"

        # Exact EMI match with schemes_calculator.calculate_reducing_emi
        if expected_loan > 0:
            emi_info = calculate_reducing_emi(
                principal=expected_loan / 100.0,
                annual_rate_percent=DEFAULT_INTEREST_RATE_FEMALE_PERCENT,
                tenure_months=DEFAULT_TENURE_MONTHS,
                moratorium_months=0,
            )
            assert opt["monthly_emi_paise"] == int(round(emi_info["monthlyEmi"])) * 100
            assert f"{DEFAULT_INTEREST_RATE_FEMALE_PERCENT:.2f}%" in opt["emi_label"]
            assert f"{DEFAULT_TENURE_MONTHS} months" in opt["emi_label"]
        else:
            assert opt["monthly_emi_paise"] == 0

        # Profit trajectory grows from Year 1 -> Year 3 -> Year 5
        assert opt["profit_after_emi_year1_paise"] <= opt["profit_after_emi_year3_paise"]
        assert opt["profit_after_emi_year3_paise"] <= opt["profit_after_emi_year5_paise"]

        # Break-even months check
        m_y1 = opt["monthly_net_after_emi_year1_paise"]
        if m_y1 <= 0:
            assert opt["break_even_months"] is None
        else:
            expected_be = int(math.ceil(opt["margin_used_paise"] / m_y1))
            assert opt["break_even_months"] == expected_be

        assert opt["risk_level"] in {"LOW", "MEDIUM", "HIGH"}
        assert opt["synthetic"] is True
        assert "assumption" in opt["data_source"].lower()
        assert len(opt["assumptions"]) >= 3
        assert opt["weak_data_note"]

    # Tailoring beats Dairy for Anita's ₹50,000 margin profile
    assert result["alternative_beats_choice"] is True
    assert result["top_options"][0]["domain"] == "tailoring_garments"
    assert "₹" in (result["recommendation_message"] or "")
    assert result["follow_up_question"] == "Should I make a plan for this?"

    # Determinism check
    repeat = compare_businesses(
        profile=ANITA_PROFILE,
        requested_category="best plan to start a dairy farm",
        cash_flow_monthly_paise=0,
    )
    assert repeat == result


def test_zero_profit_guarantee_wording_and_synthetic_labels():
    result = compare_businesses(
        profile=ANITA_PROFILE,
        requested_category="best plan to start a dairy farm",
    )
    text_blob = _collect_strings(result).lower()
    assert "assumption-based" in text_blob
    assert "not guaranteed" in text_blob
    for phrase in PROFIT_GUARANTEE_PHRASES:
        assert phrase not in text_blob, f"Forbidden guarantee wording found: {phrase}"


def test_active_loan_escalates_risk_and_handles_zero_loan():
    no_loan = compare_businesses(
        profile={**ANITA_PROFILE, "hasActiveLoan": False, "marginCapital": 50000},
        requested_category="dairy",
    )
    with_loan = compare_businesses(
        profile={**ANITA_PROFILE, "hasActiveLoan": True, "marginCapital": 50000},
        requested_category="dairy",
    )
    assert no_loan["requested_option"]["risk_level"] == "MEDIUM"
    assert with_loan["requested_option"]["risk_level"] == "HIGH"

    cash_funded = compare_businesses(
        profile={**ANITA_PROFILE, "marginCapital": 500000},
        requested_category="dairy",
    )
    assert cash_funded["requested_option"]["loan_needed_paise"] == 0
    assert cash_funded["requested_option"]["monthly_emi_paise"] == 0


def test_api_business_compare_auth_and_demo_mode(monkeypatch):
    client = TestClient(app)
    payload = {
        "profile": ANITA_PROFILE,
        "user_query": "best plan to start a dairy farm",
        "cash_flow_monthly_paise": 0,
    }

    # DEMO_MODE=false without auth -> 401
    monkeypatch.setattr(settings, "DEMO_MODE", False)
    unauth_resp = client.post("/api/triveda/business-compare", json=payload)
    assert unauth_resp.status_code == 401

    # DEMO_MODE=true -> 200
    monkeypatch.setattr(settings, "DEMO_MODE", True)
    ok_resp = client.post("/api/triveda/business-compare", json=payload)
    assert ok_resp.status_code == 200
    data = ok_resp.json()
    assert data["synthetic"] is True
    assert data["follow_up_question"] == "Should I make a plan for this?"
    assert data["alternative_beats_choice"] is True
    assert len(data["top_options"]) == 3
    assert data["profile_modified"] is False


def test_anita_demo_margin_150k_existing_business_and_honest_labels():
    result = compare_businesses(
        profile=ANITA_DEMO_PROFILE,
        requested_category="best plan to start a dairy farm",
        cash_flow_monthly_paise=0,
    )

    assert result["margin_capital_paise"] == 15_000_000
    assert result["emergency_reserve_paise"] == 3_750_000
    assert result["deployable_capital_paise"] == 11_250_000
    assert "25%" in result["reserve_assumption"]

    dairy = result["requested_option"]
    assert dairy is not None
    assert dairy["domain"] == "dairy_farming"
    assert dairy["startup_cost_paise"] == 15_000_000
    assert dairy["own_money_used_paise"] == 11_250_000
    assert dairy["margin_used_paise"] == 11_250_000
    assert dairy["loan_needed_paise"] == 3_750_000
    assert dairy["money_left_after_starting_paise"] == 3_750_000
    assert dairy["emergency_reserve_paise"] == 3_750_000
    assert dairy["deployable_capital_paise"] == 11_250_000
    emi_info = calculate_reducing_emi(
        principal=37_500.0,
        annual_rate_percent=DEFAULT_INTEREST_RATE_FEMALE_PERCENT,
        tenure_months=DEFAULT_TENURE_MONTHS,
        moratorium_months=0,
    )
    assert dairy["monthly_emi_paise"] == int(round(emi_info["monthlyEmi"])) * 100
    assert "₹37,500" in dairy["margin_explanation"]
    assert "₹1,12,500" in dairy["margin_explanation"]
    assert dairy["is_existing_business"] is True
    assert dairy["business_mode"] == "expansion"
    assert dairy["existing_business_note"] is not None
    assert "already run Dairy Farming" in dairy["existing_business_note"]
    assert dairy["training_needed"] is False

    # No user_id / <2 ledger entries -> honest insufficient-data note (never invented!)
    assert result["has_actual_earnings_data"] is False
    assert result["actual_annual_earnings_paise"] is None
    assert "Not enough confirmed ledger data" in (result["actual_earnings_note"] or "")

    # Addition / option framing wording
    rec = (result["recommendation_message"] or "").lower()
    assert "addition or optional" in rec

    all_options = list(result["top_options"]) + [dairy]
    for opt in all_options:
        assert opt["estimate_label"] == "Estimate, based on assumed figures"
        assert opt["margin_explanation"]
        assert opt["money_left_after_starting_paise"] >= opt["emergency_reserve_paise"]
        assert isinstance(opt["training_needed"], bool)
        assert opt["training_note"]

    tailoring = next(
        (opt for opt in result["top_options"] if opt["domain"] == "tailoring_garments"),
        None,
    )
    assert tailoring is not None
    assert tailoring["is_existing_business"] is False
    assert tailoring["business_mode"] == "new_startup"
    assert tailoring["training_needed"] is True
    assert "Dairy Farming" in tailoring["training_note"]
    assert "addition or optional" in (tailoring["framing_note"] or "").lower()


def test_anita_margin_50k_exact_own_money_and_loan():
    result = compare_businesses(
        profile={**ANITA_DEMO_PROFILE, "marginCapital": 50000},
        requested_category="dairy",
        cash_flow_monthly_paise=0,
    )
    dairy = result["requested_option"]
    assert dairy is not None
    # Reserve rule: max(25% of ₹50,000 = ₹12,500, min ₹25,000) = ₹25,000
    assert dairy["emergency_reserve_paise"] == 2_500_000
    assert dairy["deployable_capital_paise"] == 2_500_000
    assert dairy["own_money_used_paise"] == 2_500_000
    assert dairy["loan_needed_paise"] == 12_500_000
    assert dairy["money_left_after_starting_paise"] == 2_500_000
    assert "₹25,000" in dairy["margin_explanation"]
    assert "₹1,25,000" in dairy["margin_explanation"]


def test_existing_dairy_actual_earnings_comparison_and_insufficient_data(monkeypatch):
    from types import SimpleNamespace
    from app.services.logbook_service import logbook_service

    # Sufficient confirmed ledger entries (>= 2)
    def fake_entries(_user_id: str):
        return [
            SimpleNamespace(type="income", amount=15000.0, date="2026-11-01"),
            SimpleNamespace(type="expense", amount=5000.0, date="2026-11-15"),
            SimpleNamespace(type="income", amount=12000.0, date="2026-11-30"),
        ]

    monkeypatch.setattr(logbook_service, "get_entries", fake_entries)
    with_data = compare_businesses(
        profile=ANITA_DEMO_PROFILE,
        requested_category="best plan to start a dairy farm",
        user_id="anita-test-user",
    )
    assert with_data["is_existing_business"] is True
    assert with_data["has_actual_earnings_data"] is True
    # (15000 - 5000 + 12000) = 22000 over 30-day window -> 22000/mo -> 264000/yr
    assert with_data["actual_monthly_net_paise"] == 2_200_000
    assert with_data["actual_annual_earnings_paise"] == 26_400_000
    assert with_data["actual_earnings_entry_count"] == 3
    rec = (with_data["recommendation_message"] or "").lower()
    assert "addition or optional" in rec
    assert "₹2,64,000" in (with_data["recommendation_message"] or "")
    assert "to replace" not in rec

    # Insufficient confirmed ledger entries (< 2)
    monkeypatch.setattr(
        logbook_service,
        "get_entries",
        lambda _uid: [SimpleNamespace(type="income", amount=5000.0, date="2026-11-01")],
    )
    insufficient = compare_businesses(
        profile=ANITA_DEMO_PROFILE,
        requested_category="best plan to start a dairy farm",
        user_id="sparse-user",
    )
    assert insufficient["is_existing_business"] is True
    assert insufficient["has_actual_earnings_data"] is False
    assert insufficient["actual_annual_earnings_paise"] is None
    assert "Not enough confirmed ledger data" in (insufficient["actual_earnings_note"] or "")
