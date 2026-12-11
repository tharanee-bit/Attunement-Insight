from copy import deepcopy
from datetime import datetime, timedelta
import secrets
from typing import Any

from fastapi import Cookie, Depends, HTTPException, Request, Response, status

from attunement_insight_backend.config import (
    get_auth_cookie_domain,
    get_cookie_secure_value,
    get_env_int,
)
from attunement_insight_backend.normalization import coerce_string


AUTH_SESSION_STORE: dict[str, dict[str, Any]] = {}
PREVIEW_SESSION_STORE: dict[str, dict[str, Any]] = {}
AUTH_SESSION_COOKIE_NAME = "attunement_insight_demo_session"
AUTH_SESSION_TTL_SECONDS = max(get_env_int("AUTH_SESSION_TTL_SECONDS", 12 * 60 * 60), 60)
PREVIEW_SESSION_TTL_SECONDS = 30 * 60


def cleanup_auth_sessions() -> None:
    now = datetime.now().astimezone()
    expired_session_ids = [
        session_id
        for session_id, auth_session in AUTH_SESSION_STORE.items()
        if auth_session.get("expires_at") and auth_session["expires_at"] <= now
    ]
    for session_id in expired_session_ids:
        AUTH_SESSION_STORE.pop(session_id, None)


def create_auth_session(username: str) -> str:
    cleanup_auth_sessions()
    auth_session_id = secrets.token_urlsafe(32)
    AUTH_SESSION_STORE[auth_session_id] = {
        "username": username,
        "expires_at": datetime.now().astimezone() + timedelta(seconds=AUTH_SESSION_TTL_SECONDS),
    }
    return auth_session_id


def clear_auth_session(auth_session_id: str | None) -> None:
    if auth_session_id:
        AUTH_SESSION_STORE.pop(auth_session_id, None)


def get_authenticated_username(
    auth_session_id: str | None = Cookie(default=None, alias=AUTH_SESSION_COOKIE_NAME),
) -> str | None:
    if not auth_session_id:
        return None

    auth_session = AUTH_SESSION_STORE.get(auth_session_id) or {}
    expires_at = auth_session.get("expires_at")
    if expires_at and expires_at <= datetime.now().astimezone():
        clear_auth_session(auth_session_id)
        return None

    username = str(auth_session.get("username") or "").strip()
    return username or None


def require_authenticated_user(username: str | None = Depends(get_authenticated_username)) -> str:
    if not username:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Login required.",
        )

    return username


def build_auth_session_payload(username: str | None) -> dict[str, Any]:
    return {
        "authenticated": bool(username),
        "username": username,
    }


def set_auth_cookie(response: Response, request: Request, auth_session_id: str) -> None:
    response.set_cookie(
        key=AUTH_SESSION_COOKIE_NAME,
        value=auth_session_id,
        httponly=True,
        secure=get_cookie_secure_value(request),
        samesite="lax",
        domain=get_auth_cookie_domain(),
        path="/",
        max_age=AUTH_SESSION_TTL_SECONDS,
    )


def clear_auth_cookie(response: Response, request: Request) -> None:
    response.delete_cookie(
        key=AUTH_SESSION_COOKIE_NAME,
        domain=get_auth_cookie_domain(),
        path="/",
        secure=get_cookie_secure_value(request),
        samesite="lax",
    )


def cleanup_preview_sessions() -> None:
    now = datetime.now().astimezone()
    expired_tokens = [
        token
        for token, preview_session in PREVIEW_SESSION_STORE.items()
        if preview_session.get("expires_at") and preview_session["expires_at"] <= now
    ]
    for token in expired_tokens:
        PREVIEW_SESSION_STORE.pop(token, None)


def create_preview_session(
    username: str,
    scenario_data: dict[str, Any],
    evaluation_data: dict[str, Any],
) -> str:
    cleanup_preview_sessions()
    preview_token = secrets.token_urlsafe(24)
    PREVIEW_SESSION_STORE[preview_token] = {
        "username": username,
        "scenarioData": deepcopy(scenario_data),
        "evaluationData": deepcopy(evaluation_data),
        "expires_at": datetime.now().astimezone() + timedelta(seconds=PREVIEW_SESSION_TTL_SECONDS),
    }
    return preview_token


def resolve_preview_bundle(preview_token: str | None, username: str) -> tuple[dict[str, Any], dict[str, Any]]:
    cleanup_preview_sessions()
    normalized_preview_token = coerce_string(preview_token)
    if not normalized_preview_token:
        raise HTTPException(status_code=403, detail="A valid admin preview token is required.")

    preview_session = PREVIEW_SESSION_STORE.get(normalized_preview_token)
    if not preview_session or preview_session.get("username") != username:
        raise HTTPException(status_code=403, detail="Admin preview token is missing, expired, or not authorized.")

    return deepcopy(preview_session["scenarioData"]), deepcopy(preview_session["evaluationData"])
