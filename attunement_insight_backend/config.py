import os
from urllib.parse import urlparse

from fastapi import Request


OPENAI_API_KEY_ENV_NAME = "OPENAI_API_KEY"
DATA_DIR_ENV_NAME = "ATTUNEMENT_INSIGHT_DATA_DIR"
OPENAI_API_KEY_PLACEHOLDER_MARKERS = (
    "sk-your-openai-key",
    "sk-your-",
    "your-openai-api-key",
    "replace-with-real-openai-key",
)


def get_env_flag(name: str, default: bool = False) -> bool:
    raw_value = os.getenv(name)
    if raw_value is None:
        return default
    return raw_value.strip().lower() in {"1", "true", "yes", "on"}


def get_env_int(name: str, default: int) -> int:
    raw_value = os.getenv(name)
    if raw_value is None:
        return default

    try:
        return int(raw_value.strip())
    except ValueError:
        return default


def get_openai_api_key() -> str:
    return os.getenv(OPENAI_API_KEY_ENV_NAME, "").strip()


def is_placeholder_openai_api_key(value: str | None) -> bool:
    normalized_value = str(value or "").strip().lower()
    if not normalized_value:
        return False
    return any(marker in normalized_value for marker in OPENAI_API_KEY_PLACEHOLDER_MARKERS)


def get_openai_config_state() -> dict[str, bool]:
    configured_value = get_openai_api_key()
    configured = bool(configured_value)
    placeholder = is_placeholder_openai_api_key(configured_value)
    return {
        "configured": configured,
        "placeholder": placeholder,
        "ready": configured and not placeholder,
    }


def build_openai_configuration_error() -> str:
    return (
        "OpenAI API is not configured correctly. Set a real OPENAI_API_KEY in the active "
        "environment file and restart the backend service so it reloads the updated value."
    )


def validate_openai_configuration() -> None:
    config_state = get_openai_config_state()
    if config_state["ready"]:
        return

    if config_state["placeholder"]:
        raise RuntimeError(
            "OPENAI_API_KEY is still set to a sample placeholder value. "
            + build_openai_configuration_error()
        )

    raise RuntimeError(
        "OPENAI_API_KEY is missing. " + build_openai_configuration_error()
    )


def get_login_username() -> str:
    return (os.getenv("LOGIN_USERNAME") or os.getenv("DEMO_LOGIN_USERNAME") or "").strip()


def get_login_password() -> str:
    return (os.getenv("LOGIN_PASSWORD") or os.getenv("DEMO_LOGIN_PASSWORD") or "").strip()


def is_login_configured() -> bool:
    return bool(get_login_username() and get_login_password())


def get_demo_login_username() -> str:
    return get_login_username()


def get_demo_login_password() -> str:
    return get_login_password()


def is_demo_login_configured() -> bool:
    return is_login_configured()


def get_auth_cookie_domain() -> str | None:
    auth_cookie_domain = os.getenv("AUTH_COOKIE_DOMAIN", "").strip()
    return auth_cookie_domain or None


def get_cookie_secure_value(request: Request) -> bool:
    forwarded_proto = request.headers.get("x-forwarded-proto", "").strip().lower()
    request_scheme = str(getattr(request.url, "scheme", "")).strip().lower()
    return forwarded_proto == "https" or request_scheme == "https"


def split_env_list(name: str) -> list[str]:
    raw_value = os.getenv(name, "")
    return [item.strip() for item in raw_value.split(",") if item.strip()]


def unique_strings(values: list[str]) -> list[str]:
    seen: set[str] = set()
    unique_values: list[str] = []

    for value in values:
        normalized_value = str(value or "").strip()
        if not normalized_value:
            continue
        lowered_value = normalized_value.lower()
        if lowered_value in seen:
            continue
        seen.add(lowered_value)
        unique_values.append(normalized_value)

    return unique_values


def normalize_origin(value: str | None) -> str:
    raw_value = str(value or "").strip()
    if not raw_value:
        return ""

    parsed_value = urlparse(raw_value)
    if parsed_value.scheme and parsed_value.netloc:
        return f"{parsed_value.scheme}://{parsed_value.netloc}"

    return raw_value.rstrip("/")


def get_cors_settings() -> tuple[list[str], str | None]:
    configured_origins: list[str] = []
    public_base_url_origin = normalize_origin(os.getenv("PUBLIC_BASE_URL"))

    if public_base_url_origin:
        configured_origins.append(public_base_url_origin)

    configured_origins.extend(normalize_origin(value) for value in split_env_list("ALLOWED_ORIGINS"))

    allowed_origin_regex = os.getenv("ALLOWED_ORIGIN_REGEX", "").strip()

    return unique_strings(configured_origins), allowed_origin_regex or None
