"""Tests for TriVeda integration on POST /api/finance/advisor-chat."""

from __future__ import annotations

import shutil
from pathlib import Path
from typing import Any, Dict, List

import pytest
from fastapi.testclient import TestClient

from app.api import finance as finance_api
from app.config import settings
from app.main import app
from app.services.gemini_service import gemini_service
from app.services.triveda.context_bus import build_advisor_signal_context

LOCAL_STORE_DIR = Path(__file__).resolve().parents[1] / "local_store"


@pytest.fixture()
def demo_uid():
    uid = "demo-triveda-finance-chat-test"
    target = LOCAL_STORE_DIR / uid
    if target.exists():
        shutil.rmtree(target, ignore_errors=True)
    yield uid
    if target.exists():
        shutil.rmtree(target, ignore_errors=True)


def _base_payload(user_query: str, language: str = "en") -> Dict[str, Any]:
    return {
        "userQuery": user_query,
        "language": language,
        "marginCapital": 100000,
        "loanAmount": 900000,
        "projectCost": 1000000,
        "quarterlyEmi": 42000,
        "gender": "female",
        "socialCategory": "OBC",
        "category": "Kirana & Retail",
        "location": "Warangal",
    }


def _assert_existing_fields(data: Dict[str, Any]) -> None:
    expected_keys = {
        "reply",
        "replyTe",
        "loanExplanation",
        "loanExplanationTe",
        "recommendedSchemes",
        "workingCapitalBreakdown",
        "seasonalMoratoriumAdvice",
        "providerUsed",
        "trivedaSignals",
        "trivedaGuardrail",
    }
    assert expected_keys.issubset(data.keys())


def _setup_ai_mode(monkeypatch, ai_on: bool) -> List[Dict[str, Any]]:
    captured: List[Dict[str, Any]] = []
    if ai_on:
        monkeypatch.setattr(gemini_service, "is_available", lambda: True)
        monkeypatch.setattr(gemini_service, "last_model_used", "mock-gemini")

        def fake_reply(user_query, loan_context, language="en", history=None, triveda_context=None):
            captured.append(
                {
                    "user_query": user_query,
                    "language": language,
                    "triveda_context": triveda_context,
                }
            )
            # Intentionally try to override the guardrail to verify deterministic enforcement
            return "Demand looks strong, go ahead and buy now."

        monkeypatch.setattr(gemini_service, "generate_conversational_finance_reply", fake_reply)
    else:
        monkeypatch.setattr(gemini_service, "is_available", lambda: False)
    return captured


@pytest.mark.parametrize("ai_on", [False, True])
def test_finance_chat_warn_enforces_do_not_buy(monkeypatch, demo_uid, ai_on):
    monkeypatch.setattr(settings, "DEMO_MODE", True)
    captured = _setup_ai_mode(monkeypatch, ai_on)

    # Cash Rs 8,000, bill due Rs 5,000, proposed purchase Rs 4,000 -> -Rs 1,000 (WARN)
    monkeypatch.setattr(
        finance_api,
        "build_advisor_signal_context",
        lambda **kwargs: build_advisor_signal_context(
            **{
                **kwargs,
                "reference_date": "2026-12-26",
                "counted_cash_paise": 800000,
                "bill_due_paise": 500000,
                "proposed_cost_paise": 400000,
            }
        ),
    )

    client = TestClient(app)
    resp = client.post(
        "/api/finance/advisor-chat",
        headers={"X-User-Id": demo_uid},
        json=_base_payload("Should I buy Cold Drinks right now?"),
    )
    assert resp.status_code == 200
    data = resp.json()
    _assert_existing_fields(data)

    reply_lower = data["reply"].lower()
    assert "do not buy" in reply_lower
    assert "shortage" in reply_lower
    assert "-₹1,000" in data["reply"]

    guardrail = data["trivedaGuardrail"]
    assert guardrail["verdict"] == "WARN"
    assert guardrail["mustNotBuy"] is True
    assert guardrail["advisorsCanOverride"] is False

    if ai_on:
        assert len(captured) == 1
        assert captured[0]["triveda_context"]
        assert "do not buy" in captured[0]["triveda_context"].lower()
        assert data["providerUsed"] == "Live AI (mock-gemini)"


@pytest.mark.parametrize("ai_on", [False, True])
def test_finance_chat_abstain_missing_cash_enforces_do_not_buy(monkeypatch, demo_uid, ai_on):
    monkeypatch.setattr(settings, "DEMO_MODE", True)
    captured = _setup_ai_mode(monkeypatch, ai_on)

    monkeypatch.setattr(
        finance_api,
        "build_advisor_signal_context",
        lambda **kwargs: build_advisor_signal_context(
            **{
                **kwargs,
                "reference_date": "2026-12-26",
                "counted_cash_paise": None,
                "bill_due_paise": 500000,
                "proposed_cost_paise": 400000,
            }
        ),
    )

    client = TestClient(app)
    resp = client.post(
        "/api/finance/advisor-chat",
        headers={"X-User-Id": demo_uid},
        json=_base_payload("Should I buy Cold Drinks today?"),
    )
    assert resp.status_code == 200
    data = resp.json()
    _assert_existing_fields(data)

    reply_lower = data["reply"].lower()
    assert "do not buy" in reply_lower
    assert "missing_or_unreliable_cash_count" in data["reply"]

    guardrail = data["trivedaGuardrail"]
    assert guardrail["verdict"] == "ABSTAIN"
    assert guardrail["mustNotBuy"] is True
    assert guardrail["advisorsCanOverride"] is False
    assert guardrail["cashSafety"]["spending_advice_allowed"] is False

    if ai_on:
        assert len(captured) == 1
        assert "ABSTAIN" in captured[0]["triveda_context"]


@pytest.mark.parametrize("ai_on", [False, True])
def test_finance_chat_abstain_too_many_uncertainties_enforces_do_not_buy(monkeypatch, demo_uid, ai_on):
    monkeypatch.setattr(settings, "DEMO_MODE", True)
    captured = _setup_ai_mode(monkeypatch, ai_on)

    extra_uncertainties = [
        {"id": f"u{i}", "kind": "pending_fact", "label": f"Unknown fact {i}", "question": f"Fact {i}?"}
        for i in range(4)
    ]
    monkeypatch.setattr(
        finance_api,
        "build_advisor_signal_context",
        lambda **kwargs: build_advisor_signal_context(
            **{
                **kwargs,
                "reference_date": "2026-12-26",
                "counted_cash_paise": 1000000,
                "bill_due_paise": 100000,
                "extra_uncertainties": extra_uncertainties,
            }
        ),
    )

    client = TestClient(app)
    resp = client.post(
        "/api/finance/advisor-chat",
        headers={"X-User-Id": demo_uid},
        json=_base_payload("Can I buy Rice bulk stock now?"),
    )
    assert resp.status_code == 200
    data = resp.json()
    _assert_existing_fields(data)

    reply_lower = data["reply"].lower()
    assert "do not buy" in reply_lower
    assert "abstain" in reply_lower or "uncertaint" in reply_lower

    guardrail = data["trivedaGuardrail"]
    assert guardrail["verdict"] == "ABSTAIN"
    assert guardrail["mustNotBuy"] is True
    assert guardrail["advisorsCanOverride"] is False

    if ai_on:
        assert len(captured) == 1
        assert "ABSTAIN" in captured[0]["triveda_context"]


@pytest.mark.parametrize("ai_on", [False, True])
def test_finance_chat_blocked_supplier_blacklist_and_expiry_critical(monkeypatch, demo_uid, ai_on):
    monkeypatch.setattr(settings, "DEMO_MODE", True)
    captured = _setup_ai_mode(monkeypatch, ai_on)

    client = TestClient(app)
    headers = {"X-User-Id": demo_uid}

    # 1. Blacklisted supplier: Sri Lakshmi Poultry / Eggs (uses real context_bus hint extraction)
    sup_resp = client.post(
        "/api/finance/advisor-chat",
        headers=headers,
        json=_base_payload("Should I buy Eggs from Sri Lakshmi Poultry?"),
    )
    assert sup_resp.status_code == 200
    sup_data = sup_resp.json()
    _assert_existing_fields(sup_data)

    sup_reply_lower = sup_data["reply"].lower()
    assert "do not buy" in sup_reply_lower
    assert "sri lakshmi poultry" in sup_reply_lower
    assert sup_data["trivedaGuardrail"]["blocked"] is True
    assert "supplier_blacklist" in sup_data["trivedaGuardrail"]["blockReasons"]
    assert sup_data["trivedaGuardrail"]["mustNotBuy"] is True
    assert sup_data["trivedaGuardrail"]["advisorsCanOverride"] is False

    # 2. Critical expiry: Bread Loaves
    exp_resp = client.post(
        "/api/finance/advisor-chat",
        headers=headers,
        json=_base_payload("Should I buy Bread Loaves now?"),
    )
    assert exp_resp.status_code == 200
    exp_data = exp_resp.json()
    _assert_existing_fields(exp_data)

    exp_reply_lower = exp_data["reply"].lower()
    assert "do not buy" in exp_reply_lower
    assert "expiry" in exp_reply_lower
    assert exp_data["trivedaGuardrail"]["blocked"] is True
    assert "expiry_critical" in exp_data["trivedaGuardrail"]["blockReasons"]
    assert exp_data["trivedaGuardrail"]["mustNotBuy"] is True
    assert exp_data["trivedaGuardrail"]["advisorsCanOverride"] is False

    if ai_on:
        assert len(captured) == 2
        assert "sri lakshmi poultry" in captured[0]["triveda_context"].lower()
        assert "expiry" in captured[1]["triveda_context"].lower()


def test_finance_chat_surfaces_signals_and_degrades_gracefully(monkeypatch, demo_uid):
    monkeypatch.setattr(settings, "DEMO_MODE", True)
    _setup_ai_mode(monkeypatch, ai_on=False)

    client = TestClient(app)
    headers = {"X-User-Id": demo_uid}

    resp = client.post(
        "/api/finance/advisor-chat",
        headers=headers,
        json=_base_payload("Check working capital for my kirana shop"),
    )
    assert resp.status_code == 200
    data = resp.json()
    _assert_existing_fields(data)

    signals_meta = data["trivedaSignals"]
    assert signals_meta is not None
    assert signals_meta["advisorKind"] == "finance"
    categories = set(signals_meta["categoriesPresent"])
    assert {"wholesale", "trends", "godown", "expiry", "suppliers"}.issubset(categories)
    assert len(signals_meta["signals"]) > 0

    reply_lower = data["reply"].lower()
    assert "wholesale" in reply_lower or "trends" in reply_lower
    assert "godown" in reply_lower or "supplier" in reply_lower

    # Graceful degradation when context bus raises unexpectedly
    monkeypatch.setattr(
        finance_api,
        "build_advisor_signal_context",
        lambda **kwargs: (_ for _ in ()).throw(RuntimeError("context bus down")),
    )
    degraded_resp = client.post(
        "/api/finance/advisor-chat",
        headers=headers,
        json=_base_payload("Check working capital for my kirana shop"),
    )
    assert degraded_resp.status_code == 200
    degraded_data = degraded_resp.json()
    _assert_existing_fields(degraded_data)
    assert degraded_data["trivedaSignals"] is None
    assert degraded_data["trivedaGuardrail"] is None


def test_finance_chat_requires_auth_when_demo_mode_false(monkeypatch):
    monkeypatch.setattr(settings, "DEMO_MODE", False)
    _setup_ai_mode(monkeypatch, ai_on=False)

    client = TestClient(app)
    resp = client.post(
        "/api/finance/advisor-chat",
        json=_base_payload("Should I buy Cold Drinks?"),
    )
    assert resp.status_code == 401
