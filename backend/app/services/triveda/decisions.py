"""Cash-Safety Decision Agent for TriVeda.

Produces a deterministic 4-state verdict:
- ``WARN``: All consistent scenarios have a cash shortage (min_balance_paise < 0).
- ``INFORM``: All consistent scenarios cover obligations (min_balance_paise >= 0).
  No question is asked.
- ``ASK``: Mixed outcomes (some < 0, some >= 0). Asks AT MOST ONE highest-impact
  decision-changing question.
- ``ABSTAIN``: > 3 binary uncertainties (> 8 paths), missing/unreliable counted cash,
  or unresolved conflicting evidence.

Handles ``clarify_decision``:
- If the user answers ``"unsure"`` / ``"unknown"`` / ``"don't know"``, BOTH branches
  are preserved open (``branches_kept_open=True``) and the verdict remains conservative
  (never falsely assumes safe!).
"""

from __future__ import annotations

import time
import uuid
from typing import Any, Dict, List, Optional, Tuple

from app.services.triveda.monitoring import record_event
from app.services.triveda.money import ensure_int_paise, format_paise_inr
from app.services.triveda.scenarios import MAX_BINARY_UNCERTAINTIES, simulate_scenarios
from app.services.triveda.store import triveda_store

COLLECTION = "decisions"

UNSURE_TOKENS = {
    "unsure",
    "unknown",
    "dont know",
    "don't know",
    "do not know",
    "not sure",
    "maybe",
}

TRUE_TOKENS = {"yes", "y", "true", "paid", "already paid", "received", "confirmed", "done", "1"}
FALSE_TOKENS = {"no", "n", "false", "unpaid", "not paid", "not received", "pending", "0"}


def _rank_question(
    uncertainties: List[Dict[str, Any]],
    paths: List[Dict[str, Any]],
    fixed_assignments: Dict[str, bool],
) -> Optional[Dict[str, Any]]:
    """Select the single highest-impact decision-changing question."""
    candidates: List[Tuple[Tuple[int, int, str, int], Dict[str, Any]]] = []

    for u in uncertainties:
        uid = str(u.get("id") or "")
        if uid in fixed_assignments:
            continue

        false_paths = [p for p in paths if p["assignments"].get(uid) is False]
        true_paths = [p for p in paths if p["assignments"].get(uid) is True]
        if not false_paths or not true_paths:
            continue

        false_pure = int(all(p["has_shortage"] for p in false_paths) or all(not p["has_shortage"] for p in false_paths))
        true_pure = int(all(p["has_shortage"] for p in true_paths) or all(not p["has_shortage"] for p in true_paths))
        resolution_score = false_pure + true_pure

        # Flip check: does knowing this bit distinguish shortage vs safe outcomes?
        false_short = any(p["has_shortage"] for p in false_paths)
        false_safe = any(not p["has_shortage"] for p in false_paths)
        true_short = any(p["has_shortage"] for p in true_paths)
        true_safe = any(not p["has_shortage"] for p in true_paths)
        is_decision_changing = int(
            (false_short and not true_short)
            or (true_short and not false_short)
            or (false_safe and not true_safe)
            or (true_safe and not false_safe)
            or resolution_score > 0
        )

        # Impact magnitude: difference in worst-case minimum balance in integer paise
        worst_false = min(p["min_balance_paise"] for p in false_paths)
        worst_true = min(p["min_balance_paise"] for p in true_paths)
        impact_paise = abs(worst_true - worst_false)

        due_date = str(u.get("due_date") or u.get("date") or "9999-12-31")
        # Sort key: prioritize decision-changing, higher resolution, earlier date, bigger impact
        # For due_date we invert? Using lexicographic ascending inside a negated-free sort via min/max
        sort_key = (
            -is_decision_changing,
            -resolution_score,
            due_date,
            -impact_paise,
        )

        question_text = str(
            u.get("question")
            or f"Has '{u.get('label', uid)}' already been resolved?"
        )
        candidates.append((
            sort_key,
            {
                "uncertainty_id": uid,
                "label": str(u.get("label") or uid),
                "question": question_text,
                "due_date": due_date if due_date != "9999-12-31" else None,
                "impact_paise": impact_paise,
                "impact_display": format_paise_inr(impact_paise),
                "options": [
                    {"value": "yes", "label": "Yes / Already paid"},
                    {"value": "no", "label": "No / Not paid yet"},
                    {"value": "unsure", "label": "Unsure / Don't know"},
                ],
            },
        ))

    if not candidates:
        return None
    candidates.sort(key=lambda item: item[0])
    return candidates[0][1]


def _evaluate_verdict(
    counted_cash_paise: Optional[int],
    reliability: str,
    conflicting_evidence: bool,
    obligations: List[Dict[str, Any]],
    uncertainties: List[Dict[str, Any]],
    fixed_assignments: Dict[str, bool],
) -> Dict[str, Any]:
    rel = str(reliability or "verified").strip().lower()

    if counted_cash_paise is None or rel == "unreliable":
        return {
            "verdict": "ABSTAIN",
            "reason": "missing_or_unreliable_cash_count",
            "summary": "Cash count is missing or unreliable. Please recount cash before acting.",
            "question": None,
            "simulation": None,
            "branches_kept_open": False,
        }

    if conflicting_evidence:
        return {
            "verdict": "ABSTAIN",
            "reason": "conflicting_evidence",
            "summary": "Unresolved conflicting evidence exists. Verify the conflicting record before deciding.",
            "question": None,
            "simulation": None,
            "branches_kept_open": False,
        }

    ensure_int_paise(counted_cash_paise, "counted_cash_paise")
    sim = simulate_scenarios(
        counted_cash_paise=counted_cash_paise,
        obligations=obligations,
        uncertainties=uncertainties,
        fixed_assignments=fixed_assignments,
    )

    if sim["exceeds_cap"]:
        return {
            "verdict": "ABSTAIN",
            "reason": "uncertainty_cap_exceeded",
            "summary": (
                f"Too many unresolved uncertainties ({sim['uncertainty_count']} > {MAX_BINARY_UNCERTAINTIES}). "
                "Narrow down key facts before deciding."
            ),
            "question": None,
            "simulation": sim,
            "branches_kept_open": False,
        }

    if sim["all_shortage"]:
        worst = sim["worst_min_balance_paise"]
        best = sim["best_min_balance_paise"]
        return {
            "verdict": "WARN",
            "reason": "all_scenarios_shortage",
            "summary": (
                f"All feasible scenarios show a cash shortage "
                f"(range {format_paise_inr(worst)} to {format_paise_inr(best)})."
            ),
            "question": None,
            "simulation": sim,
            "branches_kept_open": False,
        }

    if sim["all_covered"]:
        worst = sim["worst_min_balance_paise"]
        if worst == 0:
            msg = "All feasible scenarios cover obligations with exact coverage (₹0.00 reserve)."
        else:
            msg = (
                f"All feasible scenarios cover obligations "
                f"(minimum balance {format_paise_inr(worst)})."
            )
        return {
            "verdict": "INFORM",
            "reason": "all_scenarios_covered",
            "summary": msg,
            "question": None,
            "simulation": sim,
            "branches_kept_open": False,
        }

    question = _rank_question(uncertainties, sim["paths"], fixed_assignments)
    return {
        "verdict": "ASK",
        "reason": "mixed_scenario_outcomes",
        "summary": "Cash safety depends on one unresolved fact. Answering this question resolves the verdict.",
        "question": question,
        "simulation": sim,
        "branches_kept_open": False,
    }


def assess_decision(user_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    """Run deterministic Cash-Safety assessment and persist decision state."""
    t0 = time.perf_counter()
    decision_id = str(payload.get("decision_id") or f"dec-{uuid.uuid4().hex[:12]}")
    counted_cash_paise = payload.get("counted_cash_paise")
    reliability = str(payload.get("reliability") or "verified")
    conflicting_evidence = bool(payload.get("conflicting_evidence", False))
    obligations = list(payload.get("obligations") or [])
    uncertainties = list(payload.get("uncertainties") or [])
    fixed_assignments = dict(payload.get("fixed_assignments") or {})

    result = _evaluate_verdict(
        counted_cash_paise=counted_cash_paise,
        reliability=reliability,
        conflicting_evidence=conflicting_evidence,
        obligations=obligations,
        uncertainties=uncertainties,
        fixed_assignments=fixed_assignments,
    )

    state: Dict[str, Any] = {
        "decision_id": decision_id,
        "user_id": user_id,
        "counted_cash_paise": counted_cash_paise,
        "reliability": reliability,
        "conflicting_evidence": conflicting_evidence,
        "obligations": obligations,
        "uncertainties": uncertainties,
        "fixed_assignments": fixed_assignments,
        "verdict": result["verdict"],
        "reason": result["reason"],
        "summary": result["summary"],
        "question": result["question"],
        "simulation": result["simulation"],
        "branches_kept_open": result["branches_kept_open"],
        "clarification_history": [],
        "updated_at_ms": int(time.time() * 1000),
    }

    triveda_store.upsert_record(user_id, COLLECTION, decision_id, state)
    record_event(user_id, "decision_assessed", latency_ms=(time.perf_counter() - t0) * 1000.0)
    return state


def clarify_decision(user_id: str, decision_id: str, answer: str) -> Dict[str, Any]:
    """Apply a user's answer to the active question and recompute verdict deterministically.

    Answering ``"unsure"`` / ``"unknown"`` / ``"don't know"`` preserves BOTH branches
    open and never falsely assumes safe.
    """
    t0 = time.perf_counter()
    state = triveda_store.get_record(user_id, COLLECTION, decision_id)
    if state is None:
        return {
            "status": "NOT_FOUND",
            "decision_id": decision_id,
            "verdict": "ABSTAIN",
            "reason": "decision_not_found",
            "branches_kept_open": False,
        }

    norm = str(answer or "").strip().lower()
    active_q = state.get("question")
    target_uid = active_q.get("uncertainty_id") if isinstance(active_q, dict) else None

    history = list(state.get("clarification_history") or [])

    if norm in UNSURE_TOKENS:
        # Preserve BOTH branches open — never falsely assume safe!
        history.append({
            "uncertainty_id": target_uid,
            "answer": answer,
            "interpretation": "unsure_both_branches_open",
            "at_ms": int(time.time() * 1000),
        })
        sim = state.get("simulation")
        state["verdict"] = "ABSTAIN"
        state["reason"] = "user_unsure_branches_kept_open"
        state["branches_kept_open"] = True
        state["summary"] = (
            "Because you are unsure, both possibilities remain open. "
            "No safe assumption is made; confirm the pending fact before spending."
        )
        state["clarification_history"] = history
        state["updated_at_ms"] = int(time.time() * 1000)
        # Keep question intact for follow-up confirmation
        state["simulation"] = sim
        triveda_store.upsert_record(user_id, COLLECTION, decision_id, state)
        record_event(user_id, "decision_clarified_unsure", latency_ms=(time.perf_counter() - t0) * 1000.0)
        return state

    if target_uid is None:
        return state

    fixed_assignments = dict(state.get("fixed_assignments") or {})
    if norm in TRUE_TOKENS:
        parsed_val = True
    elif norm in FALSE_TOKENS:
        parsed_val = False
    else:
        return {
            **state,
            "error": "unrecognized_answer",
            "branches_kept_open": True,
        }

    fixed_assignments[target_uid] = parsed_val
    history.append({
        "uncertainty_id": target_uid,
        "answer": answer,
        "interpretation": parsed_val,
        "at_ms": int(time.time() * 1000),
    })

    result = _evaluate_verdict(
        counted_cash_paise=state.get("counted_cash_paise"),
        reliability=state.get("reliability", "verified"),
        conflicting_evidence=bool(state.get("conflicting_evidence", False)),
        obligations=list(state.get("obligations") or []),
        uncertainties=list(state.get("uncertainties") or []),
        fixed_assignments=fixed_assignments,
    )

    state.update({
        "fixed_assignments": fixed_assignments,
        "verdict": result["verdict"],
        "reason": result["reason"],
        "summary": result["summary"],
        "question": result["question"],
        "simulation": result["simulation"],
        "branches_kept_open": False,
        "clarification_history": history,
        "updated_at_ms": int(time.time() * 1000),
    })
    triveda_store.upsert_record(user_id, COLLECTION, decision_id, state)
    record_event(user_id, "decision_clarified", latency_ms=(time.perf_counter() - t0) * 1000.0)
    return state
