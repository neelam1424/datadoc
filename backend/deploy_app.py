"""Single-process entry point for hosting (e.g. Railway).

Serves, on one port and one URL:
- ``/api/*`` and ``/docs``  -> the read-only dashboard API (dashboard.main)
- ``/demo-api/*``          -> the Demo Lab API (demo_lab.main), demo database only
- everything else          -> the built React frontend (frontend/dist), with SPA fallback

Local development is unchanged: run the two APIs and ``npm run dev`` separately.

    uvicorn deploy_app:app --host 0.0.0.0 --port $PORT
"""

import os
from contextlib import AsyncExitStack
from pathlib import Path

from starlette.exceptions import HTTPException
from starlette.staticfiles import StaticFiles

from dashboard.main import app as dashboard_app
from demo_lab.main import app as demo_app

FRONTEND_DIST = Path(os.environ.get("FRONTEND_DIST", Path(__file__).resolve().parents[1] / "frontend" / "dist"))
DASHBOARD_PATHS = ("/api", "/docs", "/redoc", "/openapi.json")


class SPAStaticFiles(StaticFiles):
    """Static files; unknown paths (client-side routes like /demo-lab) return index.html."""

    async def get_response(self, path, scope):
        try:
            return await super().get_response(path, scope)
        except HTTPException as exc:
            if exc.status_code != 404:
                raise
            return await super().get_response("index.html", scope)


frontend = SPAStaticFiles(directory=str(FRONTEND_DIST), html=True, check_dir=False)


async def app(scope, receive, send):
    if scope["type"] == "lifespan":
        await _lifespan(receive, send)
        return
    path = scope.get("path", "")
    if path.startswith("/demo-api"):
        await demo_app(scope, receive, send)
    elif path.startswith(DASHBOARD_PATHS):
        await dashboard_app(scope, receive, send)
    else:
        await frontend(scope, receive, send)


async def _lifespan(receive, send):
    """Runs both apps' startup (DB pools) and shutdown."""
    await receive()  # lifespan.startup
    async with AsyncExitStack() as stack:
        try:
            for sub in (dashboard_app, demo_app):
                await stack.enter_async_context(sub.router.lifespan_context(sub))
        except Exception as exc:  # e.g. database unreachable
            await send({"type": "lifespan.startup.failed", "message": repr(exc)})
            return
        await send({"type": "lifespan.startup.complete"})
        await receive()  # lifespan.shutdown
    await send({"type": "lifespan.shutdown.complete"})
