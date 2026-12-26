"""Action Optimizer Agent for TriVeda.

Evaluates 3 to 5 feasible actions against all active scenario branches in exact
integer paise. Ranks actions by:
1. Least worst-case shortage (``max(0, -min_balance_paise)``)
2. Lowest operational penalty
3. Highest worst-case minimum balance

Hard rules:
- Never invents imaginary funding sources.
- Never overrides an ``ABSTAIN`` verdict (returns empty/deferred recommendations).
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from app.services.triveda.money import ensure_int_paise, format_paise_inr


def evaluate_actions(
    verdict: str,
    scenario_paths: List[Dict[str, Any]],
    candidate_actions: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """Rank 3 to 5 feasible actions without overriding ABSTAIN."""
    norm_verdict = str(verdict or "").strip().upper()
    if norm_verdict == "ABSTAIN":
        return {
            "verdict": "ABSTAIN",
            "deferred": True,
            "reason": "cannot_override_abstain",
            "actions": [],
            "recommended_action": None,
        }

    if not scenario_paths:
        return {
            "verdict": norm_verdict,
            "deferred": True,
            "reason": "no_active_scenarios",
            "actions": [],
            "recommended_action": None,
        }

    actions_to_eval = list(candidate_actions or [])
    if not actions_to_eval:
        # Default safe, non-invented operational options (no imaginary loans/funds)
        actions_to_eval = [
            {"id": "postpone", "label": "Postpone discretionary purchase", "delta_paise": 0, "operational_penalty": 2},
            {"id": "partial_supplier", "label": "Request partial payment with supplier", "delta_paise": 0, "operational_penalty": 3},
            {"id": "collect_udhaar", "label": "Follow up on existing udhaar collection", "delta_paise": 0, "operational_penalty": 1},
        ]

    # Enforce 3..5 bounds for evaluation list if caller provides more than 5
    actions_to_eval = actions_to_eval[:5]

    evaluated: List[Dict[str, Any]] = []
    for action in actions_to_eval:
        aid = str(action.get("id") or "action")
        label = str(action.get("label") or aid)
        delta_paise = ensure_int_paise(action.get("delta_paise", 0), f"{aid}.delta_paise")
        penalty = int(action.get("operational_penalty", 0))
        notes = str(action.get("notes") or "")

        branch_outcomes: List[Dict[str, Any]] = []
        for path in scenario_paths:
            base_min = ensure_int_paise(path["min_balance_paise"], "path.min_balance_paise")
            adjusted_min = base_min + delta_paise
            shortage = -adjusted_min if adjusted_min < 0 else 0
            branch_outcomes.append({
                "path_id": path.get("path_id"),
                "min_balance_paise": adjusted_min,
                "min_balance_display": format_paise_inr(adjusted_min),
                "shortage_paise": shortage,
                "shortage_display": format_paise_inr(shortage),
            })

        worst_min_balance = min(b["min_balance_paise"] for b in branch_outcomes)
        worst_shortage = max(b["shortage_paise"] for b in branch_outcomes)

        evaluated.append({
            "id": aid,
            "label": label,
            "delta_paise": delta_paise,
            "delta_display": format_paise_inr(delta_paise),
            "operational_penalty": penalty,
            "worst_min_balance_paise": worst_min_balance,
            "worst_min_balance_display": format_paise_inr(worst_min_balance),
            "worst_shortage_paise": worst_shortage,
            "worst_shortage_display": format_paise_inr(worst_shortage),
            "covers_all_branches": worst_shortage == 0,
            "branch_outcomes": branch_outcomes,
            "notes": notes,
        })

    # Rank strictly by: least worst-case shortage, lowest operational penalty, highest worst-case balance
    evaluated.sort(
        key=lambda a: (
            a["worst_shortage_paise"],
            a["operational_penalty"],
            -a["worst_min_balance_paise"],
        )
    )

    for rank, item in enumerate(evaluated, start=1):
        item["rank"] = rank

    return {
        "verdict": norm_verdict,
        "deferred": False,
        "reason": "ranked_by_least_worst_case_shortage",
        "actions": evaluated,
        "recommended_action": evaluated[0] if evaluated else None,
    }
