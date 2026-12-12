"""Post-checks that keep AI output tied to retrieved evidence."""

import re
from typing import Iterable, List, Set, Tuple

from dashboard.ai.schema import AIAnalysis, Grounding

SQL_WRITE_PATTERN = re.compile(
    r"\b(INSERT\s+INTO|UPDATE\s+\w[\w.\"]*\s+SET|DELETE\s+FROM|DROP\s+(TABLE|VIEW|SCHEMA|FUNCTION|INDEX)|"
    r"ALTER\s+(TABLE|VIEW|FUNCTION|SCHEMA)|TRUNCATE\s+(TABLE\s+)?\w|CREATE\s+(OR\s+REPLACE\s+)?"
    r"(TABLE|VIEW|FUNCTION|PROCEDURE|TRIGGER|INDEX)|GRANT\s+\w|REVOKE\s+\w|CALL\s+\w+\.)",
    re.IGNORECASE,
)


def _all_text(a: AIAnalysis) -> Iterable[str]:
    yield a.problem
    yield a.reason
    yield a.data_link
    yield from a.solution_steps
    yield a.answer
    yield a.issue_summary
    for s in a.evidence_findings + a.supported_findings:
        yield s.statement
    for c in a.possible_causes:
        yield c.cause
        yield c.reasoning
    yield from a.uncertainty
    for b in a.business_impact:
        yield b.impact
    yield from a.next_investigation_steps
    for c in a.corrective_actions:
        yield c.action
        yield c.rationale
    yield from a.risks_and_precautions


_FORBIDDEN_SQL = re.compile(r"\b(DROP|TRUNCATE|ALTER|CREATE|GRANT|REVOKE|COPY|VACUUM|DO|CALL)\b", re.IGNORECASE)
_WRITE_SQL = re.compile(r"\b(INSERT|UPDATE|DELETE|MERGE)\b", re.IGNORECASE)
_STATEMENT_WRITE = re.compile(r"^\s*(UPDATE|DELETE)\b", re.IGNORECASE)


def _strip_comments(sql: str) -> str:
    return re.sub(r"--[^\n]*|/\*.*?\*/", " ", sql, flags=re.DOTALL)


def filter_sql_suggestions(analysis: AIAnalysis) -> List[str]:
    """Drop unsafe SQL suggestions; a "check" must be read-only. Returns the removed snippets."""
    kept, removed = [], []
    for s in analysis.solution_sql:
        body = _strip_comments(s.sql)
        statements = [p for p in body.split(";") if p.strip()]
        unsafe = bool(_FORBIDDEN_SQL.search(body)) or any(
            _STATEMENT_WRITE.match(p) and not re.search(r"\bWHERE\b", p, re.IGNORECASE) for p in statements
        )
        if s.kind == "check" and _WRITE_SQL.search(body):
            unsafe = True  # a "check" that writes is mislabelled
        if unsafe or not statements:
            removed.append(s.sql)
        else:
            kept.append(s)
    analysis.solution_sql = kept
    return removed


def contains_sql_write(analysis: AIAnalysis) -> bool:
    return any(SQL_WRITE_PATTERN.search(t or "") for t in _all_text(analysis))


def apply_grounding(analysis: AIAnalysis, allowed_refs: Set[str]) -> Tuple[AIAnalysis, Grounding]:
    """Validate citations. Causes marked 'supported' without a valid citation are downgraded."""
    cited: Set[str] = set()
    unknown: Set[str] = set()
    uncited: List[str] = []
    downgraded: List[str] = []

    def check(refs: List[str]) -> List[str]:
        valid = []
        for r in refs:
            if r in allowed_refs:
                valid.append(r)
                cited.add(r)
            else:
                unknown.add(r)
        return valid

    for s in analysis.evidence_findings + analysis.supported_findings:
        s.evidence_refs = check(s.evidence_refs)
        if not s.evidence_refs:
            uncited.append(s.statement)

    for c in analysis.possible_causes:
        c.evidence_refs = check(c.evidence_refs)
        if c.likelihood == "supported" and not c.evidence_refs:
            c.likelihood = "plausible"
            downgraded.append(c.cause)

    # The simple "how the data is linked" path may only name datasets present in the evidence.
    analysis.data_path = [d for d in analysis.data_path if f"dataset:{d}" in allowed_refs]

    # Statements without valid evidence are not "supported findings".
    analysis.supported_findings = [s for s in analysis.supported_findings if s.evidence_refs]

    removed_sql = filter_sql_suggestions(analysis)
    # SQL is allowed only in solution_sql; anywhere else it is still flagged.
    sql_flag = contains_sql_write(analysis)
    grounding = Grounding(
        allowed_ref_count=len(allowed_refs),
        cited_refs=sorted(cited),
        unknown_refs=sorted(unknown),
        uncited_statements=uncited,
        downgraded_causes=downgraded,
        contains_sql_write_statement=sql_flag,
        is_grounded=not unknown and not uncited and not downgraded,
        removed_sql=removed_sql,
    )
    return analysis, grounding
