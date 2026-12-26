"""Supplier Quality & Blacklist Agent for TriVeda.

Tracks supplier complaint logs in owner-scoped JSON storage under
``backend/local_store/{safe_uid}/triveda_suppliers.json``.
Produces copyable WhatsApp draft text ONLY (``sent: False`` — never sends messages).
"""

from __future__ import annotations

import json
import re
import uuid
from datetime import date, timedelta
from pathlib import Path
from typing import Any

LOCAL_STORE_DIR = Path(__file__).resolve().parents[3] / "local_store"
COLLECTION = "suppliers"
VALID_SEVERITIES = {"MINOR", "MAJOR"}
_TIER_ORDER = {"BLACKLIST": 0, "WARN": 1, "TRUSTED": 2}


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


def _default_seed_complaints() -> list[dict[str, Any]]:
    return [
        {
            "id": "cmp-seed-1",
            "supplier": "Sri Lakshmi Poultry",
            "item": "Eggs",
            "issue": "cracked/bad eggs — Sri Lakshmi Poultry",
            "severity": "MAJOR",
            "date": date.today().isoformat(),
            "synthetic": True,
        }
    ]


def _load_or_seed(user_id: str) -> list[dict[str, Any]]:
    path = _store_path(user_id)
    if path.exists():
        data = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(data, list):
            return data
    seeded = _default_seed_complaints()
    _save(user_id, seeded)
    return seeded


def _save(user_id: str, complaints: list[dict[str, Any]]) -> None:
    path = _store_path(user_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(complaints, indent=2), encoding="utf-8")


def _build_whatsapp_draft(
    supplier: str,
    tier: str,
    complaints: list[dict[str, Any]],
) -> str | None:
    if tier == "TRUSTED" or not complaints:
        return None
    latest = complaints[-1]
    if tier == "WARN":
        return (
            f"Namaste {supplier}, we noticed a quality issue with our recent "
            f"{latest['item']} delivery ({latest['issue']}) on {latest['date']}. "
            f"Please ensure better quality checks on the next order. Thank you."
        )
    return (
        f"Namaste {supplier}, due to serious/repeated quality issues "
        f"(latest: {latest['item']} - {latest['issue']} on {latest['date']}), "
        f"we are pausing future orders until this is resolved. Please contact us "
        f"to arrange replacement/credit."
    )


def _evaluate_supplier(
    supplier_name: str,
    matching: list[dict[str, Any]],
) -> dict[str, Any]:
    minor_count = sum(1 for c in matching if str(c.get("severity", "")).upper() == "MINOR")
    major_count = sum(1 for c in matching if str(c.get("severity", "")).upper() == "MAJOR")
    total = len(matching)

    if total == 0:
        tier = "TRUSTED"
    elif major_count >= 1 or total >= 2:
        tier = "BLACKLIST"
    else:
        tier = "WARN"

    draft = _build_whatsapp_draft(supplier_name, tier, matching)
    synthetic = all(bool(c.get("synthetic", False)) for c in matching) if matching else False

    return {
        "supplier": supplier_name,
        "tier": tier,
        "complaint_count": total,
        "minor_count": minor_count,
        "major_count": major_count,
        "blocks_restock": tier == "BLACKLIST",
        "whatsapp_draft": draft,
        "sent": False,
        "synthetic": synthetic,
        "complaints": matching,
    }


def log_complaint(
    user_id: str,
    supplier: str,
    item: str,
    issue: str,
    severity: str = "MINOR",
    date_str: str | None = None,
) -> dict[str, Any]:
    """Log a supplier quality complaint (MINOR or MAJOR)."""
    clean_supplier = (supplier or "").strip()
    clean_item = (item or "").strip()
    clean_issue = (issue or "").strip()
    clean_severity = (severity or "MINOR").strip().upper()

    if not clean_supplier:
        raise ValueError("supplier must not be empty")
    if not clean_item:
        raise ValueError("item must not be empty")
    if not clean_issue:
        raise ValueError("issue must not be empty")
    if clean_severity not in VALID_SEVERITIES:
        raise ValueError(f"severity must be one of {sorted(VALID_SEVERITIES)}")

    parsed_date = _parse_date(date_str).isoformat()
    complaints = _load_or_seed(user_id)
    record = {
        "id": f"cmp-{uuid.uuid4().hex[:8]}",
        "supplier": clean_supplier,
        "item": clean_item,
        "issue": clean_issue,
        "severity": clean_severity,
        "date": parsed_date,
        "synthetic": False,
    }
    complaints.append(record)
    _save(user_id, complaints)
    return record


def get_supplier_status(user_id: str, supplier: str) -> dict[str, Any]:
    """Compute automated trust tier and optional WhatsApp draft for a supplier."""
    clean_supplier = (supplier or "").strip()
    if not clean_supplier:
        raise ValueError("supplier must not be empty")

    complaints = _load_or_seed(user_id)
    target = clean_supplier.lower()
    matching = [c for c in complaints if str(c.get("supplier", "")).strip().lower() == target]
    canonical_name = matching[0]["supplier"] if matching else clean_supplier
    return _evaluate_supplier(canonical_name, matching)


def list_suppliers(user_id: str) -> list[dict[str, Any]]:
    """List all suppliers with logged complaints and their automated tiers."""
    complaints = _load_or_seed(user_id)
    grouped: dict[str, tuple[str, list[dict[str, Any]]]] = {}
    for entry in complaints:
        name = str(entry.get("supplier", "")).strip()
        key = name.lower()
        if key not in grouped:
            grouped[key] = (name, [])
        grouped[key][1].append(entry)

    statuses = [_evaluate_supplier(name, entries) for name, entries in grouped.values()]
    statuses.sort(key=lambda s: (_TIER_ORDER.get(s["tier"], 9), s["supplier"].lower()))
    return statuses


def build_supplier_signals(
    user_id: str,
    reference_date: date | str | None = None,
) -> list[dict[str, Any]]:
    """Build TriVeda signals for WARN and BLACKLIST suppliers."""
    ref_date = _parse_date(reference_date)
    valid_until = (ref_date + timedelta(days=30)).isoformat()
    signals: list[dict[str, Any]] = []

    for status in list_suppliers(user_id):
        if status["tier"] == "TRUSTED":
            continue
        latest = status["complaints"][-1]
        if status["tier"] == "BLACKLIST":
            message = (
                f"BLACKLIST supplier: {status['supplier']} "
                f"({status['complaint_count']} complaint(s), {status['major_count']} major). "
                f"Future restock suggestions BLOCKED. Draft escalation ready (not sent)."
            )
        else:
            message = (
                f"WARN supplier: {status['supplier']} "
                f"has 1 minor complaint ({latest['item']}: {latest['issue']}). "
                f"Draft warning ready (not sent)."
            )

        signals.append(
            {
                "agent": "suppliers",
                "item": latest["item"],
                "supplier": status["supplier"],
                "tier": status["tier"],
                "blocks_restock": status["blocks_restock"],
                "whatsapp_draft": status["whatsapp_draft"],
                "sent": False,
                "message": message,
                "date": ref_date.isoformat(),
                "valid_until": valid_until,
                "source": "supplier_quality_log",
                "synthetic": status["synthetic"],
                "cost_paise": 0,
                "confidence": 0.95,
            }
        )

    return signals
