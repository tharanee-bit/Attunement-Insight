from datetime import datetime
import re
from typing import Any


def coerce_string(value: Any, fallback: str = "") -> str:
    return str(value or fallback).strip()


def coerce_string_list(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, list):
        return [str(item).strip() for item in value if str(item).strip()]
    if isinstance(value, str):
        return [line.strip() for line in value.splitlines() if line.strip()]
    return [str(value).strip()] if str(value).strip() else []


def coerce_object(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def coerce_bool(value: Any, default: bool = False) -> bool:
    if isinstance(value, bool):
        return value
    if value is None:
        return default
    return str(value).strip().lower() in {"1", "true", "yes", "on"}


def coerce_int(value: Any, fallback: int = 0) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return fallback


def normalize_keyword_text(value: Any) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9]+", " ", str(value or "").lower())).strip()


def format_iso_timestamp() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")
