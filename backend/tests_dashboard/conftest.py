import os

import pytest

# Never call a real AI provider from tests.
os.environ["AI_PROVIDER"] = "demo"
os.environ.pop("ANTHROPIC_API_KEY", None)

from dashboard.config import get_settings  # noqa: E402


@pytest.fixture(autouse=True)
def _fresh_settings():
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.fixture
def client():
    """TestClient without lifespan: no database pool is opened (for mocked tests)."""
    from fastapi.testclient import TestClient

    from dashboard.main import app

    return TestClient(app)
