"""TriVeda Stage 3 — Single FastAPI Context Bus (Deterministic Inter-Agent Routing).

NO LLM-to-LLM chat. Every inter-agent communication is a validated
``TrivedaSignal`` dict with integer paise costs and explicit provenance.

Routing rules:
- ``FINANCE_ADVISOR_AGENTS`` -> Finance Advisor context.
- ``BUSINESS_ADVISOR_AGENTS`` -> Business Advisor context.
- Any Business Advisor signal suggesting a purchase (``cost_paise > 0``) is
  forwarded to the Finance Advisor context and must pass Cash-Safety Decision
  before Action Optimization.

Priority order (lower number = higher priority):
1. ``cash_safety`` (``WARN`` / ``ABSTAIN`` / ``ASK`` gate)
2. ``supplier_blacklist`` & ``expiry_critical`` blocks
3. ``existing_stock`` (godown stock already OK / sufficient)
4. ``opportunity`` (wholesale / trend / weather / event)
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any, Dict, List, Optional, Tuple

from pydantic import BaseModel, ConfigDict, field_validator

from app.services.triveda import (
    actions,
    climate,
    decisions,
    expiry,
    godown,
    suppliers,
    trends,
    wholesale,
)
from app.services.triveda.money import ensure_int_paise, format_paise_inr

# Priority tiers (lower integer = higher priority)
PRIORITY_CASH_SAFETY = 1
PRIORITY_BLOCK = 2
PRIORITY_EXISTING_STOCK = 3
PRIORITY_OPPORTUNITY = 4

PRIORITY_ORDER: List[Dict[str, Any]] = [
    {"tier": PRIORITY_CASH_SAFETY, "name": "cash_safety"},
    {"tier": PRIORITY_BLOCK, "name": "supplier_blacklist_and_expiry_critical"},
    {"tier": PRIORITY_EXISTING_STOCK, "name": "existing_stock"},
    {"tier": PRIORITY_OPPORTUNITY, "name": "opportunity"},
]

FINANCE_ADVISOR_AGENTS = {
    "wholesale",
    "market_trend",
    "trend",
    "godown",
    "stock",
    "expiry",
    "supplier",
}

BUSINESS_ADVISOR_AGENTS = {
    "weather",
    "event",
    "climate",
    "event_weather",
}


def _normalize_confidence(value: Any) -> str:
    if isinstance(value, str):
        cleaned = value.strip().lower()
        if cleaned:
            return cleaned
    try:
        score = float(value)
        if score >= 0.8:
            return "high"
        if score >= 0.5:
            return "medium"
        return "low"
    except (TypeError, ValueError):
        return "medium"


class TrivedaSignal(BaseModel):
    """Canonical structured signal contract shared across all TriVeda agents."""

    model_config = ConfigDict(extra="allow")

    agent: str
    item: str
    message: str
    date: str
    valid_until: str
    source: str
    synthetic: bool
    cost_paise: int
    confidence: str

    # Optional routing / governance metadata
    blocked: bool = False
    block_reason: Optional[str] = None
    signal_type: Optional[str] = None
    supplier: Optional[str] = None
    priority_tier: int = PRIORITY_OPPORTUNITY

    @field_validator("cost_paise", mode="before")
    @classmethod
    def _validate_cost_paise(cls, value: Any) -> int:
        return ensure_int_paise(value, "cost_paise")

    @field_validator("confidence", mode="before")
    @classmethod
    def _validate_confidence(cls, value: Any) -> str:
        return _normalize_confidence(value)

    @field_validator("priority_tier")
    @classmethod
    def _validate_priority_tier(cls, value: int) -> int:
        if value < PRIORITY_CASH_SAFETY or value > PRIORITY_OPPORTUNITY:
            raise ValueError(
                f"priority_tier must be between {PRIORITY_CASH_SAFETY} and {PRIORITY_OPPORTUNITY}"
            )
        return value


def _match_agent_group(agent_name: str, group: set[str]) -> bool:
    norm = (agent_name or "").strip().lower()
    if not norm:
        return False
    if norm in group:
        return True
    return any(token in norm for token in group)


def route_signal(signal: TrivedaSignal | Dict[str, Any]) -> List[str]:
    """Deterministically route a signal to advisor contexts (no LLM chat).

    Business Advisor signals with a purchase suggestion (``cost_paise > 0``)
    are ALWAYS forwarded to the Finance Advisor context as well.
    """
    sig = signal if isinstance(signal, TrivedaSignal) else TrivedaSignal.model_validate(signal)
    destinations: List[str] = []

    is_business = _match_agent_group(sig.agent, BUSINESS_ADVISOR_AGENTS)
    is_finance = _match_agent_group(sig.agent, FINANCE_ADVISOR_AGENTS)

    if is_business:
        destinations.append("business_advisor")
        # Any suggested purchase from Business Advisor MUST forward to Finance Advisor.
        if (sig.cost_paise > 0 or sig.priority_tier == PRIORITY_CASH_SAFETY) and "finance_advisor" not in destinations:
            destinations.append("finance_advisor")
    elif sig.priority_tier == PRIORITY_CASH_SAFETY or is_finance:
        destinations.append("finance_advisor")
    else:
        destinations.append("finance_advisor")

    return destinations


def _items_match(a: str, b: str) -> bool:
    """Case-insensitive match handling single items and comma-separated event lists."""
    na = (a or "").strip().lower()
    nb = (b or "").strip().lower()
    if not na or not nb:
        return False
    if na == nb:
        return True
    tokens_a = [t.strip() for t in na.split(",") if t.strip()]
    tokens_b = [t.strip() for t in nb.split(",") if t.strip()]
    for ta in tokens_a:
        for tb in tokens_b:
            if ta == tb or ta in tb or tb in ta:
                return True
    return False


def _classify_priority_tier(raw: Dict[str, Any]) -> int:
    sig_type = str(raw.get("signal_type") or "").strip().lower()
    if sig_type == "cash_safety" or raw.get("agent") == "cash_safety":
        return PRIORITY_CASH_SAFETY
    if raw.get("blocked") or raw.get("blocks_restock") or raw.get("blocks_reorder"):
        return PRIORITY_BLOCK
    if str(raw.get("tier") or "").upper() == "BLACKLIST":
        return PRIORITY_BLOCK
    if str(raw.get("urgency") or "").upper() == "CRITICAL":
        return PRIORITY_BLOCK
    if sig_type == "existing_stock" or str(raw.get("status") or "").upper() == "OK":
        return PRIORITY_EXISTING_STOCK
    return PRIORITY_OPPORTUNITY


def _to_signal(raw: Dict[str, Any], default_date: str) -> TrivedaSignal:
    data = dict(raw)
    agent = str(data.get("agent") or "unknown")
    tier = _classify_priority_tier(data)

    blocked = bool(data.get("blocked", False))
    block_reason = data.get("block_reason")
    if not blocked:
        if str(data.get("tier") or "").upper() == "BLACKLIST" or data.get("blocks_restock"):
            blocked = True
            block_reason = block_reason or "supplier_blacklist"
        elif str(data.get("urgency") or "").upper() == "CRITICAL" or data.get("blocks_reorder"):
            blocked = True
            block_reason = block_reason or "expiry_critical"

    signal_type = data.get("signal_type")
    if not signal_type:
        if tier == PRIORITY_CASH_SAFETY:
            signal_type = "cash_safety"
        elif tier == PRIORITY_BLOCK:
            signal_type = block_reason or "block"
        elif tier == PRIORITY_EXISTING_STOCK:
            signal_type = "existing_stock"
        else:
            signal_type = "opportunity"

    data.update(
        {
            "agent": agent,
            "date": str(data.get("date") or default_date),
            "valid_until": str(data.get("valid_until") or default_date),
            "cost_paise": data.get("cost_paise", 0),
            "confidence": data.get("confidence", "medium"),
            "blocked": blocked,
            "block_reason": block_reason,
            "signal_type": signal_type,
            "priority_tier": tier,
        }
    )
    return TrivedaSignal.model_validate(data)


def run_prechecks(
    user_id: str,
    item: str,
    supplier: Optional[str] = None,
    reference_date: Optional[str] = None,
) -> Dict[str, Any]:
    """Check godown stock, FEFO expiry (CRITICAL <= 3d), and supplier BLACKLIST.

    Trend and event suggestions MUST run this pre-check before purchase evaluation.
    """
    ref_iso = reference_date or date.today().isoformat()
    block_reasons: List[str] = []
    stock_matches: List[Dict[str, Any]] = []
    expiry_blocks: List[Dict[str, Any]] = []
    supplier_blocks: List[Dict[str, Any]] = []
    existing_stock_ok = False

    # 1. Godown existing stock check
    for entry in godown.get_stock(user_id):
        if _items_match(item, entry["item"]):
            stock_matches.append(entry)
            if entry["status"] == "OK":
                existing_stock_ok = True

    # 2. FEFO expiry CRITICAL check (<= 3 days remaining)
    for batch in expiry.list_batches_fefo(user_id, reference_date=ref_iso):
        if batch["urgency"] == "CRITICAL" and _items_match(item, batch["item"]):
            expiry_blocks.append(batch)
            if "expiry_critical" not in block_reasons:
                block_reasons.append("expiry_critical")

    # 3. Supplier quality BLACKLIST check (by supplier name or item)
    supplier_norm = (supplier or "").strip().lower()
    for sup in suppliers.list_suppliers(user_id):
        if sup["tier"] != "BLACKLIST":
            continue
        name_match = bool(supplier_norm) and supplier_norm == sup["supplier"].strip().lower()
        item_match = any(
            _items_match(item, str(c.get("item", ""))) for c in sup.get("complaints", [])
        )
        if name_match or item_match:
            supplier_blocks.append(sup)
            if "supplier_blacklist" not in block_reasons:
                block_reasons.append("supplier_blacklist")

    return {
        "item": item,
        "supplier": supplier,
        "blocked": len(block_reasons) > 0,
        "block_reasons": block_reasons,
        "existing_stock_ok": existing_stock_ok,
        "stock_matches": stock_matches,
        "expiry_blocks": expiry_blocks,
        "supplier_blocks": supplier_blocks,
    }


def _apply_precheck_to_signal(
    sig: TrivedaSignal,
    user_id: str,
    reference_date: str,
) -> TrivedaSignal:
    """Annotate trend/event opportunity signals with pre-check outcomes."""
    if sig.priority_tier != PRIORITY_OPPORTUNITY:
        return sig
    is_trend_or_event = _match_agent_group(sig.agent, {"trend", "market_trend"}) or _match_agent_group(
        sig.agent, BUSINESS_ADVISOR_AGENTS
    )
    if not is_trend_or_event:
        return sig

    check = run_prechecks(
        user_id=user_id,
        item=sig.item,
        supplier=sig.supplier,
        reference_date=reference_date,
    )
    if check["blocked"]:
        reason = check["block_reasons"][0]
        return sig.model_copy(
            update={
                "blocked": True,
                "block_reason": reason,
                "priority_tier": PRIORITY_BLOCK,
                "signal_type": reason,
                "message": f"{sig.message} [BLOCKED by pre-check: {', '.join(check['block_reasons'])}]",
            }
        )
    if check["existing_stock_ok"]:
        return sig.model_copy(
            update={
                "priority_tier": PRIORITY_EXISTING_STOCK,
                "signal_type": "existing_stock",
                "message": f"{sig.message} [NOTE: existing godown stock is OK]",
            }
        )
    return sig


def evaluate_purchase_proposal(
    user_id: str,
    item: str,
    cost_paise: int,
    counted_cash_paise: Optional[int],
    bill_due_paise: int,
    possible_paid_paise: int = 0,
    supplier: Optional[str] = None,
    reference_date: Optional[str] = None,
    extra_uncertainties: Optional[List[Dict[str, Any]]] = None,
    source_agent: str = "wholesale",
    message: Optional[str] = None,
) -> Dict[str, Any]:
    """Run full pre-check -> Cash-Safety Decision -> Action Optimizer pipeline.

    Hard invariants:
    - ``advisors_can_override`` is ALWAYS ``False``.
    - If verdict is ``ABSTAIN`` -> ``spending_advice_allowed = False``, ``actions = []``.
    - If verdict is ``ASK`` -> ``must_ask_first = True`` with at most 1 question.
    - All monetary values are integer paise.
    """
    cost_int = ensure_int_paise(cost_paise, "cost_paise")
    bill_int = ensure_int_paise(bill_due_paise, "bill_due_paise")
    possible_paid_int = ensure_int_paise(possible_paid_paise, "possible_paid_paise")
    if counted_cash_paise is not None:
        ensure_int_paise(counted_cash_paise, "counted_cash_paise")

    ref_iso = reference_date or date.today().isoformat()

    # Step 1: Mandatory pre-checks (godown stock, FEFO expiry CRITICAL, supplier BLACKLIST)
    prechecks = run_prechecks(
        user_id=user_id,
        item=item,
        supplier=supplier,
        reference_date=ref_iso,
    )

    # Step 2: Build obligations & uncertainties for Cash-Safety Decision Agent
    obligations: List[Dict[str, Any]] = []
    uncertainties: List[Dict[str, Any]] = []

    if possible_paid_int > 0 and bill_int > 0:
        capped_paid = min(possible_paid_int, bill_int)
        uncertainties.append(
            {
                "id": "possible_bill_paid",
                "kind": "prior_payment",
                "label": f"Pending bill ({format_paise_inr(bill_int)}) with possible prior payment ({format_paise_inr(capped_paid)})",
                "question": (
                    f"Have you already paid {format_paise_inr(capped_paid)} "
                    f"toward the pending bill of {format_paise_inr(bill_int)}?"
                ),
                "due_date": ref_iso,
                "bill_paise": bill_int,
                "prior_payment_paise": capped_paid,
            }
        )
    elif bill_int > 0:
        obligations.append(
            {
                "id": "bill_due",
                "label": "Pending bill due",
                "amount_paise": bill_int,
                "date": ref_iso,
            }
        )

    if cost_int > 0:
        obligations.append(
            {
                "id": "proposed_purchase",
                "label": f"Proposed purchase: {item}",
                "amount_paise": cost_int,
                "date": ref_iso,
            }
        )

    if extra_uncertainties:
        uncertainties.extend(extra_uncertainties)

    # Step 3: Cash-Safety Decision Agent FIRST
    decision = decisions.assess_decision(
        user_id=user_id,
        payload={
            "counted_cash_paise": counted_cash_paise,
            "reliability": "verified" if counted_cash_paise is not None else "unreliable",
            "obligations": obligations,
            "uncertainties": uncertainties,
        },
    )
    verdict = decision["verdict"]
    paths = (decision.get("simulation") or {}).get("paths") or []

    # Step 4: Action Optimizer AFTER Cash-Safety Decision
    if prechecks["blocked"] or verdict == "ABSTAIN":
        action_eval = actions.evaluate_actions(
            verdict="ABSTAIN",
            scenario_paths=paths,
            candidate_actions=[],
        )
    else:
        candidate_actions = [
            {
                "id": "skip_purchase",
                "label": f"Skip/postpone {item} purchase to protect cash",
                "delta_paise": cost_int,
                "operational_penalty": 2,
            },
            {
                "id": "half_batch",
                "label": f"Buy half batch of {item} instead of full bulk",
                "delta_paise": cost_int // 2,
                "operational_penalty": 1,
            },
            {
                "id": "buy_full",
                "label": f"Proceed with full {item} purchase ({format_paise_inr(cost_int)})",
                "delta_paise": 0,
                "operational_penalty": 0,
            },
        ]
        action_eval = actions.evaluate_actions(
            verdict=verdict,
            scenario_paths=paths,
            candidate_actions=candidate_actions,
        )

    spending_advice_allowed = verdict != "ABSTAIN" and not prechecks["blocked"]
    must_ask_first = verdict == "ASK"
    question = decision.get("question") if must_ask_first else None
    abstention_reason = decision.get("reason") if verdict == "ABSTAIN" else None
    if prechecks["blocked"] and not abstention_reason:
        abstention_reason = ",".join(prechecks["block_reasons"])

    returned_actions = action_eval.get("actions", []) if spending_advice_allowed else []

    if verdict in ("WARN", "ASK", "ABSTAIN"):
        priority_tier = PRIORITY_CASH_SAFETY
    elif prechecks["blocked"]:
        priority_tier = PRIORITY_BLOCK
    elif prechecks["existing_stock_ok"]:
        priority_tier = PRIORITY_EXISTING_STOCK
    else:
        priority_tier = PRIORITY_OPPORTUNITY

    proposal_signal = TrivedaSignal(
        agent=source_agent,
        item=item,
        message=message or f"Purchase proposal for {item} ({format_paise_inr(cost_int)})",
        date=ref_iso,
        valid_until=(date.fromisoformat(ref_iso) + timedelta(days=3)).isoformat(),
        source="triveda_context_bus",
        synthetic=False,
        cost_paise=cost_int,
        confidence="high",
        blocked=prechecks["blocked"],
        block_reason=prechecks["block_reasons"][0] if prechecks["block_reasons"] else None,
        signal_type="cash_safety" if priority_tier == PRIORITY_CASH_SAFETY else "opportunity",
        supplier=supplier,
        priority_tier=priority_tier,
    )

    return {
        "item": item,
        "cost_paise": cost_int,
        "cost_display": format_paise_inr(cost_int),
        "supplier": supplier,
        "source_agent": source_agent,
        "routed_to": route_signal(proposal_signal),
        "priority_tier": priority_tier,
        "verdict": verdict,
        "spending_advice_allowed": spending_advice_allowed,
        "must_ask_first": must_ask_first,
        "question": question,
        "abstention_reason": abstention_reason,
        "blocked": prechecks["blocked"],
        "block_reasons": prechecks["block_reasons"],
        "existing_stock_ok": prechecks["existing_stock_ok"],
        "prechecks": prechecks,
        "decision": decision,
        "action_evaluation": action_eval,
        "actions": returned_actions,
        "advisors_can_override": False,
        "llm_chat_used": False,
    }


def _sort_signals(signals: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    return sorted(
        signals,
        key=lambda s: (
            int(s.get("priority_tier", PRIORITY_OPPORTUNITY)),
            0 if s.get("blocked") else 1,
            str(s.get("date", "")),
            str(s.get("item", "")).lower(),
        ),
    )


def build_context_snapshot(
    user_id: str,
    reference_date: Optional[str] = None,
    force_weather_fallback: bool = False,
    counted_cash_paise: Optional[int] = None,
    bill_due_paise: int = 0,
    possible_paid_paise: int = 0,
    extra_uncertainties: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """Gather, pre-check, route, and prioritize signals from all 6 Stage 2 agents."""
    ref_iso = reference_date or date.today().isoformat()
    valid_until_3d = (date.fromisoformat(ref_iso) + timedelta(days=3)).isoformat()

    raw_signals: List[Dict[str, Any]] = []
    raw_signals.extend(wholesale.build_wholesale_signals(reference_date=ref_iso))
    raw_signals.extend(trends.build_trend_signals(reference_date=ref_iso))
    raw_signals.extend(godown.build_stock_signals(user_id, reference_date=ref_iso))

    # Include OK existing stock signals so priority tier 3 is explicitly represented.
    for entry in godown.get_stock(user_id):
        if entry["status"] == "OK":
            raw_signals.append(
                {
                    "agent": "godown",
                    "item": entry["item"],
                    "status": "OK",
                    "signal_type": "existing_stock",
                    "message": (
                        f"{entry['item']} existing godown stock is OK: "
                        f"{entry['qty']:g} {entry['unit']} on hand "
                        f"(min {entry['min_qty']:g} {entry['unit']})."
                    ),
                    "date": ref_iso,
                    "valid_until": valid_until_3d,
                    "source": "godown_ledger",
                    "synthetic": bool(entry.get("synthetic", False)),
                    "cost_paise": 0,
                    "confidence": "high",
                    "priority_tier": PRIORITY_EXISTING_STOCK,
                }
            )

    raw_signals.extend(expiry.build_expiry_signals(user_id, reference_date=ref_iso))
    raw_signals.extend(suppliers.build_supplier_signals(user_id, reference_date=ref_iso))
    raw_signals.extend(
        climate.build_climate_signals(
            reference_date=ref_iso,
            force_fallback=force_weather_fallback,
        )
    )

    cash_safety_summary: Optional[Dict[str, Any]] = None
    if counted_cash_paise is not None or bill_due_paise > 0 or extra_uncertainties:
        obligations: List[Dict[str, Any]] = []
        uncertainties: List[Dict[str, Any]] = []
        bill_int = ensure_int_paise(bill_due_paise, "bill_due_paise")
        pp_int = ensure_int_paise(possible_paid_paise, "possible_paid_paise")
        if pp_int > 0 and bill_int > 0:
            capped_paid = min(pp_int, bill_int)
            uncertainties.append(
                {
                    "id": "possible_bill_paid",
                    "kind": "prior_payment",
                    "label": f"Pending bill ({format_paise_inr(bill_int)}) with possible prior payment ({format_paise_inr(capped_paid)})",
                    "question": (
                        f"Have you already paid {format_paise_inr(capped_paid)} "
                        f"toward the pending bill of {format_paise_inr(bill_int)}?"
                    ),
                    "due_date": ref_iso,
                    "bill_paise": bill_int,
                    "prior_payment_paise": capped_paid,
                }
            )
        elif bill_int > 0:
            obligations.append(
                {
                    "id": "bill_due",
                    "label": "Pending bill due",
                    "amount_paise": bill_int,
                    "date": ref_iso,
                }
            )
        if extra_uncertainties:
            uncertainties.extend(extra_uncertainties)

        cash_decision = decisions.assess_decision(
            user_id=user_id,
            payload={
                "counted_cash_paise": counted_cash_paise,
                "reliability": "verified" if counted_cash_paise is not None else "unreliable",
                "obligations": obligations,
                "uncertainties": uncertainties,
            },
        )
        cash_safety_summary = {
            "verdict": cash_decision["verdict"],
            "reason": cash_decision["reason"],
            "summary": cash_decision["summary"],
            "question": cash_decision.get("question"),
            "spending_advice_allowed": cash_decision["verdict"] != "ABSTAIN",
            "must_ask_first": cash_decision["verdict"] == "ASK",
        }
        raw_signals.append(
            {
                "agent": "cash_safety",
                "item": "cash_balance",
                "message": cash_decision["summary"],
                "date": ref_iso,
                "valid_until": valid_until_3d,
                "source": "cash_safety_decision_agent",
                "synthetic": False,
                "cost_paise": ensure_int_paise(bill_due_paise, "bill_due_paise"),
                "confidence": "high",
                "signal_type": "cash_safety",
                "priority_tier": PRIORITY_CASH_SAFETY,
                "blocked": cash_decision["verdict"] == "ABSTAIN",
                "block_reason": cash_decision["reason"] if cash_decision["verdict"] == "ABSTAIN" else None,
            }
        )

    finance_signals: List[Dict[str, Any]] = []
    business_signals: List[Dict[str, Any]] = []
    blocks: List[Dict[str, Any]] = []
    opportunities: List[Dict[str, Any]] = []

    for raw in raw_signals:
        sig = _to_signal(raw, default_date=ref_iso)
        sig = _apply_precheck_to_signal(sig, user_id=user_id, reference_date=ref_iso)
        payload = sig.model_dump()
        destinations = route_signal(sig)
        payload["routed_to"] = destinations

        if "finance_advisor" in destinations:
            finance_signals.append(payload)
        if "business_advisor" in destinations:
            business_signals.append(payload)

        if sig.blocked or sig.priority_tier == PRIORITY_BLOCK:
            blocks.append(payload)
        elif sig.priority_tier == PRIORITY_OPPORTUNITY and not sig.blocked:
            opportunities.append(payload)

    return {
        "user_id": user_id,
        "reference_date": ref_iso,
        "priority_order": PRIORITY_ORDER,
        "cash_safety": cash_safety_summary,
        "finance_advisor_signals": _sort_signals(finance_signals),
        "business_advisor_signals": _sort_signals(business_signals),
        "blocks": _sort_signals(blocks),
        "opportunities": _sort_signals(opportunities),
        "advisors_can_override": False,
        "llm_chat_used": False,
    }


def _safe_collect(
    label: str,
    fn: Any,
    errors: List[str],
    *args: Any,
    **kwargs: Any,
) -> List[Dict[str, Any]]:
    """Invoke a TriVeda signal builder without crashing advisor endpoints."""
    try:
        result = fn(*args, **kwargs)
        return list(result) if result else []
    except Exception as exc:  # pragma: no cover - defensive degradation
        errors.append(f"{label}: {type(exc).__name__}")
        return []


def _format_signal_line(sig: Dict[str, Any]) -> str:
    agent = str(sig.get("agent") or "signal").upper()
    item = str(sig.get("item") or "general")
    msg = str(sig.get("message") or "").strip()
    if sig.get("blocked"):
        reason = sig.get("block_reason") or "blocked"
        return f"- [{agent}][BLOCKED:{reason}] {item}: {msg}"
    return f"- [{agent}] {item}: {msg}"


def _build_deterministic_reason(
    verdict: Optional[str],
    decision: Optional[Dict[str, Any]],
    prechecks: Optional[Dict[str, Any]],
    block_reasons: List[str],
) -> str:
    parts: List[str] = []

    if prechecks and prechecks.get("blocked"):
        for sup in prechecks.get("supplier_blocks") or []:
            sup_name = sup.get("supplier") or "blacklisted supplier"
            parts.append(f"supplier '{sup_name}' is BLACKLISTED (supplier_blacklist)")
        for batch in prechecks.get("expiry_blocks") or []:
            lot_id = batch.get("lot_id") or "batch"
            item_name = batch.get("item") or "item"
            days_left = batch.get("days_to_expiry")
            if days_left is not None:
                parts.append(
                    f"critical expiry on {item_name} lot {lot_id} ({days_left}d remaining, expiry_critical)"
                )
            else:
                parts.append(f"critical expiry on {item_name} lot {lot_id} (expiry_critical)")
        if not parts and block_reasons:
            parts.append(f"blocked by pre-check ({', '.join(block_reasons)})")

    if verdict == "WARN":
        sim = (decision or {}).get("simulation") or {}
        worst = sim.get("worst_min_balance_paise")
        best = sim.get("best_min_balance_paise")
        if isinstance(worst, int) and isinstance(best, int):
            if worst == best:
                parts.append(
                    f"cash shortage of {format_paise_inr(worst)} across all feasible scenarios"
                )
            else:
                parts.append(
                    f"cash shortage across all feasible scenarios ({format_paise_inr(worst)} to {format_paise_inr(best)})"
                )
        else:
            summary = (decision or {}).get("summary") or "all feasible scenarios show a cash shortage"
            parts.append(str(summary))
    elif verdict == "ABSTAIN":
        reason_code = (decision or {}).get("reason") or "insufficient_verified_data"
        summary = (decision or {}).get("summary") or "cash safety could not be verified"
        parts.append(f"{summary} [{reason_code}]")
    elif verdict == "ASK":
        q = (decision or {}).get("question") or {}
        q_text = q.get("question") or "confirm the pending fact"
        parts.append(str(q_text))

    return "; ".join(parts)


def build_advisor_signal_context(
    user_id: str,
    advisor_kind: str = "business",
    *,
    reference_date: Optional[str] = None,
    force_weather_fallback: bool = True,
    counted_cash_paise: Optional[int] = None,
    bill_due_paise: int = 0,
    possible_paid_paise: int = 0,
    extra_uncertainties: Optional[List[Dict[str, Any]]] = None,
    proposed_item: Optional[str] = None,
    proposed_cost_paise: int = 0,
    supplier: Optional[str] = None,
    decision_override: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Build deterministic TriVeda signal & guardrail context for Finance or Business Advisor.

    Hard invariants:
    - ``advisors_can_override`` is ALWAYS ``False``.
    - On ``WARN``, ``ABSTAIN``, or ``blocked`` -> ``must_not_buy=True`` with an explicit
      ``"Do NOT buy"`` directive and exact deterministic reason.
    - Degrades gracefully if any individual signal source fails.
    """
    kind_norm = (advisor_kind or "business").strip().lower()
    if kind_norm not in ("finance", "business"):
        kind_norm = "business"

    ref_iso = reference_date or date.today().isoformat()
    valid_until_3d = (date.fromisoformat(ref_iso) + timedelta(days=3)).isoformat()
    errors: List[str] = []

    raw_signals: List[Dict[str, Any]] = []
    if kind_norm == "finance":
        raw_signals.extend(_safe_collect("wholesale", wholesale.build_wholesale_signals, errors, reference_date=ref_iso))
        raw_signals.extend(_safe_collect("trends", trends.build_trend_signals, errors, reference_date=ref_iso))
        raw_signals.extend(_safe_collect("godown", godown.build_stock_signals, errors, user_id, reference_date=ref_iso))
        try:
            for entry in godown.get_stock(user_id):
                if entry.get("status") == "OK":
                    raw_signals.append(
                        {
                            "agent": "godown",
                            "item": entry["item"],
                            "status": "OK",
                            "signal_type": "existing_stock",
                            "message": (
                                f"{entry['item']} existing godown stock is OK: "
                                f"{entry['qty']:g} {entry['unit']} on hand "
                                f"(min {entry['min_qty']:g} {entry['unit']})."
                            ),
                            "date": ref_iso,
                            "valid_until": valid_until_3d,
                            "source": "godown_ledger",
                            "synthetic": bool(entry.get("synthetic", False)),
                            "cost_paise": 0,
                            "confidence": "high",
                            "priority_tier": PRIORITY_EXISTING_STOCK,
                        }
                    )
        except Exception as exc:  # pragma: no cover - defensive degradation
            errors.append(f"godown_stock: {type(exc).__name__}")
        raw_signals.extend(_safe_collect("expiry", expiry.build_expiry_signals, errors, user_id, reference_date=ref_iso))
        raw_signals.extend(_safe_collect("suppliers", suppliers.build_supplier_signals, errors, user_id, reference_date=ref_iso))
    else:
        raw_signals.extend(
            _safe_collect(
                "climate",
                climate.build_climate_signals,
                errors,
                reference_date=ref_iso,
                force_fallback=force_weather_fallback,
            )
        )
        # Business Advisor also receives critical blocks (expiry/supplier) so it never suggests buying blocked items.
        raw_signals.extend(_safe_collect("expiry", expiry.build_expiry_signals, errors, user_id, reference_date=ref_iso))
        raw_signals.extend(_safe_collect("suppliers", suppliers.build_supplier_signals, errors, user_id, reference_date=ref_iso))

    # Optional pre-check on proposed item / supplier
    prechecks: Optional[Dict[str, Any]] = None
    if proposed_item or supplier:
        try:
            prechecks = run_prechecks(
                user_id=user_id,
                item=proposed_item or "",
                supplier=supplier,
                reference_date=ref_iso,
            )
        except Exception as exc:  # pragma: no cover - defensive degradation
            errors.append(f"prechecks: {type(exc).__name__}")
            prechecks = None

    # Cash-safety decision evaluation
    decision_obj: Optional[Dict[str, Any]] = None
    verdict: Optional[str] = None
    if decision_override is not None:
        if "decision" in decision_override and isinstance(decision_override["decision"], dict):
            decision_obj = decision_override["decision"]
            verdict = decision_override.get("verdict") or decision_obj.get("verdict")
            if prechecks is None and isinstance(decision_override.get("prechecks"), dict):
                prechecks = decision_override["prechecks"]
        else:
            decision_obj = decision_override
            verdict = decision_override.get("verdict")
    elif (
        counted_cash_paise is not None
        or bill_due_paise > 0
        or proposed_cost_paise > 0
        or extra_uncertainties
    ):
        try:
            obligations: List[Dict[str, Any]] = []
            uncertainties: List[Dict[str, Any]] = []
            bill_int = ensure_int_paise(bill_due_paise, "bill_due_paise")
            cost_int = ensure_int_paise(proposed_cost_paise, "proposed_cost_paise")
            pp_int = ensure_int_paise(possible_paid_paise, "possible_paid_paise")
            if pp_int > 0 and bill_int > 0:
                capped_paid = min(pp_int, bill_int)
                uncertainties.append(
                    {
                        "id": "possible_bill_paid",
                        "kind": "prior_payment",
                        "label": f"Pending bill ({format_paise_inr(bill_int)}) with possible prior payment ({format_paise_inr(capped_paid)})",
                        "question": (
                            f"Have you already paid {format_paise_inr(capped_paid)} "
                            f"toward the pending bill of {format_paise_inr(bill_int)}?"
                        ),
                        "due_date": ref_iso,
                        "bill_paise": bill_int,
                        "prior_payment_paise": capped_paid,
                    }
                )
            elif bill_int > 0:
                obligations.append(
                    {
                        "id": "bill_due",
                        "label": "Pending bill due",
                        "amount_paise": bill_int,
                        "date": ref_iso,
                    }
                )
            if cost_int > 0:
                obligations.append(
                    {
                        "id": "proposed_purchase",
                        "label": f"Proposed purchase: {proposed_item or 'stock'}",
                        "amount_paise": cost_int,
                        "date": ref_iso,
                    }
                )
            if extra_uncertainties:
                uncertainties.extend(extra_uncertainties)

            decision_obj = decisions.assess_decision(
                user_id=user_id,
                payload={
                    "counted_cash_paise": counted_cash_paise,
                    "reliability": "verified" if counted_cash_paise is not None else "unreliable",
                    "obligations": obligations,
                    "uncertainties": uncertainties,
                },
            )
            verdict = decision_obj.get("verdict")
        except Exception as exc:  # pragma: no cover - defensive degradation
            errors.append(f"cash_safety: {type(exc).__name__}")
            verdict = "ABSTAIN"

    # Normalize & sort signals (keep business advisor focused on climate + blocks)
    routed_signals: List[Dict[str, Any]] = []
    block_signals: List[Dict[str, Any]] = []
    for raw in raw_signals:
        try:
            sig = _to_signal(raw, default_date=ref_iso)
            if kind_norm == "finance":
                sig = _apply_precheck_to_signal(sig, user_id=user_id, reference_date=ref_iso)
                payload = sig.model_dump()
                routed_signals.append(payload)
            else:
                is_climate = _match_agent_group(sig.agent, BUSINESS_ADVISOR_AGENTS)
                if is_climate:
                    routed_signals.append(sig.model_dump())
                elif sig.blocked or sig.priority_tier == PRIORITY_BLOCK:
                    routed_signals.append(sig.model_dump())
            if sig.blocked or sig.priority_tier == PRIORITY_BLOCK:
                block_signals.append(sig.model_dump())
        except Exception as exc:  # pragma: no cover - defensive degradation
            errors.append(f"signal_normalize: {type(exc).__name__}")

    routed_signals = _sort_signals(routed_signals)
    block_signals = _sort_signals(block_signals)

    block_reasons: List[str] = list((prechecks or {}).get("block_reasons") or [])
    if decision_override and decision_override.get("block_reasons"):
        for r in decision_override["block_reasons"]:
            if r not in block_reasons:
                block_reasons.append(str(r))

    blocked = bool((prechecks or {}).get("blocked", False)) or bool(
        decision_override and decision_override.get("blocked")
    )
    must_not_buy = bool(blocked or verdict in ("WARN", "ABSTAIN"))
    reason_text = _build_deterministic_reason(verdict, decision_obj, prechecks, block_reasons)

    item_suffix = f" {proposed_item}" if proposed_item else ""
    if must_not_buy:
        guardrail_directive = (
            f"Do NOT buy{item_suffix}: {reason_text}. "
            "(TriVeda deterministic guardrail; advisors cannot override.)"
        )
    elif verdict == "ASK":
        guardrail_directive = (
            f"ASK FIRST before buying{item_suffix}: {reason_text} "
            "(TriVeda deterministic guardrail; advisors cannot override.)"
        )
    else:
        guardrail_directive = ""

    categories_present = sorted({str(s.get("agent") or "").lower() for s in routed_signals if s.get("agent")})

    summary_lines: List[str] = []
    if guardrail_directive:
        summary_lines.append(f"GUARDRAIL: {guardrail_directive}")
    if verdict:
        summary_lines.append(f"Cash-Safety Verdict: {verdict}")
    if prechecks and prechecks.get("existing_stock_ok"):
        summary_lines.append(f"Existing godown stock for {proposed_item or 'item'} is already OK.")

    # Include concise top signals per advisor kind
    if kind_norm == "finance":
        header = "TriVeda Finance Signals (market, stock, expiry, supplier):"
    else:
        header = "TriVeda Business Signals (weather, event, critical blocks):"
    summary_lines.append(header)
    for sig in routed_signals[:8]:
        summary_lines.append(_format_signal_line(sig))
    if not routed_signals:
        summary_lines.append("- No active signals available.")

    return {
        "advisor_kind": kind_norm,
        "user_id": user_id,
        "reference_date": ref_iso,
        "verdict": verdict,
        "blocked": blocked,
        "block_reasons": block_reasons,
        "must_not_buy": must_not_buy,
        "reason": reason_text,
        "guardrail_directive": guardrail_directive,
        "advisors_can_override": False,
        "cash_safety": (
            {
                "verdict": verdict,
                "reason": (decision_obj or {}).get("reason"),
                "summary": (decision_obj or {}).get("summary"),
                "question": (decision_obj or {}).get("question"),
                "spending_advice_allowed": verdict != "ABSTAIN" and not blocked,
            }
            if verdict is not None
            else None
        ),
        "prechecks": prechecks,
        "signals": routed_signals,
        "blocks": block_signals,
        "categories_present": categories_present,
        "summary_text": "\n".join(summary_lines),
        "degraded": len(errors) > 0,
        "errors": errors,
    }


def apply_triveda_guardrail_to_reply(
    reply_text: str,
    signal_ctx: Optional[Dict[str, Any]],
    language: str = "en",
) -> str:
    """Deterministically enforce TriVeda guardrails and surface signals in advisor replies."""
    base = (reply_text or "").strip()
    if not signal_ctx:
        return base

    parts: List[str] = []
    directive = str(signal_ctx.get("guardrail_directive") or "").strip()
    if directive and (signal_ctx.get("must_not_buy") or signal_ctx.get("verdict") == "ASK"):
        parts.append(f"⚠️ {directive}")

    if base:
        parts.append(base)

    summary_text = str(signal_ctx.get("summary_text") or "").strip()
    if summary_text:
        # Avoid repeating the GUARDRAIL line twice if we already prepended it
        signal_lines = [
            line for line in summary_text.splitlines() if not line.startswith("GUARDRAIL:")
        ]
        if signal_lines:
            label = "ట్రైవేద సంకేతాలు:" if language == "te" else "TriVeda Context Signals:"
            parts.append(f"{label}\n" + "\n".join(signal_lines))

    return "\n\n".join(parts)
