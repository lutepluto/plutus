from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]


@dataclass(frozen=True)
class Settings:
    data_dir: Path
    db_path: Path
    bin_dir: Path
    ocr_cache_dir: Path
    uploads_dir: Path
    previews_dir: Path
    frontend_dist_dir: Path
    runtime_backend_file: Path

    def ensure_dirs(self) -> None:
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.bin_dir.mkdir(parents=True, exist_ok=True)
        self.ocr_cache_dir.mkdir(parents=True, exist_ok=True)
        self.uploads_dir.mkdir(parents=True, exist_ok=True)
        self.previews_dir.mkdir(parents=True, exist_ok=True)


def get_settings() -> Settings:
    data_dir = Path(os.environ.get("PLUTUS_DATA_DIR", REPO_ROOT / "data")).resolve()
    db_path = Path(os.environ.get("PLUTUS_DB_PATH", data_dir / "plutus.db")).resolve()
    return Settings(
        data_dir=data_dir,
        db_path=db_path,
        bin_dir=data_dir / "bin",
        ocr_cache_dir=data_dir / "ocr_cache",
        uploads_dir=data_dir / "uploads",
        previews_dir=data_dir / "previews",
        frontend_dist_dir=REPO_ROOT / "frontend" / "dist",
        runtime_backend_file=data_dir / ".backend.json",
    )
