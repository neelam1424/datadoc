"""Report downloads. Files are generated in memory; the database is only read."""

from typing import Literal, Optional

from fastapi import APIRouter, HTTPException, Path, Query
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response
from pydantic import BaseModel

from dashboard import reports
from dashboard.ai.schema import AIResponse

router = APIRouter(prefix="/api/reports", tags=["Reports"])

Format = Literal["json", "pdf"]


class ReportRequest(BaseModel):
    ai: Optional[AIResponse] = None


def _render(case_id: int, fmt: str, ai: Optional[AIResponse]) -> Response:
    report = reports.build_report(case_id, ai)
    if report is None:
        raise HTTPException(status_code=404, detail="Investigation not found")
    if ai is not None and (ai.context_type != "investigation" or str(ai.context_id) != str(case_id)):
        raise HTTPException(status_code=422, detail="AI explanation does not belong to this investigation")
    if fmt == "pdf":
        body, media, ext = reports.to_pdf_bytes(report), "application/pdf", "pdf"
    else:
        body, media, ext = reports.to_json_bytes(report), "application/json", "json"
    return Response(
        content=body,
        media_type=media,
        headers={"Content-Disposition": f'attachment; filename="datadoc-case-{case_id}.{ext}"'},
    )


@router.get("/investigations/{case_id}")
async def download_report(case_id: int = Path(ge=1), format: Format = Query(default="json")):
    return await run_in_threadpool(_render, case_id, format, None)


@router.post("/investigations/{case_id}")
async def download_report_with_ai(
    body: ReportRequest, case_id: int = Path(ge=1), format: Format = Query(default="pdf")
):
    """Include a previously generated AI explanation (clearly labelled as AI) in the report."""
    return await run_in_threadpool(_render, case_id, format, body.ai)
