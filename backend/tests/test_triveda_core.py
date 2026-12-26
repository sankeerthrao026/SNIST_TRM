"""Deterministic test suite for TriVeda Stage 1 Core Engine."""

from __future__ import annotations

import shutil
from pathlib import Path

import pytest

from app.services.firestore_service import LOCAL_STORE_DIR, firestore_service
from app.services.triveda.actions import evaluate_actions
from app.services.triveda.decisions import assess_decision, clarify_decision
from app.services.triveda.evidence import confirm_draft, create_draft
from app.services.triveda.money import format_paise_inr, rupees_to_paise
from app.services.triveda.monitoring import get_summary, record_event
from app.services.triveda.policies import (
    ema_update,
    evaluate_candidate,
    get_policy_state,
    rollback_policy,
    update_ranking_weight,
)
from app.services.triveda.reconciliation import reconcile_cash
from app.services.triveda.scenarios import simulate_scenarios

TEST_UID = "test_triveda_core_suite"


@pytest.fixture(autouse=True)
def clean_test_store(monkeypatch):
    """Isolate unit tests to local JSON fallback and clean up after each test."""
    monkeypatch.setattr(firestore_service, "firebase_initialized", False)
    monkeypatch.setattr(firestore_service, "db", None)
    user_dir: Path = LOCAL_STORE_DIR / TEST_UID
    if user_dir.exists():
        shutil.rmtree(user_dir)
    yield
    if user_dir.exists():
        shutil.rmtree(user_dir)


# ---------------------------------------------------------------------------
# Money Utilities
# ---------------------------------------------------------------------------

def test_format_paise_inr_pure_integer():
    assert format_paise_inr(0) == "₹0.00"
    assert format_paise_inr(300000) == "₹3,000.00"
    assert format_paise_inr(-300000) == "-₹3,000.00"
    assert format_paise_inr(-50000, include_paise=False) == "-₹500"
    assert format_paise_inr(12345678) == "₹1,23,456.78"
    assert format_paise_inr(-12345678) == "-₹1,23,456.78"
    with pytest.raises(TypeError):
        format_paise_inr(100.5)  # type: ignore[arg-type]


def test_rupees_to_paise():
    assert rupees_to_paise("₹6,000") == 600000
    assert rupees_to_paise("2500.50") == 250050
    assert rupees_to_paise(3000) == 300000
    assert rupees_to_paise("abc") is None
    assert rupees_to_paise(None) is None
    assert rupees_to_paise("10.123") is None
    assert rupees_to_paise(True) is None


# ---------------------------------------------------------------------------
# Evidence Gate Agent
# ---------------------------------------------------------------------------

def test_evidence_gate_blocking_flags():
    res = create_draft(TEST_UID, {
        "amount_paise": None,
        "date": "",
        "counterparty": "",
        "entry_type": "CASH",
    })
    assert res["status"] == "DRAFT"
    assert res["committed"] is False
    flags = set(res["blocking_flags"])
    assert {"missing_amount", "missing_date", "missing_counterparty"}.issubset(flags)

    bad_amt = create_draft(TEST_UID, {
        "amount_paise": -500,
        "date": "2026-12-26",
        "counterparty": "Gupta Wholesalers",
        "entry_type": "BILL",
    })
    assert "invalid_amount" in bad_amt["blocking_flags"]
    assert bad_amt["can_confirm"] is False


def test_evidence_gate_requires_human_confirmation_and_idempotency():
    draft_res = create_draft(TEST_UID, {
        "amount_paise": 600000,
        "date": "2026-12-26",
        "counterparty": "Kisan Traders",
        "entry_type": "BILL",
        "idempotency_key": "idem-bill-001",
    })
    draft_id = draft_res["draft_id"]
    assert draft_res["committed"] is False
    assert draft_res["blocking_flags"] == []

    # Refuse commit without human confirmation
    blocked = confirm_draft(
        TEST_UID,
        draft_id=draft_id,
        confirmed_by_human=False,
        idempotency_key="idem-bill-001",
        commit_to_logbook=False,
    )
    assert blocked["status"] == "BLOCKED"
    assert blocked["committed"] is False
    assert "human_confirmation_required" in blocked["blocking_flags"]

    # Commit with human confirmation
    committed = confirm_draft(
        TEST_UID,
        draft_id=draft_id,
        confirmed_by_human=True,
        idempotency_key="idem-bill-001",
        commit_to_logbook=False,
    )
    assert committed["status"] == "CONFIRMED"
    assert committed["committed"] is True
    assert committed["replay"] is False
    assert committed["record"]["amount_paise"] == 600000

    # Replay with same idempotency_key -> no duplicate write
    replayed = confirm_draft(
        TEST_UID,
        draft_id=draft_id,
        confirmed_by_human=True,
        idempotency_key="idem-bill-001",
        commit_to_logbook=False,
    )
    assert replayed["status"] == "CONFIRMED"
    assert replayed["committed"] is False
    assert replayed["replay"] is True
    assert replayed["record"]["id"] == committed["record"]["id"]

    # Duplicate warning for another draft with same fingerprint
    dup = create_draft(TEST_UID, {
        "amount_paise": 600000,
        "date": "2026-12-26",
        "counterparty": "Kisan Traders",
        "entry_type": "BILL",
        "idempotency_key": "idem-bill-002",
    })
    assert dup["duplicate_warning"] is True
    assert dup["committed"] is False


# ---------------------------------------------------------------------------
# Reconciliation Agent
# ---------------------------------------------------------------------------

def test_reconciliation_exact_and_recount_and_no_invented_causes():
    # Missing count -> RECOUNT_REQUIRED
    missing = reconcile_cash(TEST_UID, None, 500000)
    assert missing["status"] == "RECOUNT_REQUIRED"
    assert missing["residual_paise"] is None

    # Unreliable count -> RECOUNT_REQUIRED
    unreliable = reconcile_cash(TEST_UID, 450000, 500000, reliability="unreliable")
    assert unreliable["status"] == "RECOUNT_REQUIRED"
    assert unreliable["residual_paise"] is None

    # Exact match
    matched = reconcile_cash(TEST_UID, 500000, 500000)
    assert matched["status"] == "MATCHED"
    assert matched["residual_paise"] == 0

    # Mismatch -> UNEXPLAINED_MISMATCH, zero speculative causes
    mismatch = reconcile_cash(TEST_UID, 420000, 500000)
    assert mismatch["status"] == "UNEXPLAINED_MISMATCH"
    assert mismatch["residual_paise"] == -80000
    msg_lower = mismatch["message"].lower()
    for forbidden in ("theft", "stolen", "maybe", "probably", "missing bill", "leakage"):
        assert forbidden not in msg_lower


# ---------------------------------------------------------------------------
# Blueprint 3-Case Acceptance Test: Bill ₹6,000, Possible ₹2,500 Already Paid
# ---------------------------------------------------------------------------

BLUEPRINT_UNCERTAINTY = [
    {
        "id": "supplier_advance",
        "label": "Supplier bill prior payment",
        "question": "Did you already pay ₹2,500 toward the ₹6,000 supplier bill?",
        "kind": "prior_payment",
        "bill_paise": 600000,
        "prior_payment_paise": 250000,
        "due_date": "2026-12-28",
    }
]


def test_blueprint_three_case_acceptance():
    # Case 1: Counted ₹3,000 (300000) -> WARN (-300000, -50000)
    c1 = assess_decision(TEST_UID, {
        "counted_cash_paise": 300000,
        "uncertainties": BLUEPRINT_UNCERTAINTY,
    })
    assert c1["verdict"] == "WARN"
    assert c1["question"] is None
    mins1 = sorted(p["min_balance_paise"] for p in c1["simulation"]["paths"])
    assert mins1 == [-300000, -50000]

    # Case 2: Counted ₹4,000 (400000) -> ASK (-200000, +50000)
    c2 = assess_decision(TEST_UID, {
        "counted_cash_paise": 400000,
        "uncertainties": BLUEPRINT_UNCERTAINTY,
    })
    assert c2["verdict"] == "ASK"
    assert c2["question"] is not None
    assert c2["question"]["uncertainty_id"] == "supplier_advance"
    mins2 = sorted(p["min_balance_paise"] for p in c2["simulation"]["paths"])
    assert mins2 == [-200000, 50000]

    # Clarify "yes" (already paid ₹2,500) -> INFORM (+50000)
    c2_yes = clarify_decision(TEST_UID, c2["decision_id"], "yes")
    assert c2_yes["verdict"] == "INFORM"
    assert c2_yes["question"] is None
    assert c2_yes["simulation"]["paths"][0]["min_balance_paise"] == 50000

    # Clarify "no" on fresh ASK -> WARN (-200000)
    c2b = assess_decision(TEST_UID, {
        "counted_cash_paise": 400000,
        "uncertainties": BLUEPRINT_UNCERTAINTY,
    })
    c2_no = clarify_decision(TEST_UID, c2b["decision_id"], "no")
    assert c2_no["verdict"] == "WARN"
    assert c2_no["simulation"]["paths"][0]["min_balance_paise"] == -200000

    # Case 3: Counted ₹7,000 (700000) -> INFORM (+100000, +350000, NO question!)
    c3 = assess_decision(TEST_UID, {
        "counted_cash_paise": 700000,
        "uncertainties": BLUEPRINT_UNCERTAINTY,
    })
    assert c3["verdict"] == "INFORM"
    assert c3["question"] is None
    mins3 = sorted(p["min_balance_paise"] for p in c3["simulation"]["paths"])
    assert mins3 == [100000, 350000]


def test_exact_zero_coverage_not_excess_reserve():
    res = assess_decision(TEST_UID, {
        "counted_cash_paise": 600000,
        "obligations": [{"id": "rent", "label": "Shop rent", "amount_paise": 600000, "due_date": "2026-12-28"}],
        "uncertainties": [],
    })
    assert res["verdict"] == "INFORM"
    assert res["simulation"]["paths"][0]["exact_coverage"] is True
    assert "exact coverage" in res["summary"].lower()


def test_unsure_answer_keeps_both_branches_open():
    dec = assess_decision(TEST_UID, {
        "counted_cash_paise": 400000,
        "uncertainties": BLUEPRINT_UNCERTAINTY,
    })
    assert dec["verdict"] == "ASK"

    clarified = clarify_decision(TEST_UID, dec["decision_id"], "unsure")
    assert clarified["branches_kept_open"] is True
    assert clarified["verdict"] == "ABSTAIN"
    assert len(clarified["simulation"]["paths"]) == 2


def test_exceeds_uncertainty_cap_forces_abstain():
    four_uncertainties = [
        {"id": f"u{i}", "label": f"U{i}", "kind": "expense", "amount_paise": 100000, "due_date": "2026-12-28"}
        for i in range(4)
    ]
    sim = simulate_scenarios(counted_cash_paise=500000, uncertainties=four_uncertainties)
    assert sim["exceeds_cap"] is True
    assert sim["paths"] == []

    dec = assess_decision(TEST_UID, {
        "counted_cash_paise": 500000,
        "uncertainties": four_uncertainties,
    })
    assert dec["verdict"] == "ABSTAIN"
    assert dec["reason"] == "uncertainty_cap_exceeded"


# ---------------------------------------------------------------------------
# Action Optimizer Agent (Blueprint ₹8k / ₹5k example)
# ---------------------------------------------------------------------------

def test_action_optimizer_ranks_by_least_worst_case_shortage():
    # Base cash ₹5,000 (500000), bill ₹8,000 (800000) -> baseline min_balance -300000 (-₹3,000)
    paths = [{"path_id": "path-1", "min_balance_paise": -300000}]
    actions = [
        {"id": "full_purchase", "label": "Full stock purchase", "delta_paise": -200000, "operational_penalty": 0},
        {"id": "essentials_only", "label": "Buy essentials only", "delta_paise": 200000, "operational_penalty": 1},
        {"id": "postpone", "label": "Postpone non-essential purchase", "delta_paise": 300000, "operational_penalty": 2},
        {"id": "partial_supplier", "label": "Ask supplier for partial payment", "delta_paise": 300000, "operational_penalty": 3},
    ]
    ranked = evaluate_actions("WARN", paths, actions)
    assert ranked["deferred"] is False
    assert 3 <= len(ranked["actions"]) <= 5
    # Both postpone and partial_supplier eliminate shortage (0), postpone has lower penalty (2 < 3)
    assert ranked["recommended_action"]["id"] == "postpone"
    assert ranked["recommended_action"]["worst_shortage_paise"] == 0
    assert ranked["actions"][-1]["id"] == "full_purchase"
    assert ranked["actions"][-1]["worst_shortage_paise"] == 500000

    # Never overrides ABSTAIN
    abstained = evaluate_actions("ABSTAIN", paths, actions)
    assert abstained["deferred"] is True
    assert abstained["actions"] == []
    assert abstained["recommended_action"] is None


# ---------------------------------------------------------------------------
# Policy Adaptation & Safety Gate Agent
# ---------------------------------------------------------------------------

def test_policy_ema_safety_gate_and_rollback():
    assert ema_update(1.0, 0.0, alpha=0.2) == 0.8
    w = update_ranking_weight(TEST_UID, "impact", 0.0, alpha=0.2)
    assert w["r_old"] == 1.0
    assert w["r_new"] == 0.8

    baseline = {
        "samples": 50,
        "false_assurances": 0,
        "coverage": 0.90,
        "resolution_rate": 0.80,
        "avg_questions": 1.2,
        "invariants_passed": True,
    }

    # Reject unsafe candidate (higher false_assurances) EVEN IF it asks fewer questions
    unsafe = {
        "samples": 50,
        "false_assurances": 1,
        "coverage": 0.90,
        "resolution_rate": 0.95,
        "avg_questions": 0.5,
        "invariants_passed": True,
    }
    rej = evaluate_candidate(TEST_UID, baseline, unsafe, min_samples=20)
    assert rej["accepted"] is False
    assert any("false_assurances_increased" in r for r in rej["rejection_reasons"])

    # Reject candidate below min_samples
    small = {**baseline, "samples": 10, "resolution_rate": 0.95}
    rej_small = evaluate_candidate(TEST_UID, baseline, small, min_samples=20)
    assert rej_small["accepted"] is False
    assert any("insufficient_samples" in r for r in rej_small["rejection_reasons"])

    # Accept valid safer+better candidate
    valid = {
        "samples": 40,
        "false_assurances": 0,
        "coverage": 0.95,
        "resolution_rate": 0.88,
        "avg_questions": 1.0,
        "invariants_passed": True,
    }
    acc = evaluate_candidate(TEST_UID, baseline, valid, min_samples=20, candidate_version="v2")
    assert acc["accepted"] is True
    assert acc["active_version"] == "v2"
    assert acc["previous_version"] == "v1"

    # Rollback restores v1 cleanly
    rb = rollback_policy(TEST_UID)
    assert rb["rolled_back"] is True
    assert rb["active_version"] == "v1"
    assert get_policy_state(TEST_UID)["active_version"] == "v1"


# ---------------------------------------------------------------------------
# Monitoring & Telemetry Agent
# ---------------------------------------------------------------------------

def test_monitoring_thresholds_and_excludes_external_ai():
    # External AI latency must NOT pollute internal p95
    record_event(TEST_UID, "llm_call", latency_ms=5000.0, is_external_ai=True)
    record_event(TEST_UID, "internal_op", latency_ms=20.0, is_external_ai=False)
    s0 = get_summary(TEST_UID)
    assert s0["external_ai_calls_excluded"] == 1
    assert s0["internal_p95_ms"] == 20.0
    assert s0["status"] == "OK"

    # errors > 0 triggers alert
    record_event(TEST_UID, "error")
    assert "ERRORS_DETECTED" in get_summary(TEST_UID)["alert_codes"]

    # fallbacks >= 3 triggers alert
    for _ in range(3):
        record_event(TEST_UID, "fallback")
    assert "HIGH_FALLBACK_COUNT" in get_summary(TEST_UID)["alert_codes"]

    # mismatches >= 5 triggers alert
    for _ in range(5):
        record_event(TEST_UID, "mismatch")
    assert "HIGH_MISMATCH_COUNT" in get_summary(TEST_UID)["alert_codes"]

    # internal_p95_ms > 500 triggers alert
    record_event(TEST_UID, "slow_internal", latency_ms=650.0, is_external_ai=False)
    assert "HIGH_INTERNAL_LATENCY_P95" in get_summary(TEST_UID)["alert_codes"]
