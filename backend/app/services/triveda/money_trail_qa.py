"""TriVeda Money Trail Q&A Service.

Answers plain-language questions about where money came from, where it went,
and cash mismatches using **confirmed logbook entries only** and exact
integer-paise INR formatting.

Guarantees:
- Excludes `#confirmed:false` and `#draft` entries.
- Parses `#tx:`, `#dir:`, `#pay:`, `#party:` tags (missing -> "Unknown", never guesses).
- Pure integer-paise arithmetic via `app.services.triveda.money`.
- Shares party names ONLY when explicitly asked.
- Never guesses why cash is short; reports the exact difference as unexplained.
- Applies the verdict-flip mismatch rule:
  * mismatch flips verdict -> ABSTAIN
  * mismatch does NOT flip verdict -> keep verdict + unexplained mismatch warning
- Never depends on `money_trail.py` (reads `logbook_service` directly to avoid race conditions).
"""

from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Tuple

from app.services.logbook_service import NON_PNL_TX_TYPES, logbook_service
from app.services.triveda.money import ensure_int_paise, format_paise_inr, rupees_to_paise

UNKNOWN = "Unknown"

# ---------------------------------------------------------------------------
# Query intent patterns
# ---------------------------------------------------------------------------

_INFLOW_PATTERNS: Tuple[str, ...] = (
    "where did my money come from",
    "where does my money come from",
    "where my money came from",
    "sources of money",
    "source of money",
    "income sources",
    "income source",
    "money in",
    "who paid me",
    "from whom did i receive",
    "money trail",
    "డబ్బు ఎక్కడి నుండి వచ్చింది",
    "पैसा कहां से आया",
    "पैसे कहां से आए",
)

_OUTFLOW_PATTERNS: Tuple[str, ...] = (
    "where did my money go",
    "where does my money go",
    "where is my money going",
    "where my money went",
    "where did i spend",
    "where am i spending",
    "spending breakdown",
    "expense breakdown",
    "money out",
    "who did i pay",
    "to whom did i pay",
    "whom did i pay",
    "డబ్బు ఎక్కడికి పోయింది",
    "पैसा कहां गया",
    "पैसे कहां गए",
)

_CASH_SHORT_PATTERNS: Tuple[str, ...] = (
    "why is cash short",
    "why cash is short",
    "cash is short",
    "cash short",
    "cash mismatch",
    "counted cash",
    "cash difference",
    "నగదు తక్కువ",
    "नकद कम",
    "कैश कम",
)

_PARTY_WORD_RE = re.compile(
    r"\b(who|whom|from whom|to whom|part(?:y|ies)|suppliers?|customers?|names?)\b",
    re.IGNORECASE,
)

_PARTY_INDIC_TOKENS: Tuple[str, ...] = (
    "ఎవరు",
    "ఎవరికి",
    "ఎవరి నుండి",
    "పేరు",
    "పేర్లు",
    "किसने",
    "किसे",
    "किसको",
    "किससे",
    "नाम",
)


def is_money_trail_query(query: str) -> bool:
    """Return True if the query asks about money sources, spending, or cash mismatch."""
    if not query or not isinstance(query, str):
        return False
    norm = " ".join(query.strip().lower().split())
    if not norm:
        return False
    for phrase in _INFLOW_PATTERNS:
        if phrase in norm:
            return True
    for phrase in _OUTFLOW_PATTERNS:
        if phrase in norm:
            return True
    for phrase in _CASH_SHORT_PATTERNS:
        if phrase in norm:
            return True
    return False


def _explicitly_asks_for_parties(query: str) -> bool:
    """Return True ONLY when the user explicitly asks for party/supplier/customer names."""
    if not query or not isinstance(query, str):
        return False
    if _PARTY_WORD_RE.search(query):
        return True
    for token in _PARTY_INDIC_TOKENS:
        if token in query:
            return True
    return False


def _classify_money_trail_intent(query: str) -> str:
    norm = " ".join((query or "").strip().lower().split())
    if any(p in norm for p in _CASH_SHORT_PATTERNS):
        return "cash_short"
    ask_in = any(p in norm for p in _INFLOW_PATTERNS)
    ask_out = any(p in norm for p in _OUTFLOW_PATTERNS)
    if ask_in and ask_out:
        return "overview"
    if ask_in:
        return "inflow"
    if ask_out:
        return "outflow"
    return "overview"


# ---------------------------------------------------------------------------
# Entry extraction & tag parsing
# ---------------------------------------------------------------------------

def _get_field(entry: Any, key: str, default: Any = None) -> Any:
    if isinstance(entry, dict):
        return entry.get(key, default)
    return getattr(entry, key, default)


def _parse_entry_tags(tags: Optional[List[str]]) -> Dict[str, Any]:
    """Parse `#tx:`, `#dir:`, `#pay:`, `#party:` and confirmation tags.

    Missing metadata tags default strictly to `"Unknown"` (never guessed).
    Entries tagged `#confirmed:false` or `#draft` are marked unconfirmed.
    """
    tx_type = UNKNOWN
    direction = UNKNOWN
    payment_method = UNKNOWN
    party = UNKNOWN
    confirmed = True

    if isinstance(tags, list):
        for raw in tags:
            if not isinstance(raw, str):
                continue
            cleaned = raw.strip()
            low = cleaned.lower()
            if low == "#draft" or low == "#confirmed:false":
                confirmed = False
            elif low == "#confirmed:true":
                confirmed = True
            elif low.startswith("#tx:"):
                val = cleaned[4:].strip()
                tx_type = val if val else UNKNOWN
            elif low.startswith("#dir:"):
                val = cleaned[5:].strip().lower()
                direction = val if val else UNKNOWN
            elif low.startswith("#pay:"):
                val = cleaned[5:].strip()
                payment_method = val if val else UNKNOWN
            elif low.startswith("#party:"):
                val = cleaned[7:].strip()
                party = val if val else UNKNOWN

    return {
        "tx_type": tx_type,
        "direction": direction,
        "payment_method": payment_method,
        "party": party,
        "confirmed": confirmed,
    }


def _add_bucket(buckets: Dict[str, int], key: str, amount_paise: int) -> None:
    label = key if key else UNKNOWN
    buckets[label] = buckets.get(label, 0) + amount_paise


def _sort_buckets(buckets: Dict[str, int]) -> Dict[str, int]:
    return dict(sorted(buckets.items(), key=lambda kv: (-kv[1], kv[0])))


def _format_breakdown_lines(buckets: Dict[str, int]) -> str:
    if not buckets:
        return "none (₹0.00)"
    parts = [f"{k}: {format_paise_inr(v)}" for k, v in buckets.items()]
    return "; ".join(parts)


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

def build_money_trail_answer(
    user_id: str,
    query: str,
    language: str = "en",
    counted_cash_paise: Optional[int] = None,
    bill_due_paise: int = 0,
    entries_override: Optional[List[Any]] = None,
) -> Dict[str, Any]:
    """Compute a grounded, exact-paise Money Trail Q&A response from confirmed entries."""
    ensure_int_paise(bill_due_paise, "bill_due_paise")
    if counted_cash_paise is not None:
        ensure_int_paise(counted_cash_paise, "counted_cash_paise")

    lang = (language or "en").strip().lower()
    raw_entries = entries_override if entries_override is not None else logbook_service.get_entries(user_id)

    intent = _classify_money_trail_intent(query)
    include_parties = _explicitly_asks_for_parties(query)

    confirmed_count = 0
    excluded_draft_count = 0
    money_in_paise = 0
    money_out_paise = 0

    in_by_category: Dict[str, int] = {}
    in_by_payment: Dict[str, int] = {}
    in_by_party: Dict[str, int] = {}

    out_by_category: Dict[str, int] = {}
    out_by_payment: Dict[str, int] = {}
    out_by_party: Dict[str, int] = {}

    for entry in raw_entries or []:
        tags = _get_field(entry, "tags", [])
        meta = _parse_entry_tags(tags)
        if not meta["confirmed"]:
            excluded_draft_count += 1
            continue

        amount_paise = rupees_to_paise(_get_field(entry, "amount"))
        if amount_paise is None or amount_paise <= 0:
            continue

        confirmed_count += 1

        tx_low = meta["tx_type"].lower()
        dir_low = meta["direction"].lower()

        # Credit sales / `#dir:none` do not move cash right now
        if tx_low == "credit_sale" or dir_low == "none":
            continue

        entry_type = str(_get_field(entry, "type", "") or "").strip().lower()
        if dir_low == "in":
            is_inflow = True
        elif dir_low == "out":
            is_inflow = False
        elif entry_type == "income":
            is_inflow = True
        elif entry_type == "expense":
            is_inflow = False
        else:
            continue

        category = str(_get_field(entry, "category", "") or "").strip() or UNKNOWN
        payment = meta["payment_method"]
        party = meta["party"]

        # Track non-PnL tx types transparently if tagged, while keeping category bucket exact
        if meta["tx_type"] != UNKNOWN and meta["tx_type"].lower() in NON_PNL_TX_TYPES:
            category = f"{category} ({meta['tx_type']})"

        if is_inflow:
            money_in_paise += amount_paise
            _add_bucket(in_by_category, category, amount_paise)
            _add_bucket(in_by_payment, payment, amount_paise)
            if include_parties:
                _add_bucket(in_by_party, party, amount_paise)
        else:
            money_out_paise += amount_paise
            _add_bucket(out_by_category, category, amount_paise)
            _add_bucket(out_by_payment, payment, amount_paise)
            if include_parties:
                _add_bucket(out_by_party, party, amount_paise)

    in_by_category = _sort_buckets(in_by_category)
    in_by_payment = _sort_buckets(in_by_payment)
    in_by_party = _sort_buckets(in_by_party) if include_parties else {}

    out_by_category = _sort_buckets(out_by_category)
    out_by_payment = _sort_buckets(out_by_payment)
    out_by_party = _sort_buckets(out_by_party) if include_parties else {}

    expected_net_paise = money_in_paise - money_out_paise

    # Cash mismatch & verdict-flip rule
    mismatch_paise: Optional[int] = None
    mismatch_display: Optional[str] = None
    verdict: Optional[str] = None
    verdict_flip = False
    warning: Optional[str] = None

    if counted_cash_paise is not None:
        mismatch_paise = counted_cash_paise - expected_net_paise
        mismatch_display = format_paise_inr(mismatch_paise)

        counted_verdict = "INFORM" if (counted_cash_paise - bill_due_paise) >= 0 else "WARN"
        expected_verdict = "INFORM" if (expected_net_paise - bill_due_paise) >= 0 else "WARN"

        if mismatch_paise != 0:
            if counted_verdict != expected_verdict:
                verdict_flip = True
                verdict = "ABSTAIN"
                warning = (
                    f"ABSTAIN: Unexplained cash mismatch of {mismatch_display} "
                    f"(counted {format_paise_inr(counted_cash_paise)} vs expected {format_paise_inr(expected_net_paise)}) "
                    f"flips the decision verdict between {expected_verdict} and {counted_verdict}. "
                    "The difference is unexplained; recount cash and verify confirmed entries before acting."
                )
            else:
                verdict_flip = False
                verdict = counted_verdict
                warning = (
                    f"WARNING: Unexplained cash mismatch of {mismatch_display} "
                    f"(counted {format_paise_inr(counted_cash_paise)} vs expected {format_paise_inr(expected_net_paise)}). "
                    "The difference is unexplained; verdict remains unchanged at "
                    f"{verdict} based on bill due {format_paise_inr(bill_due_paise)}."
                )
        else:
            verdict = counted_verdict
            verdict_flip = False
            warning = None

    # Build grounded plain-language reply
    lines: List[str] = []
    if intent == "inflow":
        lines.append(
            f"Money In (confirmed entries only): {format_paise_inr(money_in_paise)}."
        )
        lines.append(f"By category: {_format_breakdown_lines(in_by_category)}.")
        lines.append(f"By payment method: {_format_breakdown_lines(in_by_payment)}.")
        if include_parties:
            lines.append(f"By party: {_format_breakdown_lines(in_by_party)}.")
    elif intent == "outflow":
        lines.append(
            f"Money Out (confirmed entries only): {format_paise_inr(money_out_paise)}."
        )
        lines.append(f"By category: {_format_breakdown_lines(out_by_category)}.")
        lines.append(f"By payment method: {_format_breakdown_lines(out_by_payment)}.")
        if include_parties:
            lines.append(f"By party: {_format_breakdown_lines(out_by_party)}.")
    elif intent == "cash_short":
        lines.append(
            f"Expected cash from confirmed entries: {format_paise_inr(expected_net_paise)} "
            f"(In {format_paise_inr(money_in_paise)} - Out {format_paise_inr(money_out_paise)})."
        )
        if counted_cash_paise is not None and mismatch_display is not None:
            if mismatch_paise == 0:
                lines.append(
                    f"Counted cash ({format_paise_inr(counted_cash_paise)}) matches expected cash exactly."
                )
            else:
                lines.append(
                    f"Counted cash ({format_paise_inr(counted_cash_paise)}) differs from expected cash "
                    f"by {mismatch_display}. This difference is unexplained — I cannot guess the cause."
                )
        else:
            lines.append(
                "No physical counted cash amount was provided. To check any difference, please recount and enter the physical cash amount. "
                "I cannot guess why cash may be short."
            )
    else:
        lines.append(
            f"Money Trail (confirmed entries only): In {format_paise_inr(money_in_paise)}, "
            f"Out {format_paise_inr(money_out_paise)}, Net {format_paise_inr(expected_net_paise)}."
        )
        lines.append(f"In by category: {_format_breakdown_lines(in_by_category)}.")
        lines.append(f"In by payment method: {_format_breakdown_lines(in_by_payment)}.")
        if include_parties:
            lines.append(f"In by party: {_format_breakdown_lines(in_by_party)}.")
        lines.append(f"Out by category: {_format_breakdown_lines(out_by_category)}.")
        lines.append(f"Out by payment method: {_format_breakdown_lines(out_by_payment)}.")
        if include_parties:
            lines.append(f"Out by party: {_format_breakdown_lines(out_by_party)}.")

    if excluded_draft_count > 0:
        lines.append(
            f"Note: {excluded_draft_count} draft/unconfirmed "
            f"{'entry was' if excluded_draft_count == 1 else 'entries were'} excluded."
        )

    if warning:
        lines.append(warning)
    elif verdict is not None:
        lines.append(f"Verdict: {verdict} (bill due {format_paise_inr(bill_due_paise)}).")

    reply_en = "\n".join(lines)

    # Compact localized lead-in for Telugu / Hindi while preserving exact figures
    if lang == "te":
        reply_localized = f"ధృవీకరించిన నమోదుల ఆధారంగా:\n{reply_en}"
    elif lang == "hi":
        reply_localized = f"पुष्ट प्रविष्टियों के आधार पर:\n{reply_en}"
    else:
        reply_localized = reply_en

    # Structured context block for live LLM prompt injection
    ctx_lines = [
        "[MONEY_TRAIL_CONTEXT — EXACT INTEGER-PAISE CONFIRMED FIGURES ONLY]",
        f"intent={intent}",
        f"confirmed_entries={confirmed_count}",
        f"excluded_draft_entries={excluded_draft_count}",
        f"money_in={format_paise_inr(money_in_paise)}",
        f"money_out={format_paise_inr(money_out_paise)}",
        f"expected_net={format_paise_inr(expected_net_paise)}",
        f"in_by_category={_format_breakdown_lines(in_by_category)}",
        f"in_by_payment={_format_breakdown_lines(in_by_payment)}",
        f"out_by_category={_format_breakdown_lines(out_by_category)}",
        f"out_by_payment={_format_breakdown_lines(out_by_payment)}",
        f"parties_included={include_parties}",
    ]
    if include_parties:
        ctx_lines.append(f"in_by_party={_format_breakdown_lines(in_by_party)}")
        ctx_lines.append(f"out_by_party={_format_breakdown_lines(out_by_party)}")
    else:
        ctx_lines.append("RULE: Do NOT disclose party/supplier/customer names.")
    if counted_cash_paise is not None:
        ctx_lines.append(f"counted_cash={format_paise_inr(counted_cash_paise)}")
        ctx_lines.append(f"mismatch={mismatch_display}")
        ctx_lines.append(f"verdict={verdict}")
        ctx_lines.append(f"verdict_flip={verdict_flip}")
        if mismatch_paise != 0:
            ctx_lines.append(
                "RULE: Cash difference is UNEXPLAINED. Never guess or speculate about its cause."
            )
    if intent == "cash_short":
        ctx_lines.append(
            "RULE: Never guess why cash is short. Explicitly state any difference is unexplained."
        )
    ctx_lines.append("[/MONEY_TRAIL_CONTEXT]")
    prompt_context = "\n".join(ctx_lines)

    return {
        "is_money_trail": True,
        "intent": intent,
        "parties_included": include_parties,
        "currency": "INR",
        "confirmed_count": confirmed_count,
        "excluded_draft_count": excluded_draft_count,
        "money_in_paise": money_in_paise,
        "money_in_display": format_paise_inr(money_in_paise),
        "money_out_paise": money_out_paise,
        "money_out_display": format_paise_inr(money_out_paise),
        "expected_net_paise": expected_net_paise,
        "expected_net_display": format_paise_inr(expected_net_paise),
        "in_by_category": in_by_category,
        "in_by_payment": in_by_payment,
        "out_by_category": out_by_category,
        "out_by_payment": out_by_payment,
        "in_by_party": in_by_party,
        "out_by_party": out_by_party,
        "counted_cash_paise": counted_cash_paise,
        "bill_due_paise": bill_due_paise,
        "mismatch_paise": mismatch_paise,
        "mismatch_display": mismatch_display,
        "verdict": verdict,
        "verdict_flip": verdict_flip,
        "warning": warning,
        "reply": reply_localized,
        "reply_te": f"ధృవీకరించిన నమోదుల ఆధారంగా:\n{reply_en}",
        "prompt_context": prompt_context,
        "source_tag": "money_trail_qa",
    }
