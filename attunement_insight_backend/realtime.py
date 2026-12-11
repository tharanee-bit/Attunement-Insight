import hashlib
import os
import re
from typing import Any

from openai import APIConnectionError, APIStatusError

from attunement_insight_backend.normalization import coerce_string


REALTIME_MODEL = "gpt-realtime-2"
REALTIME_VOICE = "sage"
REALTIME_MALE_VOICES = ("cedar", "ash", "echo")
REALTIME_FEMALE_VOICES = ("marin", "coral", "shimmer")
REALTIME_NEUTRAL_VOICES = ("alloy", "verse", "sage", "ballad")
REALTIME_CLIENT_SECRET_TTL_SECONDS = 600
REALTIME_TRANSCRIPTION_MODEL = "gpt-4o-transcribe"
REALTIME_TURN_DETECTION_TYPE = "semantic_vad"
REALTIME_SEMANTIC_VAD_EAGERNESS = "low"
REALTIME_VAD_CREATE_RESPONSE = False
REALTIME_VAD_INTERRUPT_RESPONSE = False


REALTIME_DEFAULT_MAX_OUTPUT_TOKENS = 1024


def get_realtime_max_output_tokens() -> int | str:
    raw_value = os.getenv("REALTIME_MAX_OUTPUT_TOKENS", "").strip().lower()
    if not raw_value:
        return REALTIME_DEFAULT_MAX_OUTPUT_TOKENS
    if raw_value == "inf":
        return "inf"

    try:
        token_limit = int(raw_value)
    except ValueError:
        return REALTIME_DEFAULT_MAX_OUTPUT_TOKENS

    return token_limit if token_limit > 0 else REALTIME_DEFAULT_MAX_OUTPUT_TOKENS


REALTIME_MAX_OUTPUT_TOKENS = get_realtime_max_output_tokens()


def build_realtime_turn_detection_config() -> dict[str, Any]:
    return {
        "type": REALTIME_TURN_DETECTION_TYPE,
        "eagerness": REALTIME_SEMANTIC_VAD_EAGERNESS,
        "create_response": REALTIME_VAD_CREATE_RESPONSE,
        "interrupt_response": REALTIME_VAD_INTERRUPT_RESPONSE,
    }


def classify_realtime_voice_gender(gender: Any) -> str:
    normalized_gender = re.sub(r"[^a-z]+", " ", coerce_string(gender).lower()).strip()
    if not normalized_gender:
        return "neutral"

    tokens = set(normalized_gender.split())
    if normalized_gender.replace(" ", "") in {"nonbinary", "genderfluid", "agender"}:
        return "neutral"
    if tokens.intersection({"nonbinary", "non", "neutral", "agender"}):
        return "neutral"
    if tokens.intersection({"female", "woman", "women", "girl", "f"}):
        return "female"
    if tokens.intersection({"male", "man", "men", "boy", "m"}):
        return "male"
    return "neutral"


def select_realtime_voice(scenario_data: dict[str, Any]) -> str:
    coach_profile = scenario_data.get("coach_profile") if isinstance(scenario_data.get("coach_profile"), dict) else {}
    gender_bucket = classify_realtime_voice_gender(coach_profile.get("gender"))
    voice_pool_by_gender = {
        "male": REALTIME_MALE_VOICES,
        "female": REALTIME_FEMALE_VOICES,
        "neutral": REALTIME_NEUTRAL_VOICES,
    }
    voice_pool = voice_pool_by_gender.get(gender_bucket, REALTIME_NEUTRAL_VOICES)
    seed_parts = [
        coerce_string(scenario_data.get("scenario_id"), "unknown_scenario"),
        coerce_string(coach_profile.get("name"), "unknown_coach"),
        coerce_string(coach_profile.get("gender"), "unknown_gender"),
    ]
    voice_seed = hashlib.sha256(":".join(seed_parts).encode("utf-8")).hexdigest()
    return voice_pool[int(voice_seed, 16) % len(voice_pool)] if voice_pool else REALTIME_VOICE


def format_openai_realtime_error(exc: Exception) -> str:
    if isinstance(exc, APIConnectionError):
        return (
            "Could not reach the voice coaching service. Please try again in a moment "
            "or continue in text mode."
        )

    if isinstance(exc, APIStatusError):
        if exc.status_code == 429:
            return "Voice coaching is temporarily rate-limited. Please try again shortly or continue in text mode."
        if exc.status_code in {401, 403}:
            return "Voice coaching is temporarily unavailable due to a service configuration issue."
        return "Voice coaching request failed. Please try again or continue in text mode."

    return "Voice coaching is temporarily unavailable. Please try again or continue in text mode."
