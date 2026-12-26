"""TriVeda Direct Finance Q&A Service (Khata / Credit / Lending).

Provides deterministic, grounded answers for credit, khata, and lending
questions using ONLY verified backend snapshot figures.

Guarantees:
- Separates lending cash vs giving goods on credit.
- If a query says "khata" / "give ... to <person>" without specifying cash
  loan vs goods on credit, asks first (starts with "Not yet").
- Starts every answer with localized Yes / No / Not yet (en, te, hi),
  followed by exact figures and a concise reason.
- Never invents missing logbook data or missing Khata records.
- Mentions bank/scheme loans ONLY when the user explicitly asks about loans.
- Appends a transparent note explaining why AI is unavailable when used as
  an offline fallback.
"""

from __future__ import annotations

import re
from typing import Any, Dict, Iterable, List, Optional, Tuple

from app.services.triveda.money import format_paise_inr, rupees_to_paise

# ---------------------------------------------------------------------------
# Multilingual detection & extraction patterns
# ---------------------------------------------------------------------------

_KHATA_LENDING_PHRASES: Tuple[str, ...] = (
    "khata",
    "udhaar",
    "udhar",
    "hand loan",
    "personal loan to",
    "cash loan",
    "lend",
    "lending",
    "credit to",
    "credit for",
    "goods on credit",
    "sell on credit",
    "give credit",
    "give loan",
    "on credit",
    # Telugu
    "ఖాతా",
    "అప్పు",
    "బాకీ",
    "రుణం ఇవ్వ",
    "డబ్బు ఇవ్వ",
    "నగదు ఇవ్వ",
    "ఇవ్వవచ్చా",
    "ఇవ్వొచ్చా",
    "ఇస్తే",
    # Hindi
    "खाता",
    "उधार",
    "उधारी",
    "कर्ज दे",
    "पैसा दे",
    "पैसे दे",
    "नकद दे",
    "दे सकता",
    "दे सकती",
    "दे दूं",
    "दे दूँ",
)

_GIVE_TO_PERSON_RE = re.compile(
    r"\b(?:give|lend|extend|grant|advance|offer)\b[^?.!]{0,40}\b(?:to|for)\s+([a-z][a-z'’.-]*)",
    re.IGNORECASE,
)

_CASH_LOAN_RE = re.compile(
    r"\b(cash|lend|lending|hand\s*loan|cash\s*loan|money\s*loan|borrow(?:ed)?\s+cash)\b",
    re.IGNORECASE,
)
_CASH_LOAN_INDIC: Tuple[str, ...] = (
    "నగదు",
    "డబ్బు అప్పు",
    "చేబదులు",
    "నగదు అప్పు",
    "नकद",
    "कैश",
    "पैसे उधार",
    "नकद उधार",
    "नकद कर्ज",
    "उधार पैसा",
    "उधार पैसे",
)

_GOODS_CREDIT_RE = re.compile(
    r"\b(goods|items?|stock|grocer(?:y|ies)|ration|products?|material|inventory|supplies)\b",
    re.IGNORECASE,
)
_GOODS_CREDIT_INDIC: Tuple[str, ...] = (
    "సరుకులు",
    "వస్తువులు",
    "సామాను",
    "किराना",
    "सामान",
    "माल",
    "राशन",
    "वस्तु",
)

_AMOUNT_PATTERN = re.compile(
    r"(?:₹|rs\.?|inr)?\s*((?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d{1,2})?)\s*(k|thousand|lakh|lac)?\b",
    re.IGNORECASE,
)

_PERSON_EN_RE = re.compile(
    r"\b(?:to|for)\s+([a-z][a-z'’.-]{1,30})\b",
    re.IGNORECASE,
)
_PERSON_INDIC_RE = re.compile(
    r"([\u0c00-\u0c7f\u0900-\u097f]{2,30})\s*(?:కు|కి|కోసం|को|के\s+लिए)"
)

_STOP_NAMES = {
    "a",
    "an",
    "the",
    "my",
    "me",
    "him",
    "her",
    "them",
    "us",
    "you",
    "someone",
    "anyone",
    "somebody",
    "anybody",
    "everyone",
    "cash",
    "credit",
    "khata",
    "loan",
    "goods",
    "stock",
    "items",
    "customer",
    "customers",
    "supplier",
    "suppliers",
    "vendor",
    "vendors",
    "friend",
    "neighbor",
    "neighbour",
    "person",
    "people",
    "shop",
    "store",
    "today",
    "now",
    "tomorrow",
    "week",
    "month",
    "rupees",
    "rs",
    "inr",
    "money",
}

_VERDICT_PREFIX: Dict[str, Dict[str, str]] = {
    "en": {"yes": "Yes", "no": "No", "not_yet": "Not yet"},
    "te": {"yes": "అవును", "no": "కాదు", "not_yet": "ఇంకా కాదు"},
    "hi": {"yes": "हाँ", "no": "नहीं", "not_yet": "अभी नहीं"},
}


# ---------------------------------------------------------------------------
# Public detection helpers
# ---------------------------------------------------------------------------


def _normalize_lang(language: Optional[str]) -> str:
    code = (language or "en").strip().lower()
    if code.startswith("te"):
        return "te"
    if code.startswith("hi"):
        return "hi"
    return "en"


def is_khata_or_lending_query(query: Optional[str]) -> bool:
    """Return True if the query asks about khata, credit, udhaar, or lending to a person."""
    if not query or not isinstance(query, str):
        return False
    norm = " ".join(query.strip().lower().split())
    if not norm:
        return False
    if any(phrase in norm for phrase in _KHATA_LENDING_PHRASES):
        return True
    match = _GIVE_TO_PERSON_RE.search(norm)
    if match:
        candidate = match.group(1).strip().lower()
        if candidate not in _STOP_NAMES:
            return True
    return False


def classify_credit_mode(query: str) -> str:
    """Return 'cash_loan', 'goods_credit', or 'ambiguous'."""
    norm = " ".join((query or "").strip().lower().split())
    if not norm:
        return "ambiguous"

    is_cash = bool(_CASH_LOAN_RE.search(norm)) or any(tok in norm for tok in _CASH_LOAN_INDIC)
    is_goods = bool(_GOODS_CREDIT_RE.search(norm)) or any(tok in norm for tok in _GOODS_CREDIT_INDIC)

    if is_cash and is_goods:
        return "ambiguous"
    if is_cash:
        return "cash_loan"
    if is_goods:
        return "goods_credit"
    return "ambiguous"


def extract_amount_paise(query: str) -> Optional[int]:
    """Extract the proposed rupee amount in integer paise, or None if absent."""
    if not query:
        return None
    for match in _AMOUNT_PATTERN.finditer(query):
        num_str = match.group(1).replace(",", "")
        unit = (match.group(2) or "").lower()
        base_paise = rupees_to_paise(num_str)
        if base_paise is None or base_paise <= 0:
            continue
        if unit in ("k", "thousand"):
            return base_paise * 1000
        if unit in ("lakh", "lac"):
            return base_paise * 100000
        return base_paise
    return None


def extract_person_name(query: str) -> Optional[str]:
    """Extract a recipient name from English/Telugu/Hindi phrasing, or None."""
    if not query:
        return None
    for match in _PERSON_EN_RE.finditer(query):
        raw = match.group(1).strip(".,!?\"' ")
        if raw.lower() not in _STOP_NAMES and len(raw) >= 2:
            return raw.title()
    indic_match = _PERSON_INDIC_RE.search(query)
    if indic_match:
        raw = indic_match.group(1).strip()
        if raw and raw.lower() not in _STOP_NAMES:
            return raw
    return None


# ---------------------------------------------------------------------------
# Snapshot reading helpers (resilient to Agent B's exact key names)
# ---------------------------------------------------------------------------


def _first_int(data: Dict[str, Any], keys: Iterable[str]) -> Optional[int]:
    for key in keys:
        val = data.get(key)
        if isinstance(val, int) and not isinstance(val, bool):
            return val
    return None


def _read_cash_state(snapshot: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    if not isinstance(snapshot, dict) or not snapshot:
        return {
            "has_logbook": False,
            "entry_count": 0,
            "money_in_paise": None,
            "money_out_paise": None,
            "net_cash_paise": None,
            "obligations_paise": 0,
            "safe_cash_paise": None,
            "missing_reason": "No confirmed logbook transactions found",
        }

    money_in = _first_int(snapshot, ("money_in_paise", "inflow_paise", "cash_in_paise", "total_in_paise"))
    money_out = _first_int(snapshot, ("money_out_paise", "outflow_paise", "cash_out_paise", "total_out_paise"))
    net_cash = _first_int(snapshot, ("net_cash_paise", "net_paise", "expected_net_paise"))
    if net_cash is None and money_in is not None and money_out is not None:
        net_cash = money_in - money_out

    entry_count = _first_int(
        snapshot,
        ("confirmed_count", "entry_count", "logbook_count", "transaction_count"),
    )
    if entry_count is None:
        entries = snapshot.get("entries")
        entry_count = len(entries) if isinstance(entries, list) else 0

    explicit_has_logbook = snapshot.get("has_logbook")
    if isinstance(explicit_has_logbook, bool):
        has_logbook = explicit_has_logbook
    else:
        has_logbook = entry_count > 0 or (money_in is not None and money_out is not None and (money_in != 0 or money_out != 0))

    obligations = _first_int(
        snapshot,
        ("obligations_paise", "bill_due_paise", "pending_bills_paise", "reserved_cash_paise"),
    )
    if obligations is None:
        obligations = 0

    safe_cash = _first_int(snapshot, ("spendable_cash_paise", "available_cash_paise", "safe_cash_paise"))
    if safe_cash is None and net_cash is not None:
        safe_cash = net_cash - obligations

    missing_reason: Optional[str] = None
    if not has_logbook or net_cash is None:
        missing_reason = (
            str(snapshot.get("missing_reason"))
            if snapshot.get("missing_reason")
            else "No confirmed logbook transactions found"
        )

    return {
        "has_logbook": has_logbook,
        "entry_count": entry_count,
        "money_in_paise": money_in,
        "money_out_paise": money_out,
        "net_cash_paise": net_cash,
        "obligations_paise": obligations,
        "safe_cash_paise": safe_cash,
        "missing_reason": missing_reason,
    }


def _find_khata_record(
    snapshot: Optional[Dict[str, Any]],
    person: Optional[str],
) -> Tuple[bool, Optional[int]]:
    """Return (found, balance_paise) for `person` without ever inventing data."""
    if not isinstance(snapshot, dict) or not person:
        return False, None

    target = person.strip().lower()

    # Optional pre-matched field
    matched = snapshot.get("matched_khata") or snapshot.get("party_khata")
    if isinstance(matched, dict):
        name = str(
            matched.get("name")
            or matched.get("party")
            or matched.get("customer")
            or matched.get("customerName")
            or ""
        ).strip().lower()
        if not name or name == target or target in name:
            bal = _first_int(
                matched,
                ("balance_paise", "due_paise", "pending_paise", "amount_paise"),
            )
            if bal is not None:
                return True, bal

    # Container lookup
    raw_khata = snapshot.get("khata_records")
    if raw_khata is None:
        raw_khata = snapshot.get("khata_by_party")
    if raw_khata is None:
        raw_khata = snapshot.get("khata")

    if isinstance(raw_khata, dict):
        for key, val in raw_khata.items():
            if str(key).strip().lower() == target:
                if isinstance(val, int) and not isinstance(val, bool):
                    return True, val
                if isinstance(val, dict):
                    bal = _first_int(
                        val,
                        ("balance_paise", "due_paise", "pending_paise", "amount_paise"),
                    )
                    if bal is not None:
                        return True, bal
                rupee_bal = rupees_to_paise(val)
                if rupee_bal is not None:
                    return True, rupee_bal
                return True, 0

    if isinstance(raw_khata, list):
        for item in raw_khata:
            if not isinstance(item, dict):
                continue
            name = str(
                item.get("name")
                or item.get("party")
                or item.get("customer")
                or item.get("customerName")
                or ""
            ).strip().lower()
            if name == target:
                bal = _first_int(
                    item,
                    ("balance_paise", "due_paise", "pending_paise", "amount_paise"),
                )
                if bal is None:
                    for k in ("balance", "due", "pending", "amount"):
                        if k in item:
                            bal = rupees_to_paise(item[k])
                            if bal is not None:
                                break
                return True, bal if bal is not None else 0

    return False, None


# ---------------------------------------------------------------------------
# Formatting helpers
# ---------------------------------------------------------------------------


def _format_cash_summary(cash: Dict[str, Any], lang: str) -> str:
    if not cash["has_logbook"] or cash["net_cash_paise"] is None:
        if lang == "te":
            return "నిర్ధారించిన లాగ్‌బుక్ లావాదేవీలు లేవు."
        if lang == "hi":
            return "कोई पुष्ट लॉगबुक लेनदेन नहीं मिला।"
        return "No confirmed logbook transactions found."

    in_str = format_paise_inr(cash["money_in_paise"] or 0)
    out_str = format_paise_inr(cash["money_out_paise"] or 0)
    net_str = format_paise_inr(cash["net_cash_paise"])
    obligations = cash["obligations_paise"]

    if lang == "te":
        base = f"లాగ్‌బుక్: ఆదాయం {in_str}, ఖర్చు {out_str}, నికర నగదు {net_str}."
        if obligations > 0:
            base += f" పెండింగ్ బాధ్యతలు {format_paise_inr(obligations)}."
        return base
    if lang == "hi":
        base = f"लॉगबुक: आवक {in_str}, खर्च {out_str}, शुद्ध नकदी {net_str}."
        if obligations > 0:
            base += f" बकाया देनदारी {format_paise_inr(obligations)}."
        return base

    base = f"Logbook: Cash in {in_str}, Cash out {out_str}, Net cash {net_str}."
    if obligations > 0:
        base += f" Pending obligations {format_paise_inr(obligations)}."
    return base


def _format_khata_note(
    person: Optional[str],
    khata_found: bool,
    khata_balance_paise: Optional[int],
    lang: str,
) -> str:
    if not person:
        return ""
    if khata_found and khata_balance_paise is not None:
        bal_str = format_paise_inr(khata_balance_paise)
        if lang == "te":
            return f"{person} ప్రస్తుత ఖాతా బ్యాలెన్స్: {bal_str}."
        if lang == "hi":
            return f"{person} का मौजूदा खाता बकाया: {bal_str}."
        return f"Existing Khata balance for {person}: {bal_str}."

    if lang == "te":
        return f"{person} కోసం ఇప్పటికే ఉన్న ఖాతా రికార్డు కనబడలేదు (No existing Khata record found for {person})."
    if lang == "hi":
        return f"{person} के लिए कोई मौजूदा खाता रिकॉर्ड नहीं मिला (No existing Khata record found for {person})."
    return f"No existing Khata record found for {person}."


def _format_ai_unavailable_note(ai_unavailable_reason: Optional[str], lang: str) -> str:
    reason = (ai_unavailable_reason or "").strip() or "AI provider unavailable"
    if lang == "te":
        return f"గమనిక: AI అందుబాటులో లేదు ({reason}). ఆఫ్‌లైన్ ధృవీకరించిన సమాధానం చూపబడుతోంది."
    if lang == "hi":
        return f"नोट: AI उपलब्ध नहीं है ({reason}). ऑफ़लाइन सत्यापित उत्तर दिखाया जा रहा है।"
    return f"Note: AI unavailable ({reason}). Showing grounded offline answer."


def _compose_localized(
    *,
    lang: str,
    verdict: str,
    mode: str,
    amount_paise: Optional[int],
    person: Optional[str],
    cash: Dict[str, Any],
    khata_found: bool,
    khata_balance_paise: Optional[int],
    ai_unavailable_note: Optional[str],
) -> str:
    prefix = _VERDICT_PREFIX[lang][verdict]
    amt_str = format_paise_inr(amount_paise) if amount_paise is not None else None
    cash_summary = _format_cash_summary(cash, lang)
    khata_note = _format_khata_note(person, khata_found, khata_balance_paise, lang)

    parts: List[str] = []

    if mode == "ambiguous":
        who_en = f" to {person}" if person else ""
        amt_en = f" {amt_str}" if amt_str else ""
        if lang == "te":
            who_te = f" {person} కు" if person else ""
            amt_te = f" {amt_str}" if amt_str else ""
            parts.append(
                f"{prefix} — ముందుగా స్పష్టం చేయండి: ఈ{amt_te} ఖాతా{who_te} నగదు అప్పు (cash loan) నా, లేక సరుకులు అప్పుగా ఇవ్వడం (goods on credit) నా?"
            )
            parts.append(
                "నగదు అప్పు ఇస్తే వెంటనే మీ చేతిలోని నగదు తగ్గుతుంది; సరుకుల అప్పు అయితే ఈరోజు నగదు తగ్గదు కానీ వర్కింగ్ క్యాపిటల్/బాకీలు పెరుగుతాయి."
            )
        elif lang == "hi":
            who_hi = f" {person} को" if person else ""
            amt_hi = f" {amt_str}" if amt_str else ""
            parts.append(
                f"{prefix} — पहले स्पष्ट करें: क्या यह{amt_hi} खाता{who_hi} नकद कर्ज (cash loan) है या सामान उधार (goods on credit)?"
            )
            parts.append(
                "नकद कर्ज देने पर आज ही नकदी कम होगी; सामान उधार देने पर आज नकदी नहीं घटेगी लेकिन कार्यशील पूंजी/बकाया बढ़ जाएगा।"
            )
        else:
            parts.append(
                f"{prefix} — please clarify first: is this{amt_en} khata{who_en} a cash loan or goods on credit?"
            )
            parts.append(
                "Lending cash reduces available cash immediately, while giving goods on credit does not reduce cash today (it increases receivables/working capital)."
            )
        parts.append(cash_summary)
        if khata_note:
            parts.append(khata_note)

    elif mode == "goods_credit":
        amt_txt = amt_str or ("this amount" if lang == "en" else "")
        if lang == "te":
            who_te = f" {person} కు" if person else ""
            parts.append(
                f"{prefix} — {amt_txt}{who_te} సరుకులు అప్పుగా ఇవ్వడం వల్ల ఈరోజు మీ నగదు తగ్గదు, కానీ రావాల్సిన బాకీలు (receivables) మరియు వర్కింగ్ క్యాపిటల్ ఒత్తిడి పెరుగుతుంది."
            )
        elif lang == "hi":
            who_hi = f" {person} को" if person else ""
            parts.append(
                f"{prefix} — {amt_txt}{who_hi} सामान उधार देने से आज आपकी नकदी कम नहीं होती, लेकिन बकाया (receivables) और कार्यशील पूंजी की जरूरत बढ़ती है।"
            )
        else:
            who_en = f" to {person}" if person else ""
            parts.append(
                f"{prefix} — giving {amt_txt} of goods on credit{who_en} does not reduce your cash today, though it increases receivables and ties up working capital."
            )
        parts.append(cash_summary)
        if khata_note:
            parts.append(khata_note)

    else:  # cash_loan
        if verdict == "not_yet":
            if lang == "te":
                parts.append(
                    f"{prefix} — మీ ధృవీకరించిన నగదు నిల్వ వివరాలు లేకుండా నగదు అప్పు సురక్షితమో కాదో చెప్పలేము."
                )
            elif lang == "hi":
                parts.append(
                    f"{prefix} — आपके पुष्ट नकद रिकॉर्ड के बिना यह तय नहीं किया जा सकता कि नकद कर्ज देना सुरक्षित है या नहीं।"
                )
            else:
                reason = cash.get("missing_reason") or "Confirmed logbook data is missing"
                parts.append(
                    f"{prefix} — cannot confirm if lending cash is safe because: {reason}."
                )
            parts.append(cash_summary)
            if khata_note:
                parts.append(khata_note)
        elif verdict == "yes":
            net_paise = cash["net_cash_paise"] or 0
            safe_paise = cash["safe_cash_paise"] if cash["safe_cash_paise"] is not None else net_paise
            after_paise = safe_paise - (amount_paise or 0)
            if lang == "te":
                parts.append(
                    f"{prefix} — {amt_str} నగదు అప్పు ఇచ్చిన తర్వాత కూడా సురక్షిత నగదు {format_paise_inr(after_paise)} మిగులుతుంది."
                )
            elif lang == "hi":
                parts.append(
                    f"{prefix} — {amt_str} नकद कर्ज देने के बाद भी सुरक्षित नकदी {format_paise_inr(after_paise)} बची रहती है।"
                )
            else:
                parts.append(
                    f"{prefix} — your current cash surplus covers {amt_str}, leaving {format_paise_inr(after_paise)} after accounting for pending obligations."
                )
            parts.append(cash_summary)
            if khata_note:
                parts.append(khata_note)
        else:  # no
            net_paise = cash["net_cash_paise"] or 0
            safe_paise = cash["safe_cash_paise"] if cash["safe_cash_paise"] is not None else net_paise
            shortfall_paise = (amount_paise or 0) - safe_paise
            if lang == "te":
                if amount_paise is not None and shortfall_paise > 0:
                    parts.append(
                        f"{prefix} — {amt_str} నగదు అప్పు ఇవ్వడానికి మీ సురక్షిత నగదు సరిపోదు (కొరత: {format_paise_inr(shortfall_paise)})."
                    )
                else:
                    parts.append(f"{prefix} — మీ ప్రస్తుత నగదు నిల్వ తక్కువగా ఉంది లేదా రుణాత్మకంగా ఉంది.")
            elif lang == "hi":
                if amount_paise is not None and shortfall_paise > 0:
                    parts.append(
                        f"{prefix} — {amt_str} नकद कर्ज देने के लिए सुरक्षित नकदी पर्याप्त नहीं है (कमी: {format_paise_inr(shortfall_paise)})।"
                    )
                else:
                    parts.append(f"{prefix} — आपकी वर्तमान शुद्ध नकदी कम या नकारात्मक है।")
            else:
                if amount_paise is not None and shortfall_paise > 0:
                    parts.append(
                        f"{prefix} — lending {amt_str} in cash exceeds your safe cash balance (shortfall: {format_paise_inr(shortfall_paise)})."
                    )
                else:
                    parts.append(
                        f"{prefix} — your current net cash balance is insufficient or negative to safely lend cash."
                    )
            parts.append(cash_summary)
            if khata_note:
                parts.append(khata_note)

    if ai_unavailable_note:
        parts.append(ai_unavailable_note)

    return " ".join(p for p in parts if p).strip()


# ---------------------------------------------------------------------------
# Main entry point
# ---------------------------------------------------------------------------


def build_khata_prompt_context(
    snapshot: Optional[Dict[str, Any]],
    query: str,
    language: str = "en",
) -> str:
    """Build strict grounding instructions for live LLM replies on khata/lending queries."""
    lang = _normalize_lang(language)
    mode = classify_credit_mode(query)
    amount_paise = extract_amount_paise(query)
    person = extract_person_name(query)
    cash = _read_cash_state(snapshot)
    khata_found, khata_balance_paise = _find_khata_record(snapshot, person)

    lines = [
        "KHATA_LENDING_CONTEXT (AUTHORITATIVE — DO NOT INVENT DATA):",
        f"- Detected mode: {mode}",
        f"- Requested amount: {format_paise_inr(amount_paise) if amount_paise is not None else 'Not specified'}",
        f"- Person: {person or 'Not specified'}",
        f"- {_format_cash_summary(cash, 'en')}",
    ]
    if person:
        lines.append(f"- {_format_khata_note(person, khata_found, khata_balance_paise, 'en')}")
    lines.extend(
        [
            "RESPONSE RULES:",
            f"- Start your reply with the exact localized verdict word for '{lang}' (en: Yes / No / Not yet; te: అవును / కాదు / ఇంకా కాదు; hi: हाँ / नहीं / अभी नहीं).",
            "- Separate lending cash vs giving goods on credit. If mode is 'ambiguous', start with 'Not yet' and ask first whether it is cash loan or goods on credit.",
            "- Use ONLY the backend figures above. Never invent missing transactions or Khata records.",
            "- Do NOT pitch or mention bank loans, MUDRA, EMI, or schemes unless the user explicitly asked about loans.",
        ]
    )
    return "\n".join(lines)


def answer_khata_or_lending_question(
    snapshot: Optional[Dict[str, Any]],
    query: str,
    language: str = "en",
    ai_unavailable_reason: Optional[str] = None,
) -> Dict[str, Any]:
    """Deterministically answer a khata, credit, or lending question."""
    lang = _normalize_lang(language)
    mode = classify_credit_mode(query)
    amount_paise = extract_amount_paise(query)
    person = extract_person_name(query)
    cash = _read_cash_state(snapshot)
    khata_found, khata_balance_paise = _find_khata_record(snapshot, person)

    # Determine verdict strictly from cash reality and ambiguity
    if mode == "ambiguous":
        verdict = "not_yet"
    elif mode == "goods_credit":
        # Giving goods on credit does not cut cash today; note receivables impact.
        # If no logbook exists at all, still say "Not yet" so we don't approve blindly.
        verdict = "yes" if cash["has_logbook"] else "not_yet"
    else:  # cash_loan
        if not cash["has_logbook"] or cash["net_cash_paise"] is None:
            verdict = "not_yet"
        else:
            safe_cash = cash["safe_cash_paise"] if cash["safe_cash_paise"] is not None else cash["net_cash_paise"]
            if amount_paise is None:
                verdict = "yes" if safe_cash > 0 else "no"
            elif safe_cash >= amount_paise and safe_cash >= 0:
                verdict = "yes"
            else:
                verdict = "no"

    ai_note_by_lang: Dict[str, Optional[str]] = {
        "en": _format_ai_unavailable_note(ai_unavailable_reason, "en") if ai_unavailable_reason is not None else None,
        "te": _format_ai_unavailable_note(ai_unavailable_reason, "te") if ai_unavailable_reason is not None else None,
        "hi": _format_ai_unavailable_note(ai_unavailable_reason, "hi") if ai_unavailable_reason is not None else None,
    }

    reply_en = _compose_localized(
        lang="en",
        verdict=verdict,
        mode=mode,
        amount_paise=amount_paise,
        person=person,
        cash=cash,
        khata_found=khata_found,
        khata_balance_paise=khata_balance_paise,
        ai_unavailable_note=ai_note_by_lang["en"],
    )
    reply_te = _compose_localized(
        lang="te",
        verdict=verdict,
        mode=mode,
        amount_paise=amount_paise,
        person=person,
        cash=cash,
        khata_found=khata_found,
        khata_balance_paise=khata_balance_paise,
        ai_unavailable_note=ai_note_by_lang["te"],
    )
    reply_hi = _compose_localized(
        lang="hi",
        verdict=verdict,
        mode=mode,
        amount_paise=amount_paise,
        person=person,
        cash=cash,
        khata_found=khata_found,
        khata_balance_paise=khata_balance_paise,
        ai_unavailable_note=ai_note_by_lang["hi"],
    )

    replies = {"en": reply_en, "te": reply_te, "hi": reply_hi}

    return {
        "verdict": verdict,
        "mode": mode,
        "amount_paise": amount_paise,
        "person": person,
        "khata_found": khata_found,
        "khata_balance_paise": khata_balance_paise,
        "money_in_paise": cash["money_in_paise"],
        "money_out_paise": cash["money_out_paise"],
        "net_cash_paise": cash["net_cash_paise"],
        "obligations_paise": cash["obligations_paise"],
        "has_logbook": cash["has_logbook"],
        "reply": replies[lang],
        "reply_en": reply_en,
        "reply_te": reply_te,
        "reply_hi": reply_hi,
        "prompt_context": build_khata_prompt_context(snapshot, query, language=lang),
        "ai_unavailable_note": ai_note_by_lang[lang],
    }
