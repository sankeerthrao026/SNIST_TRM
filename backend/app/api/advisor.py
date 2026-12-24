from fastapi import APIRouter, Depends
from app.auth import get_auth_context, AuthContext
from app.models.schemas import AdvisorAnalyzeRequest, AdvisorAnalyzeResponse
from app.services.rag_service import rag_service
from app.services.llm_monitor import llm_monitor

router = APIRouter(prefix="/advisor", tags=["Business Advisor RAG"])

@router.post("/analyze", response_model=AdvisorAnalyzeResponse)
def analyze_business(
    req: AdvisorAnalyzeRequest,
    auth: AuthContext = Depends(get_auth_context),
):
    """
    RAG-Powered Hyper-Local Business Advisory:
      ChromaDB Retrieval -> Gemini Grounded Generation -> Structured Advice
    """
    return rag_service.analyze_business_opportunity(req)

@router.get("/monitoring")
def get_llm_monitoring(auth: AuthContext = Depends(get_auth_context)):
    """
    Returns sanitized LLM usage, quota availability, and provider status telemetry.
    """
    return llm_monitor.get_snapshot()

