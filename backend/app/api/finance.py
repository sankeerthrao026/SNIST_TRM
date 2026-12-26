from typing import Any, Dict, List, Optional, Tuple
from fastapi import APIRouter, Depends
from app.auth import get_auth_context, AuthContext
from app.models.schemas import (
    FinanceCalculateRequest,
    FinancePlanResponse,
    FinancialHealthResponse,
    FinanceAdviceRequest,
    FinanceAdviceResponse,
    SchemeEligibilityInput,
    SchemeCalculationResult,
    MultiYearProjectionRequest,
    MultiYearProjectionResponse,
    FeasibilityEvaluateRequest,
    FeasibilityEvaluateResponse,
    ScenarioSimulateRequest,
    ScenarioComparisonSuiteResponse,
    MissingInfoEvaluateRequest,
    MissingInfoEvaluateResponse,
)
from app.services.finance_service import (
    calculate_finance_plan,
    calculate_financial_health,
    generate_finance_advice,
    calculate_multi_year_projection,
)
from app.services.finance_advisor_engine import (
    calculate_intent_metrics,
    classify_query_intent,
    resolve_sector,
)
from app.services.feasibility_service import evaluate_business_feasibility
from app.services.scenario_service import run_scenario_comparison_suite
from app.services.checklist_service import evaluate_missing_information
from app.services.firestore_service import firestore_service
from app.services.gemini_service import gemini_service
from app.services.logbook_service import logbook_service
from app.services.triveda.context_bus import (
    apply_triveda_guardrail_to_reply,
    build_advisor_signal_context,
)
from app.services.triveda.money_trail_qa import (
    build_money_trail_answer,
    is_money_trail_query,
)

router = APIRouter(prefix="/finance", tags=["Finance Engine"])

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


class FinanceAdvisorChatResponse(FinanceAdviceResponse):
    trivedaSignals: Optional[Dict[str, Any]] = None
    trivedaGuardrail: Optional[Dict[str, Any]] = None
    moneyTrail: Optional[Dict[str, Any]] = None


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


def _build_finance_reply_with_triveda(
    req: FinanceAdviceRequest,
    base_resp: FinanceAdviceResponse,
    signal_ctx: Optional[Dict[str, Any]],
    extra_context: Optional[str] = None,
) -> Tuple[str, str]:
    """Generate a conversational reply passing triveda_context into Gemini when available."""
    is_te = req.language == "te"
    cat_clean = req.category
    loc_clean = req.location

    prof_dict = req.profile or {}
    user_name = prof_dict.get("name", "Anita Sharma")
    aggs_dict = req.aggregates or {}
    monthly_rev = float(aggs_dict.get("totalIncome", 0.0))
    monthly_exp = float(aggs_dict.get("totalExpenses", 0.0))
    if monthly_rev == 0 and monthly_exp == 0:
        if "kirana" in cat_clean.lower():
            monthly_rev, monthly_exp = 65000.0, 48000.0
        elif "weave" in cat_clean.lower():
            monthly_rev, monthly_exp = 42000.0, 24000.0
        else:
            monthly_rev, monthly_exp = 45700.0, 12700.0

    monthly_profit = monthly_rev - monthly_exp
    monthly_emi_equiv = round(req.quarterlyEmi / 3.0)
    dscr = round((monthly_profit / monthly_emi_equiv * 100.0)) / 100.0 if monthly_emi_equiv > 0 else 9.99

    sector_info = resolve_sector(cat_clean)
    active_plan = calculate_finance_plan(req.marginCapital)
    scheme_interest_rate = active_plan.scheme.interestRateAnnual
    scheme_tenure_years = active_plan.scheme.tenureYears
    wc_breakdown = base_resp.workingCapitalBreakdown
    moratorium_advice = base_resp.seasonalMoratoriumAdvice
    schemes = base_resp.recommendedSchemes

    context_dict = {
        "profile": {
            "name": user_name,
            "businessName": prof_dict.get("businessName", f"{user_name}'s Enterprise"),
            "location": loc_clean,
            "businessType": cat_clean,
            "availableCapital": req.marginCapital,
            "gender": req.gender,
            "socialCategory": req.socialCategory,
        },
        "income": {
            "monthlyRevenue": monthly_rev,
            "annualRevenue": monthly_rev * 12,
        },
        "expenses": {
            "monthlyExpenses": monthly_exp,
            "annualExpenses": monthly_exp * 12,
            "largestCategories": [
                {"category": "Supplies & Inventory", "amount": round(monthly_exp * 0.5), "percentage": 50},
                {"category": "Operations & Utilities", "amount": round(monthly_exp * 0.3), "percentage": 30},
            ],
        },
        "loan": {
            "marginCapital": req.marginCapital,
            "loanAmount": req.loanAmount,
            "projectCost": req.projectCost,
            "quarterlyEmi": req.quarterlyEmi,
            "interestRate": scheme_interest_rate,
            "tenureYears": scheme_tenure_years,
            "monthlyEmiEquivalent": monthly_emi_equiv,
            "workingCapitalAmount": wc_breakdown.workingCapitalAmount,
            "workingCapitalPercent": wc_breakdown.workingCapitalPercent,
            "capexAmount": wc_breakdown.capexAmount,
            "capexPercent": wc_breakdown.capexPercent,
        },
        "business": {
            "businessType": cat_clean,
            "location": loc_clean,
            "unitNameEn": sector_info["unitNameEn"],
            "unitNameTe": sector_info["unitNameTe"],
            "unitCapex": sector_info["unitCapex"],
            "unitAnnualRevenue": sector_info["unitAnnualRevenue"],
            "unitAnnualOpex": sector_info["unitAnnualOpex"],
            "unitAnnualNetProfit": sector_info["unitAnnualNetProfit"],
            "leanSeason": sector_info["leanSeason"],
            "peakSeason": sector_info["peakSeason"],
            "moratoriumGuidance": sector_info["guidanceEn"],
            "moratoriumGuidanceTe": sector_info["guidanceTe"],
        },
        "calculations": {
            "monthlyProfit": monthly_profit,
            "debtServiceCoverageRatio": dscr,
            "maxSafeMonthlyEmi": max(0.0, monthly_profit * 0.40),
            "maxSafeLoanAmount": max(0.0, monthly_profit * 0.40 * 48),
        },
    }

    intent_info = classify_query_intent(req.userQuery or "")
    calc_res = calculate_intent_metrics(context_dict, intent_info)

    loan_context_for_gemini = {
        "userName": user_name,
        "category": cat_clean,
        "location": loc_clean,
        "gender": req.gender,
        "socialCategory": req.socialCategory,
        "monthlyRevenue": monthly_rev,
        "monthlyExpenses": monthly_exp,
        "monthlyProfit": monthly_profit,
        "dscr": dscr,
        "totalIncome": monthly_rev,
        "totalExpenses": monthly_exp,
        "netCashFlow": monthly_profit,
        "topExpenseCategories": "Supplies (50%), Operations (30%)",
        "marginCapital": req.marginCapital,
        "loanAmount": req.loanAmount,
        "projectCost": req.projectCost,
        "quarterlyEmi": req.quarterlyEmi,
        "interestRate": scheme_interest_rate,
        "tenureYears": scheme_tenure_years,
        "workingCapitalAmount": wc_breakdown.workingCapitalAmount,
        "workingCapitalPercent": wc_breakdown.workingCapitalPercent,
        "capexAmount": wc_breakdown.capexAmount,
        "capexPercent": wc_breakdown.capexPercent,
        "moratoriumGuidance": moratorium_advice.guidance,
        "topSchemes": ", ".join([f"{s.name} ({s.whyRecommended})" for s in schemes[:3]]),
        "verifiedCalculationSummary": calc_res["summary"] if not is_te else calc_res["summaryTe"],
    }

    triveda_context_text = signal_ctx.get("summary_text") if signal_ctx else None
    if extra_context:
        triveda_context_text = (
            f"{triveda_context_text}\n\n{extra_context}"
            if triveda_context_text
            else extra_context
        )
    gemini_reply = gemini_service.generate_conversational_finance_reply(
        user_query=req.userQuery or "",
        loan_context=loan_context_for_gemini,
        language=req.language,
        history=req.history,
        triveda_context=triveda_context_text,
    )
    if gemini_reply:
        model_label = gemini_service.last_model_used or "LLM"
        return gemini_reply, f"Live AI ({model_label})"

    fallback_reply = calc_res["summaryTe"] if is_te else calc_res["summary"]
    return fallback_reply, "Offline rules (Grounded Financial Engine)"

@router.post("/calculate", response_model=FinancePlanResponse)
def calculate_plan(
    req: FinanceCalculateRequest,
    auth: AuthContext = Depends(get_auth_context),
):
    """
    100% Deterministic Financial Calculation Endpoint.
    Calculates Project Cost, Loan Amount, Scheme, EMI, and Amortization.
    """
    return calculate_finance_plan(req.marginCapital)

@router.post("/multi-year", response_model=MultiYearProjectionResponse)
def multi_year_projections(
    req: MultiYearProjectionRequest,
    auth: AuthContext = Depends(get_auth_context),
):
    """
    Deterministic Multi-Year Financial Projection Engine (5 Years).
    Calculates annual P&L, reducing-balance debt service, depreciation, and DSCR.
    """
    return calculate_multi_year_projection(req)

@router.post("/feasibility", response_model=FeasibilityEvaluateResponse)
def assess_feasibility(
    req: FeasibilityEvaluateRequest,
    auth: AuthContext = Depends(get_auth_context),
):
    """
    Structured, explainable 5-dimension business feasibility scoring engine.
    """
    return evaluate_business_feasibility(req)

@router.post("/scenarios", response_model=ScenarioComparisonSuiteResponse)
def simulate_scenarios(
    req: ScenarioSimulateRequest,
    auth: AuthContext = Depends(get_auth_context),
):
    """
    Interactive Scenario Simulation & Risk Engine Integration:
    Runs Base, Conservative, and Optimistic cases with direct Risk invariant checks.
    """
    return run_scenario_comparison_suite(req)

@router.post("/checklist", response_model=MissingInfoEvaluateResponse)
def evaluate_checklist(
    req: MissingInfoEvaluateRequest,
    auth: AuthContext = Depends(get_auth_context),
):
    """
    Contextual missing information checklist evaluation.
    """
    return evaluate_missing_information(req)

@router.get("", response_model=FinancePlanResponse)
def get_user_finance(auth: AuthContext = Depends(get_auth_context)):
    profile_data = firestore_service.get_user_profile(auth.user_id) or {}
    margin_capital = float(profile_data.get("marginCapital", 100000.0))
    return calculate_finance_plan(margin_capital)

@router.get("/health-score", response_model=FinancialHealthResponse)
def get_health_score(
    totalIncome: Optional[float] = None,
    totalExpenses: Optional[float] = None,
    entryCount: Optional[int] = None,
    daysLoggedCount: Optional[int] = None,
    availableCash: Optional[float] = None,
    hasDownwardTrend: Optional[bool] = None,
    auth: AuthContext = Depends(get_auth_context)
):
    if totalIncome is not None and totalExpenses is not None:
        inc = float(totalIncome)
        exp = float(totalExpenses)
        count = int(entryCount) if entryCount is not None else 6
        downward = bool(hasDownwardTrend) if hasDownwardTrend is not None else (inc - exp < 15000 and inc > 0)
        return calculate_financial_health(
            total_income=inc,
            total_expenses=exp,
            entry_count=count,
            has_downward_trend=downward,
            days_logged_count=daysLoggedCount,
            available_cash_override=availableCash,
        )

    entries = logbook_service.get_entries(auth.user_id)
    aggs = logbook_service.calculate_aggregates(entries)
    inc = aggs["totalIncome"]
    exp = aggs["totalExpenses"]
    count = len(entries)
    downward = aggs["netCashFlow"] < 15000 and aggs["totalIncome"] > 0

    return calculate_financial_health(
        total_income=inc,
        total_expenses=exp,
        entry_count=count,
        has_downward_trend=downward,
        entries=entries,
        available_cash_override=availableCash,
    )

@router.post("/advisor-chat", response_model=FinanceAdvisorChatResponse)
def advisor_chat(
    req: FinanceAdviceRequest,
    auth: AuthContext = Depends(get_auth_context),
):
    """
    Interactive AI Finance Advisor:
    Combines verified deterministic loan mathematics with demographic-biased scheme ranking,
    working capital vs. capex split, seasonal moratorium guidance, multi-turn conversational AI,
    and deterministic TriVeda Context Bus signals & non-overridable guardrails.
    """
    signal_ctx = _safe_build_signal_context(
        user_id=auth.user_id,
        advisor_kind="finance",
        user_query=req.userQuery,
    )

    money_trail_meta: Optional[Dict[str, Any]] = None
    try:
        if req.userQuery and is_money_trail_query(req.userQuery):
            money_trail_meta = build_money_trail_answer(
                user_id=auth.user_id,
                query=req.userQuery,
                language=req.language or "en",
            )
    except Exception:
        money_trail_meta = None

    if req.userQuery and req.userQuery.strip() and gemini_service.is_available():
        # Avoid an unguarded LLM call inside generate_finance_advice; compute
        # deterministic advice first, then invoke Gemini with triveda_context.
        base_resp = generate_finance_advice(
            req.model_copy(update={"userQuery": None})
        ).model_copy(deep=True)
        reply_text, provider_used = _build_finance_reply_with_triveda(
            req=req,
            base_resp=base_resp,
            signal_ctx=signal_ctx,
            extra_context=money_trail_meta.get("prompt_context") if money_trail_meta else None,
        )
        base_resp.reply = reply_text
        if req.language == "te":
            base_resp.replyTe = reply_text
        base_resp.providerUsed = provider_used
        resp = base_resp
    elif money_trail_meta is not None:
        resp = generate_finance_advice(
            req.model_copy(update={"userQuery": None})
        ).model_copy(deep=True)
        resp.reply = money_trail_meta["reply"]
        resp.replyTe = money_trail_meta["reply_te"]
        resp.providerUsed = "Offline rules (Money Trail Q&A)"
    else:
        resp = generate_finance_advice(req).model_copy(deep=True)

    triveda_signals_meta: Optional[Dict[str, Any]] = None
    triveda_guardrail_meta: Optional[Dict[str, Any]] = None

    if signal_ctx:
        updated_reply = apply_triveda_guardrail_to_reply(
            resp.reply or "",
            signal_ctx,
            language=req.language or "en",
        )
        resp.reply = updated_reply
        if req.language == "te":
            resp.replyTe = updated_reply

        triveda_signals_meta = {
            "advisorKind": signal_ctx.get("advisor_kind"),
            "referenceDate": signal_ctx.get("reference_date"),
            "categoriesPresent": signal_ctx.get("categories_present", []),
            "signals": signal_ctx.get("signals", []),
            "blocks": signal_ctx.get("blocks", []),
            "degraded": bool(signal_ctx.get("degraded", False)),
            "errors": signal_ctx.get("errors", []),
        }
        triveda_guardrail_meta = {
            "verdict": signal_ctx.get("verdict"),
            "blocked": bool(signal_ctx.get("blocked", False)),
            "blockReasons": signal_ctx.get("block_reasons", []),
            "mustNotBuy": bool(signal_ctx.get("must_not_buy", False)),
            "reason": signal_ctx.get("reason", ""),
            "directive": signal_ctx.get("guardrail_directive", ""),
            "advisorsCanOverride": False,
            "cashSafety": signal_ctx.get("cash_safety"),
            "prechecks": signal_ctx.get("prechecks"),
        }

    return FinanceAdvisorChatResponse(
        **resp.model_dump(),
        trivedaSignals=triveda_signals_meta,
        trivedaGuardrail=triveda_guardrail_meta,
        moneyTrail=money_trail_meta,
    )

@router.post("/schemes/calculate", response_model=List[SchemeCalculationResult])
def calculate_schemes_comparison(
    req: SchemeEligibilityInput,
    auth: AuthContext = Depends(get_auth_context),
):
    """
    Pure deterministic multi-scheme calculation engine:
    Evaluates MUDRA (Shishu/Kishore/Tarun), PM Vishwakarma, Stand-Up India, PMEGP, and NBCFDC.
    Calculates eligible loan, EMI, subsidy, margin, and collateral guarantee side by side.
    """
    from app.services.schemes_calculator import calculate_all_eligible_schemes
    return calculate_all_eligible_schemes(req)



