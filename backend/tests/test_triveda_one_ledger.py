"""End-to-end one-ledger verification tests for TriVeda.

Verifies the invariant:
  POST /api/evidence/draft -> POST /api/evidence/confirm
  -> existing logbook_service / firestore_service ledger (EXACTLY ONCE)
  -> dashboard_service (income, expense, net cash, recentEntries)
  -> financial health / readiness score
  -> expected cash (compute_expected_ledger_paise / reconcile_cash)
"""

from __future__ import annotations

import shutil
from pathlib import Path

import pytest

from app.models.schemas import LogbookCreate
from app.services.dashboard_service import dashboard_service
from app.services.firestore_service import LOCAL_STORE_DIR, firestore_service
from app.services.logbook_service import logbook_service
from app.services.triveda.evidence import _record_in_existing_logbook, confirm_draft, create_draft
from app.services.triveda.reconciliation import compute_expected_ledger_paise, reconcile_cash

TEST_UID = "test_triveda_one_ledger_suite"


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


def _seed_baseline_ledger(user_id: str) -> None:
    """Seed 4 entries across realistic rupees so dashboard & readiness score are active."""
    logbook_service.add_entry(
        user_id,
        LogbookCreate(
            date="2026-12-20",
            amount=10000.0,
            type="income",
            category="Sales",
            note="Milk sales",
            tags=["baseline"],
        ),
    )
    logbook_service.add_entry(
        user_id,
        LogbookCreate(
            date="2026-12-21",
            amount=3000.0,
            type="expense",
            category="Feed / Supplies",
            note="Fodder",
            tags=["baseline"],
        ),
    )
    logbook_service.add_entry(
        user_id,
        LogbookCreate(
            date="2026-12-22",
            amount=5000.0,
            type="income",
            category="Cooperative Payout",
            note="Weekly payout",
            tags=["baseline"],
        ),
    )
    logbook_service.add_entry(
        user_id,
        LogbookCreate(
            date="2026-12-23",
            amount=2000.0,
            type="expense",
            category="Transport",
            note="Delivery",
            tags=["baseline"],
        ),
    )


def test_draft_never_mutates_ledger_dashboard_score_or_expected_cash():
    _seed_baseline_ledger(TEST_UID)

    entries_before = logbook_service.get_entries(TEST_UID)
    dash_before = dashboard_service.get_user_dashboard(TEST_UID)
    expected_before = compute_expected_ledger_paise(TEST_UID)

    assert len(entries_before) == 4
    assert dash_before.totalIncome == 15000.0
    assert dash_before.totalExpenses == 5000.0
    assert dash_before.netCashFlow == 10000.0
    assert expected_before == 1000000  # ₹10,000.00

    draft_res = create_draft(
        TEST_UID,
        {
            "amount_paise": 250050,  # ₹2,500.50
            "date": "2026-12-26",
            "counterparty": "Kisan Feed Store",
            "entry_type": "CASH",
            "direction": "outflow",
            "note": "Mineral mix bags",
            "idempotency_key": "idem-draft-only-001",
        },
    )
    assert draft_res["status"] == "DRAFT"
    assert draft_res["committed"] is False
    assert draft_res["can_confirm"] is True

    # Nothing changed in logbook, dashboard, readiness score, or expected cash
    assert len(logbook_service.get_entries(TEST_UID)) == 4
    dash_after_draft = dashboard_service.get_user_dashboard(TEST_UID)
    assert dash_after_draft.totalIncome == dash_before.totalIncome
    assert dash_after_draft.totalExpenses == dash_before.totalExpenses
    assert dash_after_draft.netCashFlow == dash_before.netCashFlow
    assert dash_after_draft.healthScore.score == dash_before.healthScore.score
    assert compute_expected_ledger_paise(TEST_UID) == expected_before


def test_confirm_writes_once_updates_dashboard_score_expected_cash_and_replays_safely():
    _seed_baseline_ledger(TEST_UID)
    expected_before = compute_expected_ledger_paise(TEST_UID)
    assert expected_before == 1000000

    idem_key = "idem-confirm-once-001"
    draft_res = create_draft(
        TEST_UID,
        {
            "amount_paise": 250050,  # ₹2,500.50 outflow
            "date": "2026-12-26",
            "counterparty": "Kisan Feed Store",
            "entry_type": "CASH",
            "direction": "outflow",
            "note": "Mineral mix bags",
            "idempotency_key": idem_key,
        },
    )
    draft_id = draft_res["draft_id"]

    # Confirm once with human confirmation
    confirmed = confirm_draft(
        TEST_UID,
        draft_id=draft_id,
        confirmed_by_human=True,
        idempotency_key=idem_key,
        commit_to_logbook=True,
    )
    assert confirmed["status"] == "CONFIRMED"
    assert confirmed["committed"] is True
    assert confirmed["replay"] is False
    ledger_id = confirmed["record"]["ledger_entry_id"]
    assert ledger_id is not None

    entries_after = logbook_service.get_entries(TEST_UID)
    assert len(entries_after) == 5
    matching = [e for e in entries_after if e.id == ledger_id]
    assert len(matching) == 1
    entry = matching[0]
    assert entry.amount == 2500.50
    assert entry.type == "expense"
    assert entry.date == "2026-12-26"
    assert entry.category == "CASH"
    assert entry.note == "Mineral mix bags"
    assert "triveda_confirmed" in entry.tags
    assert "entry_type:cash" in entry.tags
    assert f"idem:{idem_key}" in entry.tags

    # Dashboard reflects exact single expense delta
    dash_after = dashboard_service.get_user_dashboard(TEST_UID)
    assert dash_after.totalIncome == 15000.0
    assert dash_after.totalExpenses == 7500.50
    assert dash_after.netCashFlow == 7499.50
    assert dash_after.recentEntries[0].id == ledger_id

    # Expected cash balance reflects exact integer paise delta
    expected_after = compute_expected_ledger_paise(TEST_UID)
    assert expected_after == 749950  # ₹10,000.00 - ₹2,500.50

    rec = reconcile_cash(TEST_UID, counted_cash_paise=749950, expected_ledger_paise=expected_after)
    assert rec["status"] == "MATCHED"
    assert rec["residual_paise"] == 0

    # Replay confirm with the same idempotency_key -> NO second write, NO double count
    replayed = confirm_draft(
        TEST_UID,
        draft_id=draft_id,
        confirmed_by_human=True,
        idempotency_key=idem_key,
        commit_to_logbook=True,
    )
    assert replayed["status"] == "CONFIRMED"
    assert replayed["committed"] is False
    assert replayed["replay"] is True
    assert replayed["record"]["ledger_entry_id"] == ledger_id

    assert len(logbook_service.get_entries(TEST_UID)) == 5
    dash_replay = dashboard_service.get_user_dashboard(TEST_UID)
    assert dash_replay.totalExpenses == 7500.50
    assert dash_replay.netCashFlow == 7499.50
    assert compute_expected_ledger_paise(TEST_UID) == 749950


def test_entry_type_mappings_cash_upi_credit_bill_and_correction_direction_case():
    cases = [
        ("CASH", "inflow", 100000, "income", "idem-map-cash-in"),
        ("UPI", "inflow", 150025, "income", "idem-map-upi-in"),
        ("CREDIT", "inflow", 200000, "income", "idem-map-credit-in"),
        ("BILL", "outflow", 50075, "expense", "idem-map-bill-out"),
    ]
    for entry_type, direction, amount_paise, expected_tx_type, idem_key in cases:
        d = create_draft(
            TEST_UID,
            {
                "amount_paise": amount_paise,
                "date": "2026-12-26",
                "counterparty": f"Party {entry_type}",
                "entry_type": entry_type,
                "direction": direction,
                "idempotency_key": idem_key,
            },
        )
        c = confirm_draft(
            TEST_UID,
            draft_id=d["draft_id"],
            confirmed_by_human=True,
            idempotency_key=idem_key,
            commit_to_logbook=True,
        )
        assert c["status"] == "CONFIRMED"
        assert c["committed"] is True

        entry = next(e for e in logbook_service.get_entries(TEST_UID) if e.id == c["record"]["ledger_entry_id"])
        assert entry.type == expected_tx_type
        assert entry.category == entry_type
        assert entry.amount == amount_paise / 100
        assert f"entry_type:{entry_type.lower()}" in entry.tags
        assert f"idem:{idem_key}" in entry.tags

    # Correction passing uppercase "INFLOW" must normalize to "inflow" -> "income"
    d_corr = create_draft(
        TEST_UID,
        {
            "amount_paise": 75000,
            "date": "2026-12-26",
            "counterparty": "Correction Party",
            "entry_type": "UPI",
            "direction": "outflow",
            "idempotency_key": "idem-map-corr-upper",
        },
    )
    c_corr = confirm_draft(
        TEST_UID,
        draft_id=d_corr["draft_id"],
        confirmed_by_human=True,
        idempotency_key="idem-map-corr-upper",
        corrections={"direction": "INFLOW"},
        commit_to_logbook=True,
    )
    corr_entry = next(e for e in logbook_service.get_entries(TEST_UID) if e.id == c_corr["record"]["ledger_entry_id"])
    assert corr_entry.type == "income"

    # Expected net = +1000.00 + 1500.25 + 2000.00 - 500.75 + 750.00 = ₹4,749.50 (474950 paise)
    assert compute_expected_ledger_paise(TEST_UID) == 474950


def test_full_idempotency_key_tag_prevents_prefix_collision_and_direct_duplicate():
    # Two distinct keys sharing the exact same 12-char prefix ("idem-prefix-")
    key1 = "idem-prefix-0001"
    key2 = "idem-prefix-0002"

    d1 = create_draft(
        TEST_UID,
        {
            "amount_paise": 100000,
            "date": "2026-12-26",
            "counterparty": "Supplier A",
            "entry_type": "BILL",
            "direction": "outflow",
            "idempotency_key": key1,
        },
    )
    c1 = confirm_draft(TEST_UID, d1["draft_id"], True, key1, commit_to_logbook=True)
    assert c1["committed"] is True

    d2 = create_draft(
        TEST_UID,
        {
            "amount_paise": 100000,
            "date": "2026-12-26",
            "counterparty": "Supplier B",
            "entry_type": "BILL",
            "direction": "outflow",
            "idempotency_key": key2,
        },
    )
    c2 = confirm_draft(TEST_UID, d2["draft_id"], True, key2, commit_to_logbook=True)
    assert c2["committed"] is True
    assert c2["record"]["ledger_entry_id"] != c1["record"]["ledger_entry_id"]
    assert len(logbook_service.get_entries(TEST_UID)) == 2

    # Defense-in-depth: calling _record_in_existing_logbook again with key1 returns existing ID
    returned_id = _record_in_existing_logbook(TEST_UID, c1["record"])
    assert returned_id == c1["record"]["ledger_entry_id"]
    assert len(logbook_service.get_entries(TEST_UID)) == 2


def test_ledger_write_failure_does_not_silently_confirm_draft(monkeypatch):
    d = create_draft(
        TEST_UID,
        {
            "amount_paise": 50000,
            "date": "2026-12-26",
            "counterparty": "Test Vendor",
            "entry_type": "CASH",
            "direction": "outflow",
            "idempotency_key": "idem-fail-safe-001",
        },
    )

    def boom(*args, **kwargs):
        raise RuntimeError("simulated ledger outage")

    monkeypatch.setattr(logbook_service, "add_entry", boom)

    res = confirm_draft(
        TEST_UID,
        draft_id=d["draft_id"],
        confirmed_by_human=True,
        idempotency_key="idem-fail-safe-001",
        commit_to_logbook=True,
    )
    assert res["status"] == "ERROR"
    assert res["committed"] is False
    assert res["reason"] == "ledger_write_failed"
    assert "ledger_write_failed" in res["blocking_flags"]
    assert len(logbook_service.get_entries(TEST_UID)) == 0
