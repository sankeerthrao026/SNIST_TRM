"""FastAPI router for TriVeda Money Trail endpoints.

Mounted under ``settings.API_PREFIX`` (``/api``) by ``app.main``.
All routes require ``Depends(get_auth_context)``.
"""

from __future__ import annotations

from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel

from app.auth import AuthContext, get_auth_context
from app.services.triveda import money_trail

router = APIRouter(prefix="/triveda/money-trail", tags=["TriVeda Money Trail"])


class CheckDuplicateRequest(BaseModel):
    amount_paise: int
    date: str
    category: str
    payment_method: str = "unknown"
    party: Optional[str] = None
    note: Optional[str] = None


class ReconcileVerdictRequest(BaseModel):
    expected_cash_paise: int
    counted_cash_paise: int
    bill_due_paise: int = 0
    possible_paid_paise: int = 0


@router.get("/summary")
def get_money_trail_summary(
    start_date: Optional[str] = Query(default=None),
    end_date: Optional[str] = Query(default=None),
    auth: AuthContext = Depends(get_auth_context),
) -> Dict[str, Any]:
    try:
        return money_trail.build_money_trail_summary(
            user_id=auth.user_id,
            start_date=start_date,
            end_date=end_date,
        )
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/check-duplicate")
def post_check_duplicate(
    payload: CheckDuplicateRequest,
    auth: AuthContext = Depends(get_auth_context),
) -> Dict[str, Any]:
    try:
        return money_trail.check_duplicate(
            user_id=auth.user_id,
            amount_paise=payload.amount_paise,
            date_str=payload.date,
            category=payload.category,
            payment_method=payload.payment_method,
            party=payload.party,
            note=payload.note,
        )
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/reconcile-verdict")
def post_reconcile_verdict(
    payload: ReconcileVerdictRequest,
    auth: AuthContext = Depends(get_auth_context),
) -> Dict[str, Any]:
    try:
        return money_trail.reconcile_with_verdict(
            expected_cash_paise=payload.expected_cash_paise,
            counted_cash_paise=payload.counted_cash_paise,
            bill_due_paise=payload.bill_due_paise,
            possible_paid_paise=payload.possible_paid_paise,
            user_id=auth.user_id,
        )
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
