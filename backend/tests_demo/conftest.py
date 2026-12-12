import os

import pytest

os.environ["AI_PROVIDER"] = "demo"  # never call a real AI provider from tests
os.environ.pop("ANTHROPIC_API_KEY", None)

from dashboard.config import get_settings  # noqa: E402


@pytest.fixture(autouse=True)
def _fresh_settings():
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()
