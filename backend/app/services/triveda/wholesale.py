"""TriVeda Stage 2 — Wholesale Sourcing Agent (Telangana).

Provides curated, explicitly synthetic wholesale market and mandi listings for
rural/semi-urban shopkeepers around Hyderabad and Telangana. All monetary values
are strictly integer paise (never floats).
"""

from __future__ import annotations

from copy import deepcopy
from datetime import date
from typing import Any, Dict, List, Optional

_SOURCE_LABEL = (
    "Curated synthetic Telangana wholesale reference catalog (demo only; not live mandi quotes)"
)
_DEFAULT_DATE = "2026-12-20"
_DEFAULT_VALID_UNTIL = "2027-01-31"

WHOLESALE_SOURCES: List[Dict[str, Any]] = [
    # --- Begum Bazar (FMCG, grains, beverages, cooking oil) ---
    {
        "id": "ws-bb-001",
        "market": "Begum Bazar",
        "category": "FMCG",
        "item": "Sunflower Oil",
        "unit": "1L pouch",
        "bulk_cost_paise": 12200,
        "min_qty": 20,
        "distance_km": 12,
        "typical_margin_bps": 1100,
        "date": _DEFAULT_DATE,
        "valid_until": _DEFAULT_VALID_UNTIL,
        "source": _SOURCE_LABEL,
        "synthetic": True,
    },
    {
        "id": "ws-bb-002",
        "market": "Begum Bazar",
        "category": "FMCG",
        "item": "Glucose Biscuits",
        "unit": "100g pack",
        "bulk_cost_paise": 780,
        "min_qty": 60,
        "distance_km": 12,
        "typical_margin_bps": 1800,
        "date": _DEFAULT_DATE,
        "valid_until": _DEFAULT_VALID_UNTIL,
        "source": _SOURCE_LABEL,
        "synthetic": True,
    },
    {
        "id": "ws-bb-003",
        "market": "Begum Bazar",
        "category": "beverages",
        "item": "Packaged Water",
        "unit": "1L bottle",
        "bulk_cost_paise": 1150,
        "min_qty": 48,
        "distance_km": 12,
        "typical_margin_bps": 2500,
        "date": _DEFAULT_DATE,
        "valid_until": _DEFAULT_VALID_UNTIL,
        "source": _SOURCE_LABEL,
        "synthetic": True,
    },
    {
        "id": "ws-bb-004",
        "market": "Begum Bazar",
        "category": "beverages",
        "item": "Cold Drinks",
        "unit": "750ml bottle",
        "bulk_cost_paise": 3350,
        "min_qty": 24,
        "distance_km": 12,
        "typical_margin_bps": 1600,
        "date": _DEFAULT_DATE,
        "valid_until": _DEFAULT_VALID_UNTIL,
        "source": _SOURCE_LABEL,
        "synthetic": True,
    },
    {
        "id": "ws-bb-005",
        "market": "Begum Bazar",
        "category": "grains",
        "item": "Sona Masoori Rice",
        "unit": "1kg bag",
        "bulk_cost_paise": 5200,
        "min_qty": 25,
        "distance_km": 12,
        "typical_margin_bps": 1000,
        "date": _DEFAULT_DATE,
        "valid_until": _DEFAULT_VALID_UNTIL,
        "source": _SOURCE_LABEL,
        "synthetic": True,
    },
    # --- Kukatpally Rythu Bazar (fresh produce) ---
    {
        "id": "ws-kp-001",
        "market": "Kukatpally Rythu Bazar",
        "category": "produce",
        "item": "Tomato",
        "unit": "1kg",
        "bulk_cost_paise": 2100,
        "min_qty": 20,
        "distance_km": 8,
        "typical_margin_bps": 2000,
        "date": _DEFAULT_DATE,
        "valid_until": _DEFAULT_VALID_UNTIL,
        "source": _SOURCE_LABEL,
        "synthetic": True,
    },
    {
        "id": "ws-kp-002",
        "market": "Kukatpally Rythu Bazar",
        "category": "produce",
        "item": "Onion",
        "unit": "1kg",
        "bulk_cost_paise": 2800,
        "min_qty": 25,
        "distance_km": 8,
        "typical_margin_bps": 1500,
        "date": _DEFAULT_DATE,
        "valid_until": _DEFAULT_VALID_UNTIL,
        "source": _SOURCE_LABEL,
        "synthetic": True,
    },
    {
        "id": "ws-kp-003",
        "market": "Kukatpally Rythu Bazar",
        "category": "produce",
        "item": "Potato",
        "unit": "1kg",
        "bulk_cost_paise": 2400,
        "min_qty": 25,
        "distance_km": 8,
        "typical_margin_bps": 1400,
        "date": _DEFAULT_DATE,
        "valid_until": _DEFAULT_VALID_UNTIL,
        "source": _SOURCE_LABEL,
        "synthetic": True,
    },
    # --- Bowenpally (produce & grains) ---
    {
        "id": "ws-bp-001",
        "market": "Bowenpally",
        "category": "produce",
        "item": "Tomato",
        "unit": "1kg",
        "bulk_cost_paise": 1950,
        "min_qty": 30,
        "distance_km": 15,
        "typical_margin_bps": 2200,
        "date": _DEFAULT_DATE,
        "valid_until": _DEFAULT_VALID_UNTIL,
        "source": _SOURCE_LABEL,
        "synthetic": True,
    },
    {
        "id": "ws-bp-002",
        "market": "Bowenpally",
        "category": "produce",
        "item": "Onion",
        "unit": "1kg",
        "bulk_cost_paise": 2650,
        "min_qty": 40,
        "distance_km": 15,
        "typical_margin_bps": 1600,
        "date": _DEFAULT_DATE,
        "valid_until": _DEFAULT_VALID_UNTIL,
        "source": _SOURCE_LABEL,
        "synthetic": True,
    },
    {
        "id": "ws-bp-003",
        "market": "Bowenpally",
        "category": "grains",
        "item": "Sona Masoori Rice",
        "unit": "1kg bag",
        "bulk_cost_paise": 5050,
        "min_qty": 50,
        "distance_km": 15,
        "typical_margin_bps": 1200,
        "date": _DEFAULT_DATE,
        "valid_until": _DEFAULT_VALID_UNTIL,
        "source": _SOURCE_LABEL,
        "synthetic": True,
    },
    {
        "id": "ws-bp-004",
        "market": "Bowenpally",
        "category": "grains",
        "item": "Toor Dal",
        "unit": "1kg bag",
        "bulk_cost_paise": 13400,
        "min_qty": 20,
        "distance_km": 15,
        "typical_margin_bps": 900,
        "date": _DEFAULT_DATE,
        "valid_until": _DEFAULT_VALID_UNTIL,
        "source": _SOURCE_LABEL,
        "synthetic": True,
    },
    # --- Gaddiannaram (produce, dairy, beverages) ---
    {
        "id": "ws-gd-001",
        "market": "Gaddiannaram",
        "category": "produce",
        "item": "Tomato",
        "unit": "1kg",
        "bulk_cost_paise": 2050,
        "min_qty": 25,
        "distance_km": 18,
        "typical_margin_bps": 2100,
        "date": _DEFAULT_DATE,
        "valid_until": _DEFAULT_VALID_UNTIL,
        "source": _SOURCE_LABEL,
        "synthetic": True,
    },
    {
        "id": "ws-gd-002",
        "market": "Gaddiannaram",
        "category": "dairy",
        "item": "Toned Milk",
        "unit": "500ml pouch",
        "bulk_cost_paise": 2550,
        "min_qty": 40,
        "distance_km": 18,
        "typical_margin_bps": 800,
        "date": _DEFAULT_DATE,
        "valid_until": _DEFAULT_VALID_UNTIL,
        "source": _SOURCE_LABEL,
        "synthetic": True,
    },
    {
        "id": "ws-gd-003",
        "market": "Gaddiannaram",
        "category": "dairy",
        "item": "Eggs",
        "unit": "30-egg tray",
        "bulk_cost_paise": 16800,
        "min_qty": 10,
        "distance_km": 18,
        "typical_margin_bps": 1200,
        "date": _DEFAULT_DATE,
        "valid_until": _DEFAULT_VALID_UNTIL,
        "source": _SOURCE_LABEL,
        "synthetic": True,
    },
    {
        "id": "ws-gd-004",
        "market": "Gaddiannaram",
        "category": "beverages",
        "item": "Packaged Water",
        "unit": "1L bottle",
        "bulk_cost_paise": 1200,
        "min_qty": 36,
        "distance_km": 18,
        "typical_margin_bps": 2300,
        "date": _DEFAULT_DATE,
        "valid_until": _DEFAULT_VALID_UNTIL,
        "source": _SOURCE_LABEL,
        "synthetic": True,
    },
    {
        "id": "ws-gd-005",
        "market": "Gaddiannaram",
        "category": "FMCG",
        "item": "Sunflower Oil",
        "unit": "1L pouch",
        "bulk_cost_paise": 12450,
        "min_qty": 15,
        "distance_km": 18,
        "typical_margin_bps": 1000,
        "date": _DEFAULT_DATE,
        "valid_until": _DEFAULT_VALID_UNTIL,
        "source": _SOURCE_LABEL,
        "synthetic": True,
    },
]


def _format_paise_rupees(paise: int) -> str:
    rupees, rem = divmod(paise, 100)
    return f"Rs.{rupees}.{rem:02d}"


def _format_bps_pct(bps: int) -> str:
    whole, frac = divmod(abs(bps), 100)
    sign = "-" if bps < 0 else ""
    return f"{sign}{whole}.{frac:02d}%"


def _is_expired(valid_until: str, reference_date: Optional[str]) -> bool:
    if not reference_date:
        return False
    try:
        return date.fromisoformat(reference_date) > date.fromisoformat(valid_until)
    except ValueError:
        return False


def list_wholesale_sources(
    category: Optional[str] = None,
    item: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Return curated synthetic wholesale listings filtered by category and/or item."""
    cat_norm = category.strip().lower() if category else None
    item_norm = item.strip().lower() if item else None

    results: List[Dict[str, Any]] = []
    for entry in WHOLESALE_SOURCES:
        if cat_norm and entry["category"].lower() != cat_norm:
            continue
        if item_norm and item_norm not in entry["item"].lower():
            continue
        results.append(deepcopy(entry))
    return results


def get_best_wholesale_option(item: str) -> Optional[Dict[str, Any]]:
    """Return the cheapest wholesale listing (in integer paise) matching ``item``."""
    item_norm = (item or "").strip().lower()
    if not item_norm:
        return None

    exact_matches = [
        entry for entry in WHOLESALE_SOURCES if entry["item"].lower() == item_norm
    ]
    candidates = exact_matches or [
        entry for entry in WHOLESALE_SOURCES if item_norm in entry["item"].lower()
    ]
    if not candidates:
        return None

    best = min(
        candidates,
        key=lambda e: (e["bulk_cost_paise"], e["distance_km"], e["min_qty"]),
    )
    return deepcopy(best)


def build_wholesale_signals(
    reference_date: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Build structured sourcing signals picking the cheapest market per item."""
    grouped: Dict[str, List[Dict[str, Any]]] = {}
    for entry in WHOLESALE_SOURCES:
        grouped.setdefault(entry["item"], []).append(entry)

    signals: List[Dict[str, Any]] = []
    for item_name, options in grouped.items():
        best = min(
            options,
            key=lambda e: (e["bulk_cost_paise"], e["distance_km"], e["min_qty"]),
        )
        expired = _is_expired(best["valid_until"], reference_date)
        signal_date = reference_date or best["date"]
        confidence = "low" if (expired or len(options) < 2) else "medium"
        stale_note = " (expired demo quote; refresh before ordering)" if expired else ""
        message = (
            f"Best demo wholesale rate for {item_name}: "
            f"{_format_paise_rupees(best['bulk_cost_paise'])}/{best['unit']} at "
            f"{best['market']} (min qty {best['min_qty']}, approx {best['distance_km']} km, "
            f"typical margin {_format_bps_pct(best['typical_margin_bps'])}; "
            f"compared {len(options)} Telangana market listing(s), synthetic data){stale_note}."
        )
        signals.append(
            {
                "agent": "wholesale",
                "item": item_name,
                "message": message,
                "date": signal_date,
                "valid_until": best["valid_until"],
                "source": best["source"],
                "synthetic": True,
                "cost_paise": int(best["bulk_cost_paise"]),
                "confidence": confidence,
            }
        )
    return signals
