"""Application configuration loaded from environment variables."""

from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
ROOT_DIR = BASE_DIR.parent

# Load .env from project root first, then backend dir if present.
load_dotenv(ROOT_DIR / ".env", override=False)
load_dotenv(BASE_DIR / ".env", override=False)


class Settings:
    """Centralized configuration for AquaSense backend."""

    def __init__(self) -> None:
        self.host: str = os.getenv("AQUASENSE_HOST", "0.0.0.0")
        self.port: int = int(os.getenv("AQUASENSE_PORT", "8000"))

        raw_db_path = os.getenv("AQUASENSE_DB_PATH", str(BASE_DIR / "data" / "aquasense.db"))
        db_path = Path(raw_db_path)
        if not db_path.is_absolute():
            db_path = (BASE_DIR / db_path).resolve()
        self.db_path: Path = db_path

        origins_raw = os.getenv(
            "AQUASENSE_ALLOWED_ORIGINS",
            "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173",
        )
        self.allowed_origins: list[str] = [
            origin.strip() for origin in origins_raw.split(",") if origin.strip()
        ]

        self.admin_token: str = os.getenv("AQUASENSE_ADMIN_TOKEN", "").strip()
        self.retention_days: int = max(1, int(os.getenv("AQUASENSE_RETENTION_DAYS", "90")))
        self.stale_timeout_seconds: int = max(
            5, int(os.getenv("AQUASENSE_STALE_TIMEOUT_SECONDS", "30"))
        )
        self.log_level: str = os.getenv("AQUASENSE_LOG_LEVEL", "INFO").upper()


settings = Settings()
