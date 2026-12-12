"""AI formatting, grounding and provider behaviour (no network, no database)."""

import json
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

from dashboard.ai import providers
from dashboard.ai.grounding import apply_grounding, contains_sql_write
from dashboard.ai.schema import AI_ANALYSIS_JSON_SCHEMA, AIAnalysis
from dashboard.config import DashboardSettings

BUNDLE = {
    "context_type": "run",
    "context_id": "34",
    "title": "Monitoring run 34",
    "evidence": {
        "run": {"ref": "run:34", "status": "FAIL", "violation_count": 1, "stored_violation_records": 0},
        "lineage": {"downstream_impact": [{"ref": "dataset:core.orders", "affected_dataset": "core.orders"}]},
    },
    "notes": ["No violation rows stored."],
    "allowed_refs": ["dataset:core.orders", "run:34"],
}


def analysis(**overrides):
    base = dict(
        answer="Run 34 failed.",
        issue_summary="Uniqueness check failed.",
        evidence_findings=[{"statement": "Run 34 is FAIL", "evidence_refs": ["run:34"]}],
        possible_causes=[
            {"cause": "Duplicate ingestion", "likelihood": "supported", "reasoning": "x", "evidence_refs": []},
            {"cause": "Re-run of batch", "likelihood": "plausible", "reasoning": "y", "evidence_refs": ["run:34"]},
        ],
        supported_findings=[
            {"statement": "1 violation recorded", "evidence_refs": ["run:34"]},
            {"statement": "Invented fact", "evidence_refs": ["violation:999"]},
        ],
        uncertainty=["Affected record keys are not stored."],
        business_impact=[{"impact": "Order counts may be inflated", "affected_datasets": ["core.orders"],
                          "certainty": "potential"}],
        next_investigation_steps=["Inspect raw.orders for repeated order_id values."],
        corrective_actions=[{"action": "Deduplicate at ingestion", "rationale": "z", "requires_human_approval": True}],
        risks_and_precautions=["Back up before any change."],
    )
    base.update(overrides)
    return AIAnalysis.model_validate(base)


def test_json_schema_is_strict():
    def walk(node):
        if isinstance(node, dict):
            assert "$ref" not in node
            if node.get("type") == "object":
                assert node["additionalProperties"] is False
                assert set(node["required"]) == set(node["properties"])
            for v in node.values():
                walk(v)
        elif isinstance(node, list):
            for v in node:
                walk(v)

    walk(AI_ANALYSIS_JSON_SCHEMA)
    assert {"issue_summary", "possible_causes", "corrective_actions", "risks_and_precautions"} <= set(
        AI_ANALYSIS_JSON_SCHEMA["properties"]
    )


def test_grounding_flags_unknown_refs_and_downgrades_unsupported_causes():
    a, g = apply_grounding(analysis(), set(BUNDLE["allowed_refs"]))
    assert g.unknown_refs == ["violation:999"]
    assert "Duplicate ingestion" in g.downgraded_causes
    assert a.possible_causes[0].likelihood == "plausible"
    # A "supported finding" with no valid evidence is removed from supported findings.
    assert [s.statement for s in a.supported_findings] == ["1 violation recorded"]
    assert g.is_grounded is False


def test_grounding_passes_for_clean_output():
    clean = analysis(
        possible_causes=[{"cause": "c", "likelihood": "plausible", "reasoning": "r", "evidence_refs": ["run:34"]}],
        supported_findings=[{"statement": "s", "evidence_refs": ["run:34"]}],
    )
    _, g = apply_grounding(clean, set(BUNDLE["allowed_refs"]))
    assert g.is_grounded and g.cited_refs == ["run:34"] and not g.contains_sql_write_statement


@pytest.mark.parametrize(
    "text,flag",
    [
        ("DELETE FROM raw.orders WHERE order_id = 'x'", True),
        ("UPDATE core.orders SET status = 'x'", True),
        ("DROP TABLE core.orders", True),
        ("Delete the duplicate rows after review", False),
        ("Update the ingestion job configuration", False),
    ],
)
def test_sql_write_detection(text, flag):
    a = analysis(corrective_actions=[{"action": text, "rationale": "r", "requires_human_approval": True}])
    assert contains_sql_write(a) is flag


def test_demo_mode_is_labelled_and_only_echoes_evidence():
    s = DashboardSettings(ai_provider="demo", database_url="postgresql://x")
    r = providers.explain(s, BUNDLE, "why?")
    assert r.mode == "demo" and "DEMONSTRATION MODE" in r.disclaimer and "not AI" in r.disclaimer
    assert r.analysis.possible_causes == [] and r.analysis.corrective_actions == []
    assert {ref for f in r.analysis.evidence_findings for ref in f.evidence_refs} <= set(BUNDLE["allowed_refs"])
    assert r.grounding.unknown_refs == []


def test_unavailable_raises():
    s = DashboardSettings(ai_provider="anthropic", anthropic_api_key=None, database_url="postgresql://x")
    with pytest.raises(providers.AIUnavailable):
        providers.explain(s, BUNDLE, "why?")
    s2 = DashboardSettings(ai_provider="none", database_url="postgresql://x")
    assert providers.provider_status(s2)["available"] is False


def _fake_response(payload, stop_reason="end_turn"):
    return SimpleNamespace(
        content=[SimpleNamespace(type="text", text=json.dumps(payload))],
        stop_reason=stop_reason,
        model="claude-opus-5-5",
        usage=SimpleNamespace(iterations=[]),
        _request_id="req_test",
    )


def test_anthropic_provider_request_and_parsing():
    s = DashboardSettings(ai_provider="anthropic", anthropic_api_key="sk-test", database_url="postgresql://x")
    fake_client = MagicMock()
    fake_client.beta.messages.create.return_value = _fake_response(analysis().model_dump())
    with patch("anthropic.Anthropic", return_value=fake_client):
        r = providers.explain(s, BUNDLE, "Why did it fail?", history=[{"role": "assistant", "content": "hi"}])
    kwargs = fake_client.beta.messages.create.call_args.kwargs
    assert kwargs["model"] == "claude-opus-5-5"
    assert kwargs["output_config"]["format"]["type"] == "json_schema"
    assert kwargs["fallbacks"] == "default"
    assert "tools" not in kwargs  # the model gets no tools: it cannot act on anything
    assert kwargs["messages"][0]["role"] == "user"  # leading assistant turn dropped
    assert "<evidence>" in kwargs["messages"][-1]["content"] and "run:34" in kwargs["messages"][-1]["content"]
    assert r.mode == "ai" and r.request_id == "req_test"
    assert r.grounding.unknown_refs == ["violation:999"]


def test_anthropic_refusal_and_bad_json():
    s = DashboardSettings(ai_provider="anthropic", anthropic_api_key="sk-test", database_url="postgresql://x")
    fake_client = MagicMock()
    fake_client.beta.messages.create.return_value = _fake_response({}, stop_reason="refusal")
    with patch("anthropic.Anthropic", return_value=fake_client):
        with pytest.raises(providers.AIProviderError) as e:
            providers.explain(s, BUNDLE, "q")
    assert e.value.status_code == 422
    fake_client.beta.messages.create.return_value = _fake_response({"answer": "missing fields"})
    with patch("anthropic.Anthropic", return_value=fake_client):
        with pytest.raises(providers.AIProviderError):
            providers.explain(s, BUNDLE, "q")


def test_simple_fields_are_required_in_schema_and_optional_for_old_data():
    assert {"problem", "reason", "data_path", "data_link", "solution_steps"} <= set(
        AI_ANALYSIS_JSON_SCHEMA["required"]
    )
    # Older stored responses / demo mode without the simple fields still validate.
    assert analysis().problem == "" and analysis().solution_steps == []


def test_data_path_keeps_only_datasets_from_the_evidence():
    a, _ = apply_grounding(
        analysis(data_path=["core.orders", "analytics.invented_report"]), set(BUNDLE["allowed_refs"])
    )
    assert a.data_path == ["core.orders"]


def test_sql_write_in_simple_solution_is_flagged():
    assert contains_sql_write(analysis(solution_steps=["DELETE FROM raw.orders WHERE x"]))


def _sql(kind, sql):
    return {"step": "s", "kind": kind, "sql": sql}


def test_safe_sql_suggestions_are_kept_and_not_flagged_as_write_elsewhere():
    a, g = apply_grounding(analysis(solution_sql=[
        _sql("check", "SELECT * FROM raw.orders WHERE customer_id = 'X';"),
        _sql("fix", "-- restore\nUPDATE raw.orders SET customer_id = 'c1' WHERE order_id = 'o1';"),
    ]), set(BUNDLE["allowed_refs"]))
    assert len(a.solution_sql) == 2 and g.removed_sql == []
    assert g.contains_sql_write_statement is False


@pytest.mark.parametrize("kind,sql", [
    ("fix", "UPDATE raw.orders SET customer_id = 'c1';"),
    ("fix", "DELETE FROM raw.orders"),
    ("fix", "DROP TABLE raw.orders;"),
    ("fix", "TRUNCATE raw.orders"),
    ("check", "UPDATE raw.orders SET x = 1 WHERE id = 1"),
    ("fix", "SELECT 1; DELETE FROM raw.orders;"),
])
def test_unsafe_sql_suggestions_are_removed(kind, sql):
    a, g = apply_grounding(analysis(solution_sql=[_sql(kind, sql)]), set(BUNDLE["allowed_refs"]))
    assert a.solution_sql == [] and g.removed_sql == [sql]
