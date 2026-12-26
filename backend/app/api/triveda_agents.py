"""FastAPI router for TriVeda Stage 2 agents and Stage 3 Context Bus.

Mounted under ``settings.API_PREFIX`` (``/api``) by ``app.main``.
All routes require ``Depends(get_auth_context)``.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.auth import AuthContext, get_auth_context
from app.services.triveda import (
    business_comparison,
    climate,
    expiry,
    godown,
    suppliers,
    trends,
    wholesale,
)
from app.services.triveda.context_bus import (
    build_context_snapshot,
    evaluate_purchase_proposal,
)

router = APIRouter(prefix="/triveda", tags=["TriVeda Agents & Context Bus"])


class GodownUpdateRequest(BaseModel):
    item: str
    delta_qty: Optional[float] = None
    abs_qty: Optional[float] = None
    min_qty: Optional[float] = None
    unit: Optional[str] = None


class ExpiryBatchRequest(BaseModel):
    lot_id: str
    item: str
    qty: float
    expiry_date: str
    reference_date: Optional[str] = None


class SupplierComplaintRequest(BaseModel):
    supplier: str
    item: str
    issue: str
    severity: str = "MINOR"
    date: Optional[str] = None


class EvaluatePurchaseRequest(BaseModel):
    item: str
    cost_paise: int
    counted_cash_paise: Optional[int] = None
    bill_due_paise: int = 0
    possible_paid_paise: int = 0
    supplier: Optional[str] = None
    reference_date: Optional[str] = None
    extra_uncertainties: Optional[List[Dict[str, Any]]] = Field(default=None)
    source_agent: str = "wholesale"
    message: Optional[str] = None


class BusinessCompareRequest(BaseModel):
    profile: Dict[str, Any] = Field(default_factory=dict)
    requested_category: Optional[str] = None
    user_query: Optional[str] = None
    cash_flow_monthly_paise: int = 0
    top_k: int = Field(default=3, ge=2, le=3)


@router.get("/wholesale")
def get_wholesale(
    category: Optional[str] = Query(default=None),
    item: Optional[str] = Query(default=None),
    reference_date: Optional[str] = Query(default=None),
    auth: AuthContext = Depends(get_auth_context),
) -> Dict[str, Any]:
    return {
        "sources": wholesale.list_wholesale_sources(category=category, item=item),
        "signals": wholesale.build_wholesale_signals(reference_date=reference_date),
    }


@router.get("/trends")
def get_trends(
    category: Optional[str] = Query(default=None),
    direction: Optional[str] = Query(default=None),
    reference_date: Optional[str] = Query(default=None),
    auth: AuthContext = Depends(get_auth_context),
) -> Dict[str, Any]:
    return {
        "trends": trends.list_market_trends(category=category, direction=direction),
        "signals": trends.build_trend_signals(reference_date=reference_date),
    }


@router.get("/godown")
def get_godown(
    reference_date: Optional[str] = Query(default=None),
    auth: AuthContext = Depends(get_auth_context),
) -> Dict[str, Any]:
    return {
        "items": godown.get_stock(auth.user_id),
        "signals": godown.build_stock_signals(auth.user_id, reference_date=reference_date),
    }


@router.post("/godown")
def post_godown(
    payload: GodownUpdateRequest,
    auth: AuthContext = Depends(get_auth_context),
) -> Dict[str, Any]:
    try:
        updated = godown.update_stock(
            user_id=auth.user_id,
            item=payload.item,
            delta_qty=payload.delta_qty,
            abs_qty=payload.abs_qty,
            min_qty=payload.min_qty,
            unit=payload.unit,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"item": updated}


@router.get("/expiry")
def get_expiry(
    reference_date: Optional[str] = Query(default=None),
    auth: AuthContext = Depends(get_auth_context),
) -> Dict[str, Any]:
    return {
        "batches": expiry.list_batches_fefo(auth.user_id, reference_date=reference_date),
        "signals": expiry.build_expiry_signals(auth.user_id, reference_date=reference_date),
    }


@router.post("/expiry")
def post_expiry(
    payload: ExpiryBatchRequest,
    auth: AuthContext = Depends(get_auth_context),
) -> Dict[str, Any]:
    try:
        batch = expiry.add_batch(
            user_id=auth.user_id,
            lot_id=payload.lot_id,
            item=payload.item,
            qty=payload.qty,
            expiry_date=payload.expiry_date,
            reference_date=payload.reference_date,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"batch": batch}


@router.get("/suppliers")
def get_suppliers(
    reference_date: Optional[str] = Query(default=None),
    auth: AuthContext = Depends(get_auth_context),
) -> Dict[str, Any]:
    return {
        "suppliers": suppliers.list_suppliers(auth.user_id),
        "signals": suppliers.build_supplier_signals(auth.user_id, reference_date=reference_date),
    }


@router.post("/suppliers/complaint")
def post_supplier_complaint(
    payload: SupplierComplaintRequest,
    auth: AuthContext = Depends(get_auth_context),
) -> Dict[str, Any]:
    try:
        complaint = suppliers.log_complaint(
            user_id=auth.user_id,
            supplier=payload.supplier,
            item=payload.item,
            issue=payload.issue,
            severity=payload.severity,
            date_str=payload.date,
        )
        status = suppliers.get_supplier_status(auth.user_id, payload.supplier)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"complaint": complaint, "supplier_status": status}


@router.get("/climate")
def get_climate(
    force_fallback: bool = Query(default=False),
    reference_date: Optional[str] = Query(default=None),
    window_days: int = Query(default=30, ge=1, le=365),
    auth: AuthContext = Depends(get_auth_context),
) -> Dict[str, Any]:
    signals = climate.build_climate_signals(
        reference_date=reference_date,
        force_fallback=force_fallback,
        window_days=window_days,
    )
    return {
        "signals": signals,
        "upcoming_events": climate.get_upcoming_events(
            reference_date=reference_date,
            window_days=window_days,
        ),
    }


@router.get("/context")
def get_context(
    reference_date: Optional[str] = Query(default=None),
    force_weather_fallback: bool = Query(default=False),
    counted_cash_paise: Optional[int] = Query(default=None),
    bill_due_paise: int = Query(default=0),
    possible_paid_paise: int = Query(default=0),
    auth: AuthContext = Depends(get_auth_context),
) -> Dict[str, Any]:
    return build_context_snapshot(
        user_id=auth.user_id,
        reference_date=reference_date,
        force_weather_fallback=force_weather_fallback,
        counted_cash_paise=counted_cash_paise,
        bill_due_paise=bill_due_paise,
        possible_paid_paise=possible_paid_paise,
    )


@router.post("/evaluate-purchase")
def post_evaluate_purchase(
    payload: EvaluatePurchaseRequest,
    auth: AuthContext = Depends(get_auth_context),
) -> Dict[str, Any]:
    try:
        return evaluate_purchase_proposal(
            user_id=auth.user_id,
            item=payload.item,
            cost_paise=payload.cost_paise,
            counted_cash_paise=payload.counted_cash_paise,
            bill_due_paise=payload.bill_due_paise,
            possible_paid_paise=payload.possible_paid_paise,
            supplier=payload.supplier,
            reference_date=payload.reference_date,
            extra_uncertainties=payload.extra_uncertainties,
            source_agent=payload.source_agent,
            message=payload.message,
        )
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/business-compare")
def post_business_compare(
    payload: BusinessCompareRequest,
    auth: AuthContext = Depends(get_auth_context),
) -> Dict[str, Any]:
    try:
        requested = payload.requested_category or payload.user_query
        return business_comparison.compare_businesses(
            profile=payload.profile,
            requested_category=requested,
            cash_flow_monthly_paise=payload.cash_flow_monthly_paise,
            top_k=payload.top_k,
            user_id=auth.user_id,
        )
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
