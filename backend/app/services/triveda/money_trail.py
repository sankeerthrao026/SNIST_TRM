"""Money Trail service for TriVeda — read-only view over the single logbook ledger.

Reuses ``app.services.logbook_service`` (``users/{uid}/logbook``) and existing tags:
- ``#tx:<type>``
- ``#dir:<in|out|none>``
- ``#pay:<cash|upi|credit|bill>``
- ``#party:<url_encoded>``
- ``#confirmed:false`` / ``#draft``

Strict invariants:
- NO second ledger, NO migrations, NO firestore.rules changes.
- All money arithmetic is strictly in integer paise (``int``).
- Never guesses missing party (``"Unknown"``) or missing payment method (``"unknown"``).
- Never invents causes for cash mismatches.
"""

from __future__ import annotations

import datetime
from typing import Any, Dict, List, Optional
from urllib.parse import unquote_plus

from app.services.logbook_service import logbook_service, parse_tx_tags
from app.services.triveda import decisions
from app.services.triveda.money import ensure_int_paise, format_paise_inr, rupees_to_paise

VALID_PAYMENT_METHODS = ("cash", "upi", "credit", "bill")
ALL_PAYMENT_BUCKETS = ("cash", "upi", "credit", "bill", "unknown")


def _normalize_iso_date(value: Any) -> str:
    """Normalize a date string to ISO ``YYYY-MM-DD`` when parseable, else return stripped text."""
    raw = str(value or "").strip()
    if not raw:
        return ""
    candidate = raw[:10] if len(raw) >= 10 and raw[4] == "-" and raw[7] == "-" else raw
    for fmt in ("%Y-%m-%d", "%d %b %Y", "%d %B %Y"):
        try:
            return datetime.datetime.strptime(candidate, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return raw


def _get_field(entry: Any, key: str, default: Any = None) -> Any:
    if isinstance(entry, dict):
        return entry.get(key, default)
    return getattr(entry, key, default)


def _extract_amount_paise(entry: Any) -> int:
    """Extract exact integer paise from an entry without floating-point arithmetic."""
    raw_paise = _get_field(entry, "amount_paise")
    if raw_paise is not None and not isinstance(raw_paise, bool) and isinstance(raw_paise, int):
        return raw_paise
    raw_amount = _get_field(entry, "amount", 0)
    converted = rupees_to_paise(raw_amount)
    if converted is None:
        raise ValueError(f"Invalid monetary amount on entry {_get_field(entry, 'id', '')!r}: {raw_amount!r}")
    return converted


def parse_money_trail_entry(entry: Any) -> Dict[str, Any]:
    """Parse a logbook entry into a normalized Money Trail record in integer paise.

    Never guesses missing ``party`` (returns ``"Unknown"``) or missing ``payment_method``
    (returns ``"unknown"``).
    """
    entry_id = str(_get_field(entry, "id", "") or "")
    raw_date = str(_get_field(entry, "date", "") or "").strip()
    iso_date = _normalize_iso_date(raw_date)
    amount_paise = _extract_amount_paise(entry)
    entry_type = str(_get_field(entry, "type", "") or "").strip().lower()
    category = str(_get_field(entry, "category", "") or "").strip() or "Uncategorized"
    note = str(_get_field(entry, "note", "") or "").strip()
    raw_tags = _get_field(entry, "tags", []) or []
    tags_list: List[str] = [t for t in raw_tags if isinstance(t, str)] if isinstance(raw_tags, list) else []

    tx_meta = parse_tx_tags(tags_list)
    tx_type: str = tx_meta["txType"] or entry_type or "unknown"
    tag_dir: Optional[str] = tx_meta["direction"]

    payment_method = "unknown"
    party = "Unknown"
    confirmed = True

    for raw in tags_list:
        stripped = raw.strip()
        lower = stripped.lower()
        if lower.startswith("#pay:"):
            candidate_pay = lower[5:].strip()
            if candidate_pay in VALID_PAYMENT_METHODS:
                payment_method = candidate_pay
        elif lower.startswith("#party:"):
            encoded_party = stripped[7:].strip()
            decoded_party = unquote_plus(encoded_party).strip()
            if decoded_party:
                party = decoded_party
        elif lower == "#confirmed:false" or lower == "#draft":
            confirmed = False

    if tag_dir in ("in", "out", "none"):
        direction = tag_dir
    elif entry_type == "income":
        direction = "in"
    elif entry_type == "expense":
        direction = "out"
    else:
        direction = "unknown"

    return {
        "id": entry_id,
        "date": iso_date,
        "raw_date": raw_date,
        "amount_paise": amount_paise,
        "amount_display": format_paise_inr(amount_paise),
        "direction": direction,
        "tx_type": tx_type,
        "category": category,
        "party": party,
        "payment_method": payment_method,
        "note": note,
        "confirmed": confirmed,
        "tags": tags_list,
    }


def _in_date_range(iso_date: str, start_iso: Optional[str], end_iso: Optional[str]) -> bool:
    if not start_iso and not end_iso:
        return True
    if not iso_date or len(iso_date) != 10 or iso_date[4] != "-" or iso_date[7] != "-":
        return False
    if start_iso and iso_date < start_iso:
        return False
    if end_iso and iso_date > end_iso:
        return False
    return True


def build_money_trail_summary(
    user_id: str,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    entries_override: Optional[List[Any]] = None,
) -> Dict[str, Any]:
    """Build deterministic integer-paise Money Trail summary from confirmed logbook entries only."""
    raw_entries = entries_override if entries_override is not None else logbook_service.get_entries(user_id)
    start_iso = _normalize_iso_date(start_date) if start_date else None
    end_iso = _normalize_iso_date(end_date) if end_date else None

    total_in_paise = 0
    total_out_paise = 0
    total_non_cash_paise = 0
    expected_drawer_cash_paise = 0
    confirmed_count = 0
    draft_excluded_count = 0
    total_entries_in_range = 0

    sources_map: Dict[str, Dict[str, Any]] = {}
    spending_map: Dict[str, Dict[str, Any]] = {}
    by_payment: Dict[str, Dict[str, Any]] = {
        method: {
            "in_paise": 0,
            "out_paise": 0,
            "non_cash_paise": 0,
            "count": 0,
            "entries": [],
        }
        for method in ALL_PAYMENT_BUCKETS
    }

    for raw in raw_entries:
        parsed = parse_money_trail_entry(raw)
        if not _in_date_range(parsed["date"], start_iso, end_iso):
            continue
        total_entries_in_range += 1

        if not parsed["confirmed"]:
            draft_excluded_count += 1
            continue

        confirmed_count += 1
        amt = parsed["amount_paise"]
        direction = parsed["direction"]
        pay = parsed["payment_method"]
        cat = parsed["category"]

        bucket = by_payment[pay]
        bucket["count"] += 1
        bucket["entries"].append(parsed)

        if direction == "in":
            total_in_paise += amt
            bucket["in_paise"] += amt
            if pay == "cash":
                expected_drawer_cash_paise += amt
            elif pay in ("upi", "credit", "bill"):
                total_non_cash_paise += amt
            cat_bucket = sources_map.setdefault(cat, {"category": cat, "total_paise": 0, "count": 0, "entries": []})
            cat_bucket["total_paise"] += amt
            cat_bucket["count"] += 1
            cat_bucket["entries"].append(parsed)
        elif direction == "out":
            total_out_paise += amt
            bucket["out_paise"] += amt
            if pay == "cash":
                expected_drawer_cash_paise -= amt
            elif pay in ("upi", "credit", "bill"):
                total_non_cash_paise += amt
            cat_bucket = spending_map.setdefault(cat, {"category": cat, "total_paise": 0, "count": 0, "entries": []})
            cat_bucket["total_paise"] += amt
            cat_bucket["count"] += 1
            cat_bucket["entries"].append(parsed)
        elif direction == "none":
            total_non_cash_paise += amt
            bucket["non_cash_paise"] += amt

    sources_by_category = sorted(
        [
            {
                "category": v["category"],
                "total_paise": v["total_paise"],
                "total_display": format_paise_inr(v["total_paise"]),
                "count": v["count"],
                "entries": v["entries"],
            }
            for v in sources_map.values()
        ],
        key=lambda x: (-x["total_paise"], x["category"]),
    )

    spending_by_category = sorted(
        [
            {
                "category": v["category"],
                "total_paise": v["total_paise"],
                "total_display": format_paise_inr(v["total_paise"]),
                "count": v["count"],
                "entries": v["entries"],
            }
            for v in spending_map.values()
        ],
        key=lambda x: (-x["total_paise"], x["category"]),
    )

    by_payment_method: Dict[str, Dict[str, Any]] = {}
    for method in ALL_PAYMENT_BUCKETS:
        b = by_payment[method]
        net = b["in_paise"] - b["out_paise"]
        by_payment_method[method] = {
            "in_paise": b["in_paise"],
            "in_display": format_paise_inr(b["in_paise"]),
            "out_paise": b["out_paise"],
            "out_display": format_paise_inr(b["out_paise"]),
            "non_cash_paise": b["non_cash_paise"],
            "non_cash_display": format_paise_inr(b["non_cash_paise"]),
            "net_paise": net,
            "net_display": format_paise_inr(net),
            "count": b["count"],
            "entries": b["entries"],
        }

    unknown_bucket = by_payment_method["unknown"]
    unknown_payment_net_paise = unknown_bucket["in_paise"] - unknown_bucket["out_paise"]
    unknown_count = unknown_bucket["count"]

    return {
        "user_id": user_id,
        "start_date": start_iso,
        "end_date": end_iso,
        "total_entries_in_range": total_entries_in_range,
        "confirmed_count": confirmed_count,
        "draft_excluded_count": draft_excluded_count,
        "total_in_paise": total_in_paise,
        "total_in_display": format_paise_inr(total_in_paise),
        "total_out_paise": total_out_paise,
        "total_out_display": format_paise_inr(total_out_paise),
        "total_non_cash_paise": total_non_cash_paise,
        "total_non_cash_display": format_paise_inr(total_non_cash_paise),
        "expected_drawer_cash_paise": expected_drawer_cash_paise,
        "expected_drawer_cash_display": format_paise_inr(expected_drawer_cash_paise),
        "unknown_payment_net_paise": unknown_payment_net_paise,
        "unknown_payment_net_display": format_paise_inr(unknown_payment_net_paise),
        "unknown_count": unknown_count,
        "sources_by_category": sources_by_category,
        "spending_by_category": spending_by_category,
        "by_payment_method": by_payment_method,
    }


def check_duplicate(
    user_id: str,
    amount_paise: int,
    date_str: str,
    category: str,
    payment_method: str,
    party: Optional[str] = None,
    note: Optional[str] = None,
    entries_override: Optional[List[Any]] = None,
) -> Dict[str, Any]:
    """Detect matching existing ledger entries by amount, date, and category/party/note."""
    ensure_int_paise(amount_paise, "amount_paise")
    raw_entries = entries_override if entries_override is not None else logbook_service.get_entries(user_id)

    target_date = _normalize_iso_date(date_str)
    target_category = str(category or "").strip().lower()
    target_party = str(party or "").strip().lower()
    target_note = str(note or "").strip().lower()
    _ = str(payment_method or "").strip().lower()

    matching_ids: List[str] = []
    for raw in raw_entries:
        parsed = parse_money_trail_entry(raw)
        if parsed["amount_paise"] != amount_paise:
            continue
        if parsed["date"] != target_date:
            continue

        existing_cat = parsed["category"].strip().lower()
        existing_party = parsed["party"].strip().lower()
        existing_note = parsed["note"].strip().lower()

        cat_match = bool(target_category) and existing_cat == target_category
        party_match = bool(target_party) and target_party != "unknown" and existing_party == target_party
        note_match = bool(target_note) and existing_note == target_note

        if cat_match or party_match or note_match:
            matching_ids.append(parsed["id"])

    return {
        "is_duplicate": bool(matching_ids),
        "matching_ids": matching_ids,
    }


def reconcile_with_verdict(
    expected_cash_paise: int,
    counted_cash_paise: int,
    bill_due_paise: int = 0,
    possible_paid_paise: int = 0,
    user_id: str = "money_trail_reconcile",
) -> Dict[str, Any]:
    """Compare expected drawer cash vs counted cash and evaluate whether mismatch changes verdict.

    Never invents causes for cash mismatches.
    """
    ensure_int_paise(expected_cash_paise, "expected_cash_paise")
    ensure_int_paise(counted_cash_paise, "counted_cash_paise")
    ensure_int_paise(bill_due_paise, "bill_due_paise")
    ensure_int_paise(possible_paid_paise, "possible_paid_paise")

    residual_paise = counted_cash_paise - expected_cash_paise

    obligations: List[Dict[str, Any]] = []
    uncertainties: List[Dict[str, Any]] = []

    if bill_due_paise > 0 and possible_paid_paise > 0:
        capped_paid = min(possible_paid_paise, bill_due_paise)
        uncertainties.append(
            {
                "id": "prior_bill_payment",
                "label": "Upcoming bill payment status",
                "kind": "prior_payment",
                "bill_paise": bill_due_paise,
                "prior_payment_paise": capped_paid,
                "due_date": "9999-12-31",
            }
        )
    elif bill_due_paise > 0:
        obligations.append(
            {
                "id": "bill_due",
                "label": "Bill due",
                "type": "bill",
                "amount_paise": bill_due_paise,
                "due_date": "9999-12-31",
            }
        )

    expected_eval = decisions.assess_decision(
        user_id,
        {
            "decision_id": f"mt-exp-{expected_cash_paise}-{bill_due_paise}-{possible_paid_paise}",
            "counted_cash_paise": expected_cash_paise,
            "reliability": "verified",
            "conflicting_evidence": False,
            "obligations": obligations,
            "uncertainties": uncertainties,
        },
    )
    counted_eval = decisions.assess_decision(
        user_id,
        {
            "decision_id": f"mt-cnt-{counted_cash_paise}-{bill_due_paise}-{possible_paid_paise}",
            "counted_cash_paise": counted_cash_paise,
            "reliability": "verified",
            "conflicting_evidence": False,
            "obligations": obligations,
            "uncertainties": uncertainties,
        },
    )

    verdict_expected = expected_eval["verdict"]
    verdict_counted = counted_eval["verdict"]
    mismatch_changes_verdict = verdict_expected != verdict_counted

    if mismatch_changes_verdict:
        warning = (
            f"Cash mismatch could change the decision verdict "
            f"({verdict_expected} with expected cash vs {verdict_counted} with counted cash; "
            f"difference {format_paise_inr(residual_paise)}). Recount cash before deciding."
        )
        return {
            "expected_cash_paise": expected_cash_paise,
            "expected_cash_display": format_paise_inr(expected_cash_paise),
            "counted_cash_paise": counted_cash_paise,
            "counted_cash_display": format_paise_inr(counted_cash_paise),
            "residual_paise": residual_paise,
            "residual_display": format_paise_inr(residual_paise),
            "verdict": "ABSTAIN",
            "expected_verdict": verdict_expected,
            "counted_verdict": verdict_counted,
            "mismatch_changes_verdict": True,
            "warning": warning,
            "mismatch_warning": warning,
        }

    mismatch_warning: Optional[str] = None
    if residual_paise != 0:
        mismatch_warning = (
            f"Counted cash ({format_paise_inr(counted_cash_paise)}) differs from expected drawer cash "
            f"({format_paise_inr(expected_cash_paise)}) by {format_paise_inr(residual_paise)}. "
            "Difference is recorded as unexplained."
        )

    return {
        "expected_cash_paise": expected_cash_paise,
        "expected_cash_display": format_paise_inr(expected_cash_paise),
        "counted_cash_paise": counted_cash_paise,
        "counted_cash_display": format_paise_inr(counted_cash_paise),
        "residual_paise": residual_paise,
        "residual_display": format_paise_inr(residual_paise),
        "verdict": verdict_counted,
        "expected_verdict": verdict_expected,
        "counted_verdict": verdict_counted,
        "mismatch_changes_verdict": False,
        "warning": mismatch_warning,
        "mismatch_warning": mismatch_warning,
    }
