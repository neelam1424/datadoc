"""Structured AI response format (9 required sections + a direct answer)."""

from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, Field


class EvidenceStatement(BaseModel):
    statement: str
    evidence_refs: List[str] = Field(default_factory=list)


class PossibleCause(BaseModel):
    cause: str
    # supported = backed by cited stored evidence; plausible = consistent but unverified;
    # speculative = general domain knowledge only.
    likelihood: Literal["supported", "plausible", "speculative"]
    reasoning: str
    evidence_refs: List[str] = Field(default_factory=list)


class BusinessImpact(BaseModel):
    impact: str
    affected_datasets: List[str] = Field(default_factory=list)
    certainty: Literal["confirmed", "potential"]


class CorrectiveAction(BaseModel):
    action: str
    rationale: str
    requires_human_approval: bool = True


class SqlSuggestion(BaseModel):
    """A SQL snippet shown to a human as text. It is never executed by DataDoc."""
    step: str
    kind: Literal["check", "fix"]
    sql: str


class AIAnalysis(BaseModel):
    # Plain-language summary, shown first in the UI (problem, reason, how data is linked, solution).
    # Defaults keep older stored responses and demo mode valid; the model is still required to fill them.
    problem: str = ""
    reason: str = ""
    data_path: List[str] = Field(default_factory=list)
    data_link: str = ""
    solution_steps: List[str] = Field(default_factory=list)
    # SQL to check, fix and re-check the problem, for a human to review and run. Text only.
    solution_sql: List[SqlSuggestion] = Field(default_factory=list)
    answer: str
    issue_summary: str
    evidence_findings: List[EvidenceStatement]
    possible_causes: List[PossibleCause]
    supported_findings: List[EvidenceStatement]
    uncertainty: List[str]
    business_impact: List[BusinessImpact]
    next_investigation_steps: List[str]
    corrective_actions: List[CorrectiveAction]
    risks_and_precautions: List[str]


class Grounding(BaseModel):
    allowed_ref_count: int
    cited_refs: List[str]
    unknown_refs: List[str]
    uncited_statements: List[str]
    downgraded_causes: List[str]
    contains_sql_write_statement: bool
    is_grounded: bool
    # SQL suggestions removed by the safety filter (e.g. DROP, or UPDATE/DELETE without WHERE).
    removed_sql: List[str] = Field(default_factory=list)


class AIResponse(BaseModel):
    mode: Literal["ai", "demo"]
    provider: str
    model: Optional[str] = None
    context_type: str
    context_id: Optional[str] = None
    context_title: str
    question: Optional[str] = None
    generated_at: str
    analysis: AIAnalysis
    grounding: Grounding
    disclaimer: str
    request_id: Optional[str] = None
    served_by_fallback: bool = False


def _strict(schema: Dict[str, Any]) -> Dict[str, Any]:
    """Produce a JSON schema suitable for structured outputs (closed objects, all required)."""
    defs = schema.pop("$defs", {})

    def walk(node: Any) -> Any:
        if isinstance(node, dict):
            if "$ref" in node:
                return walk(defs[node["$ref"].split("/")[-1]])
            node = {k: walk(v) for k, v in node.items() if k not in ("title", "default")}
            if node.get("type") == "object":
                node["additionalProperties"] = False
                node["required"] = list(node.get("properties", {}).keys())
            return node
        if isinstance(node, list):
            return [walk(n) for n in node]
        return node

    return walk(schema)


AI_ANALYSIS_JSON_SCHEMA = _strict(AIAnalysis.model_json_schema())
