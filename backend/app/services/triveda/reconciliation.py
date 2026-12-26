"""Reconciliation Agent for TriVeda.

Compares physically counted cash against expected ledger cash in exact integer paise.
Guarantees:
- Never guesses missing counts or unreliable counts -> RECOUNT_REQUIRED.
- Never invents causes for mismatches (no speculation about theft, missing bills, etc.).
- Stores count records independently from the ledger.
- Logs mismatch telemetry to monitoring.
"""

from __future__ import annotations

import time
import uuid
from decimal import Decimal
from typing import Any, Dict, Optional

from app.services.triveda.monitoring import record_event
from app.services.triveda.money import ensure_int_paise, format_paise_inr
from app.services.triveda.store import triveda_store

COLLECTION = "cash_counts"


def compute_expected_ledger_paise(user_id: str) -> int:
    """Compute net expected cash from the single existing logbook ledger in exact integer paise."""
    from app.services.logbook_service import logbook_service

    net_paise = 0
    for entry in logbook_service.get_entries(user_id):
        amount_paise = int((Decimal(str(entry.amount)) * 100).to_integral_value())
        if entry.type == "income":
            net_paise += amount_paise
        else:
            net_paise -= amount_paise
    return net_paise


def reconcile_cash(
    user_id: str,
    counted_cash_paise: Optional[int],
    expected_ledger_paise: int,
    reliability: str = "verified",
    verified_by: str = "owner",
) -> Dict[str, Any]:
    """Reconcile counted physical cash against expected ledger balance in integer paise."""
    t0 = time.perf_counter()
    ensure_int_paise(expected_ledger_paise, "expected_ledger_paise")
    rel = str(reliability or "verified").strip().lower()
    record_id = f"count-{uuid.uuid4().hex[:12]}"
    now_ms = int(time.time() * 1000)

    if counted_cash_paise is None or rel == "unreliable":
        record = {
            "id": record_id,
            "user_id": user_id,
            "counted_cash_paise": None if counted_cash_paise is None else int(counted_cash_paise),
            "expected_ledger_paise": expected_ledger_paise,
            "residual_paise": None,
            "status": "RECOUNT_REQUIRED",
            "reliability": rel,
            "verified_by": verified_by,
            "message": "Physical cash count is missing or marked unreliable. Please recount cash before making a decision.",
            "recorded_at_ms": now_ms,
        }
        triveda_store.upsert_record(user_id, COLLECTION, record_id, record)
        record_event(user_id, "recount_required", latency_ms=(time.perf_counter() - t0) * 1000.0)
        return record

    ensure_int_paise(counted_cash_paise, "counted_cash_paise")
    residual_paise = counted_cash_paise - expected_ledger_paise

    if residual_paise == 0:
        status = "MATCHED"
        message = (
            f"Counted cash ({format_paise_inr(counted_cash_paise)}) matches "
            f"expected ledger balance ({format_paise_inr(expected_ledger_paise)})."
        )
        event_type = "reconciliation_matched"
    else:
        status = "UNEXPLAINED_MISMATCH"
        message = (
            f"Counted cash ({format_paise_inr(counted_cash_paise)}) differs from "
            f"expected ledger balance ({format_paise_inr(expected_ledger_paise)}) "
            f"by {format_paise_inr(residual_paise)}. Difference is recorded as unexplained."
        )
        event_type = "mismatch"

    record: Dict[str, Any] = {
        "id": record_id,
        "user_id": user_id,
        "counted_cash_paise": counted_cash_paise,
        "counted_cash_display": format_paise_inr(counted_cash_paise),
        "expected_ledger_paise": expected_ledger_paise,
        "expected_ledger_display": format_paise_inr(expected_ledger_paise),
        "residual_paise": residual_paise,
        "residual_display": format_paise_inr(residual_paise),
        "status": status,
        "reliability": rel,
        "verified_by": verified_by,
        "message": message,
        "recorded_at_ms": now_ms,
    }

    triveda_store.upsert_record(user_id, COLLECTION, record_id, record)
    record_event(user_id, event_type, latency_ms=(time.perf_counter() - t0) * 1000.0)
    return record
