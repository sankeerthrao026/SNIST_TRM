"""Evidence Gate Agent for TriVeda.

Validates incoming transaction drafts, flags missing/invalid fields and duplicates,
enforces idempotency, and strictly refuses to commit without explicit human confirmation.
Never auto-commits.
"""

from __future__ import annotations

import logging
import time
import uuid
from typing import Any, Dict, List, Optional

from app.services.triveda.monitoring import record_event
from app.services.triveda.money import format_paise_inr
from app.services.triveda.store import triveda_store

logger = logging.getLogger(__name__)

DRAFT_COLLECTION = "evidence_drafts"
CONFIRMED_COLLECTION = "evidence_confirmed"
VALID_ENTRY_TYPES = {"CASH", "UPI", "CREDIT", "BILL"}


def _normalize_text(val: Any) -> str:
    return str(val or "").strip()


def _validate_draft_fields(data: Dict[str, Any]) -> List[str]:
    flags: List[str] = []

    raw_amount = data.get("amount_paise")
    if raw_amount is None:
        flags.append("missing_amount")
    elif isinstance(raw_amount, bool) or not isinstance(raw_amount, int) or raw_amount <= 0:
        flags.append("invalid_amount")

    date_str = _normalize_text(data.get("date"))
    if not date_str:
        flags.append("missing_date")

    counterparty = _normalize_text(data.get("counterparty"))
    if not counterparty:
        flags.append("missing_counterparty")

    entry_type = _normalize_text(data.get("entry_type")).upper()
    if entry_type and entry_type not in VALID_ENTRY_TYPES:
        flags.append("invalid_entry_type")
    elif not entry_type:
        flags.append("invalid_entry_type")

    return flags


def _fingerprint(data: Dict[str, Any]) -> tuple:
    return (
        data.get("amount_paise"),
        _normalize_text(data.get("date")).lower(),
        _normalize_text(data.get("counterparty")).lower(),
        _normalize_text(data.get("entry_type")).upper(),
    )


def _find_confirmed_by_idempotency_key(user_id: str, idempotency_key: str) -> Optional[Dict[str, Any]]:
    if not idempotency_key:
        return None
    for rec in triveda_store.list_records(user_id, CONFIRMED_COLLECTION):
        if rec.get("idempotency_key") == idempotency_key:
            return rec
    return None


def _find_duplicates(user_id: str, candidate: Dict[str, Any], exclude_draft_id: Optional[str] = None) -> List[str]:
    if candidate.get("amount_paise") is None:
        return []
    fp = _fingerprint(candidate)
    if not fp[1] or not fp[2] or not fp[3]:
        return []

    matches: List[str] = []
    for rec in triveda_store.list_records(user_id, CONFIRMED_COLLECTION):
        if _fingerprint(rec) == fp:
            matches.append(rec.get("draft_id") or rec.get("id", "confirmed"))
    for rec in triveda_store.list_records(user_id, DRAFT_COLLECTION):
        if exclude_draft_id and rec.get("draft_id") == exclude_draft_id:
            continue
        if rec.get("status") == "DRAFT" and _fingerprint(rec) == fp:
            matches.append(rec.get("draft_id", "draft"))
    return matches


def create_draft(user_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    """Create a validated transaction draft. Never auto-commits."""
    t0 = time.perf_counter()
    idem_key = _normalize_text(payload.get("idempotency_key")) or f"idem-{uuid.uuid4().hex[:16]}"

    existing_confirmed = _find_confirmed_by_idempotency_key(user_id, idem_key)
    if existing_confirmed is not None:
        record_event(
            user_id,
            "duplicate_suppression",
            latency_ms=(time.perf_counter() - t0) * 1000.0,
        )
        return {
            "draft_id": existing_confirmed.get("draft_id"),
            "status": "CONFIRMED",
            "committed": False,
            "replay": True,
            "duplicate_warning": True,
            "blocking_flags": [],
            "record": existing_confirmed,
        }

    entry_type_raw = _normalize_text(payload.get("entry_type")).upper()
    draft_id = _normalize_text(payload.get("draft_id")) or f"draft-{uuid.uuid4().hex[:12]}"
    raw_amount = payload.get("amount_paise")

    draft: Dict[str, Any] = {
        "draft_id": draft_id,
        "user_id": user_id,
        "amount_paise": raw_amount,
        "amount_display": (
            format_paise_inr(raw_amount)
            if isinstance(raw_amount, int) and not isinstance(raw_amount, bool)
            else None
        ),
        "date": _normalize_text(payload.get("date")),
        "counterparty": _normalize_text(payload.get("counterparty")),
        "entry_type": entry_type_raw,
        "direction": _normalize_text(payload.get("direction") or "outflow").lower(),
        "note": _normalize_text(payload.get("note")),
        "source": _normalize_text(payload.get("source") or "manual"),
        "idempotency_key": idem_key,
        "status": "DRAFT",
        "confirmed_by_human": False,
        "created_at_ms": int(time.time() * 1000),
    }

    blocking_flags = _validate_draft_fields(draft)
    duplicate_matches = _find_duplicates(user_id, draft, exclude_draft_id=draft_id)
    duplicate_warning = len(duplicate_matches) > 0

    draft["blocking_flags"] = blocking_flags
    draft["can_confirm"] = len(blocking_flags) == 0
    draft["duplicate_warning"] = duplicate_warning
    draft["duplicate_match_ids"] = duplicate_matches

    triveda_store.upsert_record(user_id, DRAFT_COLLECTION, draft_id, draft)
    record_event(user_id, "draft_created", latency_ms=(time.perf_counter() - t0) * 1000.0)

    return {
        "draft_id": draft_id,
        "status": "DRAFT",
        "committed": False,
        "replay": False,
        "duplicate_warning": duplicate_warning,
        "duplicate_match_ids": duplicate_matches,
        "blocking_flags": blocking_flags,
        "can_confirm": len(blocking_flags) == 0,
        "draft": draft,
    }


def _record_in_existing_logbook(user_id: str, record: Dict[str, Any]) -> str:
    """Attach a confirmed TriVeda record to the existing single ledger (logbook_service).

    Uses the full idempotency key tag to prevent duplicate writes even across retries.
    Raises on persistence failure so confirm_draft never silently drops a ledger write.
    """
    from app.models.schemas import LogbookCreate
    from app.services.logbook_service import logbook_service

    idem_key = _normalize_text(record.get("idempotency_key"))
    idem_tag = f"idem:{idem_key}" if idem_key else ""
    if idem_tag:
        for existing in logbook_service.get_entries(user_id):
            if idem_tag in (existing.tags or []):
                return existing.id

    amount_paise = record["amount_paise"]
    # Convert exact integer paise only at the boundary of the legacy logbook schema.
    rupees_exact = amount_paise / 100
    direction = _normalize_text(record.get("direction") or "outflow").lower()
    entry_type = _normalize_text(record.get("entry_type")).upper()
    tx_type = "income" if direction == "inflow" else "expense"

    tags = ["triveda_confirmed", f"entry_type:{entry_type.lower()}"]
    if idem_tag:
        tags.append(idem_tag)

    entry = logbook_service.add_entry(
        user_id,
        LogbookCreate(
            date=record["date"],
            amount=rupees_exact,
            type=tx_type,
            category=entry_type,
            note=record.get("note") or f"{record['counterparty']} ({entry_type})",
            tags=tags,
        ),
    )
    return entry.id


def confirm_draft(
    user_id: str,
    draft_id: str,
    confirmed_by_human: bool,
    idempotency_key: str,
    corrections: Optional[Dict[str, Any]] = None,
    commit_to_logbook: bool = True,
) -> Dict[str, Any]:
    """Commit a draft ONLY if human-confirmed AND zero blocking flags exist.

    Replaying an already-confirmed ``idempotency_key`` returns ``replay=True``
    with the existing confirmed record and performs no duplicate write.
    """
    t0 = time.perf_counter()
    idem_key = _normalize_text(idempotency_key)

    # 1. Idempotency replay check comes first
    if idem_key:
        existing_confirmed = _find_confirmed_by_idempotency_key(user_id, idem_key)
        if existing_confirmed is not None:
            record_event(
                user_id,
                "duplicate_suppression",
                latency_ms=(time.perf_counter() - t0) * 1000.0,
            )
            return {
                "status": "CONFIRMED",
                "committed": False,
                "replay": True,
                "blocking_flags": [],
                "record": existing_confirmed,
            }

    draft = triveda_store.get_record(user_id, DRAFT_COLLECTION, draft_id)
    if draft is None:
        return {
            "status": "REJECTED",
            "committed": False,
            "replay": False,
            "reason": "draft_not_found",
            "blocking_flags": ["draft_not_found"],
        }

    # Check if this specific draft was already confirmed
    if draft.get("status") == "CONFIRMED":
        existing = triveda_store.get_record(user_id, CONFIRMED_COLLECTION, draft_id)
        if existing is not None:
            record_event(
                user_id,
                "duplicate_suppression",
                latency_ms=(time.perf_counter() - t0) * 1000.0,
            )
            return {
                "status": "CONFIRMED",
                "committed": False,
                "replay": True,
                "blocking_flags": [],
                "record": existing,
            }

    # 2. Apply any human corrections before re-validating
    candidate = dict(draft)
    if corrections:
        for key in ("amount_paise", "date", "counterparty", "entry_type", "direction", "note"):
            if key in corrections and corrections[key] is not None:
                val = corrections[key]
                if key == "entry_type":
                    val = _normalize_text(val).upper()
                elif key == "direction":
                    val = _normalize_text(val).lower()
                elif key in ("date", "counterparty", "note"):
                    val = _normalize_text(val)
                candidate[key] = val

    blocking_flags = _validate_draft_fields(candidate)

    # 3. Refuse commit unless explicitly confirmed by human AND zero blocking flags
    if not confirmed_by_human:
        return {
            "status": "BLOCKED",
            "committed": False,
            "replay": False,
            "reason": "human_confirmation_required",
            "blocking_flags": blocking_flags + ["human_confirmation_required"],
            "draft": candidate,
        }

    if blocking_flags:
        candidate["blocking_flags"] = blocking_flags
        candidate["can_confirm"] = False
        triveda_store.upsert_record(user_id, DRAFT_COLLECTION, draft_id, candidate)
        return {
            "status": "BLOCKED",
            "committed": False,
            "replay": False,
            "reason": "blocking_flags_present",
            "blocking_flags": blocking_flags,
            "draft": candidate,
        }

    final_idem_key = idem_key or candidate.get("idempotency_key") or f"idem-{uuid.uuid4().hex[:16]}"
    now_ms = int(time.time() * 1000)

    confirmed_record: Dict[str, Any] = {
        "id": draft_id,
        "draft_id": draft_id,
        "user_id": user_id,
        "amount_paise": candidate["amount_paise"],
        "amount_display": format_paise_inr(candidate["amount_paise"]),
        "date": candidate["date"],
        "counterparty": candidate["counterparty"],
        "entry_type": candidate["entry_type"],
        "direction": candidate.get("direction", "outflow"),
        "note": candidate.get("note", ""),
        "source": candidate.get("source", "manual"),
        "idempotency_key": final_idem_key,
        "status": "CONFIRMED",
        "confirmed_by_human": True,
        "confirmed_at_ms": now_ms,
        "blocking_flags": [],
        "ledger_entry_id": None,
    }

    if commit_to_logbook:
        try:
            confirmed_record["ledger_entry_id"] = _record_in_existing_logbook(user_id, confirmed_record)
        except Exception:
            logger.exception("Failed to write confirmed TriVeda entry %s to logbook", draft_id)
            record_event(user_id, "error", latency_ms=(time.perf_counter() - t0) * 1000.0)
            return {
                "status": "ERROR",
                "committed": False,
                "replay": False,
                "reason": "ledger_write_failed",
                "blocking_flags": ["ledger_write_failed"],
                "draft": candidate,
            }

    triveda_store.upsert_record(user_id, CONFIRMED_COLLECTION, draft_id, confirmed_record)

    candidate["status"] = "CONFIRMED"
    candidate["confirmed_by_human"] = True
    candidate["confirmed_at_ms"] = now_ms
    candidate["idempotency_key"] = final_idem_key
    candidate["blocking_flags"] = []
    candidate["can_confirm"] = False
    candidate["amount_display"] = confirmed_record["amount_display"]
    triveda_store.upsert_record(user_id, DRAFT_COLLECTION, draft_id, candidate)

    record_event(user_id, "evidence_confirmed", latency_ms=(time.perf_counter() - t0) * 1000.0)

    return {
        "status": "CONFIRMED",
        "committed": True,
        "replay": False,
        "blocking_flags": [],
        "record": confirmed_record,
    }
