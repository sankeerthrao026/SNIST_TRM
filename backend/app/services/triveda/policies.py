"""Policy Adaptation & Safety Gate Agent for TriVeda.

Implements:
- EMA ranking weight update: ``r_new = (1 - alpha) * r_old + alpha * outcome`` (``alpha = 0.2``).
  NOTE: Ranking weights are NOT money; money math stays strictly integer paise.
- Versioned policy pointer (``active_version``, ``previous_version``, ``history``).
- Safety-first candidate gate:
  REJECTS any candidate that increases ``false_assurances``, decreases ``coverage``,
  fails invariants, or has ``samples < min_samples`` — even if it asks fewer questions.
- Atomic promotion and clean rollback to ``previous_version``.
"""

from __future__ import annotations

import time
import uuid
from typing import Any, Dict, List, Optional

from app.services.triveda.store import triveda_store

COLLECTION = "policies"
DOC_ID = "policy_state"
DEFAULT_ALPHA = 0.2


def ema_update(r_old: float, outcome: float, alpha: float = DEFAULT_ALPHA) -> float:
    """Compute exact EMA update ``(1 - alpha) * r_old + alpha * outcome``."""
    return round((1.0 - alpha) * float(r_old) + alpha * float(outcome), 6)


def _default_state() -> Dict[str, Any]:
    initial_version = {
        "version": "v1",
        "ranking_weights": {"impact": 1.0, "urgency": 1.0, "resolution": 1.0},
        "metrics": {
            "samples": 0,
            "false_assurances": 0,
            "coverage": 1.0,
            "resolution_rate": 0.0,
            "avg_questions": 1.0,
            "invariants_passed": True,
        },
        "created_at_ms": int(time.time() * 1000),
    }
    return {
        "active_version": "v1",
        "previous_version": None,
        "versions": {"v1": initial_version},
        "history": [
            {
                "event": "initialized",
                "version": "v1",
                "at_ms": initial_version["created_at_ms"],
            }
        ],
    }


def get_policy_state(user_id: str) -> Dict[str, Any]:
    existing = triveda_store.get_record(user_id, COLLECTION, DOC_ID)
    if not existing:
        state = _default_state()
        triveda_store.upsert_record(user_id, COLLECTION, DOC_ID, state)
        return state
    return existing


def update_ranking_weight(
    user_id: str,
    weight_key: str,
    outcome: float,
    alpha: float = DEFAULT_ALPHA,
) -> Dict[str, Any]:
    """Update a ranking weight using EMA (alpha=0.2)."""
    state = get_policy_state(user_id)
    active_ver = state["active_version"]
    ver_obj = dict(state["versions"][active_ver])
    weights = dict(ver_obj.get("ranking_weights") or {})
    r_old = float(weights.get(weight_key, 0.0))
    r_new = ema_update(r_old, outcome, alpha=alpha)
    weights[weight_key] = r_new
    ver_obj["ranking_weights"] = weights
    state["versions"][active_ver] = ver_obj
    state.setdefault("history", []).append({
        "event": "ema_update",
        "version": active_ver,
        "weight_key": weight_key,
        "r_old": r_old,
        "outcome": float(outcome),
        "r_new": r_new,
        "alpha": alpha,
        "at_ms": int(time.time() * 1000),
    })
    triveda_store.upsert_record(user_id, COLLECTION, DOC_ID, state)
    return {"weight_key": weight_key, "r_old": r_old, "r_new": r_new, "alpha": alpha}


def evaluate_candidate(
    user_id: str,
    baseline_metrics: Dict[str, Any],
    candidate_metrics: Dict[str, Any],
    min_samples: int = 20,
    candidate_version: Optional[str] = None,
    candidate_weights: Optional[Dict[str, float]] = None,
) -> Dict[str, Any]:
    """Evaluate a candidate policy against safety gates.

    Safety beats brevity:
    - Reject if ``samples < min_samples``.
    - Reject if ``invariants_passed`` is False.
    - Reject if ``false_assurances`` increases.
    - Reject if ``coverage`` decreases.
    - Promote atomically only if all safety gates pass AND resolution improves
      (or questions decrease without hurting resolution).
    """
    state = get_policy_state(user_id)
    now_ms = int(time.time() * 1000)
    rejection_reasons: List[str] = []

    cand_samples = int(candidate_metrics.get("samples", 0))
    if cand_samples < min_samples:
        rejection_reasons.append(f"insufficient_samples:{cand_samples}<{min_samples}")

    if not candidate_metrics.get("invariants_passed", True):
        rejection_reasons.append("invariants_failed")

    base_fa = int(baseline_metrics.get("false_assurances", 0))
    cand_fa = int(candidate_metrics.get("false_assurances", 0))
    if cand_fa > base_fa:
        rejection_reasons.append(f"false_assurances_increased:{cand_fa}>{base_fa}")

    base_cov = float(baseline_metrics.get("coverage", 0.0))
    cand_cov = float(candidate_metrics.get("coverage", 0.0))
    if cand_cov < base_cov:
        rejection_reasons.append(f"coverage_decreased:{cand_cov}<{base_cov}")

    base_res = float(baseline_metrics.get("resolution_rate", 0.0))
    cand_res = float(candidate_metrics.get("resolution_rate", 0.0))
    base_q = float(baseline_metrics.get("avg_questions", 0.0))
    cand_q = float(candidate_metrics.get("avg_questions", 0.0))

    improves = (cand_res > base_res) or (cand_res >= base_res and cand_q < base_q)
    if not rejection_reasons and not improves:
        rejection_reasons.append("no_improvement_over_baseline")

    if rejection_reasons:
        state.setdefault("history", []).append({
            "event": "candidate_rejected",
            "active_version": state["active_version"],
            "rejection_reasons": rejection_reasons,
            "candidate_metrics": candidate_metrics,
            "at_ms": now_ms,
        })
        triveda_store.upsert_record(user_id, COLLECTION, DOC_ID, state)
        return {
            "accepted": False,
            "promoted": False,
            "active_version": state["active_version"],
            "previous_version": state.get("previous_version"),
            "rejection_reasons": rejection_reasons,
        }

    # Atomic promotion
    prev_version = state["active_version"]
    new_ver = candidate_version or f"v{len(state.get('versions', {})) + 1}-{uuid.uuid4().hex[:4]}"
    prev_weights = dict(state["versions"][prev_version].get("ranking_weights") or {})
    state["versions"][new_ver] = {
        "version": new_ver,
        "ranking_weights": dict(candidate_weights) if candidate_weights is not None else prev_weights,
        "metrics": dict(candidate_metrics),
        "created_at_ms": now_ms,
    }
    state["previous_version"] = prev_version
    state["active_version"] = new_ver
    state.setdefault("history", []).append({
        "event": "candidate_promoted",
        "from_version": prev_version,
        "to_version": new_ver,
        "candidate_metrics": candidate_metrics,
        "at_ms": now_ms,
    })
    triveda_store.upsert_record(user_id, COLLECTION, DOC_ID, state)
    return {
        "accepted": True,
        "promoted": True,
        "active_version": new_ver,
        "previous_version": prev_version,
        "rejection_reasons": [],
    }


def rollback_policy(user_id: str) -> Dict[str, Any]:
    """Restore ``previous_version`` cleanly."""
    state = get_policy_state(user_id)
    prev_ver = state.get("previous_version")
    if not prev_ver or prev_ver not in state.get("versions", {}):
        return {
            "rolled_back": False,
            "reason": "no_previous_version",
            "active_version": state["active_version"],
            "previous_version": prev_ver,
        }

    current_ver = state["active_version"]
    state["active_version"] = prev_ver
    state["previous_version"] = None
    state.setdefault("history", []).append({
        "event": "rollback",
        "from_version": current_ver,
        "to_version": prev_ver,
        "at_ms": int(time.time() * 1000),
    })
    triveda_store.upsert_record(user_id, COLLECTION, DOC_ID, state)
    return {
        "rolled_back": True,
        "from_version": current_ver,
        "active_version": prev_ver,
        "previous_version": None,
    }
