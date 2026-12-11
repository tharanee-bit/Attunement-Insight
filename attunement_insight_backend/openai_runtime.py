import json
import logging
import os
import re
from typing import Any

from attunement_insight_backend.normalization import coerce_string


OPENAI_METADATA_APP = "attunement_insight"
OPENAI_METADATA_MAX_PAIRS = 16
OPENAI_METADATA_KEY_MAX_LENGTH = 64
OPENAI_METADATA_VALUE_MAX_LENGTH = 512
OPENAI_METADATA_SENSITIVE_KEYWORDS = (
    "api_key",
    "apikey",
    "authorization",
    "content",
    "file",
    "key",
    "message",
    "output",
    "password",
    "prompt",
    "secret",
    "source",
    "text",
    "token",
    "transcript",
)
OPENAI_METADATA_ALLOWED_SURFACES = {
    "admin_scenario_generation",
    "admin_evidence_links",
    "admin_coach_avatar",
    "content_review_formatting",
    "client_coach_chat",
    "client_reflection_guide",
    "realtime_session",
    "supporting_image_summary",
    "supporting_media_transcription",
    "supporting_pdf_summary",
}


def get_attunement_insight_environment() -> str:
    configured_environment = coerce_string(os.getenv("ATTUNEMENT_INSIGHT_ENV")).lower()
    if configured_environment in {"production", "local"}:
        return configured_environment

    public_base_url = coerce_string(os.getenv("PUBLIC_BASE_URL")).lower()
    if public_base_url.startswith("https://"):
        return "production"
    return "local"


def sanitize_openai_metadata_key(key: Any) -> str:
    normalized_key = re.sub(r"[^A-Za-z0-9_-]+", "_", coerce_string(key).lower()).strip("_")
    if not normalized_key:
        return ""
    if any(sensitive_keyword in normalized_key for sensitive_keyword in OPENAI_METADATA_SENSITIVE_KEYWORDS):
        return ""
    return normalized_key[:OPENAI_METADATA_KEY_MAX_LENGTH]


def sanitize_openai_metadata_value(value: Any) -> str:
    if value is None:
        return ""
    normalized_value = re.sub(r"\s+", " ", coerce_string(value)).strip()
    if not normalized_value:
        return ""
    return normalized_value[:OPENAI_METADATA_VALUE_MAX_LENGTH]


def build_openai_metadata(
    surface: str,
    *,
    username: str | None = None,
    scenario_id: str | None = None,
    evaluation_id: str | None = None,
    session_id: str | None = None,
    route: str | None = None,
    extra: dict[str, Any] | None = None,
) -> dict[str, str]:
    normalized_surface = sanitize_openai_metadata_value(surface)
    if normalized_surface not in OPENAI_METADATA_ALLOWED_SURFACES:
        normalized_surface = "unknown"

    metadata_items: list[tuple[str, Any]] = [
        ("app", OPENAI_METADATA_APP),
        ("environment", get_attunement_insight_environment()),
        ("surface", normalized_surface),
        ("username", username),
        ("scenario_id", scenario_id),
        ("evaluation_id", evaluation_id),
        ("session_id", session_id),
        ("route", route),
    ]
    if extra:
        metadata_items.extend(extra.items())

    metadata: dict[str, str] = {}
    for raw_key, raw_value in metadata_items:
        key = sanitize_openai_metadata_key(raw_key)
        value = sanitize_openai_metadata_value(raw_value)
        if not key or not value or key in metadata:
            continue
        metadata[key] = value
        if len(metadata) >= OPENAI_METADATA_MAX_PAIRS:
            break
    return metadata


def log_openai_call(
    logger: logging.Logger,
    surface: str,
    metadata: dict[str, str],
    *,
    model: str,
    metadata_sent: bool,
    response_id: str | None = None,
    error_type: str | None = None,
) -> None:
    event = {
        "surface": surface,
        "model": model,
        "metadata_sent": metadata_sent,
        "metadata": metadata,
    }
    if response_id:
        event["response_id"] = response_id
    if error_type:
        event["error_type"] = error_type
    logger.info("openai_call %s", json.dumps(event, sort_keys=True))


def create_openai_response(
    response_client: Any,
    logger: logging.Logger,
    surface: str,
    *,
    model: str,
    username: str | None = None,
    scenario_id: str | None = None,
    evaluation_id: str | None = None,
    session_id: str | None = None,
    route: str | None = None,
    extra_metadata: dict[str, Any] | None = None,
    **request_args: Any,
):
    metadata = build_openai_metadata(
        surface,
        username=username,
        scenario_id=scenario_id,
        evaluation_id=evaluation_id,
        session_id=session_id,
        route=route,
        extra=extra_metadata,
    )
    try:
        response = response_client.responses.create(
            model=model,
            metadata=metadata,
            **request_args,
        )
    except Exception as exc:
        log_openai_call(
            logger,
            surface,
            metadata,
            model=model,
            metadata_sent=True,
            error_type=type(exc).__name__,
        )
        raise

    log_openai_call(
        logger,
        surface,
        metadata,
        model=model,
        metadata_sent=True,
        response_id=getattr(response, "id", None),
    )
    return response
