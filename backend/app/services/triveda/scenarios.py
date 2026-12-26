"""Scenario Simulator for TriVeda.

Enumerates dated cash paths over binary uncertainties in exact integer paise.
Hard cap: max 3 binary uncertainties = max 8 paths. Exceeding the cap returns
``exceeds_cap=True`` so the Decision Agent forces ``ABSTAIN``.

Classic prior-payment rule:
    Given counted cash ``C``, bill ``B`` due, and possible prior payment ``P``
    (where ``0 <= P <= B``):
    - Not paid (False branch): remaining bill ``B`` -> ``C - B``
    - Already paid (True branch): remaining bill ``B - P`` -> ``C - (B - P)``
    Never deduct ``P`` from counted cash ``C`` a second time.
    Balance ``0`` means exact coverage, NOT excess reserve.
"""

from __future__ import annotations

import itertools
from typing import Any, Dict, List, Optional

from app.services.triveda.money import ensure_int_paise, format_paise_inr

MAX_BINARY_UNCERTAINTIES = 3
MAX_SCENARIO_PATHS = 2 ** MAX_BINARY_UNCERTAINTIES  # 8


def _uncertainty_event_for_branch(u: Dict[str, Any], value: bool) -> Dict[str, Any]:
    uid = str(u.get("id") or "u")
    label = str(u.get("label") or u.get("question") or uid)
    due_date = str(u.get("due_date") or u.get("date") or "9999-12-31")
    kind = str(u.get("kind") or "binary_delta").strip().lower()

    if kind == "prior_payment":
        bill_paise = ensure_int_paise(u["bill_paise"], f"{uid}.bill_paise")
        paid_paise = ensure_int_paise(u.get("prior_payment_paise", 0), f"{uid}.prior_payment_paise")
        if paid_paise < 0 or paid_paise > bill_paise:
            raise ValueError(f"{uid}.prior_payment_paise must satisfy 0 <= P <= B")
        if value:
            # Already paid: only remaining (B - P) leaves current counted cash C
            delta_paise = -(bill_paise - paid_paise)
            branch_label = f"{label}: already paid ({format_paise_inr(paid_paise)})"
        else:
            # Not paid: full bill B leaves current counted cash C
            delta_paise = -bill_paise
            branch_label = f"{label}: not paid yet"
    elif kind == "receivable":
        amount_paise = ensure_int_paise(u["amount_paise"], f"{uid}.amount_paise")
        delta_paise = amount_paise if value else 0
        branch_label = f"{label}: received" if value else f"{label}: delayed/not received"
    elif kind == "expense":
        amount_paise = ensure_int_paise(u["amount_paise"], f"{uid}.amount_paise")
        delta_paise = -amount_paise if value else 0
        branch_label = f"{label}: incurred" if value else f"{label}: avoided"
    else:
        false_delta = ensure_int_paise(u.get("false_delta_paise", 0), f"{uid}.false_delta_paise")
        true_delta = ensure_int_paise(u.get("true_delta_paise", 0), f"{uid}.true_delta_paise")
        delta_paise = true_delta if value else false_delta
        branch_label = f"{label}: {'yes' if value else 'no'}"

    return {
        "event_id": uid,
        "label": branch_label,
        "date": due_date,
        "delta_paise": delta_paise,
        "source": "uncertainty",
        "branch_value": value,
    }


def _fixed_obligation_event(ob: Dict[str, Any], index: int) -> Dict[str, Any]:
    ob_id = str(ob.get("id") or f"ob-{index}")
    label = str(ob.get("label") or ob_id)
    due_date = str(ob.get("due_date") or ob.get("date") or "9999-12-31")
    ob_type = str(ob.get("type") or "bill").strip().lower()
    amount_paise = ensure_int_paise(ob["amount_paise"], f"{ob_id}.amount_paise")
    delta_paise = amount_paise if ob_type in ("inflow", "income", "receipt") else -amount_paise
    return {
        "event_id": ob_id,
        "label": label,
        "date": due_date,
        "delta_paise": delta_paise,
        "source": "fixed",
        "branch_value": None,
    }


def simulate_scenarios(
    counted_cash_paise: int,
    obligations: Optional[List[Dict[str, Any]]] = None,
    uncertainties: Optional[List[Dict[str, Any]]] = None,
    fixed_assignments: Optional[Dict[str, bool]] = None,
) -> Dict[str, Any]:
    """Enumerate all consistent dated cash paths over binary uncertainties."""
    ensure_int_paise(counted_cash_paise, "counted_cash_paise")
    fixed_obs = list(obligations or [])
    all_uncertainties = list(uncertainties or [])
    pinned = dict(fixed_assignments or {})

    if len(all_uncertainties) > MAX_BINARY_UNCERTAINTIES:
        return {
            "exceeds_cap": True,
            "uncertainty_count": len(all_uncertainties),
            "max_uncertainties": MAX_BINARY_UNCERTAINTIES,
            "max_paths": MAX_SCENARIO_PATHS,
            "paths": [],
            "all_shortage": False,
            "all_covered": False,
            "mixed_outcomes": False,
        }

    # Build choice domains per uncertainty
    choices_per_u: List[List[bool]] = []
    for u in all_uncertainties:
        uid = str(u.get("id") or "")
        if uid in pinned:
            choices_per_u.append([bool(pinned[uid])])
        else:
            choices_per_u.append([False, True])

    base_events = [_fixed_obligation_event(ob, i) for i, ob in enumerate(fixed_obs)]
    paths: List[Dict[str, Any]] = []

    combos = list(itertools.product(*choices_per_u)) if all_uncertainties else [()]
    for idx, combo in enumerate(combos):
        assignments: Dict[str, bool] = {}
        events = list(base_events)
        for u, val in zip(all_uncertainties, combo):
            uid = str(u.get("id") or f"u-{len(assignments)}")
            assignments[uid] = bool(val)
            events.append(_uncertainty_event_for_branch(u, bool(val)))

        # Sort chronologically by date string (ISO YYYY-MM-DD sorts cleanly)
        events.sort(key=lambda e: (e["date"], e["source"], e["event_id"]))

        running_balance = counted_cash_paise
        min_balance = counted_cash_paise
        earliest_shortage_date: Optional[str] = None
        timeline: List[Dict[str, Any]] = []

        for ev in events:
            running_balance += ev["delta_paise"]
            if running_balance < min_balance:
                min_balance = running_balance
            if running_balance < 0 and earliest_shortage_date is None:
                earliest_shortage_date = ev["date"]
            timeline.append({
                "date": ev["date"],
                "event_id": ev["event_id"],
                "label": ev["label"],
                "delta_paise": ev["delta_paise"],
                "balance_after_paise": running_balance,
                "balance_after_display": format_paise_inr(running_balance),
            })

        paths.append({
            "path_id": f"path-{idx + 1}",
            "assignments": assignments,
            "events": timeline,
            "min_balance_paise": min_balance,
            "min_balance_display": format_paise_inr(min_balance),
            "end_balance_paise": running_balance,
            "end_balance_display": format_paise_inr(running_balance),
            "earliest_shortage_date": earliest_shortage_date,
            "has_shortage": min_balance < 0,
            "exact_coverage": min_balance == 0,
            "shortage_paise": -min_balance if min_balance < 0 else 0,
        })

    all_shortage = bool(paths) and all(p["has_shortage"] for p in paths)
    all_covered = bool(paths) and all(not p["has_shortage"] for p in paths)
    mixed_outcomes = bool(paths) and (not all_shortage) and (not all_covered)

    return {
        "exceeds_cap": False,
        "uncertainty_count": len(all_uncertainties),
        "max_uncertainties": MAX_BINARY_UNCERTAINTIES,
        "max_paths": MAX_SCENARIO_PATHS,
        "path_count": len(paths),
        "paths": paths,
        "all_shortage": all_shortage,
        "all_covered": all_covered,
        "mixed_outcomes": mixed_outcomes,
        "worst_min_balance_paise": min(p["min_balance_paise"] for p in paths) if paths else counted_cash_paise,
        "best_min_balance_paise": max(p["min_balance_paise"] for p in paths) if paths else counted_cash_paise,
    }
