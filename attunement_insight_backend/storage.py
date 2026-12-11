import json
import os
from pathlib import Path
from typing import Any

from attunement_insight_backend.config import DATA_DIR_ENV_NAME


def read_json_file(path: Path) -> dict[str, Any]:
    with open(path, "r", encoding="utf-8") as file_handle:
        return json.load(file_handle)


def write_json_file(path: Path, data: dict[str, Any]) -> None:
    with open(path, "w", encoding="utf-8") as file_handle:
        json.dump(data, file_handle, indent=2, ensure_ascii=True)
        file_handle.write("\n")


def get_configured_data_dir() -> Path | None:
    configured_path = os.getenv(DATA_DIR_ENV_NAME, "").strip()
    return Path(configured_path).expanduser() if configured_path else None
