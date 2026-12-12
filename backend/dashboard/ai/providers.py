"""AI providers: Anthropic Claude, an explicitly-labelled demo mode, or none."""

import json
import logging
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from dashboard.ai.grounding import apply_grounding
from dashboard.ai.prompts import SYSTEM_PROMPT, build_user_message
from dashboard.ai.schema import AI_ANALYSIS_JSON_SCHEMA, AIAnalysis, AIResponse, EvidenceStatement
from dashboard.config import DashboardSettings

logger = logging.getLogger(__name__)

AI_DISCLAIMER = (
    "AI interpretation generated from stored database results. It is not a verified finding. "
    "Recommendations are text-only suggestions for human review; nothing was executed and no data was changed."
)
DEMO_DISCLAIMER = (
    "DEMONSTRATION MODE: no AI model was called. This is a deterministic digest of the stored evidence, "
    "not AI analysis. Configure AI_PROVIDER=anthropic and ANTHROPIC_API_KEY for real AI explanations."
)

# Models that accept the server-side refusal fallback parameter.
_FALLBACK_MODELS = {"claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5"}
_FALLBACK_BETA = "server-side-fallback-2026-07-01"


class AIUnavailable(RuntimeError):
    """No provider is configured."""


class AIProviderError(RuntimeError):
    """The provider failed or declined the request."""

    def __init__(self, message: str, status_code: int = 502):
        super().__init__(message)
        self.status_code = status_code


def provider_status(settings: DashboardSettings) -> Dict[str, Any]:
    provider = (settings.ai_provider or "none").lower()
    if provider == "anthropic":
        available = bool(settings.anthropic_api_key)
        return {
            "provider": "anthropic",
            "mode": "ai" if available else "unavailable",
            "available": available,
            "model": settings.ai_model,
            "message": None if available else "ANTHROPIC_API_KEY is not set. AI explanations are unavailable.",
        }
    if provider == "demo":
        return {
            "provider": "demo",
            "mode": "demo",
            "available": True,
            "model": None,
            "message": "Demonstration mode: deterministic evidence digest, not AI analysis.",
        }
    return {
        "provider": "none",
        "mode": "unavailable",
        "available": False,
        "model": None,
        "message": "AI is disabled (AI_PROVIDER=none).",
    }


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def explain(
    settings: DashboardSettings,
    bundle: Dict[str, Any],
    question: str,
    history: Optional[List[Dict[str, str]]] = None,
) -> AIResponse:
    status = provider_status(settings)
    if not status["available"]:
        raise AIUnavailable(status["message"])

    allowed = set(bundle.get("allowed_refs", []))
    if status["provider"] == "demo":
        analysis = demo_analysis(bundle)
        model, request_id, fallback = None, None, False
        mode, disclaimer = "demo", DEMO_DISCLAIMER
    else:
        analysis, model, request_id, fallback = _anthropic(settings, bundle, question, history or [])
        mode, disclaimer = "ai", AI_DISCLAIMER

    analysis, grounding = apply_grounding(analysis, allowed)
    return AIResponse(
        mode=mode,
        provider=status["provider"],
        model=model,
        context_type=bundle["context_type"],
        context_id=bundle.get("context_id"),
        context_title=bundle.get("title", ""),
        question=question,
        generated_at=_now(),
        analysis=analysis,
        grounding=grounding,
        disclaimer=disclaimer,
        request_id=request_id,
        served_by_fallback=fallback,
    )


def _anthropic(
    settings: DashboardSettings,
    bundle: Dict[str, Any],
    question: str,
    history: List[Dict[str, str]],
) -> Tuple[AIAnalysis, str, Optional[str], bool]:
    import anthropic

    client = anthropic.Anthropic(api_key=settings.anthropic_api_key, timeout=settings.ai_timeout_seconds)

    messages: List[Dict[str, Any]] = []
    for turn in history[-10:]:
        role = turn.get("role")
        content = (turn.get("content") or "").strip()
        if role in ("user", "assistant") and content:
            messages.append({"role": role, "content": content})
    # The API requires the conversation to start with a user turn.
    while messages and messages[0]["role"] != "user":
        messages.pop(0)
    messages.append({"role": "user", "content": build_user_message(bundle, question)})

    kwargs: Dict[str, Any] = dict(
        model=settings.ai_model,
        max_tokens=settings.ai_max_tokens,
        system=SYSTEM_PROMPT,
        messages=messages,
        output_config={
            "effort": settings.ai_effort,
            "format": {"type": "json_schema", "schema": AI_ANALYSIS_JSON_SCHEMA},
        },
    )
    use_fallback = settings.ai_server_fallback and settings.ai_model in _FALLBACK_MODELS

    try:
        if use_fallback:
            response = client.beta.messages.create(betas=[_FALLBACK_BETA], fallbacks="default", **kwargs)
        else:
            response = client.messages.create(**kwargs)
    except anthropic.AuthenticationError:
        raise AIProviderError("The AI provider rejected the API key.", 502)
    except anthropic.PermissionDeniedError:
        raise AIProviderError("The API key does not have permission for this model.", 502)
    except anthropic.NotFoundError:
        raise AIProviderError(f"Model '{settings.ai_model}' was not found.", 502)
    except anthropic.RateLimitError:
        raise AIProviderError("The AI provider rate limit was reached. Try again shortly.", 429)
    except anthropic.BadRequestError as e:
        logger.warning("AI bad request: %s", e)
        raise AIProviderError("The AI provider rejected the request.", 502)
    except anthropic.APIStatusError as e:
        raise AIProviderError(f"The AI provider returned an error ({e.status_code}).", 502)
    except anthropic.APIConnectionError:
        raise AIProviderError("Could not reach the AI provider.", 503)

    request_id = getattr(response, "_request_id", None)
    if response.stop_reason == "refusal":
        raise AIProviderError("The AI model declined to answer this request.", 422)
    if response.stop_reason == "max_tokens":
        raise AIProviderError("The AI response was truncated. Try a narrower question.", 502)

    text = "".join(b.text for b in response.content if getattr(b, "type", None) == "text")
    try:
        analysis = AIAnalysis.model_validate(json.loads(text))
    except (ValueError, TypeError) as e:
        logger.warning("AI returned invalid JSON (request %s): %s", request_id, e)
        raise AIProviderError("The AI response could not be parsed.", 502)

    fallback = False
    iterations = getattr(getattr(response, "usage", None), "iterations", None) or []
    fallback = any(getattr(i, "type", None) == "fallback_message" for i in iterations)
    return analysis, getattr(response, "model", settings.ai_model), request_id, fallback


# --------------------------------------------------------------------------- demo mode

_SUMMARY_KEYS = (
    "status", "result", "violation_count", "stored_violation_records", "severity", "rule_type",
    "hypothesis_code", "evidence_type", "anomaly_type", "z_score", "metric_value", "observed_value",
    "expected_mean", "observation_type", "quality_score", "latest_status", "affected_dataset",
    "source_dataset", "dependency_depth", "root_cause_category", "summary", "evidence_data",
)


def _describe(item: Dict[str, Any]) -> str:
    parts = []
    for k in _SUMMARY_KEYS:
        if k in item and item[k] is not None:
            v = item[k]
            if isinstance(v, (dict, list)):
                v = json.dumps(v, default=str)
            parts.append(f"{k}={v}")
    return f"{item['ref']}: " + (", ".join(parts) if parts else "record present")


def _collect(node: Any, out: List[Dict[str, Any]]) -> None:
    if isinstance(node, dict):
        if "ref" in node and isinstance(node["ref"], str):
            out.append(node)
        for v in node.values():
            if isinstance(v, (dict, list)):
                _collect(v, out)
    elif isinstance(node, list):
        for v in node:
            _collect(v, out)


def demo_analysis(bundle: Dict[str, Any]) -> AIAnalysis:
    items: List[Dict[str, Any]] = []
    _collect(bundle.get("evidence"), items)
    seen = set()
    findings = []
    for it in items:
        if it["ref"] in seen:
            continue
        seen.add(it["ref"])
        findings.append(EvidenceStatement(statement=_describe(it), evidence_refs=[it["ref"]]))
        if len(findings) >= 25:
            break
    return AIAnalysis(
        problem="Demonstration mode: no AI explanation was generated. Open the technical details to see the stored evidence.",
        answer="Demonstration mode is active, so no AI interpretation was produced. Below is a "
        "verbatim digest of the stored evidence for this context.",
        issue_summary=f"[DEMO] Evidence digest for: {bundle.get('title', '')}",
        evidence_findings=findings,
        possible_causes=[],
        supported_findings=[],
        uncertainty=list(bundle.get("notes", []))
        + ["No AI model was called: causes, impact and recommendations are not generated in demo mode."],
        business_impact=[],
        next_investigation_steps=[],
        corrective_actions=[],
        risks_and_precautions=[],
    )
