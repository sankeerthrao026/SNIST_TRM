"""Tests for TriVeda Money Trail Q&A service and advisor-chat integration."""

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
from app.services.logbook_service import logbook_service
from app.services.triveda.money_trail_qa import (
    UNKNOWN,
    build_money_trail_answer,
    is_money_trail_query,
)

LOCAL_STORE_DIR = Path(__file__).resolve().parents[1] / "local_store"


def _sample_entries() -> List[Dict[str, Any]]:
    return [
        {
            "id": "e1",
            "date": "20 Dec 2026",
            "amount": 5000.50,
            "type": "income",
            "category": "Sales",
            "note": "Retail sales",
            "tags": ["#tx:sale", "#dir:in", "#pay:UPI", "#party:Ramesh Kirana", "#confirmed:true"],
            "timestamp": 1766188800000,
        },
        {
            "id": "e2",
            "date": "21 Dec 2026",
            "amount": 3000.00,
            "type": "income",
            "category": "Cooperative Payout",
            "note": "Weekly payout",
            "tags": ["#tx:sale", "#dir:in", "#pay:Cash"],
            "timestamp": 1766275200000,
        },
        {
            "id": "e3",
            "date": "22 Dec 2026",
            "amount": 1200.25,
            "type": "expense",
            "category": "Feed / Supplies",
            "note": "Cattle feed",
            "tags": ["#tx:purchase", "#dir:out", "#pay:Cash", "#party:Lakshmi Feeds"],
            "timestamp": 1766361600000,
        },
        {
            "id": "e4",
            "date": "23 Dec 2026",
            "amount": 800.00,
            "type": "expense",
            "category": "Transport",
            "note": "Delivery",
            "tags": [],
            "timestamp": 1766448000000,
        },
        # Must be EXCLUDED: #draft
        {
            "id": "e5-draft",
            "date": "24 Dec 2026",
            "amount": 9999.00,
            "type": "income",
            "category": "Sales",
            "note": "Unconfirmed draft sale",
            "tags": ["#draft", "#pay:UPI", "#party:Draft Buyer"],
            "timestamp": 1766534400000,
        },
        # Must be EXCLUDED: #confirmed:false
        {
            "id": "e6-unconfirmed",
            "date": "25 Dec 2026",
            "amount": 4444.00,
            "type": "expense",
            "category": "Supplies",
            "note": "Unconfirmed expense",
            "tags": ["#confirmed:false", "#pay:Cash", "#party:Unconfirmed Vendor"],
            "timestamp": 1766620800000,
        },
        # Credit sale (#dir:none): excluded from cash totals
        {
            "id": "e7-credit",
            "date": "25 Dec 2026",
            "amount": 2500.00,
            "type": "income",
            "category": "Sales",
            "note": "Credit sale",
            "tags": ["#tx:credit_sale", "#dir:none", "#party:Credit Customer"],
            "timestamp": 1766620900000,
        },
    ]


@pytest.fixture()
def demo_uid():
    uid = "demo-triveda-money-trail-qa-test"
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


def test_is_money_trail_query_multilingual_and_negative():
    assert is_money_trail_query("where did my money come from") is True
    assert is_money_trail_query("sources of money") is True
    assert is_money_trail_query("income sources") is True
    assert is_money_trail_query("money in") is True
    assert is_money_trail_query("డబ్బు ఎక్కడి నుండి వచ్చింది") is True
    assert is_money_trail_query("पैसा कहां से आया") is True

    assert is_money_trail_query("where did my money go") is True
    assert is_money_trail_query("where did I spend") is True
    assert is_money_trail_query("spending breakdown") is True
    assert is_money_trail_query("money out") is True
    assert is_money_trail_query("డబ్బు ఎక్కడికి పోయింది") is True
    assert is_money_trail_query("पैसा कहां गया") is True

    assert is_money_trail_query("why is cash short") is True
    assert is_money_trail_query("cash mismatch") is True
    assert is_money_trail_query("counted cash") is True

    # Non-money-trail queries must return False
    assert is_money_trail_query("Should I buy Cold Drinks right now?") is False
    assert is_money_trail_query("Check working capital for my kirana shop") is False
    assert is_money_trail_query("") is False


def test_money_in_exact_confirmed_figures_and_excludes_drafts():
    res = build_money_trail_answer(
        user_id="u1",
        query="where did my money come from",
        entries_override=_sample_entries(),
    )
    assert res["intent"] == "inflow"
    assert res["confirmed_count"] == 5  # e1, e2, e3, e4, e7-credit (draft & confirmed:false excluded)
    assert res["excluded_draft_count"] == 2
    assert res["money_in_paise"] == 800050  # 5000.50 + 3000.00 (excludes 9999 draft & 2500 credit sale)
    assert res["money_in_display"] == "₹8,000.50"
    assert res["in_by_category"] == {"Sales": 500050, "Cooperative Payout": 300000}
    assert res["in_by_payment"] == {"UPI": 500050, "Cash": 300000}

    assert "₹8,000.50" in res["reply"]
    assert "₹9,999" not in res["reply"]
    assert res["parties_included"] is False
    assert res["in_by_party"] == {}
    assert "Ramesh Kirana" not in res["reply"]
    assert "Ramesh Kirana" not in res["prompt_context"]


def test_money_out_exact_confirmed_figures_and_unknown_tags():
    res = build_money_trail_answer(
        user_id="u1",
        query="where did my money go",
        entries_override=_sample_entries(),
    )
    assert res["intent"] == "outflow"
    assert res["money_out_paise"] == 200025  # 1200.25 + 800.00 (excludes 4444 unconfirmed)
    assert res["money_out_display"] == "₹2,000.25"
    assert res["out_by_category"] == {"Feed / Supplies": 120025, "Transport": 80000}
    assert res["out_by_payment"] == {"Cash": 120025, UNKNOWN: 80000}

    assert "₹2,000.25" in res["reply"]
    assert "₹4,444" not in res["reply"]
    assert "Unknown" in res["reply"]
    # Party names omitted by default
    assert res["parties_included"] is False
    assert "Lakshmi Feeds" not in res["reply"]
    assert "Lakshmi Feeds" not in res["prompt_context"]


def test_party_names_included_only_when_explicitly_asked():
    # Default: omitted
    no_party = build_money_trail_answer(
        user_id="u1",
        query="spending breakdown please",
        entries_override=_sample_entries(),
    )
    assert no_party["parties_included"] is False
    assert "Lakshmi Feeds" not in no_party["reply"]

    # Wholesale must NOT falsely match "who"
    wholesale_q = build_money_trail_answer(
        user_id="u1",
        query="where did my money go in wholesale spending breakdown",
        entries_override=_sample_entries(),
    )
    assert wholesale_q["parties_included"] is False
    assert "Lakshmi Feeds" not in wholesale_q["reply"]

    # Explicitly asked: included (with missing party tagged "Unknown")
    with_party = build_money_trail_answer(
        user_id="u1",
        query="where did my money go and who did I pay?",
        entries_override=_sample_entries(),
    )
    assert with_party["parties_included"] is True
    assert with_party["out_by_party"] == {"Lakshmi Feeds": 120025, UNKNOWN: 80000}
    assert "Lakshmi Feeds" in with_party["reply"]
    assert "Lakshmi Feeds" in with_party["prompt_context"]
    assert UNKNOWN in with_party["reply"]


def test_why_is_cash_short_never_guesses_cause():
    res = build_money_trail_answer(
        user_id="u1",
        query="why is cash short",
        counted_cash_paise=500025,  # Expected net = 8000.50 - 2000.25 = 6000.25 -> diff -1000.00
        bill_due_paise=400000,
        entries_override=_sample_entries(),
    )
    assert res["intent"] == "cash_short"
    assert res["expected_net_paise"] == 600025
    assert res["mismatch_paise"] == -100000
    assert res["mismatch_display"] == "-₹1,000.00"
    reply_lower = res["reply"].lower()
    assert "unexplained" in reply_lower
    assert "cannot guess" in reply_lower
    assert "-₹1,000.00" in res["reply"]
    for forbidden in ("theft", "stolen", "forgot to log", "missing bill"):
        assert forbidden not in reply_lower


def test_verdict_flip_mismatch_rule():
    # Expected net = 8000.50 - 2000.25 = ₹6,000.25 (600025 paise)
    # 1. Flipping mismatch: bill_due = ₹5,500.00 (550000)
    #    expected >= bill -> INFORM; counted = ₹5,000.00 < bill -> WARN => FLIP -> ABSTAIN
    flipped = build_money_trail_answer(
        user_id="u1",
        query="cash mismatch",
        counted_cash_paise=500000,
        bill_due_paise=550000,
        entries_override=_sample_entries(),
    )
    assert flipped["verdict_flip"] is True
    assert flipped["verdict"] == "ABSTAIN"
    assert flipped["warning"] is not None
    assert "ABSTAIN" in flipped["warning"]
    assert "unexplained" in flipped["warning"].lower()

    # 2. Non-flipping mismatch (both INFORM): bill_due = ₹4,000.00 (400000)
    #    expected = ₹6,000.25 >= ₹4,000 -> INFORM; counted = ₹5,000.00 >= ₹4,000 -> INFORM
    non_flip_inform = build_money_trail_answer(
        user_id="u1",
        query="cash mismatch",
        counted_cash_paise=500000,
        bill_due_paise=400000,
        entries_override=_sample_entries(),
    )
    assert non_flip_inform["verdict_flip"] is False
    assert non_flip_inform["verdict"] == "INFORM"
    assert non_flip_inform["warning"] is not None
    assert "unexplained" in non_flip_inform["warning"].lower()

    # 3. Non-flipping mismatch (both WARN): bill_due = ₹9,000.00 (900000)
    non_flip_warn = build_money_trail_answer(
        user_id="u1",
        query="cash mismatch",
        counted_cash_paise=500000,
        bill_due_paise=900000,
        entries_override=_sample_entries(),
    )
    assert non_flip_warn["verdict_flip"] is False
    assert non_flip_warn["verdict"] == "WARN"
    assert non_flip_warn["warning"] is not None
    assert "unexplained" in non_flip_warn["warning"].lower()


@pytest.mark.parametrize("ai_on", [False, True])
def test_advisor_chat_money_trail_ai_off_and_on(monkeypatch, demo_uid, ai_on):
    monkeypatch.setattr(settings, "DEMO_MODE", True)
    monkeypatch.setattr(logbook_service, "get_entries", lambda _uid: _sample_entries())
    # Isolate from unrelated TriVeda signal context so reply assertions are clean
    monkeypatch.setattr(finance_api, "build_advisor_signal_context", lambda **kwargs: None)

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
            return "Grounded AI reply using ₹8,000.50 confirmed inflow."

        monkeypatch.setattr(gemini_service, "generate_conversational_finance_reply", fake_reply)
    else:
        monkeypatch.setattr(gemini_service, "is_available", lambda: False)

    client = TestClient(app)
    resp = client.post(
        "/api/finance/advisor-chat",
        headers={"X-User-Id": demo_uid},
        json=_base_payload("where did my money come from"),
    )
    assert resp.status_code == 200
    data = resp.json()

    mt = data["moneyTrail"]
    assert mt is not None
    assert mt["intent"] == "inflow"
    assert mt["money_in_paise"] == 800050
    assert mt["money_in_display"] == "₹8,000.50"
    assert mt["excluded_draft_count"] == 2
    assert mt["parties_included"] is False

    if ai_on:
        assert len(captured) == 1
        ctx = captured[0]["triveda_context"]
        assert ctx is not None
        assert "MONEY_TRAIL_CONTEXT" in ctx
        assert "₹8,000.50" in ctx
        assert "Do NOT disclose party" in ctx
        assert data["providerUsed"] == "Live AI (mock-gemini)"
        assert "₹8,000.50" in data["reply"]
    else:
        assert data["providerUsed"] == "Offline rules (Money Trail Q&A)"
        assert "₹8,000.50" in data["reply"]
        assert "Ramesh Kirana" not in data["reply"]
