"""Godown Stock Agent for TriVeda.

Tracks physical back-room inventory in owner-scoped JSON storage under
``backend/local_store/{safe_uid}/triveda_godown.json``.
"""

from __future__ import annotations

import json
import re
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

LOCAL_STORE_DIR = Path(__file__).resolve().parents[3] / "local_store"
COLLECTION = "godown"

DEFAULT_SEED_ITEMS: list[dict[str, Any]] = [
    {
        "item": "Sugar",
        "qty": 12.0,
        "min_qty": 20.0,
        "unit": "kg",
        "synthetic": True,
    },
    {
        "item": "Rice",
        "qty": 45.0,
        "min_qty": 25.0,
        "unit": "kg",
        "synthetic": True,
    },
    {
        "item": "Cooking Oil",
        "qty": 6.0,
        "min_qty": 10.0,
        "unit": "L",
        "synthetic": True,
    },
    {
        "item": "Wheat Flour (Atta)",
        "qty": 30.0,
        "min_qty": 15.0,
        "unit": "kg",
        "synthetic": True,
    },
    {
        "item": "Toor Dal",
        "qty": 8.0,
        "min_qty": 10.0,
        "unit": "kg",
        "synthetic": True,
    },
    {
        "item": "Tea Packets",
        "qty": 24.0,
        "min_qty": 10.0,
        "unit": "packets",
        "synthetic": True,
    },
]


def _safe_uid(user_id: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]", "_", (user_id or "anonymous").strip())
    return cleaned.strip("_") or "anonymous"


def _store_path(user_id: str) -> Path:
    return LOCAL_STORE_DIR / _safe_uid(user_id) / f"triveda_{COLLECTION}.json"


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _parse_ref_date(reference_date: date | str | None) -> date:
    if reference_date is None:
        return date.today()
    if isinstance(reference_date, date):
        return reference_date
    return date.fromisoformat(reference_date)


def _compute_status(qty: float, min_qty: float) -> str:
    return "LOW_STOCK" if qty < min_qty else "OK"


def _normalize_item(raw: dict[str, Any]) -> dict[str, Any]:
    qty = max(0.0, float(raw.get("qty", 0.0)))
    min_qty = max(0.0, float(raw.get("min_qty", 0.0)))
    return {
        "item": str(raw["item"]).strip(),
        "qty": qty,
        "min_qty": min_qty,
        "unit": str(raw.get("unit") or "units").strip(),
        "status": _compute_status(qty, min_qty),
        "updated_at": str(raw.get("updated_at") or _now_iso()),
        "synthetic": bool(raw.get("synthetic", False)),
    }


def _load_or_seed(user_id: str) -> list[dict[str, Any]]:
    path = _store_path(user_id)
    if path.exists():
        data = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(data, list):
            return [_normalize_item(entry) for entry in data]
    now = _now_iso()
    seeded = [
        _normalize_item({**entry, "updated_at": now})
        for entry in DEFAULT_SEED_ITEMS
    ]
    _save(user_id, seeded)
    return seeded


def _save(user_id: str, items: list[dict[str, Any]]) -> None:
    path = _store_path(user_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(items, indent=2), encoding="utf-8")


def get_stock(user_id: str) -> list[dict[str, Any]]:
    """Return all godown inventory items with freshly computed stock status."""
    return _load_or_seed(user_id)


def update_stock(
    user_id: str,
    item: str,
    delta_qty: float | None = None,
    abs_qty: float | None = None,
    min_qty: float | None = None,
    unit: str | None = None,
) -> dict[str, Any]:
    """Update or create a godown inventory item using delta or absolute quantity.

    If ``abs_qty`` is provided, it sets the quantity directly (clamped at 0).
    Otherwise if ``delta_qty`` is provided, it adjusts the existing quantity (clamped at 0).
    """
    item_name = (item or "").strip()
    if not item_name:
        raise ValueError("item name must not be empty")

    items = _load_or_seed(user_id)
    target_key = item_name.lower()
    now = _now_iso()

    for idx, entry in enumerate(items):
        if entry["item"].lower() == target_key:
            qty = entry["qty"]
            if abs_qty is not None:
                qty = max(0.0, float(abs_qty))
            elif delta_qty is not None:
                qty = max(0.0, qty + float(delta_qty))

            new_min_qty = (
                max(0.0, float(min_qty)) if min_qty is not None else entry["min_qty"]
            )
            new_unit = unit.strip() if unit else entry["unit"]
            updated = {
                "item": entry["item"],
                "qty": qty,
                "min_qty": new_min_qty,
                "unit": new_unit,
                "status": _compute_status(qty, new_min_qty),
                "updated_at": now,
                "synthetic": False,
            }
            items[idx] = updated
            _save(user_id, items)
            return updated

    initial_qty = 0.0
    if abs_qty is not None:
        initial_qty = max(0.0, float(abs_qty))
    elif delta_qty is not None:
        initial_qty = max(0.0, float(delta_qty))

    new_min_qty = max(0.0, float(min_qty)) if min_qty is not None else 0.0
    created = {
        "item": item_name,
        "qty": initial_qty,
        "min_qty": new_min_qty,
        "unit": (unit or "units").strip(),
        "status": _compute_status(initial_qty, new_min_qty),
        "updated_at": now,
        "synthetic": False,
    }
    items.append(created)
    _save(user_id, items)
    return created


def build_stock_signals(
    user_id: str,
    reference_date: date | str | None = None,
) -> list[dict[str, Any]]:
    """Build TriVeda signals for all LOW_STOCK godown items."""
    ref_date = _parse_ref_date(reference_date)
    valid_until = (ref_date + timedelta(days=3)).isoformat()
    signals: list[dict[str, Any]] = []

    for entry in get_stock(user_id):
        if entry["status"] != "LOW_STOCK":
            continue
        shortfall = round(entry["min_qty"] - entry["qty"], 2)
        signals.append(
            {
                "agent": "godown",
                "item": entry["item"],
                "status": "LOW_STOCK",
                "qty": entry["qty"],
                "min_qty": entry["min_qty"],
                "unit": entry["unit"],
                "shortfall": shortfall,
                "message": (
                    f"{entry['item']} is LOW_STOCK in godown: "
                    f"{entry['qty']:g} {entry['unit']} left "
                    f"(min {entry['min_qty']:g} {entry['unit']}, short by {shortfall:g})."
                ),
                "date": ref_date.isoformat(),
                "valid_until": valid_until,
                "source": "godown_ledger",
                "synthetic": entry["synthetic"],
                "cost_paise": 0,
                "confidence": 0.95,
            }
        )

    return signals
