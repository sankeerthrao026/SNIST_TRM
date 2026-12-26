"""FastAPI router for TriVeda Stage 1 deterministic core endpoints.

Mounted under ``/api`` by ``app.main``:
- POST /evidence/draft
- POST /evidence/confirm
- POST /reconcile
- POST /decision/assess
- POST /decision/clarify
- GET  /monitoring/summary
- POST /internal/policy/evaluate
- POST /internal/policy/rollback
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.auth import AuthContext, get_auth_context
from app.services.triveda.actions import evaluate_actions
from app.services.triveda.decisions import assess_decision, clarify_decision
from app.services.triveda.evidence import confirm_draft, create_draft
from app.services.triveda.monitoring import get_summary as get_monitoring_summary
from app.services.triveda.policies import evaluate_candidate, rollback_policy
from app.services.triveda.reconciliation import reconcile_cash

router = APIRouter(tags=["TriVeda Decision Engine"])


class EvidenceDraftRequest(BaseModel):
    draft_id: Optional[str] = None
    amount_paise: Optional[int] = None
    date: Optional[str] = None
    counterparty: Optional[str] = None
    entry_type: Optional[str] = None
    direction: Optional[str] = "outflow"
    note: Optional[str] = ""
    source: Optional[str] = "manual"
    idempotency_key: Optional[str] = None


class EvidenceConfirmRequest(BaseModel):
    draft_id: str
    confirmed_by_human: bool
    idempotency_key: str
    corrections: Optional[Dict[str, Any]] = None
    commit_to_logbook: bool = True


class ReconcileRequest(BaseModel):
    counted_cash_paise: Optional[int] = None
    expected_ledger_paise: int
    reliability: str = "verified"
    verified_by: str = "owner"


class DecisionAssessRequest(BaseModel):
    decision_id: Optional[str] = None
    counted_cash_paise: Optional[int] = None
    reliability: str = "verified"
    conflicting_evidence: bool = False
    obligations: List[Dict[str, Any]] = Field(default_factory=list)
    uncertainties: List[Dict[str, Any]] = Field(default_factory=list)
    fixed_assignments: Dict[str, bool] = Field(default_factory=dict)
    candidate_actions: Optional[List[Dict[str, Any]]] = None


class DecisionClarifyRequest(BaseModel):
    decision_id: str
    answer: str
    candidate_actions: Optional[List[Dict[str, Any]]] = None


class PolicyEvaluateRequest(BaseModel):
    baseline_metrics: Dict[str, Any]
    candidate_metrics: Dict[str, Any]
    min_samples: int = 20
    candidate_version: Optional[str] = None
    candidate_weights: Optional[Dict[str, float]] = None


@router.post("/evidence/draft")
def post_evidence_draft(
    payload: EvidenceDraftRequest,
    auth: AuthContext = Depends(get_auth_context),
) -> Dict[str, Any]:
    return create_draft(auth.user_id, payload.model_dump())


@router.post("/evidence/confirm")
def post_evidence_confirm(
    payload: EvidenceConfirmRequest,
    auth: AuthContext = Depends(get_auth_context),
) -> Dict[str, Any]:
    result = confirm_draft(
        user_id=auth.user_id,
        draft_id=payload.draft_id,
        confirmed_by_human=payload.confirmed_by_human,
        idempotency_key=payload.idempotency_key,
        corrections=payload.corrections,
        commit_to_logbook=payload.commit_to_logbook,
    )
    if result.get("status") == "REJECTED":
        raise HTTPException(status_code=404, detail=result.get("reason", "Draft not found"))
    return result


@router.post("/reconcile")
def post_reconcile(
    payload: ReconcileRequest,
    auth: AuthContext = Depends(get_auth_context),
) -> Dict[str, Any]:
    return reconcile_cash(
        user_id=auth.user_id,
        counted_cash_paise=payload.counted_cash_paise,
        expected_ledger_paise=payload.expected_ledger_paise,
        reliability=payload.reliability,
        verified_by=payload.verified_by,
    )


@router.post("/decision/assess")
def post_decision_assess(
    payload: DecisionAssessRequest,
    auth: AuthContext = Depends(get_auth_context),
) -> Dict[str, Any]:
    decision = assess_decision(auth.user_id, payload.model_dump())
    if payload.candidate_actions is not None:
        paths = (decision.get("simulation") or {}).get("paths") or []
        decision["action_evaluation"] = evaluate_actions(
            verdict=decision["verdict"],
            scenario_paths=paths,
            candidate_actions=payload.candidate_actions,
        )
    return decision


@router.post("/decision/clarify")
def post_decision_clarify(
    payload: DecisionClarifyRequest,
    auth: AuthContext = Depends(get_auth_context),
) -> Dict[str, Any]:
    decision = clarify_decision(
        user_id=auth.user_id,
        decision_id=payload.decision_id,
        answer=payload.answer,
    )
    if decision.get("status") == "NOT_FOUND":
        raise HTTPException(status_code=404, detail="Decision not found")
    if payload.candidate_actions is not None:
        paths = (decision.get("simulation") or {}).get("paths") or []
        decision["action_evaluation"] = evaluate_actions(
            verdict=decision["verdict"],
            scenario_paths=paths,
            candidate_actions=payload.candidate_actions,
        )
    return decision


@router.get("/monitoring/summary")
def get_monitoring(auth: AuthContext = Depends(get_auth_context)) -> Dict[str, Any]:
    return get_monitoring_summary(auth.user_id)


@router.post("/internal/policy/evaluate")
def post_policy_evaluate(
    payload: PolicyEvaluateRequest,
    auth: AuthContext = Depends(get_auth_context),
) -> Dict[str, Any]:
    return evaluate_candidate(
        user_id=auth.user_id,
        baseline_metrics=payload.baseline_metrics,
        candidate_metrics=payload.candidate_metrics,
        min_samples=payload.min_samples,
        candidate_version=payload.candidate_version,
        candidate_weights=payload.candidate_weights,
    )


@router.post("/internal/policy/rollback")
def post_policy_rollback(
    auth: AuthContext = Depends(get_auth_context),
) -> Dict[str, Any]:
    return rollback_policy(auth.user_id)
