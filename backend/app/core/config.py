"""Application settings, loaded from environment variables (and backend/.env).

Secrets such as DATABASE_URL are only ever read here, on the server. They are
never logged and never returned by any endpoint.
"""

from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal

from pydantic import Field, SecretStr, field_validator, model_validator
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

    # Signing key for short-lived URLs and other server-side secrets. Required in
    # production (at least 32 characters); in development and tests a random key
    # is generated for each process when it is not set.
    secret_key: SecretStr | None = None

    # Sessions (app/core/auth.py): opaque bearer tokens, stored hashed.
    access_token_ttl_minutes: int = Field(default=30, ge=1, le=24 * 60)
    refresh_token_ttl_days: int = Field(default=30, ge=1, le=365)

    # Media storage (local filesystem backend; S3-compatible storage is a pending decision).
    media_storage_path: Path = Path("var/media")
    media_max_upload_bytes: int = Field(default=5 * 1024**3, gt=0)
    # Size of each upload chunk sent to the signed upload URL (the client follows it).
    media_upload_chunk_bytes: int = Field(default=8 * 1024**2, ge=256 * 1024, le=64 * 1024**2)
    signed_url_ttl_seconds: int = Field(default=900, ge=30, le=24 * 3600)
    # Request bodies (JSON) above this size are refused with 413 before being read
    # into memory. Media chunks are streamed by their own route, bounded above.
    max_request_body_bytes: int = Field(default=1024**2, ge=1024, le=64 * 1024**2)
    # Multiplies every rate limit (tests and CI only: production must keep 1).
    rate_limit_multiplier: int = Field(default=1, ge=1, le=1000)
    # Public base URL of this API, used to build signed upload and download URLs.
    public_api_url: str = "http://localhost:8000"
    # AI generation engine adapter (app/services/generation_engines.py); none by default.
    generation_engine: str | None = Field(default=None, max_length=50)

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _split_origins(cls, value: object) -> object:
        if isinstance(value, str):
            return [origin.strip().rstrip("/") for origin in value.split(",") if origin.strip()]
        return value

    @field_validator("database_url", "redis_url", "generation_engine", mode="before")
    @classmethod
    def _empty_to_none(cls, value: object) -> object:
        if isinstance(value, str) and not value.strip():
            return None
        return value

    @model_validator(mode="after")
    def _validate_secret_key(self) -> "Settings":
        if self.secret_key is not None and len(self.secret_key.get_secret_value()) < 32:
            raise ValueError("SECRET_KEY must be at least 32 characters long.")
        if self.app_env == "production" and self.secret_key is None:
            raise ValueError("SECRET_KEY is required when APP_ENV=production.")
        return self

    @model_validator(mode="after")
    def _validate_rate_limit_multiplier(self) -> "Settings":
        if self.app_env == "production" and self.rate_limit_multiplier != 1:
            raise ValueError("RATE_LIMIT_MULTIPLIER must be 1 when APP_ENV=production.")
        return self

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
