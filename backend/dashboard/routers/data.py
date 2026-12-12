"""Read-only data endpoints: overview, quality, analytics, lineage, anomalies, investigations.

Every route here is GET. There are no write endpoints in the dashboard API.
"""

from datetime import date
from typing import Any, Dict, List, Literal, Optional

from fastapi import APIRouter, HTTPException, Path, Query

from dashboard import repository as repo
from dashboard.context import ANOMALY_Z_THRESHOLD

router = APIRouter(prefix="/api")

Status = Literal["PASS", "FAIL", "ERROR", "RUNNING"]
Severity = Literal["CRITICAL", "HIGH", "MEDIUM", "LOW"]
def Ident():
    return Query(min_length=1, max_length=63, pattern=r"^[A-Za-z_][A-Za-z0-9_]*$")


def _page(rows: List[Dict[str, Any]], limit: int, offset: int) -> Dict[str, Any]:
    total = int(rows[0]["total_count"]) if rows else 0
    for r in rows:
        r.pop("total_count", None)
    return {"items": rows, "total": total, "limit": limit, "offset": offset}


def _check_dates(date_from: Optional[date], date_to: Optional[date]) -> None:
    if date_from and date_to and date_from > date_to:
        raise HTTPException(status_code=422, detail="date_from must be on or before date_to")


# --------------------------------------------------------------------------- overview


@router.get("/overview", tags=["Overview"])
def overview():
    return {
        "counts": repo.overview_counts(),
        "latest_rule_status": repo.latest_rule_status(),
        "latest_scores": repo.latest_scores(limit=10),
        "run_timeline": repo.run_timeline(),
        "recent_runs": _page(repo.runs(limit=10), 10, 0)["items"],
        "recent_anomalies": repo.anomalies(limit=5),
        "recent_investigations": repo.cases(limit=5),
    }


# --------------------------------------------------------------------------- quality


@router.get("/quality/contracts", tags=["Data Quality"])
def contracts():
    return repo.contracts()


@router.get("/quality/contracts/{contract_id}", tags=["Data Quality"])
def contract_detail(contract_id: int = Path(ge=1)):
    c = repo.contract(contract_id)
    if not c:
        raise HTTPException(status_code=404, detail="Contract not found")
    return {
        "contract": c,
        "rules": repo.latest_rule_status(contract_id),
        "scores": repo.latest_scores(contract_id, limit=100),
    }


@router.get("/quality/rules", tags=["Data Quality"])
def rules(contract_id: Optional[int] = Query(default=None, ge=1)):
    return {"rules": repo.rules(contract_id), "latest_status": repo.latest_rule_status(contract_id)}


@router.get("/quality/filters", tags=["Data Quality"])
def filters():
    return repo.filter_options()


@router.get("/quality/runs", tags=["Data Quality"])
def runs(
    status: Optional[Status] = None,
    rule_name: Optional[str] = Query(default=None, max_length=200),
    source_table: Optional[str] = Query(default=None, max_length=200),
    severity: Optional[Severity] = None,
    contract_id: Optional[int] = Query(default=None, ge=1),
    date_from: Optional[date] = None,
    date_to: Optional[date] = None,
    search: Optional[str] = Query(default=None, max_length=100),
    limit: int = Query(default=25, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
):
    _check_dates(date_from, date_to)
    rows = repo.runs(
        status=status, rule_name=rule_name, source_table=source_table, severity=severity,
        contract_id=contract_id, date_from=date_from, date_to=date_to,
        search=search or None, limit=limit, offset=offset,
    )
    return _page(rows, limit, offset)


@router.get("/quality/runs/{run_id}", tags=["Data Quality"])
def run_detail(run_id: int = Path(ge=1)):
    run = repo.run(run_id)
    if not run:
        raise HTTPException(status_code=404, detail="Run not found")
    return {
        "run": run,
        "rule": repo.rule_detail(run["rule_id"]) if run.get("rule_id") else None,
        "violations": _page(repo.violations(run_id=run_id, limit=50), 50, 0),
        "audit": repo.run_audit(run_id=run_id),
        "impact": repo.run_impact(run_id),
        "violation_records_missing": run["violation_count"] > 0 and run["stored_violation_records"] == 0,
    }


@router.get("/quality/violations", tags=["Data Quality"])
def violations(
    run_id: Optional[int] = Query(default=None, ge=1),
    violation_type: Optional[str] = Query(default=None, max_length=100),
    search: Optional[str] = Query(default=None, max_length=200),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
):
    rows = repo.violations(run_id=run_id, violation_type=violation_type, search=search or None,
                           limit=limit, offset=offset)
    return _page(rows, limit, offset)


@router.get("/quality/scores", tags=["Data Quality"])
def scores(contract_id: Optional[int] = Query(default=None, ge=1), limit: int = Query(default=100, ge=1, le=500)):
    return repo.latest_scores(contract_id, limit)


@router.get("/quality/audit", tags=["Data Quality"])
def audit(run_id: Optional[int] = Query(default=None, ge=1), limit: int = Query(default=100, ge=1, le=500)):
    return repo.run_audit(run_id, limit)


# --------------------------------------------------------------------------- analytics


@router.get("/analytics/summary", tags=["Analytics"])
def analytics_summary(date_from: Optional[date] = None, date_to: Optional[date] = None):
    _check_dates(date_from, date_to)
    return {
        "totals": repo.analytics_totals(date_from, date_to),
        "status_distribution": repo.status_distribution(date_from, date_to),
        "sources": {
            "total_orders / delivered_orders / canceled_orders / revenue": "SUM over analytics.daily_kpis",
            "average_order_value": "AVG(total_payment) FILTER (delivered) over analytics.order_summary "
            "— the same expression analytics.daily_kpis uses, at whole-period grain",
            "status_distribution": "COUNT(*) GROUP BY order_status over analytics.order_summary",
        },
    }


@router.get("/analytics/daily", tags=["Analytics"])
def analytics_daily(date_from: Optional[date] = None, date_to: Optional[date] = None):
    _check_dates(date_from, date_to)
    return repo.daily_kpis(date_from, date_to)


@router.get("/analytics/monthly", tags=["Analytics"])
def analytics_monthly():
    return {
        "rows": repo.monthly_revenue(),
        "note": "analytics.monthly_revenue_mv is a materialized view; values reflect its last refresh.",
    }


# --------------------------------------------------------------------------- lineage


@router.get("/lineage/graph", tags=["Lineage"])
def lineage_graph():
    return {"nodes": repo.lineage_nodes(), "edges": repo.lineage_edges()}


@router.get("/lineage/dataset", tags=["Lineage"])
def lineage_dataset(schema_name: str = Ident(), object_name: str = Ident()):
    node = repo.lineage_node(schema_name, object_name)
    if not node:
        raise HTTPException(status_code=404, detail="Dataset not found in lineage")
    dataset = f"{schema_name}.{object_name}"
    return {
        "node": node,
        "upstream": repo.upstream(schema_name, object_name),
        "downstream": repo.downstream(schema_name, object_name),
        "recent_runs": repo.dataset_runs(dataset),
        "impact_is_potential": True,
    }


@router.get("/lineage/upstream", tags=["Lineage"])
def lineage_upstream(schema_name: str = Ident(), object_name: str = Ident()):
    return repo.upstream(schema_name, object_name)


@router.get("/lineage/downstream", tags=["Lineage"])
def lineage_downstream(schema_name: str = Ident(), object_name: str = Ident()):
    return repo.downstream(schema_name, object_name)


# --------------------------------------------------------------------------- anomalies


@router.get("/anomalies", tags=["Anomalies"])
def anomalies_overview(
    metric_name: Optional[str] = Query(default=None, max_length=200),
    source_table: Optional[str] = Query(default=None, max_length=200),
):
    return {
        "observations": repo.observations(metric_name, source_table),
        "baselines": repo.baselines(),
        "anomalies": repo.anomalies(limit=500),
        "detection_threshold": {
            "abs_z_score_gt": ANOMALY_Z_THRESHOLD,
            "source": "monitoring.detect_metric_anomaly (read-only reference; not configurable here)",
        },
    }


@router.get("/anomalies/{anomaly_id}", tags=["Anomalies"])
def anomaly_detail(anomaly_id: int = Path(ge=1)):
    a = repo.anomaly(anomaly_id)
    if not a:
        raise HTTPException(status_code=404, detail="Anomaly not found")
    schema, _, obj = a["source_table"].partition(".")
    return {
        "anomaly": a,
        "series": repo.observations(a["metric_name"], a["source_table"]),
        "baseline": next((b for b in repo.baselines() if b["baseline_id"] == a["baseline_id"]), None),
        "downstream": repo.downstream(schema, obj),
        "related_cases": repo.cases_for_observations([a["observation_id"]]),
    }


# --------------------------------------------------------------------------- investigations


@router.get("/investigations", tags=["Investigations"])
def investigations(
    status: Optional[str] = Query(default=None, max_length=50),
    investigation_type: Optional[str] = Query(default=None, max_length=100),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
):
    return repo.cases(status=status, investigation_type=investigation_type, limit=limit, offset=offset)


@router.get("/investigations/{case_id}", tags=["Investigations"])
def investigation_detail(case_id: int = Path(ge=1)):
    case = repo.case(case_id)
    if not case:
        raise HTTPException(status_code=404, detail="Investigation not found")
    evidence = repo.case_evidence(case_id)
    obs_ids = sorted({
        int(e["evidence_data"]["observation_id"]) for e in evidence
        if isinstance(e.get("evidence_data"), dict)
        and str(e["evidence_data"].get("observation_id", "")).isdigit()
    })
    return {
        "case": case,
        "report": repo.case_report(case_id),
        "hypotheses": repo.case_hypotheses(case_id),
        "evidence": evidence,
        "linked_run": repo.run(case["run_id"]) if case.get("run_id") else None,
        "referenced_observations": repo.observations_by_id(obs_ids),
    }
