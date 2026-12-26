from typing import Any, Dict, Optional, Tuple
from fastapi import APIRouter, Depends
from app.auth import get_auth_context, AuthContext
from app.models.schemas import (
    AdvisorAnalyzeRequest,
    AdvisorAnalyzeResponse,
    FinanceAdviceRequest,
    FinanceAdviceResponse,
)
from app.services.finance_service import generate_finance_advice
from app.services.rag_service import rag_service
from app.services.llm_monitor import llm_monitor
from app.services.triveda.context_bus import (
    apply_triveda_guardrail_to_reply,
    build_advisor_signal_context,
)
from app.services.triveda.lang_detect import resolve_reply_language

router = APIRouter(prefix="/advisor", tags=["Business Advisor RAG"])

_KNOWN_ITEMS = (
    "Bread Loaves",
    "Cold Drinks",
    "Packaged Water",
    "Sunflower Oil",
    "Toor Dal",
    "Eggs",
    "Rice",
    "Sugar",
)

_KNOWN_SUPPLIERS = ("Sri Lakshmi Poultry",)


def _extract_purchase_hint(user_query: Optional[str]) -> Tuple[Optional[str], Optional[str]]:
    if not user_query:
        return None, None
    lower_q = user_query.lower()
    matched_item = next((item for item in _KNOWN_ITEMS if item.lower() in lower_q), None)
    matched_supplier = next((sup for sup in _KNOWN_SUPPLIERS if sup.lower() in lower_q), None)
    return matched_item, matched_supplier


def _safe_build_signal_context(
    user_id: str,
    advisor_kind: str,
    user_query: Optional[str] = None,
    *,
    reference_date: Optional[str] = None,
    counted_cash_paise: Optional[int] = None,
    bill_due_paise: int = 0,
    possible_paid_paise: int = 0,
    proposed_item: Optional[str] = None,
    proposed_cost_paise: int = 0,
    supplier: Optional[str] = None,
    decision_override: Optional[Dict[str, Any]] = None,
) -> Optional[Dict[str, Any]]:
    try:
        hint_item, hint_supplier = _extract_purchase_hint(user_query)
        return build_advisor_signal_context(
            user_id=user_id,
            advisor_kind=advisor_kind,
            reference_date=reference_date,
            force_weather_fallback=True,
            counted_cash_paise=counted_cash_paise,
            bill_due_paise=bill_due_paise,
            possible_paid_paise=possible_paid_paise,
            proposed_item=proposed_item or hint_item,
            proposed_cost_paise=proposed_cost_paise,
            supplier=supplier or hint_supplier,
            decision_override=decision_override,
        )
    except Exception:
        return None


@router.post("/analyze", response_model=AdvisorAnalyzeResponse)
def analyze_business(
    req: AdvisorAnalyzeRequest,
    auth: AuthContext = Depends(get_auth_context),
):
    """
    RAG-Powered Hyper-Local Business Advisory:
      ChromaDB Retrieval -> Gemini Grounded Generation -> Structured Advice
      + Deterministic TriVeda Context Bus signals & non-overridable guardrails.
    """
    effective_lang = resolve_reply_language(req.userQuery, req.language)
    effective_req = req.model_copy(update={"language": effective_lang})
    resp = rag_service.analyze_business_opportunity(effective_req).model_copy(deep=True)
    signal_ctx = _safe_build_signal_context(
        user_id=auth.user_id,
        advisor_kind="business",
        user_query=req.userQuery,
    )
    if signal_ctx:
        resp.reply = apply_triveda_guardrail_to_reply(
            resp.reply or "",
            signal_ctx,
            language=effective_lang,
        )
        if signal_ctx.get("must_not_buy") and signal_ctx.get("guardrail_directive"):
            risks = list(resp.risks or [])
            directive = str(signal_ctx["guardrail_directive"])
            if directive not in risks:
                risks.insert(0, directive)
            resp.risks = risks
        sources = list(resp.sourcesUsed or [])
        tag = "TriVeda Context Bus (Business Signals: weather, event)"
        if tag not in sources:
            sources.append(tag)
        resp.sourcesUsed = sources
    return resp


@router.post("/finance", response_model=FinanceAdviceResponse)
def analyze_finance(
    req: FinanceAdviceRequest,
    auth: AuthContext = Depends(get_auth_context),
):
    """
    Finance Advisor endpoint wrapped with deterministic TriVeda Context Bus
    signals (market, stock, expiry, supplier) and non-overridable guardrails.
    """
    effective_lang = resolve_reply_language(req.userQuery, req.language)
    effective_req = req.model_copy(update={"language": effective_lang})
    resp = generate_finance_advice(effective_req).model_copy(deep=True)
    signal_ctx = _safe_build_signal_context(
        user_id=auth.user_id,
        advisor_kind="finance",
        user_query=req.userQuery,
    )
    if signal_ctx:
        updated_reply = apply_triveda_guardrail_to_reply(
            resp.reply or "",
            signal_ctx,
            language=effective_lang,
        )
        resp.reply = updated_reply
        if effective_lang == "te":
            resp.replyTe = updated_reply
    return resp


@router.get("/monitoring")
def get_llm_monitoring(auth: AuthContext = Depends(get_auth_context)):
    """
    Returns sanitized LLM usage, quota availability, and provider status telemetry.
    """
    return llm_monitor.get_snapshot()

