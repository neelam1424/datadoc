"""Configuration for the read-only DataDoc dashboard API.

Values are read from environment variables, then from ``backend/.env``.
"""

from functools import lru_cache
from pathlib import Path
from typing import List, Optional

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[1]


class DashboardSettings(BaseSettings):
    # Existing connection string from backend/.env.
    database_url: str = ""
    # Preferred: a dedicated read-only role. Falls back to DATABASE_URL.
    dashboard_database_url: Optional[str] = None
    db_statement_timeout_ms: int = 15000
    db_pool_max_size: int = 5

    cors_origins: List[str] = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]

    # AI provider: "anthropic" | "demo" | "none"
    ai_provider: str = "anthropic"
    anthropic_api_key: Optional[str] = None
    ai_model: str = "claude-opus-5-5"
    ai_effort: str = "medium"
    ai_max_tokens: int = 16000
    ai_server_fallback: bool = True
    ai_timeout_seconds: float = 180.0

    model_config = SettingsConfigDict(
        env_file=str(BACKEND_DIR / ".env"),
        extra="ignore",
    )

    @property
    def effective_database_url(self) -> str:
        return self.dashboard_database_url or self.database_url

    @property
    def uses_dedicated_readonly_role(self) -> bool:
        return bool(self.dashboard_database_url)


@lru_cache
def get_settings() -> DashboardSettings:
    return DashboardSettings()
