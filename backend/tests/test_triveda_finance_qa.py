"""Tests for TriVeda direct Finance Q&A (khata / credit / lending) and advisor-chat wiring."""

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
from app.services.triveda.finance_qa import (
    answer_khata_or_lending_question,
    classify_credit_mode,
    extract_amount_paise,
    extract_person_name,
    is_khata_or_lending_query,
)

LOCAL_STORE_DIR = Path(__file__).resolve().parents[1] / "local_store"


def _sample_snapshot(
    *,
    money_in_paise: int = 800050,
    money_out_paise: int = 200025,
    obligations_paise: int = 0,
    khata_records: Any = None,
    has_logbook: bool = True,
    confirmed_count: int = 4,
    compact_context_text: str = "VERIFIED SNAPSHOT: Cash in ₹8,000.50, Cash out ₹2,000.25, Net ₹6,000.25.",
) -> Dict[str, Any]:
    return {
        "has_logbook": has_logbook,
        "confirmed_count": confirmed_count,
        "money_in_paise": money_in_paise,
        "money_out_paise": money_out_paise,
        "net_cash_paise": money_in_paise - money_out_paise,
        "obligations_paise": obligations_paise,
        "khata_records": khata_records if khata_records is not None else [],
        "compact_context_text": compact_context_text,
    }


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


@pytest.fixture()
def demo_uid():
    uid = "demo-triveda-finance-qa-test"
    target = LOCAL_STORE_DIR / uid
    if target.exists():
        shutil.rmtree(target, ignore_errors=True)
    yield uid
    if target.exists():
        shutil.rmtree(target, ignore_errors=True)


def test_query_detection_and_extraction():
    assert is_khata_or_lending_query("based on my recent transactions can i give a 1000 khata to suresh") is True
    assert is_khata_or_lending_query("give 5000 credit to raju") is True
    assert is_khata_or_lending_query("lend 2000 cash") is True
    assert is_khata_or_lending_query("సురేష్ కు 1000 ఖాతా ఇవ్వవచ్చా") is True
    assert is_khata_or_lending_query("क्या मैं सुरेश को 1000 उधार दे सकता हूं") is True
    assert is_khata_or_lending_query("Check working capital for my kirana shop") is False

    assert classify_credit_mode("based on my recent transactions can i give a 1000 khata to suresh") == "ambiguous"
    assert classify_credit_mode("lend 2000 cash to raju") == "cash_loan"
    assert classify_credit_mode("give 1000 goods on credit to suresh") == "goods_credit"

    assert extract_amount_paise("can i give a 1000 khata to suresh") == 100000
    assert extract_amount_paise("give ₹2,500.50 cash loan to raju") == 250050
    assert extract_person_name("can i give a 1000 khata to suresh") == "Suresh"
    assert extract_person_name("give 5000 credit to raju") == "Raju"


def test_ambiguous_khata_suresh_asks_cash_vs_credit_no_loan_pitch():
    snapshot = _sample_snapshot(
        money_in_paise=800050,
        money_out_paise=200025,
        khata_records=[],
    )
    res = answer_khata_or_lending_question(
        snapshot,
        "based on my recent transactions can i give a 1000 khata to suresh",
        language="en",
    )
    assert res["verdict"] == "not_yet"
    assert res["mode"] == "ambiguous"
    assert res["khata_found"] is False
    reply = res["reply"]
    assert reply.startswith("Not yet")
    assert "cash loan" in reply.lower()
    assert "goods on credit" in reply.lower()
    assert "₹8,000.50" in reply
    assert "₹2,000.25" in reply
    assert "₹6,000.25" in reply
    assert "No existing Khata record found for Suresh" in reply
    for unrelated in ("mudra", "pmegp", "bank loan", "scheme", "emi"):
        assert unrelated not in reply.lower()


def test_cash_loan_surplus_yes_with_exact_figures():
    snapshot = _sample_snapshot(
        money_in_paise=1000000,
        money_out_paise=300000,
        obligations_paise=100000,  # safe cash = 6,000.00
    )
    res = answer_khata_or_lending_question(
        snapshot,
        "can i lend 2000 cash to raju",
        language="en",
    )
    assert res["verdict"] == "yes"
    assert res["mode"] == "cash_loan"
    assert res["reply"].startswith("Yes")
    assert "₹2,000.00" in res["reply"]
    assert "₹4,000.00" in res["reply"]  # remaining after ₹2,000 loan
    assert "₹7,000.00" in res["reply"]  # net cash
    assert "mudra" not in res["reply"].lower()


def test_cash_loan_shortage_no_with_exact_figures():
    snapshot = _sample_snapshot(
        money_in_paise=400000,
        money_out_paise=350000,  # net = ₹500.00
        obligations_paise=0,
    )
    res = answer_khata_or_lending_question(
        snapshot,
        "can i lend 2000 cash to raju",
        language="en",
    )
    assert res["verdict"] == "no"
    assert res["mode"] == "cash_loan"
    assert res["reply"].startswith("No")
    assert "₹2,000.00" in res["reply"]
    assert "₹1,500.00" in res["reply"]  # shortfall
    assert "₹500.00" in res["reply"]    # net cash


def test_goods_on_credit_notes_cash_unchanged_and_khata_balance():
    snapshot = _sample_snapshot(
        khata_records=[{"name": "Raju", "balance_paise": 75000}],
    )
    res = answer_khata_or_lending_question(
        snapshot,
        "can i give 1000 goods on credit to raju",
        language="en",
    )
    assert res["verdict"] == "yes"
    assert res["mode"] == "goods_credit"
    assert res["khata_found"] is True
    assert res["reply"].startswith("Yes")
    assert "does not reduce your cash today" in res["reply"].lower()
    assert "working capital" in res["reply"].lower()
    assert "₹750.00" in res["reply"]


def test_missing_data_returns_not_yet_honestly():
    res = answer_khata_or_lending_question(
        None,
        "can i lend 2000 cash to suresh",
        language="en",
    )
    assert res["verdict"] == "not_yet"
    assert res["reply"].startswith("Not yet")
    assert "no confirmed logbook transactions found" in res["reply"].lower()
    assert "No existing Khata record found for Suresh" in res["reply"]


def test_ai_unavailable_note_included():
    snapshot = _sample_snapshot()
    res = answer_khata_or_lending_question(
        snapshot,
        "can i lend 1000 cash to suresh",
        language="en",
        ai_unavailable_reason="GEMINI_API_KEY not configured",
    )
    assert "GEMINI_API_KEY not configured" in res["reply"]
    assert "ai unavailable" in res["reply"].lower()


@pytest.mark.parametrize(
    "lang,expected_prefixes",
    [
        ("te", ("అవును", "కాదు", "ఇంకా కాదు")),
        ("hi", ("हाँ", "नहीं", "अभी नहीं")),
    ],
)
def test_localized_prefixes_telugu_and_hindi(lang, expected_prefixes):
    yes_prefix, no_prefix, not_yet_prefix = expected_prefixes

    surplus = _sample_snapshot(money_in_paise=1000000, money_out_paise=200000)
    shortage = _sample_snapshot(money_in_paise=200000, money_out_paise=150000)

    r_yes = answer_khata_or_lending_question(surplus, "lend 1000 cash to raju", language=lang)
    r_no = answer_khata_or_lending_question(shortage, "lend 2000 cash to raju", language=lang)
    r_not_yet = answer_khata_or_lending_question(surplus, "can i give a 1000 khata to suresh", language=lang)

    assert r_yes["reply"].startswith(yes_prefix)
    assert r_no["reply"].startswith(no_prefix)
    assert r_not_yet["reply"].startswith(not_yet_prefix)


@pytest.mark.parametrize("ai_on", [False, True])
def test_advisor_chat_khata_ai_off_and_on(monkeypatch, demo_uid, ai_on):
    monkeypatch.setattr(settings, "DEMO_MODE", True)
    monkeypatch.setattr(finance_api, "build_advisor_signal_context", lambda **kwargs: None)
    snapshot = _sample_snapshot(
        money_in_paise=800050,
        money_out_paise=200025,
        khata_records=[],
    )
    monkeypatch.setattr(
        finance_api,
        "_safe_build_finance_snapshot",
        lambda user_id, query=None, **kwargs: snapshot,
    )

    captured: List[Dict[str, Any]] = []
    if ai_on:
        monkeypatch.setattr(gemini_service, "is_available", lambda: True)
        monkeypatch.setattr(gemini_service, "last_model_used", "mock-gemini")

        def fake_reply(user_query, loan_context, language="en", history=None, triveda_context=None):
            captured.append(
                {
                    "user_query": user_query,
                    "loan_context": loan_context,
                    "triveda_context": triveda_context,
                }
            )
            return "Not yet — is this ₹1,000.00 khata to Suresh a cash loan or goods on credit?"

        monkeypatch.setattr(gemini_service, "generate_conversational_finance_reply", fake_reply)
    else:
        monkeypatch.setattr(gemini_service, "is_available", lambda: False)
        monkeypatch.setattr(gemini_service, "last_failure_reason", "API quota exceeded", raising=False)

    client = TestClient(app)
    resp = client.post(
        "/api/finance/advisor-chat",
        headers={"X-User-Id": demo_uid},
        json=_base_payload("based on my recent transactions can i give a 1000 khata to suresh"),
    )
    assert resp.status_code == 200
    data = resp.json()

    if ai_on:
        assert len(captured) == 1
        assert captured[0]["loan_context"] == {"snapshotContext": snapshot["compact_context_text"]}
        ctx = captured[0]["triveda_context"]
        assert snapshot["compact_context_text"] in ctx
        assert "KHATA_LENDING_CONTEXT" in ctx
        assert "Do NOT pitch or mention bank loans" in ctx
        assert data["providerUsed"] == "Live AI (mock-gemini)"
        assert data["reply"].startswith("Not yet")
    else:
        assert data["providerUsed"] == "Offline rules (Khata / Lending Q&A)"
        assert data["reply"].startswith("Not yet")
        assert "No existing Khata record found for Suresh" in data["reply"]
        assert "API quota exceeded" in data["reply"]
        assert "₹8,000.50" in data["reply"]
        assert "mudra" not in data["reply"].lower()
