"""FastAPI router for TriVeda verified decision feedback."""

from __future__ import annotations

import time
import uuid
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app.auth import AuthContext, get_auth_context
from app.services.triveda.policies import update_ranking_weight
from app.services.triveda.store import triveda_store

router = APIRouter(tags=["TriVeda Feedback"])
COLLECTION = "feedback"


class FeedbackRequest(BaseModel):
    decision_id: str
    outcome: float  # e.g. 1.0 (helpful/accurate) or 0.0 (unhelpful/inaccurate)
    source: str = "owner_verified"
    weight_key: Optional[str] = None
    note: Optional[str] = ""


@router.post("/feedback")
def post_feedback(
    payload: FeedbackRequest,
    auth: AuthContext = Depends(get_auth_context),
) -> Dict[str, Any]:
    feedback_id = f"fb-{uuid.uuid4().hex[:12]}"
    record: Dict[str, Any] = {
        "id": feedback_id,
        "user_id": auth.user_id,
        "decision_id": payload.decision_id,
        "outcome": float(payload.outcome),
        "source": payload.source,
        "weight_key": payload.weight_key,
        "note": payload.note or "",
        "recorded_at_ms": int(time.time() * 1000),
    }
    triveda_store.upsert_record(auth.user_id, COLLECTION, feedback_id, record)

    policy_update = None
    if payload.weight_key:
        policy_update = update_ranking_weight(
            user_id=auth.user_id,
            weight_key=payload.weight_key,
            outcome=float(payload.outcome),
        )

    return {
        "recorded": True,
        "feedback": record,
        "policy_update": policy_update,
    }
