"""TriVeda Business Comparison Engine.

Deterministic comparison of rural business categories in strict integer paise.
Reuses:
- ``app.services.schemes_calculator.calculate_reducing_emi`` for exact reducing-balance EMI math
- ``app.services.business_calculator.detect_business_domain`` for domain detection
- ``app.services.triveda.money`` for strict integer-paise validation & INR formatting
- ``data/market-data.json`` for reference project cost & margin metadata where available

All benchmark inputs are explicitly marked ``synthetic=True`` and
``"assumption-based reference"``. No guaranteed profits or assured returns are
ever claimed.
"""

from __future__ import annotations

import json
import math
from datetime import date
from pathlib import Path
from typing import Any, Dict, List, Optional

from app.services.business_calculator import detect_business_domain
from app.services.schemes_calculator import calculate_reducing_emi
from app.services.triveda.money import (
    ensure_int_paise,
    format_paise_inr,
    rupees_to_paise,
)

_MARKET_DATA_PATH = Path(__file__).resolve().parents[4] / "data" / "market-data.json"
_ESTIMATE_LABEL = "Estimate, based on assumed figures"
_RESERVE_ASSUMPTION_TEXT = (
    "Assumption: keep 25% of margin capital (min ₹25,000) as emergency reserve before investing."
)
_MIN_EMERGENCY_RESERVE_PAISE = 2_500_000  # ₹25,000
_EMERGENCY_RESERVE_PCT = 25
_DATA_SOURCE_LABEL = (
    "Assumption-based reference catalog grounded in data/market-data.json & "
    "business_calculator.py (synthetic demo benchmarks; not live quotes)"
)
_WEAK_DATA_NOTE = (
    "Local district-level demand, competitor counts, and input prices are not live-synced. "
    "All startup costs, margins, and break-even timelines are assumption-based reference "
    "estimates and are NOT guaranteed."
)

# Risk ordering for scoring and adjustments
_RISK_PENALTY_PAISE = {
    "LOW": 0,
    "MEDIUM": 4_000_000,   # ₹40,000 annual risk-adjusted deduction for ranking
    "HIGH": 10_000_000,    # ₹1,00,000 annual risk-adjusted deduction for ranking
}
_RISK_LEVELS = ("LOW", "MEDIUM", "HIGH")

# Assumed standard loan parameters (aligned with MUDRA Kishore / rural micro-credit)
DEFAULT_TENURE_MONTHS = 60
DEFAULT_INTEREST_RATE_MALE_PERCENT = 10.0
DEFAULT_INTEREST_RATE_FEMALE_PERCENT = 9.75  # 0.25% Mahila Udyami rebate (matches schemes_calculator.py)

# Starter-scale rural business benchmark definitions (strict integer paise).
# Grounded in data/market-data.json benchmarkProjectCost ranges and
# business_calculator.py unit economics, scaled for a micro-enterprise starter unit.
_CATEGORY_BENCHMARKS: List[Dict[str, Any]] = [
    {
        "domain": "dairy_farming",
        "market_data_key": "dairy",
        "name": "Dairy Farming",
        "scale_label": "2 crossbred milch cows starter unit",
        "startup_cost_paise": 15_000_000,          # ₹1,50,000 (2 cows × ₹75,000 capex)
        "base_monthly_net_before_emi_paise": 950_000,  # ₹9,500/mo pre-EMI reference operating net
        "base_risk": "MEDIUM",
        "risk_factors": [
            "Summer green fodder cost spikes and heat-stress yield dips",
            "Cattle disease/mortality risk (mitigate with livestock insurance)",
        ],
        "demand_note": "Steady local milk demand via village cooperatives; seasonal fodder pressure.",
        "location_bonus_states": {"telangana", "andhra pradesh", "maharashtra", "karnataka"},
    },
    {
        "domain": "retail_shop",
        "market_data_key": "kirana",
        "name": "Rural Grocery / Kirana",
        "scale_label": "Village Kirana & general provisions store",
        "startup_cost_paise": 20_000_000,          # ₹2,00,000 (market-data.json typical)
        "base_monthly_net_before_emi_paise": 1_150_000,  # ₹11,500/mo pre-EMI reference operating net
        "base_risk": "LOW",
        "risk_factors": [
            "Customer credit (Udhaari) default risk if not capped at 15 days",
            "High nearby shop density; margins rely on fast-moving staples",
        ],
        "demand_note": "Consistent year-round household staple demand with festive spikes.",
        "location_bonus_states": {"telangana", "andhra pradesh", "uttar pradesh", "bihar"},
    },
    {
        "domain": "poultry_farming",
        "market_data_key": "poultry",
        "name": "Poultry Farming",
        "scale_label": "500-bird broiler / country chicken shed starter",
        "startup_cost_paise": 12_500_000,          # ₹1,25,000 (500 × ₹250 capex/bird)
        "base_monthly_net_before_emi_paise": 820_000,  # ₹8,200/mo pre-EMI reference operating net
        "base_risk": "HIGH",
        "risk_factors": [
            "Elevated mortality risk in 42°C+ summer heat without cooling",
            "Feed price volatility (maize/soya) and fasting-month demand dips",
        ],
        "demand_note": "Strong weekend and festive demand; sharper cyclical dips in summer/fasting months.",
        "location_bonus_states": {"telangana", "andhra pradesh", "karnataka"},
    },
    {
        "domain": "tailoring_garments",
        "market_data_key": "tailoring",
        "name": "Tailoring & Garments",
        "scale_label": "Motorized sewing & boutique tailoring unit",
        "startup_cost_paise": 14_000_000,          # ₹1,40,000 (market-data.json typical)
        "base_monthly_net_before_emi_paise": 1_250_000,  # ₹12,500/mo pre-EMI reference operating net
        "base_risk": "LOW",
        "risk_factors": [
            "Power-cut downtime without inverter backup for electric machines",
            "Seasonal rush peaks during wedding and school-reopening months",
        ],
        "demand_note": "Higher gross margins (35%–55% reference) from stitching, alterations & school uniforms.",
        "location_bonus_states": {"telangana", "andhra pradesh", "maharashtra", "karnataka", "uttar pradesh"},
    },
    {
        "domain": "handloom_weaving",
        "market_data_key": "weaving",
        "name": "Handloom Weaving",
        "scale_label": "2-loom traditional handloom weaving starter",
        "startup_cost_paise": 10_000_000,          # ₹1,00,000 (2 looms × ₹50,000 capex)
        "base_monthly_net_before_emi_paise": 880_000,  # ₹8,800/mo pre-EMI reference operating net
        "base_risk": "MEDIUM",
        "risk_factors": [
            "Raw yarn/silk price swings and middleman commission squeeze",
            "Demand concentrated in festive and wedding seasons",
        ],
        "demand_note": "Strong cluster value in weaving belts; benefits from PM Vishwakarma & direct buyer tie-ups.",
        "location_bonus_states": {"telangana", "andhra pradesh", "uttar pradesh"},
    },
    {
        "domain": "agri_processing",
        "market_data_key": "agri_processing",
        "name": "Flour Mill / Mini Rice Mill",
        "scale_label": "Village flour & spice grinding mill",
        "startup_cost_paise": 45_000_000,          # ₹4,50,000 (market-data.json typical)
        "base_monthly_net_before_emi_paise": 1_850_000,  # ₹18,500/mo pre-EMI reference operating net
        "base_risk": "MEDIUM",
        "risk_factors": [
            "High upfront loan requirement and 3-phase motor maintenance costs",
            "Seasonal milling lull outside harvest periods",
        ],
        "demand_note": "Low village competitor density (typically 1–2 mills per cluster); higher capital outlay.",
        "location_bonus_states": {"telangana", "andhra pradesh", "maharashtra", "uttar pradesh", "bihar"},
    },
]

# Conservative ramp-up factors (basis points of base monthly pre-EMI net)
_YEAR1_BPS = 8_000   # 80% ramp-up during Year 1
_YEAR3_BPS = 11_000  # 110% steady-state Year 3
_YEAR5_BPS = 12_500  # 125% mature Year 5


def _load_market_data_categories() -> Dict[str, Any]:
    """Load reference categories from data/market-data.json if available."""
    try:
        if _MARKET_DATA_PATH.exists():
            raw = json.loads(_MARKET_DATA_PATH.read_text(encoding="utf-8"))
            cats = raw.get("categories")
            if isinstance(cats, dict):
                return cats
    except Exception:
        pass
    return {}


def _escalate_risk(base_risk: str, steps: int) -> str:
    idx = _RISK_LEVELS.index(base_risk) if base_risk in _RISK_LEVELS else 1
    new_idx = min(len(_RISK_LEVELS) - 1, max(0, idx + steps))
    return _RISK_LEVELS[new_idx]


def _compute_annual_profit_after_emi(
    base_monthly_net_paise: int,
    ramp_bps: int,
    monthly_emi_paise: int,
) -> int:
    monthly_net = (base_monthly_net_paise * ramp_bps) // 10_000
    return (monthly_net - monthly_emi_paise) * 12


def _compute_break_even_months(
    margin_used_paise: int,
    monthly_net_after_emi_year1_paise: int,
) -> Optional[int]:
    """Honest payback estimate on promoter's margin capital from Year-1 net surplus after EMI.

    Returns ``None`` if Year-1 monthly net after EMI is zero or negative.
    """
    if monthly_net_after_emi_year1_paise <= 0:
        return None
    if margin_used_paise <= 0:
        return 1
    return int(math.ceil(margin_used_paise / monthly_net_after_emi_year1_paise))


def _resolve_interest_rate_percent(profile: Dict[str, Any]) -> float:
    gender = str(profile.get("gender") or "").strip().lower()
    if gender in ("female", "woman", "f"):
        return DEFAULT_INTEREST_RATE_FEMALE_PERCENT
    return DEFAULT_INTEREST_RATE_MALE_PERCENT


def _resolve_margin_capital_paise(profile: Dict[str, Any]) -> int:
    raw_margin = profile.get("marginCapital", profile.get("margin_capital", 0))
    paise = rupees_to_paise(raw_margin)
    if paise is None or paise < 0:
        return 0
    return paise


def _compute_emergency_reserve(margin_capital_paise: int) -> tuple[int, int]:
    """Return ``(emergency_reserve_paise, deployable_capital_paise)``.

    Rule (explicit assumption): keep 25% of margin capital (minimum ₹25,000),
    capped at available margin capital, as an emergency reserve before investing.
    """
    ensure_int_paise(margin_capital_paise, "margin_capital_paise")
    if margin_capital_paise <= 0:
        return 0, 0
    emergency_reserve_paise = min(
        margin_capital_paise,
        max(margin_capital_paise * _EMERGENCY_RESERVE_PCT // 100, _MIN_EMERGENCY_RESERVE_PAISE),
    )
    deployable_capital_paise = max(0, margin_capital_paise - emergency_reserve_paise)
    return emergency_reserve_paise, deployable_capital_paise


def _read_actual_earnings_from_ledger(
    user_id: Optional[str],
    actual_monthly_net_paise: Optional[int],
    existing_business_label: str,
) -> Dict[str, Any]:
    """Read confirmed ledger earnings for an existing business without inventing figures."""
    if actual_monthly_net_paise is not None:
        ensure_int_paise(actual_monthly_net_paise, "actual_monthly_net_paise")
        return {
            "has_actual_earnings_data": True,
            "actual_monthly_net_paise": actual_monthly_net_paise,
            "actual_annual_earnings_paise": actual_monthly_net_paise * 12,
            "actual_earnings_entry_count": None,
            "actual_earnings_note": (
                f"Actual current {existing_business_label} earnings annualized from provided "
                "monthly net record (not guaranteed)."
            ),
        }

    insufficient_note = (
        f"Not enough confirmed ledger data to compare against actual current "
        f"{existing_business_label} earnings."
    )
    if not user_id:
        return {
            "has_actual_earnings_data": False,
            "actual_monthly_net_paise": None,
            "actual_annual_earnings_paise": None,
            "actual_earnings_entry_count": 0,
            "actual_earnings_note": insufficient_note,
        }

    try:
        from app.services.logbook_service import logbook_service

        entries = logbook_service.get_entries(user_id)
    except Exception:
        return {
            "has_actual_earnings_data": False,
            "actual_monthly_net_paise": None,
            "actual_annual_earnings_paise": None,
            "actual_earnings_entry_count": 0,
            "actual_earnings_note": insufficient_note,
        }

    confirmed = [
        e
        for e in entries
        if getattr(e, "type", None) in ("income", "expense")
        and getattr(e, "amount", None) is not None
    ]
    if len(confirmed) < 2:
        return {
            "has_actual_earnings_data": False,
            "actual_monthly_net_paise": None,
            "actual_annual_earnings_paise": None,
            "actual_earnings_entry_count": len(confirmed),
            "actual_earnings_note": insufficient_note,
        }

    net_paise = 0
    parsed_dates: List[date] = []
    for entry in confirmed:
        amt_paise = rupees_to_paise(entry.amount) or 0
        if entry.type == "income":
            net_paise += amt_paise
        else:
            net_paise -= amt_paise
        raw_date = str(getattr(entry, "date", "") or "").strip()
        if raw_date:
            try:
                parsed_dates.append(date.fromisoformat(raw_date[:10]))
            except ValueError:
                pass

    if len(parsed_dates) >= 2:
        span_days = max(30, (max(parsed_dates) - min(parsed_dates)).days + 1)
    else:
        span_days = 30

    monthly_net_paise = int(round((net_paise * 30) / span_days))
    annual_earnings_paise = monthly_net_paise * 12

    return {
        "has_actual_earnings_data": True,
        "actual_monthly_net_paise": monthly_net_paise,
        "actual_annual_earnings_paise": annual_earnings_paise,
        "actual_earnings_entry_count": len(confirmed),
        "actual_earnings_note": (
            f"Annualized from {len(confirmed)} confirmed ledger records "
            f"({span_days}-day window; not guaranteed)."
        ),
    }


def _build_margin_explanation(
    startup_cost_paise: int,
    available_margin_paise: int,
    emergency_reserve_paise: int,
    own_money_used_paise: int,
    loan_needed_paise: int,
    money_left_after_starting_paise: int,
) -> str:
    startup_str = format_paise_inr(startup_cost_paise, include_paise=False)
    avail_str = format_paise_inr(available_margin_paise, include_paise=False)
    reserve_str = format_paise_inr(emergency_reserve_paise, include_paise=False)
    own_str = format_paise_inr(own_money_used_paise, include_paise=False)
    loan_str = format_paise_inr(loan_needed_paise, include_paise=False)
    left_str = format_paise_inr(money_left_after_starting_paise, include_paise=False)

    if own_money_used_paise == 0:
        return (
            f"No deployable own money after reserve ({avail_str} available, {reserve_str} reserve); "
            f"full startup cost of {startup_str} would require a loan of {loan_str}. "
            f"Money left after starting: {left_str}."
        )
    if loan_needed_paise == 0:
        return (
            f"Uses {own_str} of your {avail_str} available margin capital (keeping {reserve_str} "
            f"emergency reserve) to cover the full {startup_str} startup cost — ₹0 loan needed and "
            f"₹0/month EMI. Money left after starting: {left_str}."
        )
    return (
        f"Uses {own_str} of your {avail_str} available margin capital (keeping {reserve_str} "
        f"emergency reserve) toward the {startup_str} startup cost; remaining {loan_str} would "
        f"need a loan. Money left after starting: {left_str}."
    )


def _extract_user_skills(profile: Dict[str, Any]) -> List[str]:
    raw = profile.get("skills")
    if isinstance(raw, str) and raw.strip():
        return [s.strip() for s in raw.split(",") if s.strip()]
    if isinstance(raw, list):
        return [str(s).strip() for s in raw if str(s).strip()]
    return []


def _assess_training_fit(
    spec_domain: str,
    spec_name: str,
    user_category_domain: Optional[str],
    user_category_label: str,
    user_skills: List[str],
) -> tuple[bool, str]:
    if user_category_domain and spec_domain == user_category_domain:
        return (
            False,
            f"Matches your current {user_category_label} experience — no new-trade training required.",
        )
    for skill in user_skills:
        skill_domain = detect_business_domain(query=skill, fallback_category="")
        if skill_domain == spec_domain:
            return (
                False,
                f"Matches your listed skills for {spec_name}.",
            )
    if user_category_label:
        return (
            True,
            f"Training needed — differs from your current {user_category_label} experience.",
        )
    return (
        True,
        f"Training needed — verify skills/experience for {spec_name} before starting.",
    )


def _evaluate_category(
    spec: Dict[str, Any],
    market_data_cats: Dict[str, Any],
    margin_capital_paise: int,
    has_active_loan: bool,
    cash_flow_monthly_paise: int,
    location: str,
    interest_rate_percent: float,
    tenure_months: int,
    existing_business_domain: Optional[str] = None,
    user_category_domain: Optional[str] = None,
    user_category_label: str = "",
    user_skills: Optional[List[str]] = None,
) -> Dict[str, Any]:
    startup_cost_paise = ensure_int_paise(spec["startup_cost_paise"], "startup_cost_paise")
    emergency_reserve_paise, deployable_capital_paise = _compute_emergency_reserve(
        margin_capital_paise
    )
    own_money_used_paise = min(startup_cost_paise, deployable_capital_paise)
    loan_needed_paise = max(0, startup_cost_paise - own_money_used_paise)
    margin_used_paise = own_money_used_paise
    money_left_after_starting_paise = margin_capital_paise - own_money_used_paise
    margin_explanation = _build_margin_explanation(
        startup_cost_paise=startup_cost_paise,
        available_margin_paise=margin_capital_paise,
        emergency_reserve_paise=emergency_reserve_paise,
        own_money_used_paise=own_money_used_paise,
        loan_needed_paise=loan_needed_paise,
        money_left_after_starting_paise=money_left_after_starting_paise,
    )

    is_existing_business = (
        existing_business_domain is not None and spec["domain"] == existing_business_domain
    )
    business_mode = "expansion" if is_existing_business else "new_startup"
    existing_business_note: Optional[str] = (
        f"You already run {user_category_label} — shown as expansion reference, not a brand-new startup."
        if is_existing_business
        else None
    )
    framing_note: Optional[str] = (
        f"As an addition or optional side-business (not a replacement for your {user_category_label})."
        if (existing_business_domain is not None and not is_existing_business)
        else None
    )

    training_needed, training_note = _assess_training_fit(
        spec_domain=spec["domain"],
        spec_name=spec["name"],
        user_category_domain=user_category_domain,
        user_category_label=user_category_label,
        user_skills=user_skills or [],
    )

    if loan_needed_paise > 0:
        emi_result = calculate_reducing_emi(
            principal=loan_needed_paise / 100.0,
            annual_rate_percent=interest_rate_percent,
            tenure_months=tenure_months,
            moratorium_months=0,
        )
        monthly_emi_paise = int(round(emi_result["monthlyEmi"])) * 100
    else:
        monthly_emi_paise = 0

    base_monthly_net = ensure_int_paise(
        spec["base_monthly_net_before_emi_paise"],
        "base_monthly_net_before_emi_paise",
    )

    # Exact annualized profit-after-EMI projections in integer paise
    monthly_net_y1_after_emi = ((base_monthly_net * _YEAR1_BPS) // 10_000) - monthly_emi_paise
    profit_y1_paise = monthly_net_y1_after_emi * 12
    profit_y3_paise = _compute_annual_profit_after_emi(base_monthly_net, _YEAR3_BPS, monthly_emi_paise)
    profit_y5_paise = _compute_annual_profit_after_emi(base_monthly_net, _YEAR5_BPS, monthly_emi_paise)

    break_even_months = _compute_break_even_months(margin_used_paise, monthly_net_y1_after_emi)

    # Risk adjustment
    risk_steps = 0
    if has_active_loan and loan_needed_paise > 0:
        risk_steps += 1
    if loan_needed_paise > 0 and margin_capital_paise > 0 and loan_needed_paise > margin_capital_paise * 4:
        risk_steps += 1
    elif loan_needed_paise > 0 and margin_capital_paise == 0:
        risk_steps += 1
    if cash_flow_monthly_paise > 0 and monthly_emi_paise > cash_flow_monthly_paise:
        risk_steps += 1

    risk_level = _escalate_risk(spec["base_risk"], risk_steps)

    # Reference margin range from data/market-data.json if present
    md_entry = market_data_cats.get(spec["market_data_key"], {})
    margin_range_ref = md_entry.get("marginRange")

    # Risk-adjusted ranking score (integer paise) using Year-3 profit after EMI
    # minus risk penalty, minus mild affordability penalty when EMI exceeds cash flow.
    risk_penalty = _RISK_PENALTY_PAISE[risk_level]
    affordability_penalty = 0
    if cash_flow_monthly_paise > 0 and monthly_emi_paise > cash_flow_monthly_paise:
        affordability_penalty = (monthly_emi_paise - cash_flow_monthly_paise) * 6
    score_paise = profit_y3_paise - risk_penalty - affordability_penalty

    assumptions = [
        _RESERVE_ASSUMPTION_TEXT,
        f"Starter scale: {spec['scale_label']} (assumption-based reference, not a live quote).",
        (
            f"Loan EMI assumes {interest_rate_percent:.2f}% p.a. reducing balance over "
            f"{tenure_months} months (0-month moratorium) on loan needed of "
            f"{format_paise_inr(loan_needed_paise, include_paise=False)}."
        ),
        (
            f"Operating net before EMI assumes conservative ramp-up: Year 1 (80%), "
            f"Year 3 (110%), Year 5 (125%) of {format_paise_inr(base_monthly_net, include_paise=False)}/month "
            f"reference baseline — estimates only, NOT guaranteed."
        ),
        (
            "Break-even estimates months to recover promoter margin capital from "
            "Year-1 net surplus after EMI (assumption-based, not guaranteed)."
        ),
    ]
    if margin_range_ref:
        assumptions.append(f"Reference gross margin band from market-data.json: {margin_range_ref}.")
    if has_active_loan:
        assumptions.append(
            "Existing active loan noted on profile; risk level escalated by one tier for repayment load."
        )
    if location:
        assumptions.append(f"Location context: {location} (district-specific live prices not connected).")

    return {
        "domain": spec["domain"],
        "name": spec["name"],
        "scale_label": spec["scale_label"],
        "startup_cost_paise": startup_cost_paise,
        "emergency_reserve_paise": emergency_reserve_paise,
        "deployable_capital_paise": deployable_capital_paise,
        "reserve_assumption": _RESERVE_ASSUMPTION_TEXT,
        "own_money_used_paise": own_money_used_paise,
        "margin_used_paise": margin_used_paise,
        "loan_needed_paise": loan_needed_paise,
        "money_left_after_starting_paise": money_left_after_starting_paise,
        "margin_explanation": margin_explanation,
        "monthly_emi_paise": monthly_emi_paise,
        "interest_rate_annual_percent": interest_rate_percent,
        "tenure_months": tenure_months,
        "emi_label": (
            f"{interest_rate_percent:.2f}% p.a., {tenure_months} months reducing balance"
            if loan_needed_paise > 0
            else "No loan needed"
        ),
        "is_existing_business": is_existing_business,
        "business_mode": business_mode,
        "existing_business_note": existing_business_note,
        "framing_note": framing_note,
        "estimate_label": _ESTIMATE_LABEL,
        "training_needed": training_needed,
        "training_note": training_note,
        "profit_after_emi_year1_paise": profit_y1_paise,
        "profit_after_emi_year3_paise": profit_y3_paise,
        "profit_after_emi_year5_paise": profit_y5_paise,
        "monthly_net_after_emi_year1_paise": monthly_net_y1_after_emi,
        "break_even_months": break_even_months,
        "risk_level": risk_level,
        "risk_factors": list(spec["risk_factors"]),
        "demand_note": spec["demand_note"],
        "data_source": _DATA_SOURCE_LABEL,
        "synthetic": True,
        "assumptions": assumptions,
        "weak_data_note": _WEAK_DATA_NOTE,
        "score_paise": score_paise,
    }


def _build_recommendation_message(
    best: Dict[str, Any],
    requested: Dict[str, Any],
    earnings_info: Optional[Dict[str, Any]] = None,
) -> str:
    best_y3 = format_paise_inr(best["profit_after_emi_year3_paise"], include_paise=False)
    best_startup = format_paise_inr(best["startup_cost_paise"], include_paise=False)
    best_emi = format_paise_inr(best["monthly_emi_paise"], include_paise=False)
    best_left = format_paise_inr(best["money_left_after_starting_paise"], include_paise=False)

    if requested.get("is_existing_business"):
        if earnings_info and earnings_info.get("has_actual_earnings_data"):
            actual_annual_str = format_paise_inr(
                earnings_info["actual_annual_earnings_paise"],
                include_paise=False,
            )
            return (
                f"As an addition or optional side-business (not a replacement for your "
                f"{requested['name']}), {best['name']} shows estimated Year-3 profit after EMI "
                f"of {best_y3}/year (startup {best_startup}, EMI {best_emi}/mo, money left "
                f"{best_left}, {best['risk_level']} risk) compared with your actual current "
                f"{requested['name']} earnings of {actual_annual_str}/year "
                f"({earnings_info['actual_earnings_note']}). "
                f"These alternative projections are assumption-based and not guaranteed."
            )
        insufficient_msg = (
            earnings_info.get("actual_earnings_note")
            if earnings_info and earnings_info.get("actual_earnings_note")
            else (
                f"Not enough confirmed ledger data to compare against actual current "
                f"{requested['name']} earnings."
            )
        )
        return (
            f"As an addition or optional side-business (not a replacement for your "
            f"{requested['name']}), {best['name']} shows estimated Year-3 profit after EMI "
            f"of {best_y3}/year (startup {best_startup}, EMI {best_emi}/mo, money left "
            f"{best_left}, {best['risk_level']} risk). {insufficient_msg} "
            f"All projections are assumption-based and not guaranteed."
        )

    req_y3 = format_paise_inr(requested["profit_after_emi_year3_paise"], include_paise=False)
    req_startup = format_paise_inr(requested["startup_cost_paise"], include_paise=False)
    req_emi = format_paise_inr(requested["monthly_emi_paise"], include_paise=False)

    return (
        f"Based on assumption-based reference estimates (not guaranteed), {best['name']} "
        f"ranks ahead of {requested['name']} as an addition or optional choice on "
        f"risk-adjusted Year-3 profit after EMI: "
        f"{best['name']} shows {best_y3}/year (startup {best_startup}, EMI {best_emi}/mo, "
        f"money left {best_left}, {best['risk_level']} risk) vs {requested['name']} at "
        f"{req_y3}/year (startup {req_startup}, EMI {req_emi}/mo, {requested['risk_level']} risk). "
        f"Actual outcomes depend on local demand, execution, and input costs."
    )


def compare_businesses(
    profile: Optional[Dict[str, Any]] = None,
    requested_category: Optional[str] = None,
    cash_flow_monthly_paise: int = 0,
    top_k: int = 3,
    user_id: Optional[str] = None,
    actual_monthly_net_paise: Optional[int] = None,
) -> Dict[str, Any]:
    """Deterministically compare rural business options in strict integer paise.

    Parameters
    ----------
    profile:
        User profile dict (uses ``marginCapital``, ``hasActiveLoan``,
        ``location``, ``gender``, ``category`` if present).
    requested_category:
        Optional category or natural-language query describing the business
        the user wants to start (e.g. ``"best plan to start a dairy farm"``).
    cash_flow_monthly_paise:
        Optional available monthly cash flow in strict integer paise (default ``0``).
    top_k:
        Number of top options to return (clamped to 2..3).
    user_id:
        Optional authenticated user ID used to read confirmed ledger entries
        when comparing against an existing business.
    actual_monthly_net_paise:
        Optional explicit actual monthly net earnings in strict integer paise
        for an existing business.
    """
    prof = profile or {}
    ensure_int_paise(cash_flow_monthly_paise, "cash_flow_monthly_paise")
    if cash_flow_monthly_paise < 0:
        raise ValueError("cash_flow_monthly_paise must be non-negative")

    clamped_k = max(2, min(3, int(top_k)))
    margin_capital_paise = _resolve_margin_capital_paise(prof)
    emergency_reserve_paise, deployable_capital_paise = _compute_emergency_reserve(
        margin_capital_paise
    )
    has_active_loan = bool(prof.get("hasActiveLoan", prof.get("has_active_loan", False)))
    location = str(prof.get("location") or "").strip()
    interest_rate_percent = _resolve_interest_rate_percent(prof)
    tenure_months = DEFAULT_TENURE_MONTHS

    user_category_label = str(prof.get("category") or "").strip()
    user_category_domain: Optional[str] = None
    if user_category_label:
        cat_detected = detect_business_domain(query=user_category_label, fallback_category="")
        if cat_detected != "general_enterprise":
            user_category_domain = cat_detected

    is_new_enterprise = prof.get("isNewEnterprise", prof.get("is_new_enterprise"))
    existing_business_domain: Optional[str] = (
        user_category_domain if (is_new_enterprise is False and user_category_domain) else None
    )
    user_skills = _extract_user_skills(prof)

    requested_domain: Optional[str] = None
    if requested_category and str(requested_category).strip():
        detected = detect_business_domain(
            query=str(requested_category),
            fallback_category=user_category_label,
        )
        if detected != "general_enterprise":
            requested_domain = detected
    elif user_category_domain:
        requested_domain = user_category_domain

    market_data_cats = _load_market_data_categories()

    evaluated = [
        _evaluate_category(
            spec=spec,
            market_data_cats=market_data_cats,
            margin_capital_paise=margin_capital_paise,
            has_active_loan=has_active_loan,
            cash_flow_monthly_paise=cash_flow_monthly_paise,
            location=location,
            interest_rate_percent=interest_rate_percent,
            tenure_months=tenure_months,
            existing_business_domain=existing_business_domain,
            user_category_domain=user_category_domain,
            user_category_label=user_category_label,
            user_skills=user_skills,
        )
        for spec in _CATEGORY_BENCHMARKS
    ]

    # Deterministic ranking: higher risk-adjusted score first, then lower startup cost, then name
    ranked = sorted(
        evaluated,
        key=lambda item: (-item["score_paise"], item["startup_cost_paise"], item["name"]),
    )
    top_options = ranked[:clamped_k]

    requested_option = None
    if requested_domain:
        requested_option = next((item for item in ranked if item["domain"] == requested_domain), None)

    is_existing_requested = bool(requested_option and requested_option.get("is_existing_business"))
    earnings_info: Optional[Dict[str, Any]] = None
    if is_existing_requested:
        earnings_info = _read_actual_earnings_from_ledger(
            user_id=user_id,
            actual_monthly_net_paise=actual_monthly_net_paise,
            existing_business_label=requested_option["name"],
        )

    best_option = top_options[0]
    alternative_beats_choice = False
    recommendation_message: Optional[str] = None
    follow_up_question: Optional[str] = None

    if requested_option is not None and best_option["domain"] != requested_option["domain"]:
        if best_option["score_paise"] > requested_option["score_paise"]:
            alternative_beats_choice = True
            recommendation_message = _build_recommendation_message(
                best_option,
                requested_option,
                earnings_info=earnings_info,
            )
            follow_up_question = "Should I make a plan for this?"

    return {
        "top_options": top_options,
        "requested_option": requested_option,
        "alternative_beats_choice": alternative_beats_choice,
        "recommendation_message": recommendation_message,
        "follow_up_question": follow_up_question,
        "margin_capital_paise": margin_capital_paise,
        "emergency_reserve_paise": emergency_reserve_paise,
        "deployable_capital_paise": deployable_capital_paise,
        "reserve_assumption": _RESERVE_ASSUMPTION_TEXT,
        "is_existing_business": is_existing_requested,
        "has_actual_earnings_data": (
            earnings_info["has_actual_earnings_data"] if earnings_info is not None else False
        ),
        "actual_monthly_net_paise": (
            earnings_info["actual_monthly_net_paise"] if earnings_info is not None else None
        ),
        "actual_annual_earnings_paise": (
            earnings_info["actual_annual_earnings_paise"] if earnings_info is not None else None
        ),
        "actual_earnings_entry_count": (
            earnings_info["actual_earnings_entry_count"] if earnings_info is not None else None
        ),
        "actual_earnings_note": (
            earnings_info["actual_earnings_note"] if earnings_info is not None else None
        ),
        "has_active_loan": has_active_loan,
        "cash_flow_monthly_paise": cash_flow_monthly_paise,
        "assumed_interest_rate_percent": interest_rate_percent,
        "assumed_tenure_months": tenure_months,
        "data_source": _DATA_SOURCE_LABEL,
        "synthetic": True,
        "weak_data_note": _WEAK_DATA_NOTE,
        "profile_modified": False,
    }
