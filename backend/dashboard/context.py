"""Builds evidence bundles for the AI from stored database results.

The browser never sends data to the AI: it sends a reference
(context_type + id) and the server loads the evidence itself. Every item in a
bundle carries a ``ref`` (e.g. ``run:34``) that the AI must cite, and the
server later checks those citations against ``allowed_refs``.
"""

from typing import Any, Dict, List, Optional, Set

from dashboard import repository as repo

CONTEXT_TYPES = ("overview", "run", "investigation", "anomaly", "lineage", "contract", "analytics")

ANOMALY_Z_THRESHOLD = 3  # from monitoring.detect_metric_anomaly (|z| > 3); display only


class ContextNotFound(LookupError):
    pass


def _tag(prefix: str, key: str, rows: List[Dict[str, Any]], refs: Set[str]) -> List[Dict[str, Any]]:
    out = []
    for row in rows:
        ref = f"{prefix}:{row[key]}"
        refs.add(ref)
        out.append({"ref": ref, **row})
    return out


def _dataset_ref(name: str, refs: Set[str]) -> str:
    ref = f"dataset:{name}"
    refs.add(ref)
    return ref


def _impact(dataset: str, refs: Set[str]) -> Dict[str, Any]:
    schema, _, obj = dataset.partition(".")
    down = repo.downstream(schema, obj)
    up = repo.upstream(schema, obj)
    for d in down:
        d["ref"] = _dataset_ref(d["affected_dataset"], refs)
    for u in up:
        u["ref"] = _dataset_ref(u["source_dataset"], refs)
    return {
        "dataset": dataset,
        "upstream_lineage": up,
        "downstream_impact": down,
        "impact_is_potential": True,
        "note": "Downstream datasets are POTENTIALLY affected based on stored lineage edges; "
        "actual impact has not been measured.",
    }


def build_context(context_type: str, context_id: Optional[str] = None) -> Dict[str, Any]:
    if context_type not in CONTEXT_TYPES:
        raise ValueError(f"Unknown context_type: {context_type}")
    refs: Set[str] = set()
    builder = _BUILDERS[context_type]
    bundle = builder(context_id, refs)
    bundle["context_type"] = context_type
    bundle["context_id"] = context_id
    bundle["allowed_refs"] = sorted(refs)
    return bundle


def _overview(_: Optional[str], refs: Set[str]) -> Dict[str, Any]:
    counts = repo.overview_counts()
    refs.add("overview:counts")
    rules = _tag("rule", "rule_id", repo.latest_rule_status(), refs)
    for r in rules:
        if r.get("latest_run_id"):
            refs.add(f"run:{r['latest_run_id']}")
    scores = _tag("score", "score_id", repo.latest_scores(limit=5), refs)
    anomalies = _tag("anomaly", "anomaly_id", repo.anomalies(limit=10), refs)
    cases = _tag("case", "case_id", repo.cases(limit=10), refs)
    failed = _tag("run", "run_id", repo.runs(status="FAIL", limit=20), refs)
    return {
        "title": "DataDoc platform overview",
        "evidence": {
            "counts": {"ref": "overview:counts", **counts},
            "latest_status_per_contract_rule": rules,
            "latest_quality_scores": scores,
            "failed_runs": failed,
            "recorded_anomalies": anomalies,
            "investigation_cases": cases,
        },
        "notes": [
            "recorded_violation_count is the sum of rule_runs.violation_count; "
            "stored_violation_records is the number of rows in rule_violations. They can differ.",
            "Quality scores are stored snapshots computed by calculate_contract_score at calculated_at; "
            "runs after that time are not reflected in the score.",
        ],
    }


def _run(context_id: Optional[str], refs: Set[str]) -> Dict[str, Any]:
    run_id = _int_id(context_id)
    run = repo.run(run_id)
    if not run:
        raise ContextNotFound(f"Run {run_id} not found")
    run = {"ref": f"run:{run_id}", **run}
    refs.add(run["ref"])
    rule = None
    if run.get("rule_id"):
        rule = repo.rule_detail(run["rule_id"])
        if rule:
            rule = {"ref": f"rule:{rule['rule_id']}", **rule}
            refs.add(rule["ref"])
    violations = _tag("violation", "violation_id", repo.violations(run_id=run_id, limit=50), refs)
    audit = _tag("audit", "audit_id", repo.run_audit(run_id=run_id), refs)
    history = _tag(
        "run",
        "run_id",
        repo.runs(rule_name=run["rule_name"], source_table=run["source_table"], limit=20),
        refs,
    )
    impact = _impact(run["source_table"], refs)
    _dataset_ref(run["source_table"], refs)
    notes = []
    if run["status"] == "FAIL" and run.get("stored_violation_records", 0) == 0:
        notes.append(
            f"The run recorded violation_count={run['violation_count']} but 0 rows exist in "
            "monitoring.rule_violations for this run. The specific affected records are NOT available."
        )
    if not rule:
        notes.append("This run does not match a contract rule (likely a Module 09 basic check).")
    return {
        "title": f"Monitoring run {run_id} — {run['rule_name']} on {run['source_table']}",
        "evidence": {
            "run": run,
            "contract_rule": rule,
            "stored_violations_sample": violations,
            "status_audit_trail": audit,
            "recent_runs_same_rule": history,
            "lineage": impact,
        },
        "notes": notes,
    }


def _investigation(context_id: Optional[str], refs: Set[str]) -> Dict[str, Any]:
    case_id = _int_id(context_id)
    case = repo.case(case_id)
    if not case:
        raise ContextNotFound(f"Investigation case {case_id} not found")
    case = {"ref": f"case:{case_id}", **case}
    refs.add(case["ref"])
    hyps = _tag("hypothesis", "hypothesis_id", repo.case_hypotheses(case_id), refs)
    evidence = _tag("evidence", "evidence_id", repo.case_evidence(case_id), refs)
    obs_ids = sorted(
        {
            int(e["evidence_data"]["observation_id"])
            for e in evidence
            if isinstance(e.get("evidence_data"), dict)
            and str(e["evidence_data"].get("observation_id", "")).isdigit()
        }
    )
    observations = _tag("observation", "observation_id", repo.observations_by_id(obs_ids), refs)
    linked_run = None
    if case.get("run_id"):
        r = repo.run(case["run_id"])
        if r:
            linked_run = {"ref": f"run:{r['run_id']}", **r}
            refs.add(linked_run["ref"])
    impact = _impact(case["source_table"], refs)
    _dataset_ref(case["source_table"], refs)
    related_anomalies = [
        a for a in repo.anomalies(limit=200) if a["observation_id"] in set(obs_ids)
    ]
    related_anomalies = _tag("anomaly", "anomaly_id", related_anomalies, refs)
    return {
        "title": f"Investigation case {case_id} — {case['investigation_type']}",
        "evidence": {
            "case": case,
            "hypotheses": hyps,
            "evidence": evidence,
            "referenced_observations": observations,
            "related_anomalies": related_anomalies,
            "linked_monitoring_run": linked_run,
            "lineage": impact,
        },
        "notes": [
            "Hypothesis results (SUPPORTED / REJECTED / INCONCLUSIVE) were stored by the SQL root-cause engine. "
            "An INCONCLUSIVE result means the database did not establish that hypothesis."
        ],
    }


def _anomaly(context_id: Optional[str], refs: Set[str]) -> Dict[str, Any]:
    anomaly_id = _int_id(context_id)
    a = repo.anomaly(anomaly_id)
    if not a:
        raise ContextNotFound(f"Anomaly {anomaly_id} not found")
    a = {"ref": f"anomaly:{anomaly_id}", **a}
    refs.add(a["ref"])
    series = _tag("observation", "observation_id", repo.observations(a["metric_name"], a["source_table"]), refs)
    baselines = [b for b in repo.baselines() if b["baseline_id"] == a["baseline_id"]]
    baselines = _tag("baseline", "baseline_id", baselines, refs)
    cases = repo.cases_for_observations([a["observation_id"]])
    for c in cases:
        refs.add(f"case:{c}")
    impact = _impact(a["source_table"], refs)
    _dataset_ref(a["source_table"], refs)
    return {
        "title": f"Anomaly {anomaly_id} — {a['metric_name']} on {a['source_table']}",
        "evidence": {
            "anomaly": a,
            "baseline": baselines[0] if baselines else None,
            "metric_series": series,
            "investigation_cases_referencing_observation": [f"case:{c}" for c in cases],
            "lineage": impact,
            "detection_rule": f"monitoring.detect_metric_anomaly flags |z_score| > {ANOMALY_Z_THRESHOLD}",
        },
        "notes": [
            "observation_type SYNTHETIC means the observation was inserted for practice/testing, "
            "not measured from a real pipeline run."
        ],
    }


def _lineage(context_id: Optional[str], refs: Set[str]) -> Dict[str, Any]:
    if not context_id or "." not in context_id:
        raise ValueError("lineage context_id must be 'schema.object'")
    schema, _, obj = context_id.partition(".")
    node = repo.lineage_node(schema, obj)
    if not node:
        raise ContextNotFound(f"Dataset {context_id} not found in lineage")
    node = {"ref": _dataset_ref(context_id, refs), **node}
    runs = _tag("run", "run_id", repo.dataset_runs(context_id), refs)
    return {
        "title": f"Lineage for {context_id}",
        "evidence": {"dataset": node, "lineage": _impact(context_id, refs), "recent_monitoring_runs": runs},
        "notes": [],
    }


def _contract(context_id: Optional[str], refs: Set[str]) -> Dict[str, Any]:
    contract_id = _int_id(context_id)
    c = repo.contract(contract_id)
    if not c:
        raise ContextNotFound(f"Contract {contract_id} not found")
    c = {"ref": f"contract:{contract_id}", **c}
    refs.add(c["ref"])
    rules = _tag("rule", "rule_id", repo.latest_rule_status(contract_id), refs)
    for r in rules:
        if r.get("latest_run_id"):
            refs.add(f"run:{r['latest_run_id']}")
    scores = _tag("score", "score_id", repo.latest_scores(contract_id, limit=10), refs)
    return {
        "title": f"Data contract {c['contract_name']}",
        "evidence": {
            "contract": c,
            "rules_with_latest_status": rules,
            "quality_score_history": scores,
            "lineage": _impact(c["dataset"], refs),
        },
        "notes": ["Latest status per rule uses the same selection as calculate_contract_score "
                  "(latest PASS/FAIL run by run_id)."],
    }


def _analytics(_: Optional[str], refs: Set[str]) -> Dict[str, Any]:
    refs.update({"kpi:totals", "kpi:monthly", "kpi:status_distribution", "kpi:recent_daily"})
    daily = repo.daily_kpis(None, None)
    return {
        "title": "Olist business KPIs",
        "evidence": {
            "totals": {"ref": "kpi:totals", **repo.analytics_totals(None, None)},
            "monthly_revenue_mv": {"ref": "kpi:monthly", "rows": repo.monthly_revenue()},
            "order_status_distribution": {"ref": "kpi:status_distribution", "rows": repo.status_distribution(None, None)},
            "last_60_days_daily_kpis": {"ref": "kpi:recent_daily", "rows": daily[-60:]},
        },
        "notes": [
            "Revenue and average_order_value count delivered orders only (analytics.daily_kpis definition).",
            "analytics.monthly_revenue_mv is a materialized view and may be stale until refreshed.",
        ],
    }


def _int_id(context_id: Optional[str]) -> int:
    try:
        value = int(str(context_id))
    except (TypeError, ValueError):
        raise ValueError("context_id must be a positive integer")
    if value < 1:
        raise ValueError("context_id must be a positive integer")
    return value


_BUILDERS = {
    "overview": _overview,
    "run": _run,
    "investigation": _investigation,
    "anomaly": _anomaly,
    "lineage": _lineage,
    "contract": _contract,
    "analytics": _analytics,
}
