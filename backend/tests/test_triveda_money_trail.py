"""Tests for TriVeda Money Trail service and API endpoints."""

from __future__ import annotations

import shutil
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.main import app
from app.models.schemas import LogbookCreate
from app.services.firestore_service import LOCAL_STORE_DIR, firestore_service
from app.services.logbook_service import logbook_service
from app.services.triveda.money_trail import (
    build_money_trail_summary,
    check_duplicate,
    parse_money_trail_entry,
    reconcile_with_verdict,
)

TEST_UID = "test_triveda_money_trail_suite"


@pytest.fixture(autouse=True)
def clean_test_store(monkeypatch):
    """Isolate tests to local JSON fallback and clean up before/after."""
    monkeypatch.setattr(firestore_service, "firebase_initialized", False)
    monkeypatch.setattr(firestore_service, "db", None)
    user_dir: Path = LOCAL_STORE_DIR / TEST_UID
    if user_dir.exists():
        shutil.rmtree(user_dir)
    yield
    if user_dir.exists():
        shutil.rmtree(user_dir)


def _sample_entries():
    return [
        # Cash income: +₹1,000.00
        {
            "id": "e-cash-in",
            "date": "2026-12-10",
            "amount": 1000.0,
            "type": "income",
            "category": "Sales",
            "note": "Morning cash sales",
            "tags": ["#tx:sale", "#dir:in", "#pay:cash", "#party:Lakshmi%20Dairy"],
        },
        # Cash expense: -₹300.50
        {
            "id": "e-cash-out",
            "date": "2026-12-11",
            "amount": 300.50,
            "type": "expense",
            "category": "Feed",
            "note": "Dry fodder cash",
            "tags": ["#tx:expense", "#dir:out", "#pay:cash", "#party:Kisan%20Store"],
        },
        # UPI income: ₹500.00 (must NOT affect drawer cash)
        {
            "id": "e-upi-in",
            "date": "2026-12-12",
            "amount": 500.0,
            "type": "income",
            "category": "Sales",
            "note": "UPI milk payment",
            "tags": ["#tx:sale", "#dir:in", "#pay:upi", "#party:Ramesh+Tea"],
        },
        # Credit sale (non-cash): ₹400.00 (must NOT affect drawer cash)
        {
            "id": "e-credit",
            "date": "2026-12-13",
            "amount": 400.0,
            "type": "income",
            "category": "Credit Sales",
            "note": "Sold on khata",
            "tags": ["#tx:credit_sale", "#dir:none", "#pay:credit", "#party:Sita%20Shop"],
        },
        # Bill expense (non-cash): ₹250.00 (must NOT affect drawer cash)
        {
            "id": "e-bill",
            "date": "2026-12-14",
            "amount": 250.0,
            "type": "expense",
            "category": "Utilities",
            "note": "Pending electricity bill",
            "tags": ["#tx:bill", "#dir:out", "#pay:bill", "#party:TSSPDCL"],
        },
        # Supplier advance in cash: -₹200.00
        {
            "id": "e-adv",
            "date": "2026-12-15",
            "amount": 200.0,
            "type": "expense",
            "category": "Advances",
            "note": "Advance for silage",
            "tags": ["#tx:supplier_advance", "#dir:out", "#pay:cash", "#party:Balaji%20Feeds"],
        },
        # Untagged old entry: must become party="Unknown", payment_method="unknown", NOT affect drawer cash
        {
            "id": "e-old-untagged",
            "date": "16 Dec 2026",
            "amount": 750.25,
            "type": "income",
            "category": "Sales",
            "note": "Legacy entry",
            "tags": ["#retail"],
        },
        # Draft entry: must be excluded from totals
        {
            "id": "e-draft",
            "date": "2026-12-17",
            "amount": 9999.0,
            "type": "income",
            "category": "Sales",
            "note": "Unconfirmed draft",
            "tags": ["#tx:sale", "#dir:in", "#pay:cash", "#draft"],
        },
    ]


def test_parse_money_trail_entry_variants_and_untagged_never_guessed():
    entries = {e["id"]: parse_money_trail_entry(e) for e in _sample_entries()}

    assert entries["e-cash-in"]["amount_paise"] == 100000
    assert entries["e-cash-in"]["direction"] == "in"
    assert entries["e-cash-in"]["payment_method"] == "cash"
    assert entries["e-cash-in"]["party"] == "Lakshmi Dairy"
    assert entries["e-cash-in"]["confirmed"] is True

    assert entries["e-upi-in"]["payment_method"] == "upi"
    assert entries["e-upi-in"]["party"] == "Ramesh Tea"

    assert entries["e-credit"]["tx_type"] == "credit_sale"
    assert entries["e-credit"]["direction"] == "none"
    assert entries["e-credit"]["payment_method"] == "credit"

    assert entries["e-adv"]["tx_type"] == "supplier_advance"
    assert entries["e-adv"]["direction"] == "out"
    assert entries["e-adv"]["payment_method"] == "cash"
    assert entries["e-adv"]["party"] == "Balaji Feeds"

    # Legacy untagged entry MUST be Unknown / unknown — never guessed
    old = entries["e-old-untagged"]
    assert old["date"] == "2026-12-16"
    assert old["amount_paise"] == 75025
    assert old["party"] == "Unknown"
    assert old["payment_method"] == "unknown"
    assert old["direction"] == "in"

    assert entries["e-draft"]["confirmed"] is False


def test_summary_drawer_cash_excludes_upi_credit_bill_and_unknown():
    summary = build_money_trail_summary(TEST_UID, entries_override=_sample_entries())

    assert summary["confirmed_count"] == 7
    assert summary["draft_excluded_count"] == 1

    # Drawer cash: +1000.00 (cash in) - 300.50 (cash out) - 200.00 (supplier advance cash) = ₹499.50
    assert summary["expected_drawer_cash_paise"] == 49950
    assert summary["expected_drawer_cash_display"] == "₹499.50"

    # Totals across confirmed entries:
    # in: 1000.00 + 500.00 + 750.25 = 2250.25 (225025 paise)
    # out: 300.50 + 250.00 + 200.00 = 750.50 (75050 paise)
    # non_cash: 500.00 (upi in) + 400.00 (dir:none credit) + 250.00 (bill out) = 1150.00 (115000 paise)
    assert summary["total_in_paise"] == 225025
    assert summary["total_out_paise"] == 75050
    assert summary["total_non_cash_paise"] == 115000

    # Unknown bucket reported transparently
    assert summary["unknown_count"] == 1
    assert summary["unknown_payment_net_paise"] == 75025

    # Date range filtering (inclusive)
    filtered = build_money_trail_summary(
        TEST_UID,
        start_date="2026-12-10",
        end_date="2026-12-12",
        entries_override=_sample_entries(),
    )
    assert filtered["confirmed_count"] == 3
    assert filtered["expected_drawer_cash_paise"] == 69950  # 1000.00 - 300.50


def test_check_duplicate_flags_matching_entry():
    entries = _sample_entries()
    dup_cat = check_duplicate(
        TEST_UID,
        amount_paise=100000,
        date_str="2026-12-10",
        category="sales",
        payment_method="cash",
        entries_override=entries,
    )
    assert dup_cat["is_duplicate"] is True
    assert "e-cash-in" in dup_cat["matching_ids"]

    dup_party = check_duplicate(
        TEST_UID,
        amount_paise=50000,
        date_str="2026-12-12",
        category="Other",
        payment_method="upi",
        party="ramesh tea",
        entries_override=entries,
    )
    assert dup_party["is_duplicate"] is True
    assert "e-upi-in" in dup_party["matching_ids"]

    not_dup = check_duplicate(
        TEST_UID,
        amount_paise=100000,
        date_str="2026-12-20",
        category="Sales",
        payment_method="cash",
        entries_override=entries,
    )
    assert not_dup["is_duplicate"] is False
    assert not_dup["matching_ids"] == []


def test_reconcile_verdict_mismatch_changes_verdict_abstains():
    # Expected 100000 (INFORM for bill 80000), counted 70000 (WARN for bill 80000) -> ABSTAIN
    res = reconcile_with_verdict(
        expected_cash_paise=100000,
        counted_cash_paise=70000,
        bill_due_paise=80000,
        possible_paid_paise=0,
        user_id=TEST_UID,
    )
    assert res["verdict"] == "ABSTAIN"
    assert res["mismatch_changes_verdict"] is True
    assert res["residual_paise"] == -30000
    assert res["expected_verdict"] == "INFORM"
    assert res["counted_verdict"] == "WARN"
    assert "mismatch" in res["warning"].lower()
    for forbidden in ("theft", "stolen", "forgot", "lost"):
        assert forbidden not in res["warning"].lower()


def test_reconcile_verdict_mismatch_same_verdict_shows_warning_no_guess():
    # Expected 150000 (INFORM for bill 80000), counted 140000 (INFORM for bill 80000) -> INFORM + warning
    res = reconcile_with_verdict(
        expected_cash_paise=150000,
        counted_cash_paise=140000,
        bill_due_paise=80000,
        possible_paid_paise=0,
        user_id=TEST_UID,
    )
    assert res["verdict"] == "INFORM"
    assert res["mismatch_changes_verdict"] is False
    assert res["residual_paise"] == -10000
    assert res["mismatch_warning"] is not None
    assert "unexplained" in res["mismatch_warning"].lower()
    for forbidden in ("theft", "stolen", "forgot", "lost"):
        assert forbidden not in res["mismatch_warning"].lower()


def test_api_money_trail_endpoints_and_auth_enforcement(monkeypatch):
    client = TestClient(app)

    # 1. Auth enforcement: 401 when DEMO_MODE=False
    monkeypatch.setattr(settings, "DEMO_MODE", False)
    headers = {"X-User-Id": TEST_UID, "X-Auth-Mode": "demo"}
    assert client.get("/api/triveda/money-trail/summary", headers=headers).status_code == 401
    assert (
        client.post(
            "/api/triveda/money-trail/check-duplicate",
            json={"amount_paise": 10000, "date": "2026-12-10", "category": "Sales", "payment_method": "cash"},
            headers=headers,
        ).status_code
        == 401
    )
    assert (
        client.post(
            "/api/triveda/money-trail/reconcile-verdict",
            json={"expected_cash_paise": 100000, "counted_cash_paise": 100000},
            headers=headers,
        ).status_code
        == 401
    )

    # 2. Functional calls when DEMO_MODE=True
    monkeypatch.setattr(settings, "DEMO_MODE", True)
    logbook_service.add_entry(
        TEST_UID,
        LogbookCreate(
            date="2026-12-10",
            amount=1000.0,
            type="income",
            category="Sales",
            note="Cash sale",
            tags=["#tx:sale", "#dir:in", "#pay:cash", "#party:Test%20Buyer"],
        ),
    )

    r_sum = client.get("/api/triveda/money-trail/summary?start_date=2026-12-01&end_date=2026-12-31", headers=headers)
    assert r_sum.status_code == 200
    assert r_sum.json()["expected_drawer_cash_paise"] == 100000

    r_dup = client.post(
        "/api/triveda/money-trail/check-duplicate",
        json={"amount_paise": 100000, "date": "2026-12-10", "category": "Sales", "payment_method": "cash"},
        headers=headers,
    )
    assert r_dup.status_code == 200
    assert r_dup.json()["is_duplicate"] is True

    r_rec = client.post(
        "/api/triveda/money-trail/reconcile-verdict",
        json={"expected_cash_paise": 100000, "counted_cash_paise": 60000, "bill_due_paise": 80000},
        headers=headers,
    )
    assert r_rec.status_code == 200
    assert r_rec.json()["verdict"] == "ABSTAIN"
    assert r_rec.json()["mismatch_changes_verdict"] is True
