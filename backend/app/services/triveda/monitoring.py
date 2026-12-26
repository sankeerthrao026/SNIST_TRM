"""Monitoring & Telemetry Agent for TriVeda.

Tracks owner/system-scoped counters:
- errors
- fallbacks
- mismatches
- duplicate_suppressions
- internal_latencies_ms (strictly excludes external AI call latencies)

Alert thresholds:
- errors > 0
- fallbacks >= 3
- mismatches >= 5
- internal_p95_ms > 500
"""

from __future__ import annotations

import math
import time
from typing import Any, Dict, List, Optional

from app.services.triveda.store import triveda_store

COLLECTION = "monitoring"
DOC_ID = "telemetry_state"
MAX_LATENCY_SAMPLES = 500

THRESHOLD_ERRORS = 0
THRESHOLD_FALLBACKS = 3
THRESHOLD_MISMATCHES = 5
THRESHOLD_P95_MS = 500.0

EVENT_COUNTER_MAP = {
    "error": "errors",
    "fallback": "fallbacks",
    "mismatch": "mismatches",
    "duplicate_suppression": "duplicate_suppressions",
}


def _default_state() -> Dict[str, Any]:
    return {
        "errors": 0,
        "fallbacks": 0,
        "mismatches": 0,
        "duplicate_suppressions": 0,
        "internal_latencies_ms": [],
        "external_ai_calls_excluded": 0,
        "updated_at_ms": int(time.time() * 1000),
    }


def _percentile(values: List[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    n = len(ordered)
    if n == 1:
        return round(float(ordered[0]), 3)
    rank = (pct / 100.0) * (n - 1)
    low = math.floor(rank)
    high = math.ceil(rank)
    if low == high:
        return round(float(ordered[low]), 3)
    weight = rank - low
    return round(float(ordered[low] * (1.0 - weight) + ordered[high] * weight), 3)


def _load_state(user_id: str) -> Dict[str, Any]:
    existing = triveda_store.get_record(user_id, COLLECTION, DOC_ID)
    if not existing:
        return _default_state()
    state = _default_state()
    state.update(existing)
    if not isinstance(state.get("internal_latencies_ms"), list):
        state["internal_latencies_ms"] = []
    return state


def record_event(
    user_id: str,
    event_type: str,
    latency_ms: Optional[float] = None,
    is_external_ai: bool = False,
    metadata: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Record a telemetry event and optionally an internal latency sample."""
    state = _load_state(user_id)
    counter_key = EVENT_COUNTER_MAP.get(event_type)
    if counter_key:
        state[counter_key] = int(state.get(counter_key, 0)) + 1

    if latency_ms is not None:
        if is_external_ai:
            state["external_ai_calls_excluded"] = int(state.get("external_ai_calls_excluded", 0)) + 1
        else:
            lat = max(0.0, float(latency_ms))
            samples = list(state.get("internal_latencies_ms", []))
            samples.append(lat)
            if len(samples) > MAX_LATENCY_SAMPLES:
                samples = samples[-MAX_LATENCY_SAMPLES:]
            state["internal_latencies_ms"] = samples

    state["updated_at_ms"] = int(time.time() * 1000)
    triveda_store.upsert_record(user_id, COLLECTION, DOC_ID, state)
    return get_summary(user_id)


def get_summary(user_id: str) -> Dict[str, Any]:
    """Compute exact p50/p95 internal latencies and evaluate alert thresholds."""
    state = _load_state(user_id)
    latencies = [float(x) for x in state.get("internal_latencies_ms", [])]
    p50_ms = _percentile(latencies, 50.0)
    p95_ms = _percentile(latencies, 95.0)

    errors = int(state.get("errors", 0))
    fallbacks = int(state.get("fallbacks", 0))
    mismatches = int(state.get("mismatches", 0))
    duplicate_suppressions = int(state.get("duplicate_suppressions", 0))

    alerts: List[Dict[str, Any]] = []
    if errors > THRESHOLD_ERRORS:
        alerts.append({
            "code": "ERRORS_DETECTED",
            "metric": "errors",
            "value": errors,
            "threshold": THRESHOLD_ERRORS,
        })
    if fallbacks >= THRESHOLD_FALLBACKS:
        alerts.append({
            "code": "HIGH_FALLBACK_COUNT",
            "metric": "fallbacks",
            "value": fallbacks,
            "threshold": THRESHOLD_FALLBACKS,
        })
    if mismatches >= THRESHOLD_MISMATCHES:
        alerts.append({
            "code": "HIGH_MISMATCH_COUNT",
            "metric": "mismatches",
            "value": mismatches,
            "threshold": THRESHOLD_MISMATCHES,
        })
    if p95_ms > THRESHOLD_P95_MS:
        alerts.append({
            "code": "HIGH_INTERNAL_LATENCY_P95",
            "metric": "internal_p95_ms",
            "value": p95_ms,
            "threshold": THRESHOLD_P95_MS,
        })

    return {
        "errors": errors,
        "fallbacks": fallbacks,
        "mismatches": mismatches,
        "duplicate_suppressions": duplicate_suppressions,
        "internal_latency_count": len(latencies),
        "external_ai_calls_excluded": int(state.get("external_ai_calls_excluded", 0)),
        "p50_ms": p50_ms,
        "p95_ms": p95_ms,
        "internal_p95_ms": p95_ms,
        "alerts": alerts,
        "alert_codes": [a["code"] for a in alerts],
        "status": "ALERT" if alerts else "OK",
        "updated_at_ms": state.get("updated_at_ms"),
    }


def reset_monitoring(user_id: str) -> None:
    triveda_store.delete_record(user_id, COLLECTION, DOC_ID)
