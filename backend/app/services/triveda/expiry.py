"""Expiry Watch Agent (FEFO) for TriVeda.

Tracks item batches in owner-scoped JSON storage under
``backend/local_store/{safe_uid}/triveda_expiry.json`` and sorts them using
First-Expired, First-Out (FEFO) order.
"""

from __future__ import annotations

import json
import re
from datetime import date, timedelta
from pathlib import Path
from typing import Any

LOCAL_STORE_DIR = Path(__file__).resolve().parents[3] / "local_store"
COLLECTION = "expiry"


def _safe_uid(user_id: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]", "_", (user_id or "anonymous").strip())
    return cleaned.strip("_") or "anonymous"


def _store_path(user_id: str) -> Path:
    return LOCAL_STORE_DIR / _safe_uid(user_id) / f"triveda_{COLLECTION}.json"


def _parse_date(value: date | str | None) -> date:
    if value is None:
        return date.today()
    if isinstance(value, date):
        return value
    return date.fromisoformat(value)


def _classify_urgency(days_remaining: int) -> str:
    if days_remaining <= 3:
        return "CRITICAL"
    if days_remaining <= 14:
        return "SOON"
    return "SAFE"


def _default_seed_batches(ref_date: date) -> list[dict[str, Any]]:
    return [
        {
            "lot_id": "LOT-B204",
            "item": "Bread Loaves",
            "qty": 12,
            "expiry_date": (ref_date + timedelta(days=1)).isoformat(),
            "synthetic": True,
        },
        {
            "lot_id": "LOT-M101",
            "item": "Milk Packets (500ml)",
            "qty": 18,
            "expiry_date": (ref_date + timedelta(days=2)).isoformat(),
            "synthetic": True,
        },
        {
            "lot_id": "LOT-Y309",
            "item": "Curd Cups (200g)",
            "qty": 25,
            "expiry_date": (ref_date + timedelta(days=8)).isoformat(),
            "synthetic": True,
        },
        {
            "lot_id": "LOT-P412",
            "item": "Paneer Blocks (200g)",
            "qty": 10,
            "expiry_date": (ref_date + timedelta(days=12)).isoformat(),
            "synthetic": True,
        },
        {
            "lot_id": "LOT-C515",
            "item": "Biscuit Packs",
            "qty": 40,
            "expiry_date": (ref_date + timedelta(days=45)).isoformat(),
            "synthetic": True,
        },
    ]


def _load_or_seed(user_id: str, ref_date: date) -> list[dict[str, Any]]:
    path = _store_path(user_id)
    if path.exists():
        data = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(data, list):
            return data
    seeded = _default_seed_batches(ref_date)
    _save(user_id, seeded)
    return seeded


def _save(user_id: str, batches: list[dict[str, Any]]) -> None:
    path = _store_path(user_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(batches, indent=2), encoding="utf-8")


def _enrich_batch(raw: dict[str, Any], ref_date: date) -> dict[str, Any]:
    exp_date = date.fromisoformat(str(raw["expiry_date"]))
    days_remaining = (exp_date - ref_date).days
    urgency = _classify_urgency(days_remaining)
    return {
        "lot_id": str(raw["lot_id"]).strip(),
        "item": str(raw["item"]).strip(),
        "qty": float(raw.get("qty", 0)),
        "expiry_date": exp_date.isoformat(),
        "days_remaining": days_remaining,
        "urgency": urgency,
        "blocks_reorder": urgency == "CRITICAL",
        "synthetic": bool(raw.get("synthetic", False)),
    }


def list_batches_fefo(
    user_id: str,
    reference_date: date | str | None = None,
) -> list[dict[str, Any]]:
    """List batches sorted in First-Expired, First-Out (FEFO) order."""
    ref_date = _parse_date(reference_date)
    batches = _load_or_seed(user_id, ref_date)
    enriched = [_enrich_batch(entry, ref_date) for entry in batches]
    enriched.sort(key=lambda b: (b["expiry_date"], b["lot_id"]))
    return enriched


def add_batch(
    user_id: str,
    lot_id: str,
    item: str,
    qty: float | int,
    expiry_date: str,
    reference_date: date | str | None = None,
) -> dict[str, Any]:
    """Add or update a batch with YYYY-MM-DD expiry date."""
    clean_lot_id = (lot_id or "").strip()
    clean_item = (item or "").strip()
    if not clean_lot_id:
        raise ValueError("lot_id must not be empty")
    if not clean_item:
        raise ValueError("item must not be empty")
    numeric_qty = max(0.0, float(qty))
    parsed_expiry = date.fromisoformat(expiry_date).isoformat()
    ref_date = _parse_date(reference_date)

    batches = _load_or_seed(user_id, ref_date)
    record = {
        "lot_id": clean_lot_id,
        "item": clean_item,
        "qty": numeric_qty,
        "expiry_date": parsed_expiry,
        "synthetic": False,
    }

    replaced = False
    for idx, entry in enumerate(batches):
        if str(entry.get("lot_id", "")).strip().lower() == clean_lot_id.lower():
            batches[idx] = record
            replaced = True
            break
    if not replaced:
        batches.append(record)

    _save(user_id, batches)
    return _enrich_batch(record, ref_date)


def build_expiry_signals(
    user_id: str,
    reference_date: date | str | None = None,
) -> list[dict[str, Any]]:
    """Build TriVeda expiry signals for CRITICAL and SOON batches in FEFO order."""
    ref_date = _parse_date(reference_date)
    signals: list[dict[str, Any]] = []

    for batch in list_batches_fefo(user_id, ref_date):
        if batch["urgency"] == "SAFE":
            continue
        if batch["urgency"] == "CRITICAL":
            message = (
                f"CRITICAL expiry (FEFO): {batch['item']} lot {batch['lot_id']} "
                f"({batch['qty']:g} left) expires in {batch['days_remaining']} day(s) "
                f"on {batch['expiry_date']}. Bulk reorder BLOCKED until cleared."
            )
        else:
            message = (
                f"Expiring SOON (FEFO): {batch['item']} lot {batch['lot_id']} "
                f"({batch['qty']:g} left) expires in {batch['days_remaining']} day(s) "
                f"on {batch['expiry_date']}. Consider a clearance discount."
            )

        signals.append(
            {
                "agent": "expiry",
                "item": batch["item"],
                "lot_id": batch["lot_id"],
                "urgency": batch["urgency"],
                "blocks_reorder": batch["blocks_reorder"],
                "days_remaining": batch["days_remaining"],
                "message": message,
                "date": ref_date.isoformat(),
                "valid_until": batch["expiry_date"],
                "source": "expiry_fefo_watch",
                "synthetic": batch["synthetic"],
                "cost_paise": 0,
                "confidence": 0.98,
            }
        )

    return signals
