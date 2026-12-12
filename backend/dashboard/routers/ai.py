"""AI Data Doctor endpoints. POST is used only to send a question; nothing is written to the database."""

from typing import List, Literal, Optional

from fastapi import APIRouter, HTTPException
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field

from dashboard.ai.prompts import DEFAULT_QUESTIONS
from dashboard.ai.providers import AIProviderError, AIUnavailable, explain, provider_status
from dashboard.ai.schema import AIResponse
from dashboard.config import get_settings
from dashboard.context import CONTEXT_TYPES, ContextNotFound, build_context

router = APIRouter(prefix="/api/ai", tags=["AI Data Doctor"])

ContextType = Literal["overview", "run", "investigation", "anomaly", "lineage", "contract", "analytics"]


class ChatTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=8000)


class ExplainRequest(BaseModel):
    context_type: ContextType
    context_id: Optional[str] = Field(default=None, max_length=130, pattern=r"^[A-Za-z0-9_.]+$")
    question: Optional[str] = Field(default=None, max_length=2000)
    history: List[ChatTurn] = Field(default_factory=list, max_length=20)


@router.get("/status")
def ai_status():
    return {**provider_status(get_settings()), "context_types": list(CONTEXT_TYPES)}


@router.get("/context/{context_type}")
def ai_context_preview(context_type: ContextType, context_id: Optional[str] = None):
    """Shows exactly what evidence would be sent to the AI (transparency)."""
    try:
        return build_context(context_type, context_id)
    except ContextNotFound as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.post("/explain", response_model=AIResponse)
async def ai_explain(req: ExplainRequest):
    settings = get_settings()
    status = provider_status(settings)
    if not status["available"]:
        raise HTTPException(status_code=503, detail=status["message"])
    try:
        bundle = await run_in_threadpool(build_context, req.context_type, req.context_id)
    except ContextNotFound as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))

    question = (req.question or "").strip() or DEFAULT_QUESTIONS[req.context_type]
    history = [t.model_dump() for t in req.history]
    try:
        return await run_in_threadpool(explain, settings, bundle, question, history)
    except AIUnavailable as e:
        raise HTTPException(status_code=503, detail=str(e))
    except AIProviderError as e:
        raise HTTPException(status_code=e.status_code, detail=str(e))
