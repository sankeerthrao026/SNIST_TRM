"""TriVeda Stage 2 — Market Trend Agent.

Provides dated, explicitly synthetic commodity price and demand shift records.
Every trend record is marked ``is_candidate=True`` so downstream planners treat
it as a reviewable candidate rather than a blind buy command.

Live AGMARKNET mandi integration can be wired later when ``DATA_GOV_IN_API_KEY``
is configured in the environment.
"""

from __future__ import annotations

from copy import deepcopy
from datetime import date
from typing import Any, Dict, List, Optional

_SOURCE_LABEL = (
    "Curated demo market trend dataset (synthetic; live AGMARKNET feed "
    "can be integrated later if DATA_GOV_IN_API_KEY is set)"
)
_DEFAULT_DATE = "2026-12-20"
_DEFAULT_VALID_UNTIL = "2027-01-15"

MARKET_TRENDS: List[Dict[str, Any]] = [
    {
        "id": "tr-001",
        "item": "Cold Drinks",
        "category": "beverages",
        "direction": "UP",
        "change_bps": 650,
        "suggested_cost_paise": 3350,
        "date": _DEFAULT_DATE,
        "valid_until": _DEFAULT_VALID_UNTIL,
        "source": _SOURCE_LABEL,
        "synthetic": True,
        "is_candidate": True,
    },
    {
        "id": "tr-002",
        "item": "Tomato",
        "category": "produce",
        "direction": "DOWN",
        "change_bps": -1200,
        "suggested_cost_paise": 1950,
        "date": _DEFAULT_DATE,
        "valid_until": _DEFAULT_VALID_UNTIL,
        "source": _SOURCE_LABEL,
        "synthetic": True,
        "is_candidate": True,
    },
    {
        "id": "tr-003",
        "item": "Sunflower Oil",
        "category": "FMCG",
        "direction": "STABLE",
        "change_bps": 150,
        "suggested_cost_paise": 12200,
        "date": _DEFAULT_DATE,
        "valid_until": _DEFAULT_VALID_UNTIL,
        "source": _SOURCE_LABEL,
        "synthetic": True,
        "is_candidate": True,
    },
    {
        "id": "tr-004",
        "item": "Packaged Water",
        "category": "beverages",
        "direction": "UP",
        "change_bps": 800,
        "suggested_cost_paise": 1150,
        "date": _DEFAULT_DATE,
        "valid_until": _DEFAULT_VALID_UNTIL,
        "source": _SOURCE_LABEL,
        "synthetic": True,
        "is_candidate": True,
    },
    {
        "id": "tr-005",
        "item": "Eggs",
        "category": "dairy",
        "direction": "UP",
        "change_bps": 500,
        "suggested_cost_paise": 16800,
        "date": _DEFAULT_DATE,
        "valid_until": _DEFAULT_VALID_UNTIL,
        "source": _SOURCE_LABEL,
        "synthetic": True,
        "is_candidate": True,
    },
    {
        "id": "tr-006",
        "item": "Onion",
        "category": "produce",
        "direction": "DOWN",
        "change_bps": -750,
        "suggested_cost_paise": 2650,
        "date": _DEFAULT_DATE,
        "valid_until": _DEFAULT_VALID_UNTIL,
        "source": _SOURCE_LABEL,
        "synthetic": True,
        "is_candidate": True,
    },
    {
        "id": "tr-007",
        "item": "Sona Masoori Rice",
        "category": "grains",
        "direction": "STABLE",
        "change_bps": 0,
        "suggested_cost_paise": 5050,
        "date": _DEFAULT_DATE,
        "valid_until": _DEFAULT_VALID_UNTIL,
        "source": _SOURCE_LABEL,
        "synthetic": True,
        "is_candidate": True,
    },
    {
        "id": "tr-008",
        "item": "Toned Milk",
        "category": "dairy",
        "direction": "UP",
        "change_bps": 300,
        "suggested_cost_paise": 2550,
        "date": _DEFAULT_DATE,
        "valid_until": _DEFAULT_VALID_UNTIL,
        "source": _SOURCE_LABEL,
        "synthetic": True,
        "is_candidate": True,
    },
]


def _format_paise_rupees(paise: int) -> str:
    rupees, rem = divmod(paise, 100)
    return f"Rs.{rupees}.{rem:02d}"


def _format_bps_pct(bps: int) -> str:
    whole, frac = divmod(abs(bps), 100)
    sign = "+" if bps > 0 else ("-" if bps < 0 else "")
    return f"{sign}{whole}.{frac:02d}%"


def _is_expired(valid_until: str, reference_date: Optional[str]) -> bool:
    if not reference_date:
        return False
    try:
        return date.fromisoformat(reference_date) > date.fromisoformat(valid_until)
    except ValueError:
        return False


def list_market_trends(
    category: Optional[str] = None,
    direction: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Return curated synthetic market trend records filtered by category and/or direction."""
    cat_norm = category.strip().lower() if category else None
    dir_norm = direction.strip().upper() if direction else None

    results: List[Dict[str, Any]] = []
    for entry in MARKET_TRENDS:
        if cat_norm and entry["category"].lower() != cat_norm:
            continue
        if dir_norm and entry["direction"].upper() != dir_norm:
            continue
        results.append(deepcopy(entry))
    return results


def build_trend_signals(
    reference_date: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Build structured candidate trend signals (never blind buy commands)."""
    signals: List[Dict[str, Any]] = []
    for entry in MARKET_TRENDS:
        expired = _is_expired(entry["valid_until"], reference_date)
        signal_date = reference_date or entry["date"]
        confidence = "low" if expired else "medium"
        stale_note = " (expired demo trend; verify locally first)" if expired else ""
        message = (
            f"Candidate to review (not an automatic buy order): {entry['item']} "
            f"trend is {entry['direction']} ({_format_bps_pct(entry['change_bps'])}), "
            f"reference wholesale cost {_format_paise_rupees(entry['suggested_cost_paise'])} "
            f"[synthetic demo data]{stale_note}."
        )
        signals.append(
            {
                "agent": "trends",
                "item": entry["item"],
                "message": message,
                "date": signal_date,
                "valid_until": entry["valid_until"],
                "source": entry["source"],
                "synthetic": True,
                "cost_paise": int(entry["suggested_cost_paise"]),
                "confidence": confidence,
            }
        )
    return signals
