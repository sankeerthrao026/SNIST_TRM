"""Tests for TriVeda Stage 3 — Context Bus, routing, pre-checks, decision gates, and API auth."""

from __future__ import annotations

import shutil
from datetime import date, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.config import settings
from app.main import app
from app.services.triveda import context_bus, expiry, godown, suppliers
from app.services.triveda.context_bus import (
    PRIORITY_BLOCK,
    PRIORITY_CASH_SAFETY,
    PRIORITY_EXISTING_STOCK,
    PRIORITY_OPPORTUNITY,
    TrivedaSignal,
    build_context_snapshot,
    evaluate_purchase_proposal,
    route_signal,
    run_prechecks,
)

LOCAL_STORE_DIR = Path(__file__).resolve().parents[1] / "local_store"


@pytest.fixture()
def demo_uid():
    uid = "demo-triveda-comm-test"
    target = LOCAL_STORE_DIR / uid
    if target.exists():
        shutil.rmtree(target, ignore_errors=True)
    yield uid
    if target.exists():
        shutil.rmtree(target, ignore_errors=True)


def test_signal_schema_validation_and_integer_paise():
    sig = TrivedaSignal(
        agent="wholesale",
        item="Sunflower Oil",
        message="Best demo rate",
        date="2026-12-20",
        valid_until="2027-01-31",
        source="synthetic_catalog",
        synthetic=True,
        cost_paise=12200,
        confidence=0.95,
    )
    assert sig.cost_paise == 12200
    assert isinstance(sig.cost_paise, int)
    assert sig.confidence == "high"
    assert sig.blocked is False
    assert sig.priority_tier == PRIORITY_OPPORTUNITY

    # Float cost_paise must be rejected (no float rupee/paise math)
    with pytest.raises((ValidationError, ValueError, TypeError)):
        TrivedaSignal(
            agent="wholesale",
            item="Oil",
            message="Bad float cost",
            date="2026-12-20",
            valid_until="2027-01-31",
            source="synthetic",
            synthetic=True,
            cost_paise=122.5,  # type: ignore[arg-type]
            confidence="medium",
        )


def test_routing_rules_deterministic_no_llm_chat():
    for agent_name in ("wholesale", "trends", "market_trend", "godown", "stock", "expiry", "suppliers"):
        sig = TrivedaSignal(
            agent=agent_name,
            item="Rice",
            message="Finance signal",
            date="2026-12-20",
            valid_until="2027-01-31",
            source="test",
            synthetic=True,
            cost_paise=0,
            confidence="medium",
        )
        assert route_signal(sig) == ["finance_advisor"]

    # Business advisor signal with NO purchase stays in business_advisor
    info_climate = TrivedaSignal(
        agent="climate",
        item="general essentials",
        message="Offline weather fallback",
        date="2026-12-20",
        valid_until="2026-12-21",
        source="offline_fallback",
        synthetic=True,
        cost_paise=0,
        confidence="low",
    )
    assert route_signal(info_climate) == ["business_advisor"]

    # Business advisor signal WITH suggested purchase MUST forward to finance_advisor
    heatwave_buy = TrivedaSignal(
        agent="weather",
        item="Cold Drinks, Bottled Water",
        message="Heatwave alert: stock cold drinks",
        date="2026-12-20",
        valid_until="2026-12-23",
        source="open-meteo",
        synthetic=False,
        cost_paise=150000,
        confidence="high",
    )
    assert route_signal(heatwave_buy) == ["business_advisor", "finance_advisor"]


def test_precheck_blocks_critical_expiry_and_blacklisted_supplier(demo_uid):
    ref_date = "2026-12-26"
    # Seed default expiry (Bread Loaves expires in 1 day -> CRITICAL)
    bread_check = run_prechecks(demo_uid, item="Bread Loaves", reference_date=ref_date)
    assert bread_check["blocked"] is True
    assert "expiry_critical" in bread_check["block_reasons"]

    # Seed default godown (Rice has qty 45 >= min 25 -> OK)
    rice_check = run_prechecks(demo_uid, item="Rice", reference_date=ref_date)
    assert rice_check["blocked"] is False
    assert rice_check["existing_stock_ok"] is True

    # Seed default supplier complaint (Sri Lakshmi Poultry / Eggs -> BLACKLIST)
    eggs_check = run_prechecks(demo_uid, item="Eggs", reference_date=ref_date)
    assert eggs_check["blocked"] is True
    assert "supplier_blacklist" in eggs_check["block_reasons"]


def test_blacklisted_supplier_blocks_eggs_even_when_demand_up(demo_uid):
    ref_date = "2026-12-26"
    # In trends.py, Eggs trend is UP (+5.00%).
    result = evaluate_purchase_proposal(
        user_id=demo_uid,
        item="Eggs",
        cost_paise=168000,
        counted_cash_paise=500000,
        bill_due_paise=0,
        supplier="Sri Lakshmi Poultry",
        reference_date=ref_date,
        source_agent="trends",
    )
    assert result["blocked"] is True
    assert "supplier_blacklist" in result["block_reasons"]
    assert result["spending_advice_allowed"] is False
    assert result["actions"] == []
    assert result["advisors_can_override"] is False

    snapshot = build_context_snapshot(
        user_id=demo_uid,
        reference_date=ref_date,
        force_weather_fallback=True,
    )
    egg_trend_blocks = [
        s for s in snapshot["blocks"] if s["agent"] == "trends" and s["item"] == "Eggs"
    ]
    assert len(egg_trend_blocks) == 1
    assert egg_trend_blocks[0]["block_reason"] == "supplier_blacklist"
    assert egg_trend_blocks[0]["priority_tier"] == PRIORITY_BLOCK


def test_ramesh_heatwave_low_cash_warn_and_routing(demo_uid):
    # Ramesh kirana: only Rs 2,000 cash, Rs 1,200 bill due, heatwave suggests Rs 1,500 cold drinks/water.
    # Total obligations = Rs 2,700 > Rs 2,000 -> WARN!
    result = evaluate_purchase_proposal(
        user_id=demo_uid,
        item="Cold Drinks",
        cost_paise=150000,
        counted_cash_paise=200000,
        bill_due_paise=120000,
        possible_paid_paise=0,
        reference_date="2026-12-26",
        source_agent="weather",
        message="Heatwave alert: stock cold drinks & packaged water",
    )
    assert "business_advisor" in result["routed_to"]
    assert "finance_advisor" in result["routed_to"]
    assert result["verdict"] == "WARN"
    assert result["priority_tier"] == PRIORITY_CASH_SAFETY
    assert result["advisors_can_override"] is False
    assert result["llm_chat_used"] is False
    # Action Optimizer ranks shortage-free options above buying full bulk (which causes Rs 700 shortage)
    assert result["actions"][0]["id"] in ("skip_purchase", "half_batch")
    assert result["actions"][0]["worst_shortage_paise"] == 0
    assert result["actions"][-1]["id"] == "buy_full"
    assert result["actions"][-1]["worst_shortage_paise"] == 70000


def test_abstain_on_missing_cash_and_too_many_uncertainties(demo_uid):
    # Missing cash count -> ABSTAIN, no spending advice
    res_missing = evaluate_purchase_proposal(
        user_id=demo_uid,
        item="Cold Drinks",
        cost_paise=100000,
        counted_cash_paise=None,
        bill_due_paise=50000,
        reference_date="2026-12-26",
    )
    assert res_missing["verdict"] == "ABSTAIN"
    assert res_missing["spending_advice_allowed"] is False
    assert res_missing["actions"] == []
    assert res_missing["abstention_reason"] == "missing_or_unreliable_cash_count"
    assert res_missing["advisors_can_override"] is False

    # > 3 binary uncertainties -> ABSTAIN, no spending advice
    four_uncertainties = [
        {"id": f"u{i}", "label": f"Uncertain {i}", "true_delta_paise": 50000, "false_delta_paise": 0}
        for i in range(4)
    ]
    res_cap = evaluate_purchase_proposal(
        user_id=demo_uid,
        item="Cold Drinks",
        cost_paise=100000,
        counted_cash_paise=300000,
        bill_due_paise=250000,
        reference_date="2026-12-26",
        extra_uncertainties=four_uncertainties,
    )
    assert res_cap["verdict"] == "ABSTAIN"
    assert res_cap["spending_advice_allowed"] is False
    assert res_cap["actions"] == []
    assert res_cap["abstention_reason"] == "uncertainty_cap_exceeded"
    assert res_cap["advisors_can_override"] is False


def test_ask_gate_surfaces_single_question_and_blocks_override(demo_uid):
    # Cash Rs 2,000; bill Rs 1,200 + purchase Rs 1,500 = Rs 2,700 (short by Rs 700).
    # If possible_paid_paise = Rs 1,200 was already paid, effective balance is Rs 500 safe.
    result = evaluate_purchase_proposal(
        user_id=demo_uid,
        item="Packaged Water",
        cost_paise=150000,
        counted_cash_paise=200000,
        bill_due_paise=120000,
        possible_paid_paise=120000,
        reference_date="2026-12-26",
        source_agent="climate",
    )
    assert result["verdict"] == "ASK"
    assert result["must_ask_first"] is True
    assert isinstance(result["question"], dict)
    assert result["question"]["uncertainty_id"] == "possible_bill_paid"
    assert result["advisors_can_override"] is False


def test_priority_order_in_context_snapshot(demo_uid):
    snapshot = build_context_snapshot(
        user_id=demo_uid,
        reference_date="2026-12-26",
        force_weather_fallback=True,
        counted_cash_paise=200000,
        bill_due_paise=250000,
    )
    assert snapshot["advisors_can_override"] is False
    assert snapshot["llm_chat_used"] is False
    tiers = [s["priority_tier"] for s in snapshot["finance_advisor_signals"]]
    # Must be strictly non-decreasing (1 -> 2 -> 3 -> 4)
    assert tiers == sorted(tiers)
    assert PRIORITY_CASH_SAFETY in tiers
    assert PRIORITY_BLOCK in tiers
    assert PRIORITY_EXISTING_STOCK in tiers
    assert PRIORITY_OPPORTUNITY in tiers
    assert snapshot["finance_advisor_signals"][0]["priority_tier"] == PRIORITY_CASH_SAFETY


def test_fastapi_endpoints_auth_enforcement(monkeypatch, demo_uid):
    client = TestClient(app)

    # Unauthenticated with DEMO_MODE=false must return 401
    monkeypatch.setattr(settings, "DEMO_MODE", False)
    for path in (
        "/api/triveda/wholesale",
        "/api/triveda/trends",
        "/api/triveda/godown",
        "/api/triveda/expiry",
        "/api/triveda/suppliers",
        "/api/triveda/climate",
        "/api/triveda/context",
    ):
        resp = client.get(path)
        assert resp.status_code == 401, f"{path} should return 401 when DEMO_MODE=false"

    resp_post = client.post(
        "/api/triveda/evaluate-purchase",
        json={"item": "Cold Drinks", "cost_paise": 150000, "counted_cash_paise": 200000},
    )
    assert resp_post.status_code == 401

    # Demo mode with X-User-Id header succeeds
    monkeypatch.setattr(settings, "DEMO_MODE", True)
    headers = {"X-User-Id": demo_uid}

    assert client.get("/api/triveda/wholesale", headers=headers).status_code == 200
    assert client.get("/api/triveda/trends", headers=headers).status_code == 200
    assert client.get("/api/triveda/godown", headers=headers).status_code == 200
    assert client.get("/api/triveda/expiry", headers=headers).status_code == 200
    assert client.get("/api/triveda/suppliers", headers=headers).status_code == 200
    climate_resp = client.get("/api/triveda/climate?force_fallback=true", headers=headers)
    assert climate_resp.status_code == 200
    assert climate_resp.json()["signals"][0]["source"] == "offline_fallback"

    ctx_resp = client.get(
        "/api/triveda/context?force_weather_fallback=true&counted_cash_paise=200000&bill_due_paise=120000",
        headers=headers,
    )
    assert ctx_resp.status_code == 200
    ctx_data = ctx_resp.json()
    assert ctx_data["advisors_can_override"] is False
    assert "finance_advisor_signals" in ctx_data
    assert "business_advisor_signals" in ctx_data
    assert "blocks" in ctx_data
    assert "opportunities" in ctx_data
    assert "priority_order" in ctx_data

    eval_resp = client.post(
        "/api/triveda/evaluate-purchase",
        headers=headers,
        json={
            "item": "Cold Drinks",
            "cost_paise": 150000,
            "counted_cash_paise": 200000,
            "bill_due_paise": 120000,
            "source_agent": "weather",
        },
    )
    assert eval_resp.status_code == 200
    eval_data = eval_resp.json()
    assert eval_data["verdict"] == "WARN"
    assert eval_data["advisors_can_override"] is False
    assert "finance_advisor" in eval_data["routed_to"]

    # Also verify Stage 1 decision & feedback routers are mounted cleanly
    dec_resp = client.post(
        "/api/decision/assess",
        headers=headers,
        json={"counted_cash_paise": 200000, "obligations": [{"id": "b1", "amount_paise": 50000}]},
    )
    assert dec_resp.status_code == 200
    assert dec_resp.json()["verdict"] == "INFORM"

    fb_resp = client.post(
        "/api/feedback",
        headers=headers,
        json={"decision_id": dec_resp.json()["decision_id"], "outcome": 1.0},
    )
    assert fb_resp.status_code == 200
    assert fb_resp.json()["recorded"] is True
