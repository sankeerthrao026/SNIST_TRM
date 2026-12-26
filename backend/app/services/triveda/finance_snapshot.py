"""TriVeda Real Finance Snapshot Builder.

Reads the current user's REAL logbook (`logbook_service.get_entries(user_id)`)
and Khata (`firestore_service.get_user_khata(user_id)`), performs all arithmetic
in strict integer paise (`int`), deduplicates Khata cash repayments against the
logbook, extracts optional target person/amount from the user query, and builds
a minimal `compact_context_text` containing ONLY what the question needs.

Strict invariants:
- Pure integer paise arithmetic via `app.services.triveda.money`.
- Confirmed logbook entries only (`#confirmed:false` and `#draft` excluded).
- `#dir:none` and `#tx:credit_sale` do NOT change cash flow.
- Khata cash repayments are counted EXACTLY ONCE (never double-counted).
- Unknown person -> `matched_person is None` (NEVER invent a balance).
"""

from __future__ import annotations

import datetime
import re
from typing import Any, Dict, List, Optional, Tuple

from app.services.firestore_service import firestore_service
from app.services.logbook_service import logbook_service, parse_tx_tags
from app.services.triveda.money import format_paise_inr, rupees_to_paise

_STOP_WORDS = {
    "a", "an", "the", "my", "our", "your", "his", "her", "their", "this", "that",
    "me", "him", "them", "us", "you", "it", "i", "we", "they", "he", "she",
    "to", "for", "from", "of", "in", "on", "at", "by", "with", "about", "on",
    "khata", "credit", "loan", "udhaar", "udhar", "money", "cash", "rupees", "rs",
    "inr", "amount", "balance", "owe", "owes", "owed", "pay", "paid", "give",
    "lend", "customer", "supplier", "party", "person", "someone", "anybody",
    "today", "tomorrow", "now", "more", "some", "extra", "new", "old", "total",
    "much", "how", "can", "should", "will", "do", "does", "is", "are", "have",
    "has", "check", "show", "tell", "still", "left", "pending", "due", "paid",
}

_PERSON_PATTERNS: Tuple[re.Pattern[str], ...] = (
    # "give a 1000 khata to suresh", "lend 500 to ramesh", "credit to k. rao"
    re.compile(
        r"\b(?:to|for|from)\s+([a-z][a-z .'-]{1,40}?)(?:\s*[?.!,]|$|\s+(?:today|tomorrow|now|again|more|on|in|for|khata|credit|udhaar|udhar|rs|inr|rupees|because|if|since))",
        re.IGNORECASE,
    ),
    # "how much does suresh owe", "what does ramesh owe"
    re.compile(
        r"\bdoes\s+([a-z][a-z .'-]{1,40}?)\s+(?:owe|have|still)\b",
        re.IGNORECASE,
    ),
    # "suresh's khata / balance / due"
    re.compile(
        r"\b([a-z][a-z .'-]{1,40}?)'s\s+(?:khata|balance|credit|due|udhaar|udhar|account|payment)\b",
        re.IGNORECASE,
    ),
    # "suresh khata" / "ramesh balance"
    re.compile(
        r"\b([a-z][a-z'-]{1,30})\s+(?:khata|udhaar|udhar|balance|dues)\b",
        re.IGNORECASE,
    ),
)

_AMOUNT_PATTERNS: Tuple[re.Pattern[str], ...] = (
    # Explicit currency prefix: ₹1,000 or Rs. 1500.50 or INR 2000
    re.compile(r"(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d{1,2})?)", re.IGNORECASE),
    # "give a 1000 khata", "lend 500 rupees", "1,200 credit"
    re.compile(
        r"(?:\b(?:give|lend|offer|extend|add|pay|repay|borrow|take)\s+(?:a\s+|an\s+|rs\.?\s*|inr\s*|₹\s*)?([\d,]+(?:\.\d{1,2})?))\b",
        re.IGNORECASE,
    ),
    # Number immediately before khata/credit/rupees/rs/udhaar
    re.compile(
        r"\b([\d,]+(?:\.\d{1,2})?)\s*(?:rupees?|rs\.?|inr|khata|credit|udhaar|udhar)\b",
        re.IGNORECASE,
    ),
)


def _get_field(obj: Any, key: str, default: Any = None) -> Any:
    if isinstance(obj, dict):
        return obj.get(key, default)
    return getattr(obj, key, default)


def _normalize_iso_date(value: Any) -> str:
    raw = str(value or "").strip()
    if not raw:
        return ""
    candidate = raw[:10] if len(raw) >= 10 and raw[4] == "-" and raw[7] == "-" else raw
    for fmt in ("%Y-%m-%d", "%d %b %Y", "%d %B %Y", "%d/%m/%Y"):
        try:
            return datetime.datetime.strptime(candidate, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return raw


def _to_paise(entry: Any, paise_key: str = "amount_paise", rupee_key: str = "amount") -> int:
    raw_paise = _get_field(entry, paise_key)
    if raw_paise is not None and not isinstance(raw_paise, bool) and isinstance(raw_paise, int):
        return raw_paise
    raw_rupees = _get_field(entry, rupee_key, 0)
    converted = rupees_to_paise(raw_rupees)
    return converted if converted is not None else 0


def _extract_khata_tags(tags: List[str]) -> List[str]:
    """Return normalized khata IDs referenced via `#khata:<id>` tags."""
    out: List[str] = []
    for raw in tags:
        s = raw.strip()
        if s.lower().startswith("#khata:"):
            val = s[7:].strip().lower()
            if val:
                out.append(val)
    return out


def _is_confirmed_logbook_entry(tags: List[str]) -> bool:
    for raw in tags:
        low = raw.strip().lower()
        if low in ("#confirmed:false", "#draft"):
            return False
    return True


def _clean_candidate_name(raw_name: str) -> Optional[str]:
    cleaned = " ".join((raw_name or "").strip().strip(".,!?'\"").split())
    if not cleaned:
        return None
    words = [w for w in cleaned.split() if w.lower() not in _STOP_WORDS]
    if not words:
        return None
    candidate = " ".join(words).lower()
    if len(candidate) < 2 or candidate.isdigit():
        return None
    return candidate


def _extract_query_target(query: str) -> Tuple[Optional[str], Optional[int]]:
    """Extract optional target person name (lowercase) and amount in integer paise."""
    if not query or not isinstance(query, str):
        return None, None

    target_amount_paise: Optional[int] = None
    for pat in _AMOUNT_PATTERNS:
        m = pat.search(query)
        if m:
            paise = rupees_to_paise(m.group(1))
            if paise is not None and paise > 0:
                target_amount_paise = paise
                break

    target_person: Optional[str] = None
    for pat in _PERSON_PATTERNS:
        m = pat.search(query)
        if m:
            candidate = _clean_candidate_name(m.group(1))
            if candidate:
                target_person = candidate
                break

    return target_person, target_amount_paise


def _match_person(
    khata_people: List[Dict[str, Any]],
    query: str,
    target_person_query: Optional[str],
) -> Optional[Dict[str, Any]]:
    """Find a real person in `khata_people`. Returns None if unknown (never invents data)."""
    if not khata_people:
        return None

    # 1. Exact or substring match against extracted target_person_query
    if target_person_query:
        for p in khata_people:
            if p["name"].strip().lower() == target_person_query:
                return p
        for p in khata_people:
            name_low = p["name"].strip().lower()
            # Word-boundary match so "rao" matches "K. Rao" without matching "around"
            if re.search(rf"\b{re.escape(target_person_query)}\b", name_low):
                return p
        return None

    # 2. Fallback: check if any real khata party name appears verbatim in the query
    q_low = (query or "").strip().lower()
    if q_low:
        for p in khata_people:
            name_low = p["name"].strip().lower()
            if name_low and name_low in q_low:
                return p

    return None


def _is_khata_query(query: str, target_person_query: Optional[str]) -> bool:
    q = (query or "").lower()
    if target_person_query:
        return True
    return any(
        tok in q
        for tok in (
            "khata", "credit", "udhaar", "udhar", "receivable", "payable",
            "owe", "owes", "owed", "pending", "due", "repay", "repayment",
            "customer", "supplier",
        )
    )


def build_user_finance_snapshot(
    user_id: str,
    query: str = "",
    entries_override: Optional[List[Any]] = None,
    khata_override: Optional[List[Any]] = None,
) -> Dict[str, Any]:
    """Build a strict integer-paise snapshot from the user's real logbook and Khata.

    Deduplication rule:
        Each Khata cash repayment is checked against confirmed logbook entries by
        khata_id / `#khata:<id>` tag OR `(amount_paise, iso_date, direction)` so
        that Khata cash repayments are counted EXACTLY ONCE in cash flow.
    """
    raw_logbook = (
        entries_override
        if entries_override is not None
        else logbook_service.get_entries(user_id)
    )
    raw_khata = (
        khata_override
        if khata_override is not None
        else firestore_service.get_user_khata(user_id)
    )

    raw_logbook = list(raw_logbook or [])
    raw_khata = list(raw_khata or [])

    cash_in_paise = 0
    cash_out_paise = 0
    confirmed_logbook_count = 0
    draft_excluded_count = 0

    # Tracking structures for deduplicating Khata cash repayments against logbook entries
    # Exact payment IDs (e.g. #khata:p1 or khata_payment_id="p1")
    logbook_payment_ids: Dict[str, int] = {}
    # Parent khata IDs scoped by (khata_id, amount_paise, direction) so a ₹1,000 logbook
    # entry tagged #khata:k1 only deduplicates ONE ₹1,000 repayment on k1 (not a different ₹500 repayment)
    logbook_khata_id_sigs: Dict[Tuple[str, int, str], int] = {}
    # Fallback match by (amount_paise, iso_date, direction)
    logbook_cash_signatures: Dict[Tuple[int, str, str], int] = {}

    for entry in raw_logbook:
        raw_tags = _get_field(entry, "tags", []) or []
        tags = [t for t in raw_tags if isinstance(t, str)] if isinstance(raw_tags, list) else []

        if not _is_confirmed_logbook_entry(tags):
            draft_excluded_count += 1
            continue

        confirmed_logbook_count += 1
        amount_paise = _to_paise(entry, "amount_paise", "amount")
        entry_type = str(_get_field(entry, "type", "") or "").strip().lower()
        tx_meta = parse_tx_tags(tags)
        affects_cash = bool(tx_meta["affectsCash"])
        tag_dir = tx_meta["direction"]
        iso_date = _normalize_iso_date(_get_field(entry, "date", ""))

        # Collect any explicit khata/payment reference IDs on this logbook entry
        ref_ids: List[str] = _extract_khata_tags(tags)
        for field_name in ("khata_id", "khataId"):
            val = _get_field(entry, field_name)
            if val:
                ref_ids.append(str(val).strip().lower())
        payment_ref_ids: List[str] = []
        for field_name in ("khata_payment_id", "khataPaymentId"):
            val = _get_field(entry, field_name)
            if val:
                payment_ref_ids.append(str(val).strip().lower())

        if not affects_cash:
            continue

        if tag_dir == "in":
            direction = "in"
        elif tag_dir == "out":
            direction = "out"
        elif tag_dir == "none":
            continue
        elif entry_type == "income":
            direction = "in"
        elif entry_type == "expense":
            direction = "out"
        else:
            continue

        if direction == "in":
            cash_in_paise += amount_paise
        else:
            cash_out_paise += amount_paise

        if amount_paise > 0:
            for pid in payment_ref_ids:
                logbook_payment_ids[pid] = logbook_payment_ids.get(pid, 0) + 1
            for rid in ref_ids:
                ksig = (rid, amount_paise, direction)
                logbook_khata_id_sigs[ksig] = logbook_khata_id_sigs.get(ksig, 0) + 1
                # Also allow #khata:<payment_id> tag format
                logbook_payment_ids[rid] = logbook_payment_ids.get(rid, 0) + 1
            if iso_date:
                sig = (amount_paise, iso_date, direction)
                logbook_cash_signatures[sig] = logbook_cash_signatures.get(sig, 0) + 1

    # Aggregate Khata entries per person & deduplicate cash repayments
    khata_customer_receivable_paise = 0
    khata_supplier_payable_paise = 0
    khata_repayments_added_paise = 0
    khata_repayments_deduplicated_count = 0

    people_map: Dict[Tuple[str, str], Dict[str, Any]] = {}

    for k in raw_khata:
        k_id = str(_get_field(k, "id", "") or "").strip().lower()
        party_name = str(
            _get_field(k, "partyName")
            or _get_field(k, "party_name")
            or _get_field(k, "name")
            or "Unknown"
        ).strip() or "Unknown"
        k_type = str(_get_field(k, "type", "customer_credit") or "customer_credit").strip().lower()
        if k_type not in ("customer_credit", "supplier_credit"):
            k_type = "customer_credit"

        total_paise = _to_paise(k, "amount_paise", "amount")
        payments_raw = _get_field(k, "payments", []) or []
        payments_list = payments_raw if isinstance(payments_raw, list) else []

        payments_sum_paise = 0
        for p in payments_list:
            p_amount_paise = _to_paise(p, "amount_paise", "amount")
            payments_sum_paise += p_amount_paise
            p_id = str(_get_field(p, "id", "") or "").strip().lower()
            p_date = _normalize_iso_date(_get_field(p, "date", ""))
            repay_dir = "in" if k_type == "customer_credit" else "out"

            # Check if this cash repayment already exists in logbook (consume each match once)
            ksig = (k_id, p_amount_paise, repay_dir)
            sig = (p_amount_paise, p_date, repay_dir)

            matched_by_payment_id = bool(p_id) and logbook_payment_ids.get(p_id, 0) > 0
            matched_by_khata_tag = bool(k_id) and p_amount_paise > 0 and logbook_khata_id_sigs.get(ksig, 0) > 0
            matched_by_sig = bool(p_date) and p_amount_paise > 0 and logbook_cash_signatures.get(sig, 0) > 0

            if matched_by_payment_id:
                khata_repayments_deduplicated_count += 1
                logbook_payment_ids[p_id] -= 1
                if matched_by_khata_tag:
                    logbook_khata_id_sigs[ksig] -= 1
                if matched_by_sig:
                    logbook_cash_signatures[sig] -= 1
            elif matched_by_khata_tag:
                khata_repayments_deduplicated_count += 1
                logbook_khata_id_sigs[ksig] -= 1
                if matched_by_sig:
                    logbook_cash_signatures[sig] -= 1
            elif matched_by_sig:
                khata_repayments_deduplicated_count += 1
                logbook_cash_signatures[sig] -= 1
            else:
                # Real Khata cash repayment not yet in logbook -> count it ONCE
                if p_amount_paise > 0:
                    if repay_dir == "in":
                        cash_in_paise += p_amount_paise
                    else:
                        cash_out_paise += p_amount_paise
                    khata_repayments_added_paise += p_amount_paise

        paid_paise_field = _get_field(k, "paid_amount_paise")
        if paid_paise_field is not None and not isinstance(paid_paise_field, bool) and isinstance(paid_paise_field, int):
            paid_paise = paid_paise_field
        else:
            raw_paid = _get_field(k, "paidAmount", _get_field(k, "paid_amount", 0))
            converted_paid = rupees_to_paise(raw_paid)
            paid_paise = converted_paid if converted_paid is not None else 0

        if payments_sum_paise > paid_paise:
            paid_paise = payments_sum_paise

        balance_paise = max(0, total_paise - paid_paise)

        if k_type == "customer_credit":
            khata_customer_receivable_paise += balance_paise
        else:
            khata_supplier_payable_paise += balance_paise

        key = (party_name.lower(), k_type)
        bucket = people_map.get(key)
        if bucket is None:
            people_map[key] = {
                "name": party_name,
                "type": k_type,
                "total_paise": total_paise,
                "paid_paise": paid_paise,
                "balance_paise": balance_paise,
                "payments_count": len(payments_list),
            }
        else:
            bucket["total_paise"] += total_paise
            bucket["paid_paise"] += paid_paise
            bucket["balance_paise"] += balance_paise
            bucket["payments_count"] += len(payments_list)

    khata_people = sorted(
        people_map.values(),
        key=lambda p: (-p["balance_paise"], p["name"].lower()),
    )

    net_cash_paise = cash_in_paise - cash_out_paise
    has_logbook_data = confirmed_logbook_count > 0
    has_khata_data = len(raw_khata) > 0

    target_person_query, target_amount_paise = _extract_query_target(query)
    matched_person = _match_person(khata_people, query, target_person_query)

    # Build minimal compact context containing ONLY what the question needs
    lines: List[str] = []
    if has_logbook_data or khata_repayments_added_paise > 0:
        lines.append(
            f"Real Cash Flow (confirmed, Khata repayments counted once): "
            f"Cash In {format_paise_inr(cash_in_paise)}, "
            f"Cash Out {format_paise_inr(cash_out_paise)}, "
            f"Net Cash {format_paise_inr(net_cash_paise)}."
        )
    else:
        lines.append("Real Cash Flow: No confirmed logbook entries found.")

    if _is_khata_query(query, target_person_query):
        if has_khata_data:
            lines.append(
                f"Khata Totals: Customer Receivable {format_paise_inr(khata_customer_receivable_paise)}, "
                f"Supplier Payable {format_paise_inr(khata_supplier_payable_paise)}."
            )
        else:
            lines.append("Khata Totals: No Khata entries found.")

        if matched_person is not None:
            role_label = "owes user" if matched_person["type"] == "customer_credit" else "owed by user"
            lines.append(
                f"Matched Person ({matched_person['name']}): "
                f"Total {format_paise_inr(matched_person['total_paise'])}, "
                f"Paid {format_paise_inr(matched_person['paid_paise'])}, "
                f"Balance {format_paise_inr(matched_person['balance_paise'])} ({role_label}), "
                f"Payments {matched_person['payments_count']}."
            )
        elif target_person_query:
            lines.append(
                f"Requested person '{target_person_query}' is NOT found in Khata. Do not invent a balance."
            )

        if target_amount_paise is not None:
            lines.append(f"Requested credit/amount in query: {format_paise_inr(target_amount_paise)}.")

    compact_context_text = "\n".join(lines)

    return {
        "user_id": user_id,
        "has_logbook_data": has_logbook_data,
        "has_khata_data": has_khata_data,
        "confirmed_logbook_count": confirmed_logbook_count,
        "draft_excluded_count": draft_excluded_count,
        "cash_in_paise": cash_in_paise,
        "cash_out_paise": cash_out_paise,
        "net_cash_paise": net_cash_paise,
        "cash_in_display": format_paise_inr(cash_in_paise),
        "cash_out_display": format_paise_inr(cash_out_paise),
        "net_cash_display": format_paise_inr(net_cash_paise),
        "khata_customer_receivable_paise": khata_customer_receivable_paise,
        "khata_supplier_payable_paise": khata_supplier_payable_paise,
        "khata_customer_receivable_display": format_paise_inr(khata_customer_receivable_paise),
        "khata_supplier_payable_display": format_paise_inr(khata_supplier_payable_paise),
        "khata_repayments_added_paise": khata_repayments_added_paise,
        "khata_repayments_deduplicated_count": khata_repayments_deduplicated_count,
        "khata_people": khata_people,
        "target_person_query": target_person_query,
        "target_amount_paise": target_amount_paise,
        "matched_person": matched_person,
        "compact_context_text": compact_context_text,
    }
