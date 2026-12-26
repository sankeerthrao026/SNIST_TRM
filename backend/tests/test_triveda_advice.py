"""Tests for TriVeda Stage 4 — Purchase cost scenarios, advisor guardrails, and signal routing."""

from __future__ import annotations

import shutil
from pathlib import Path
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.main import app
from app.services.gemini_service import gemini_service
from app.services.triveda import context_bus, wholesale
from app.services.triveda.context_bus import (
    apply_triveda_guardrail_to_reply,
    build_advisor_signal_context,
    evaluate_purchase_proposal,
)

LOCAL_STORE_DIR = Path(__file__).resolve().parents[1] / "local_store"


@pytest.fixture()
def demo_uid():
    uid = "demo-triveda-advice-test"
    target = LOCAL_STORE_DIR / uid
    if target.exists():
        shutil.rmtree(target, ignore_errors=True)
    yield uid
    if target.exists():
        shutil.rmtree(target, ignore_errors=True)


def test_evaluate_purchase_proposal_includes_cost_paise_in_scenarios(demo_uid):
    # Cash Rs 8,000, bill due Rs 5,000, proposed purchase Rs 4,000 -> -Rs 1,000 (WARN)
    warn_res = evaluate_purchase_proposal(
        user_id=demo_uid,
        item="Sunflower Oil",
        cost_paise=400000,
        counted_cash_paise=800000,
        bill_due_paise=500000,
        reference_date="2026-12-26",
    )
    assert warn_res["verdict"] == "WARN"
    assert warn_res["advisors_can_override"] is False
    sim_warn = warn_res["decision"]["simulation"]
    assert sim_warn["worst_min_balance_paise"] == -100000
    assert sim_warn["paths"][0]["min_balance_paise"] == -100000

    # Same cash & bill, proposed purchase Rs 0 -> +Rs 3,000 (INFORM)
    inform_res = evaluate_purchase_proposal(
        user_id=demo_uid,
        item="Sunflower Oil",
        cost_paise=0,
        counted_cash_paise=800000,
        bill_due_paise=500000,
        reference_date="2026-12-26",
    )
    assert inform_res["verdict"] == "INFORM"
    assert inform_res["advisors_can_override"] is False
    sim_inform = inform_res["decision"]["simulation"]
    assert sim_inform["worst_min_balance_paise"] == 300000
    assert sim_inform["paths"][0]["min_balance_paise"] == 300000


def test_blueprint_three_case_preserved_when_cost_paise_zero(demo_uid):
    # Bill Rs 6,000, possible prior payment Rs 2,500, cost_paise=0
    c_warn = evaluate_purchase_proposal(
        user_id=demo_uid,
        item="Cold Drinks",
        cost_paise=0,
        counted_cash_paise=300000,
        bill_due_paise=600000,
        possible_paid_paise=250000,
        reference_date="2026-12-26",
    )
    assert c_warn["verdict"] == "WARN"
    assert sorted(p["min_balance_paise"] for p in c_warn["decision"]["simulation"]["paths"]) == [
        -300000,
        -50000,
    ]

    c_ask = evaluate_purchase_proposal(
        user_id=demo_uid,
        item="Cold Drinks",
        cost_paise=0,
        counted_cash_paise=400000,
        bill_due_paise=600000,
        possible_paid_paise=250000,
        reference_date="2026-12-26",
    )
    assert c_ask["verdict"] == "ASK"
    assert sorted(p["min_balance_paise"] for p in c_ask["decision"]["simulation"]["paths"]) == [
        -200000,
        50000,
    ]

    c_inform = evaluate_purchase_proposal(
        user_id=demo_uid,
        item="Cold Drinks",
        cost_paise=0,
        counted_cash_paise=700000,
        bill_due_paise=600000,
        possible_paid_paise=250000,
        reference_date="2026-12-26",
    )
    assert c_inform["verdict"] == "INFORM"
    assert sorted(p["min_balance_paise"] for p in c_inform["decision"]["simulation"]["paths"]) == [
        100000,
        350000,
    ]


@pytest.mark.parametrize("advisor_kind", ["finance", "business"])
def test_guardrail_enforces_do_not_buy_on_warn_abstain_and_blocked(demo_uid, advisor_kind):
    ref_date = "2026-12-26"

    # WARN: cash Rs 8,000, bill Rs 5,000, purchase Rs 4,000 -> -Rs 1,000 shortage
    warn_ctx = build_advisor_signal_context(
        user_id=demo_uid,
        advisor_kind=advisor_kind,
        reference_date=ref_date,
        counted_cash_paise=800000,
        bill_due_paise=500000,
        proposed_item="Cold Drinks",
        proposed_cost_paise=400000,
    )
    assert warn_ctx["verdict"] == "WARN"
    assert warn_ctx["must_not_buy"] is True
    assert warn_ctx["advisors_can_override"] is False
    assert "do not buy" in warn_ctx["guardrail_directive"].lower()
    assert "shortage" in warn_ctx["guardrail_directive"].lower()
    assert "-₹1,000" in warn_ctx["guardrail_directive"]

    warn_reply = apply_triveda_guardrail_to_reply("Buy now if demand is high.", warn_ctx)
    assert "do not buy" in warn_reply.lower()
    assert "shortage" in warn_reply.lower()

    # ABSTAIN: missing counted cash
    abstain_ctx = build_advisor_signal_context(
        user_id=demo_uid,
        advisor_kind=advisor_kind,
        reference_date=ref_date,
        counted_cash_paise=None,
        bill_due_paise=500000,
        proposed_item="Cold Drinks",
        proposed_cost_paise=400000,
    )
    assert abstain_ctx["verdict"] == "ABSTAIN"
    assert abstain_ctx["must_not_buy"] is True
    assert abstain_ctx["advisors_can_override"] is False
    assert "do not buy" in abstain_ctx["guardrail_directive"].lower()
    assert "missing_or_unreliable_cash_count" in abstain_ctx["guardrail_directive"]

    # BLOCKED: blacklisted supplier Sri Lakshmi Poultry
    blacklist_ctx = build_advisor_signal_context(
        user_id=demo_uid,
        advisor_kind=advisor_kind,
        reference_date=ref_date,
        counted_cash_paise=1000000,
        bill_due_paise=0,
        proposed_item="Eggs",
        proposed_cost_paise=168000,
        supplier="Sri Lakshmi Poultry",
    )
    assert blacklist_ctx["blocked"] is True
    assert "supplier_blacklist" in blacklist_ctx["block_reasons"]
    assert blacklist_ctx["must_not_buy"] is True
    assert blacklist_ctx["advisors_can_override"] is False
    assert "do not buy" in blacklist_ctx["guardrail_directive"].lower()
    assert "sri lakshmi poultry" in blacklist_ctx["guardrail_directive"].lower()

    # BLOCKED: critical expiry Bread Loaves
    expiry_ctx = build_advisor_signal_context(
        user_id=demo_uid,
        advisor_kind=advisor_kind,
        reference_date=ref_date,
        counted_cash_paise=1000000,
        bill_due_paise=0,
        proposed_item="Bread Loaves",
        proposed_cost_paise=50000,
    )
    assert expiry_ctx["blocked"] is True
    assert "expiry_critical" in expiry_ctx["block_reasons"]
    assert expiry_ctx["must_not_buy"] is True
    assert "do not buy" in expiry_ctx["guardrail_directive"].lower()
    assert "expiry" in expiry_ctx["guardrail_directive"].lower()


def test_advisor_signal_routing_separation(demo_uid):
    ref_date = "2026-12-26"

    fin_ctx = build_advisor_signal_context(
        user_id=demo_uid,
        advisor_kind="finance",
        reference_date=ref_date,
    )
    fin_agents = set(fin_ctx["categories_present"])
    assert {"wholesale", "trends", "godown", "expiry", "suppliers"}.issubset(fin_agents)

    biz_ctx = build_advisor_signal_context(
        user_id=demo_uid,
        advisor_kind="business",
        reference_date=ref_date,
        force_weather_fallback=True,
    )
    biz_agents = set(biz_ctx["categories_present"])
    # Climate/weather/event signals must be present for Business Advisor
    assert biz_agents.intersection({"weather", "event", "climate"})
    assert "wholesale" not in biz_agents
    assert "trends" not in biz_agents


def test_advisor_endpoints_offline_guardrails_and_graceful_degradation(monkeypatch, demo_uid):
    # Force offline fallback path (zero paid AI calls)
    monkeypatch.setattr(gemini_service, "is_available", lambda: False)
    monkeypatch.setattr(settings, "DEMO_MODE", True)
    client = TestClient(app)
    headers = {"X-User-Id": demo_uid}

    # Business Advisor endpoint with blacklisted supplier query
    biz_resp = client.post(
        "/api/advisor/analyze",
        headers=headers,
        json={
            "location": "Warangal",
            "category": "Kirana & Retail",
            "marginCapital": 100000,
            "language": "en",
            "userQuery": "Should I buy Eggs from Sri Lakshmi Poultry?",
        },
    )
    assert biz_resp.status_code == 200
    biz_data = biz_resp.json()
    assert "do not buy" in biz_data["reply"].lower()
    assert "sri lakshmi poultry" in biz_data["reply"].lower()
    assert "weather" in biz_data["reply"].lower() or "event" in biz_data["reply"].lower() or "climate" in biz_data["reply"].lower()
    assert any("do not buy" in r.lower() for r in biz_data["risks"])

    # Finance Advisor endpoint with critical expiry query
    fin_resp = client.post(
        "/api/advisor/finance",
        headers=headers,
        json={
            "userQuery": "Should I buy Bread Loaves now?",
            "language": "en",
            "marginCapital": 100000,
            "loanAmount": 900000,
            "projectCost": 1000000,
            "quarterlyEmi": 42000,
            "gender": "female",
            "socialCategory": "OBC",
            "category": "Kirana & Retail",
            "location": "Warangal",
        },
    )
    assert fin_resp.status_code == 200
    fin_data = fin_resp.json()
    fin_reply_lower = fin_data["reply"].lower()
    assert "do not buy" in fin_reply_lower
    assert "expiry" in fin_reply_lower
    assert "wholesale" in fin_reply_lower or "trends" in fin_reply_lower
    assert "godown" in fin_reply_lower or "supplier" in fin_reply_lower

    # Graceful degradation: if a signal source raises, endpoints must NOT crash
    monkeypatch.setattr(
        wholesale,
        "build_wholesale_signals",
        lambda *a, **kw: (_ for _ in ()).throw(RuntimeError("wholesale down")),
    )
    degraded_ctx = build_advisor_signal_context(
        user_id=demo_uid,
        advisor_kind="finance",
        reference_date="2026-12-26",
    )
    assert degraded_ctx["degraded"] is True
    assert any("wholesale" in err for err in degraded_ctx["errors"])

    degraded_resp = client.post(
        "/api/advisor/finance",
        headers=headers,
        json={
            "userQuery": "Check working capital for my shop",
            "language": "en",
            "marginCapital": 100000,
            "loanAmount": 900000,
            "projectCost": 1000000,
            "quarterlyEmi": 42000,
            "gender": "female",
            "socialCategory": "OBC",
            "category": "Kirana & Retail",
            "location": "Warangal",
        },
    )
    assert degraded_resp.status_code == 200


def test_gemini_service_injects_triveda_guardrail_prompt(monkeypatch):
    captured_prompts = []

    def fake_call_gemini(system_prompt, user_prompt, max_tokens=2048, temperature=0.2, json_mode=True):
        captured_prompts.append(user_prompt)
        return '{"reply": "Do NOT buy due to cash shortage."}'

    monkeypatch.setattr(gemini_service, "client", MagicMock())
    monkeypatch.setattr(gemini_service, "api_key", "fake-test-key")
    monkeypatch.setattr(gemini_service, "nvidia_api_key", None)
    monkeypatch.setattr(gemini_service, "_call_gemini", fake_call_gemini)

    gemini_service.generate_grounded_advice(
        user_query="Should I buy Cold Drinks?",
        retrieved_context="{}",
        language="en",
        triveda_context="GUARDRAIL: Do NOT buy Cold Drinks: cash shortage of -₹1,000.00.",
    )
    gemini_service.generate_conversational_finance_reply(
        user_query="Should I buy Cold Drinks?",
        loan_context={"category": "Kirana"},
        language="en",
        triveda_context="GUARDRAIL: Do NOT buy Cold Drinks: cash shortage of -₹1,000.00.",
    )

    assert len(captured_prompts) == 2
    for prompt in captured_prompts:
        assert "TRIVEDA DETERMINISTIC SIGNALS & GUARDRAILS" in prompt
        assert "Do NOT buy Cold Drinks" in prompt
        assert "NEVER override" in prompt
