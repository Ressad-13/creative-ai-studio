"""Application settings, loaded from environment variables (and backend/.env).

Secrets such as DATABASE_URL are only ever read here, on the server. They are
never logged and never returned by any endpoint.
"""

from functools import lru_cache
from typing import Annotated, Literal

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

SERVICE_NAME = "creative-ai-studio-api"
API_VERSION = "0.1.0"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_env: Literal["development", "test", "production"] = "development"
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"

    cors_origins: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: ["http://localhost:3000"]
    )

    database_url: str | None = None
    redis_url: str | None = None

    health_check_timeout_seconds: float = Field(default=2.0, gt=0, le=30)
    # How long dependency check results are reused by /health and /health/ready.
    # 0 disables caching; concurrent requests still share one in-flight check.
    health_cache_ttl_seconds: float = Field(default=5.0, ge=0, le=300)

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _split_origins(cls, value: object) -> object:
        if isinstance(value, str):
            return [origin.strip().rstrip("/") for origin in value.split(",") if origin.strip()]
        return value

    @field_validator("database_url", "redis_url", mode="before")
    @classmethod
    def _empty_to_none(cls, value: object) -> object:
        if isinstance(value, str) and not value.strip():
            return None
        return value

    @model_validator(mode="after")
    def _validate_cors(self) -> "Settings":
        for origin in self.cors_origins:
            if origin == "*":
                raise ValueError("CORS_ORIGINS must list explicit origins; '*' is not allowed.")
            if not origin.startswith(("http://", "https://")):
                raise ValueError(f"Invalid CORS origin {origin!r}: must start with http(s)://")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
