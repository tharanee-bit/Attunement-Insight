import base64
from copy import deepcopy
from datetime import datetime
import hashlib
from io import BytesIO
import json
import logging
import os
import re
import secrets
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from fastapi import Cookie, Depends, FastAPI, HTTPException, Request, Response, status
from fastapi.middleware.cors import CORSMiddleware
from openai import APIConnectionError, APIStatusError, OpenAI

from attunement_insight_backend.auth_sessions import (
    AUTH_SESSION_COOKIE_NAME,
    AUTH_SESSION_STORE,
    PREVIEW_SESSION_TTL_SECONDS,
    build_auth_session_payload,
    clear_auth_cookie,
    clear_auth_session,
    create_auth_session,
    create_preview_session,
    get_authenticated_username,
    require_authenticated_user,
    resolve_preview_bundle,
    set_auth_cookie,
)
from attunement_insight_backend.config import (
    get_cors_settings,
    get_login_password,
    get_login_username,
    is_login_configured,
    get_env_flag,
    get_env_int,
    get_openai_config_state,
    is_placeholder_openai_api_key,
    unique_strings,
    validate_openai_configuration,
)
from attunement_insight_backend.client_config import build_client_config
from attunement_insight_backend.content_review import (
    LOW_QUALITY_EVIDENCE_DOMAINS,
    PROMOTIONAL_DOMAIN_KEYWORDS,
    PROMOTIONAL_EVIDENCE_SOURCE_TYPES,
    REPUTABLE_EVIDENCE_SOURCE_TYPES,
    SOURCE_TYPE_ALIASES,
    VALIDATION_ACCEPTED,
    VALIDATION_NEEDS_REVIEW,
    VALIDATION_REJECTED,
    build_content_review_review,
    build_default_content_review,
    build_evidence_ledger,
    canonicalize_evidence_url,
    classify_evidence_entry_validation,
    classify_source_material_summary,
    get_url_domain,
    infer_evidence_material_id,
    infer_evidence_review_state,
    infer_evidence_source_origin,
    infer_source_metadata,
    infer_source_name,
    is_promotional_domain,
    is_reputable_evidence_entry,
    is_valid_evidence_link,
    normalize_content_review_issue,
    normalize_content_review_issue_list,
    normalize_content_review_payload,
    normalize_evidence_ledger,
    normalize_evidence_source_type,
)
from attunement_insight_backend.openai_runtime import (
    build_openai_metadata,
    create_openai_response as create_traced_openai_response,
    log_openai_call as log_traced_openai_call,
    sanitize_openai_metadata_value,
)
from attunement_insight_backend.realtime import (
    REALTIME_CLIENT_SECRET_TTL_SECONDS,
    REALTIME_FEMALE_VOICES,
    REALTIME_MALE_VOICES,
    REALTIME_MAX_OUTPUT_TOKENS,
    REALTIME_MODEL,
    REALTIME_NEUTRAL_VOICES,
    REALTIME_TRANSCRIPTION_MODEL,
    REALTIME_VOICE,
    build_realtime_turn_detection_config,
    classify_realtime_voice_gender,
    format_openai_realtime_error,
    get_realtime_max_output_tokens,
    select_realtime_voice,
)
from attunement_insight_backend.reflection_guide import (
    build_heuristic_reflection_guide_scores,
    build_reflection_guide_transcript_signature,
    evaluate_reflection_guide_with_llm as evaluate_reflection_guide_with_llm_using_dependencies,
)
from attunement_insight_backend.reflection_momentum import (
    CBT_INFORMED_SKILLS_LOOP,
    DISMISSIVE_PATTERNS,
    EMPATHY_PATTERNS,
    JARGON_TERMS,
    OPENNESS_PATTERNS,
    ORGANIZATION_PATTERNS,
    PACING_PATTERNS,
    PATIENT_CLIMATE_DEFINITIONS,
    PATIENT_CONCERN_PATTERNS,
    PRACTICE_MOMENTUM_WINDOW_TURNS,
    SIMILARITY_STOPWORDS,
    THINKING_PATTERN_SIGNALS,
    analyze_reflection_momentum,
    build_cbt_informed_skills_instruction_block,
    build_history_with_latest_client_message,
    build_reflection_momentum_instruction_block,
    build_reflection_momentum_response_payload,
    build_reflection_summary,
    build_transcript_context,
    clamp_reflection_momentum_score,
    classify_reflection_momentum,
    count_jargon_terms,
    extract_similarity_tokens,
    find_previous_coach_message,
    format_reflection_momentum_label,
    is_repetitive_question,
    is_stacked_question,
    normalize_history,
    text_matches_any_pattern,
    update_reflection_momentum_for_session,
)
from attunement_insight_backend.normalization import (
    coerce_bool,
    coerce_int,
    coerce_object,
    coerce_string,
    coerce_string_list,
    format_iso_timestamp,
    normalize_keyword_text,
)
from attunement_insight_backend.schemas import (
    CONTENT_REVIEW_DEFAULT_ATTESTATION_STATEMENT,
    AdminScenarioApprovalRequest,
    AdminScenarioGenerationRequest,
    AdminEvidenceLinkSuggestion,
    AdminContentReviewExportRequest,
    AdminCoachAvatarGenerationRequest,
    AdminPreviewBundleRequest,
    ChatRequest,
    DemoLoginRequest,
    ReflectionGuideEvaluationRequest,
    ReflectionMomentum,
    RealtimeSessionRequest,
    SessionScenarioContextRequest,
    SourceMaterialSummary,
    TranscriptMessage,
)
from attunement_insight_backend.scenario_payloads import (
    LEGACY_REFLECTION_SECTION_IDS,
    LEGACY_REFLECTION_SECTION_TITLES,
    build_evaluation_summary,
    build_scenario_summary,
    get_section_point_total,
    normalize_coach_notes_keys,
    normalize_concept_details_keys,
    normalize_content_review_keys,
    normalize_reflection_context_keys,
    normalize_stored_evaluation_payload,
    normalize_stored_scenario_payload,
    rebalance_section_points,
    section_should_be_reflection_quality,
)
from attunement_insight_backend.storage import (
    get_configured_data_dir,
    read_json_file,
    write_json_file,
)
from attunement_insight_backend.supporting_materials import (
    SOURCE_BRIEF_CHAR_LIMIT,
    SOURCE_EXCERPT_CHAR_LIMIT,
    SUPPORTING_AUDIO_EXTENSIONS,
    SUPPORTING_DOCX_EXTENSIONS,
    SUPPORTING_IMAGE_EXTENSIONS,
    SUPPORTING_MATERIAL_MAX_FILE_SIZE_BYTES,
    SUPPORTING_MATERIAL_MAX_FILES,
    SUPPORTING_MATERIAL_MAX_TOTAL_BYTES,
    SUPPORTING_PDF_EXTENSIONS,
    SUPPORTING_SLIDES_EXTENSIONS,
    SUPPORTING_SPREADSHEET_EXTENSIONS,
    SUPPORTING_TEXT_EXTENSIONS,
    SUPPORTING_VIDEO_EXTENSIONS,
    UploadedSupportingMaterial,
    build_local_source_brief,
    build_source_material_id,
    decode_text_supporting_material,
    detect_supporting_material_kind,
    extract_text_from_docx,
    extract_text_from_pptx,
    extract_text_from_spreadsheet,
    get_supporting_file_extension,
    guess_supporting_content_type,
    normalize_supporting_text,
    truncate_text,
)

try:
    from dotenv import load_dotenv
except ImportError:
    def load_dotenv() -> bool:
        return False

load_dotenv()

ALLOWED_ORIGINS, ALLOWED_ORIGIN_REGEX = get_cors_settings()

app = FastAPI(title="A.ttunement I.nsight Backend", docs_url=None, redoc_url=None, openapi_url=None)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_origin_regex=ALLOWED_ORIGIN_REGEX,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)

client = OpenAI()
openai_audit_logger = logging.getLogger("attunement_insight.openai")
logger = logging.getLogger("attunement_insight")


@app.on_event("startup")
def validate_runtime_configuration() -> None:
    validate_openai_configuration()


BASE_DIR = Path(__file__).resolve().parent
BUNDLED_SCENARIOS_DIR = BASE_DIR / "scenarios"
BUNDLED_EVALUATIONS_DIR = BASE_DIR / "evaluations"
SCENARIOS_DIR = BUNDLED_SCENARIOS_DIR
EVALUATIONS_DIR = BUNDLED_EVALUATIONS_DIR
STORAGE_ID_PATTERN = re.compile(r"^[a-z0-9_-]+$")
SCENARIO_GENERATION_MODEL = "gpt-5.5"
SCENARIO_GENERATION_MAX_OUTPUT_TOKENS = 4000
FACULTY_REVIEW_FORMATTING_MODEL = "gpt-5.5"
FACULTY_REVIEW_MAX_OUTPUT_TOKENS = 4000
PATIENT_CHAT_MODEL = "gpt-5.5"
PATIENT_CHAT_MAX_OUTPUT_TOKENS = get_env_int("PATIENT_CHAT_MAX_OUTPUT_TOKENS", 600)
PATIENT_CHAT_RETRY_MAX_OUTPUT_TOKENS = get_env_int("PATIENT_CHAT_RETRY_MAX_OUTPUT_TOKENS", 1200)
REFLECTION_GUIDE_MAX_OUTPUT_TOKENS = get_env_int("REFLECTION_GUIDE_MAX_OUTPUT_TOKENS", 1800)
PATIENT_HEADSHOT_MODEL = "gpt-5.5"
PATIENT_HEADSHOT_IMAGE_MODEL = "gpt-image-1.5"
PATIENT_HEADSHOT_MAX_BYTES = 2 * 1024 * 1024
PATIENT_HEADSHOT_ALLOWED_MIME_TYPES = {"image/png", "image/jpeg", "image/webp"}
PREVIEW_SESSION_TTL_SECONDS = 30 * 60
CORROBORATION_MAX_OUTPUT_TOKENS = 2200
CONTENT_APPROVED_REVIEW_STATUS = "approved"

def create_openai_response(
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
    return create_traced_openai_response(
        client,
        openai_audit_logger,
        surface,
        model=model,
        username=username,
        scenario_id=scenario_id,
        evaluation_id=evaluation_id,
        session_id=session_id,
        route=route,
        extra_metadata=extra_metadata,
        **request_args,
    )


def log_openai_call(
    surface: str,
    metadata: dict[str, str],
    *,
    model: str,
    metadata_sent: bool,
    response_id: str | None = None,
    error_type: str | None = None,
) -> None:
    log_traced_openai_call(
        openai_audit_logger,
        surface,
        metadata,
        model=model,
        metadata_sent=metadata_sent,
        response_id=response_id,
        error_type=error_type,
    )


def log_realtime_control_event(
    event_name: str,
    *,
    username: str,
    session_id: str | None,
    scenario_id: str | None,
    connection_attempt_id: str | None = None,
    transport: str | None = None,
    history_count: int | None = None,
    voice: str | None = None,
    error_type: str | None = None,
) -> None:
    event: dict[str, Any] = {
        "event": event_name,
        "username": sanitize_openai_metadata_value(username),
        "session_id": sanitize_openai_metadata_value(session_id),
        "scenario_id": sanitize_openai_metadata_value(scenario_id),
    }
    optional_values = {
        "connection_attempt_id": connection_attempt_id,
        "transport": transport,
        "history_count": history_count,
        "voice": voice,
        "error_type": error_type,
    }
    for key, value in optional_values.items():
        if value is None:
            continue
        event[key] = value if isinstance(value, int) else sanitize_openai_metadata_value(value)

    openai_audit_logger.info("realtime_control_event %s", json.dumps(event, sort_keys=True))


FACULTY_REVIEW_SECTION_SPECS: list[tuple[str, str]] = [
    ("basic_scenario_information", "Basic Scenario Information"),
    ("coach_session_setup", "Coach / Session Setup"),
    ("concept_details", "Concept Details"),
    ("background_history", "Support and Reflection Context"),
    ("reflection_prompts", "Coach Notes"),
    ("dialogue_response_rules", "Dialogue Instructions / Response Rules"),
    ("replay_variations", "Replay Variations"),
    ("evaluation_information", "Evaluation Information"),
    ("content_review_review", "Content Review"),
    ("concept_summary", "Concept Summary"),
]
OBJECTIVE_ACTION_WORDS = {
    "address",
    "ask",
    "assess",
    "build",
    "clarify",
    "collect",
    "communicate",
    "counsel",
    "demonstrate",
    "describe",
    "determine",
    "discuss",
    "elicit",
    "evaluate",
    "explain",
    "gather",
    "identify",
    "interpret",
    "obtain",
    "perform",
    "prioritize",
    "recognize",
    "refine",
    "review",
    "screen",
    "use",
}
KEYWORD_FILTER_WORDS = SIMILARITY_STOPWORDS | OBJECTIVE_ACTION_WORDS | {
    "scenario",
    "scenarios",
    "reflective",
    "reflectively",
    "encounter",
    "goal",
    "goals",
    "client",
    "learning",
    "objective",
    "objectives",
    "coach",
    "clients",
    "performance",
    "evaluation",
    "evaluations",
    "section",
    "sections",
    "successful",
}
DISCOVERY_TYPE_CONFIG = {
    "distractor_concern": {
        "banner_message": "New concern uncovered",
        "summary_label": "Additional concern surfaced",
    },
    "hidden_red_flag": {
        "banner_message": "Safety-relevant detail uncovered",
        "summary_label": "Safety-relevant detail",
    },
    "hidden_context": {
        "banner_message": "Important context surfaced",
        "summary_label": "Important context",
    },
}

# Bounded in-memory session cache for single-instance deployments.
MAX_ACTIVE_SESSIONS = 1000
SESSION_STORE: dict[str, dict[str, Any]] = {}


def configure_storage_paths() -> None:
    global SCENARIOS_DIR, EVALUATIONS_DIR

    configured_data_dir = get_configured_data_dir()
    if configured_data_dir is None:
        SCENARIOS_DIR = BUNDLED_SCENARIOS_DIR
        EVALUATIONS_DIR = BUNDLED_EVALUATIONS_DIR
        return

    SCENARIOS_DIR = configured_data_dir / "scenarios"
    EVALUATIONS_DIR = configured_data_dir / "evaluations"


def ensure_storage_dirs() -> None:
    SCENARIOS_DIR.mkdir(parents=True, exist_ok=True)
    EVALUATIONS_DIR.mkdir(parents=True, exist_ok=True)


def seed_storage_dir_if_empty(target_dir: Path, source_dir: Path) -> None:
    if any(target_dir.glob("*.json")) or not source_dir.exists():
        return

    try:
        if target_dir.resolve() == source_dir.resolve():
            return
    except FileNotFoundError:
        pass

    for source_path in sorted(source_dir.glob("*.json")):
        write_json_file(target_dir / source_path.name, read_json_file(source_path))


def seed_missing_bundled_storage_files(target_dir: Path, source_dir: Path) -> None:
    if not source_dir.exists():
        return

    try:
        if target_dir.resolve() == source_dir.resolve():
            return
    except FileNotFoundError:
        pass

    for source_path in sorted(source_dir.glob("*.json")):
        target_path = target_dir / source_path.name
        if target_path.exists():
            continue
        write_json_file(target_path, read_json_file(source_path))


def is_valid_storage_id(value: str | None) -> bool:
    return bool(value and STORAGE_ID_PATTERN.fullmatch(value))


def require_valid_storage_id(value: str | None, field_name: str) -> str:
    normalized_value = (value or "").strip()
    if not is_valid_storage_id(normalized_value):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"{field_name} must use lowercase letters, numbers, underscores, or hyphens.",
        )
    return normalized_value


def slugify_storage_id(value: str | None, fallback: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "_", str(value or "").lower().strip())
    slug = re.sub(r"_+", "_", slug).strip("_")
    return slug or fallback


def summarize_pdf_supporting_material(
    file_name: str,
    file_bytes: bytes,
    *,
    username: str | None = None,
) -> tuple[str, str]:
    encoded_bytes = base64.b64encode(file_bytes).decode("ascii")
    response = create_openai_response(
        "supporting_pdf_summary",
        model=SCENARIO_GENERATION_MODEL,
        username=username,
        route="/admin/generate-scenario-bundle",
        input=[
            {
                "role": "user",
                "content": [
                    {
                        "type": "input_file",
                        "filename": file_name,
                        "file_data": encoded_bytes,
                    },
                    {
                        "type": "input_text",
                        "text": (
                            "Summarize this uploaded supporting material for a reflective scenario authoring workflow. "
                            "Focus on coaching-relevant facts, educational goals, constraints, and evidence signals. "
                            "Return plain text only."
                        ),
                    },
                ],
            }
        ],
        max_output_tokens=500,
    )
    brief = truncate_text(getattr(response, "output_text", ""), SOURCE_BRIEF_CHAR_LIMIT)
    return brief, truncate_text(brief, SOURCE_EXCERPT_CHAR_LIMIT)


def summarize_image_supporting_material(
    file_name: str,
    content_type: str,
    file_bytes: bytes,
    *,
    username: str | None = None,
) -> tuple[str, str]:
    data_url = f"data:{content_type};base64,{base64.b64encode(file_bytes).decode('ascii')}"
    response = create_openai_response(
        "supporting_image_summary",
        model=SCENARIO_GENERATION_MODEL,
        username=username,
        route="/admin/generate-scenario-bundle",
        input=[
            {
                "role": "user",
                "content": [
                    {
                        "type": "input_image",
                        "image_url": data_url,
                        "detail": "auto",
                    },
                    {
                        "type": "input_text",
                        "text": (
                            f"Summarize the coaching-relevant content in the uploaded image '{file_name}'. "
                            "Return plain text only and do not speculate beyond what is visible."
                        ),
                    },
                ],
            }
        ],
        max_output_tokens=400,
    )
    brief = truncate_text(getattr(response, "output_text", ""), SOURCE_BRIEF_CHAR_LIMIT)
    return brief, truncate_text(brief, SOURCE_EXCERPT_CHAR_LIMIT)


def transcribe_supporting_media(
    file_name: str,
    content_type: str,
    file_bytes: bytes,
    *,
    username: str | None = None,
) -> str:
    file_stream = BytesIO(file_bytes)
    file_stream.name = file_name
    metadata = build_openai_metadata(
        "supporting_media_transcription",
        username=username,
        route="/admin/generate-scenario-bundle",
    )
    transcription_model = "gpt-4o-transcribe"
    try:
        transcription = client.audio.transcriptions.create(
            model=transcription_model,
            file=file_stream,
        )
    except Exception as exc:
        log_openai_call(
            "supporting_media_transcription",
            metadata,
            model=transcription_model,
            metadata_sent=False,
            error_type=type(exc).__name__,
        )
        raise
    log_openai_call(
        "supporting_media_transcription",
        metadata,
        model=transcription_model,
        metadata_sent=False,
    )
    transcript_text = coerce_string(getattr(transcription, "text", ""))
    if not transcript_text:
        raise HTTPException(
            status_code=400,
            detail=f"Supporting file '{file_name}' did not produce transcribable speech.",
        )
    return transcript_text


def build_source_material_summary(
    uploaded_material: UploadedSupportingMaterial,
    *,
    username: str | None = None,
) -> SourceMaterialSummary:
    file_name = uploaded_material.file_name
    source_kind = uploaded_material.source_kind
    content_type = uploaded_material.content_type or guess_supporting_content_type(file_name)
    file_bytes = uploaded_material.file_bytes

    try:
        if source_kind == "text":
            extracted_text = decode_text_supporting_material(file_name, file_bytes)
            brief, excerpt = build_local_source_brief(extracted_text)
            processing_status = "Extracted locally"
        elif source_kind == "docx":
            brief, excerpt = build_local_source_brief(extract_text_from_docx(file_bytes))
            processing_status = "Summarized from DOCX"
        elif source_kind == "slides":
            brief, excerpt = build_local_source_brief(extract_text_from_pptx(file_bytes))
            processing_status = "Summarized from slides"
        elif source_kind == "spreadsheet":
            brief, excerpt = build_local_source_brief(extract_text_from_spreadsheet(file_bytes))
            processing_status = "Summarized from spreadsheet"
        elif source_kind == "pdf":
            brief, excerpt = summarize_pdf_supporting_material(file_name, file_bytes, username=username)
            processing_status = "Summarized from PDF"
        elif source_kind == "image":
            brief, excerpt = summarize_image_supporting_material(
                file_name,
                content_type,
                file_bytes,
                username=username,
            )
            processing_status = "Summarized from image"
        elif source_kind in {"audio", "video"}:
            transcript_text = transcribe_supporting_media(
                file_name,
                content_type,
                file_bytes,
                username=username,
            )
            brief, excerpt = build_local_source_brief(transcript_text)
            processing_status = "Transcribed and summarized"
        else:
            raise HTTPException(status_code=400, detail=f"Supporting file '{file_name}' is not supported.")
    except HTTPException:
        raise
    except Exception:
        logger.exception("Failed to process supporting file '%s'", file_name)
        raise HTTPException(
            status_code=400,
            detail=f"Could not process supporting file '{file_name}'.",
        )

    if not brief:
        raise HTTPException(
            status_code=400,
            detail=f"Supporting file '{file_name}' did not contain usable content.",
        )

    summary = SourceMaterialSummary(
        material_id=build_source_material_id(file_name, file_bytes),
        file_name=file_name,
        content_type=content_type,
        file_size=uploaded_material.file_size,
        source_kind=source_kind,
        processing_status=processing_status,
        brief=brief,
        excerpt=excerpt,
    )
    return classify_source_material_summary(summary)


async def collect_uploaded_supporting_materials(raw_files: list[Any]) -> list[UploadedSupportingMaterial]:
    uploaded_files = [file for file in raw_files if getattr(file, "filename", None)]
    if not uploaded_files:
        return []

    errors: list[str] = []
    if len(uploaded_files) > SUPPORTING_MATERIAL_MAX_FILES:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Supporting materials are limited to {SUPPORTING_MATERIAL_MAX_FILES} files per draft."
            ),
        )

    total_bytes = 0
    normalized_uploads: list[UploadedSupportingMaterial] = []

    for raw_file in uploaded_files:
        file_name = str(getattr(raw_file, "filename", "") or "").strip() or "uploaded_file"
        content_type = str(getattr(raw_file, "content_type", "") or "").strip() or guess_supporting_content_type(file_name)
        file_bytes = await raw_file.read()
        await raw_file.close()
        file_size = len(file_bytes)
        total_bytes += file_size
        source_kind, intake_status = detect_supporting_material_kind(file_name, content_type)

        if file_size <= 0:
            errors.append(f"'{file_name}' is empty.")
            continue
        if file_size > SUPPORTING_MATERIAL_MAX_FILE_SIZE_BYTES:
            errors.append(f"'{file_name}' exceeds the 20 MB per-file limit.")
            continue
        if source_kind == "unsupported":
            errors.append(f"'{file_name}' is not a supported file type.")
            continue

        normalized_uploads.append(
            UploadedSupportingMaterial(
                file_name=file_name,
                content_type=content_type,
                file_size=file_size,
                file_bytes=file_bytes,
                source_kind=source_kind,
                intake_status=intake_status,
            )
        )

    if total_bytes > SUPPORTING_MATERIAL_MAX_TOTAL_BYTES:
        errors.append("Supporting materials exceed the 50 MB total upload limit.")

    if errors:
        raise HTTPException(status_code=400, detail=" ".join(errors))

    return normalized_uploads


async def parse_admin_scenario_generation_request(http_request: Request) -> tuple[AdminScenarioGenerationRequest, list[UploadedSupportingMaterial]]:
    content_type = str(http_request.headers.get("content-type") or "").lower()

    if "multipart/form-data" in content_type:
        form = await http_request.form()
        raw_intake_json = coerce_string(form.get("intake_json"))
        if not raw_intake_json:
            raise HTTPException(status_code=400, detail="intake_json is required for multipart requests.")
        try:
            payload = json.loads(raw_intake_json)
        except json.JSONDecodeError:
            raise HTTPException(status_code=400, detail="intake_json is invalid JSON.")
        request_model = AdminScenarioGenerationRequest.model_validate(payload)
        supporting_uploads = await collect_uploaded_supporting_materials(form.getlist("supporting_files"))
        return request_model, supporting_uploads

    try:
        payload = await http_request.json()
    except json.JSONDecodeError:
        raise HTTPException(status_code=400, detail="Request body is invalid JSON.")

    return AdminScenarioGenerationRequest.model_validate(payload), []


def normalize_requested_scenario_variant_count(request: AdminScenarioGenerationRequest) -> int:
    if not bool(request.generate_scenario_variants):
        return 0

    try:
        requested_count = int(request.scenario_variant_count)
    except (TypeError, ValueError):
        requested_count = 0

    return requested_count if requested_count >= 1 else 2


def extract_keyword_tokens(value: Any, *, filter_generic: bool = True) -> list[str]:
    tokens = re.findall(r"[a-z0-9]+", normalize_keyword_text(value))

    if not filter_generic:
        return tokens

    return [
        token
        for token in tokens
        if len(token) > 2 and token not in KEYWORD_FILTER_WORDS
    ]


def build_keyword_candidates(text: Any) -> list[str]:
    normalized_text = normalize_keyword_text(text)
    if not normalized_text:
        return []

    candidates: list[str] = []
    full_text_tokens = re.findall(r"[a-z0-9]+", normalized_text)
    meaningful_tokens = extract_keyword_tokens(normalized_text)

    if 1 <= len(full_text_tokens) <= 5:
        candidates.append(normalized_text)

    if 2 <= len(meaningful_tokens) <= 5:
        candidates.append(" ".join(meaningful_tokens))

    for index in range(len(meaningful_tokens) - 1):
        candidates.append(" ".join(meaningful_tokens[index:index + 2]))

    candidates.extend(meaningful_tokens)
    return unique_strings(candidates)


def build_objective_scoring_keywords(
    objective: str,
    *,
    scenario_context: dict[str, Any] | None = None,
    request: AdminScenarioGenerationRequest | None = None,
    max_keywords: int = 8,
) -> list[str]:
    context = scenario_context or {}
    keyword_sources = [
        (objective, 4),
        (context.get("target_concept"), 4),
        (context.get("coaching_concept"), 3),
        (request.target_concept if request else "", 3),
        (request.specialty_context if request else "", 2),
    ]

    if request and len(coerce_string(request.scenario_description).split()) <= 18:
        keyword_sources.append((request.scenario_description, 2))

    keywords: list[str] = []
    for source, source_limit in keyword_sources:
        keywords.extend(build_keyword_candidates(source)[:source_limit])

    fallback_keywords = unique_strings(keywords)
    return fallback_keywords[:max_keywords] or ["concept reflection"]


def build_objective_fallback_item(
    objective: str,
    index: int,
    *,
    scenario_context: dict[str, Any] | None = None,
    request: AdminScenarioGenerationRequest | None = None,
    max_points: int = 3,
) -> dict[str, Any]:
    objective_text = coerce_string(objective, f"Learning objective {index}")
    base_slug = slugify_storage_id(objective_text, f"objective_{index}")

    return {
        "item_id": f"{base_slug}_performance",
        "title": f"Demonstrates: {objective_text}",
        "max_points": max_points,
        "minimum_matches": 1,
        "scoring_keywords": build_objective_scoring_keywords(
            objective_text,
            scenario_context=scenario_context,
            request=request,
        ),
    }


def build_objective_centered_evaluation(
    *,
    evaluation_id: str,
    evaluation_title: str,
    specialty: str,
    client_reflection_goals: list[str],
    scenario_context: dict[str, Any] | None = None,
    request: AdminScenarioGenerationRequest | None = None,
) -> dict[str, Any]:
    normalized_objectives = unique_strings(client_reflection_goals)
    concept_objective = (
        normalized_objectives[0]
        if normalized_objectives
        else coerce_string((scenario_context or {}).get("target_concept"))
    ) or "Explain the core coaching concept in their own words"
    reflection_objective = (
        "; ".join(normalized_objectives[1:])
        if len(normalized_objectives) > 1
        else "Connect the concept to a specific personal moment and choose one realistic next step"
    )
    concept_item = build_objective_fallback_item(
        concept_objective,
        1,
        scenario_context=scenario_context,
        request=request,
        max_points=4,
    )
    reflection_item = build_objective_fallback_item(
        reflection_objective,
        2,
        scenario_context=scenario_context,
        request=request,
        max_points=6,
    )
    sections: list[dict[str, Any]] = [
        {
            "section_id": "concept_understanding",
            "title": "Concept Understanding",
            "max_points": 4,
            "items": [concept_item],
        },
        {
            "section_id": "reflection_quality",
            "title": "Reflection Quality",
            "max_points": 6,
            "items": [reflection_item],
        },
    ]

    return {
        "evaluation_id": evaluation_id,
        "title": evaluation_title,
        "description": (
            "Life-coaching reflection evaluation that balances concept understanding with a larger "
            "reflection-quality component."
        ),
        "specialty": specialty,
        "max_points": 10,
        "sections": sections,
    }


def section_search_text(section: dict[str, Any]) -> str:
    parts = [section.get("section_id"), section.get("title")]

    for raw_item in section.get("items") or []:
        item = coerce_object(raw_item)
        parts.extend(
            [
                item.get("item_id"),
                item.get("title"),
                *coerce_string_list(item.get("scoring_keywords")),
            ]
        )

    return normalize_keyword_text(" ".join(str(part or "") for part in parts))


def section_represents_objective(
    section: dict[str, Any],
    objective: str,
    *,
    scenario_context: dict[str, Any] | None = None,
    request: AdminScenarioGenerationRequest | None = None,
) -> bool:
    normalized_objective = normalize_keyword_text(objective)
    if not normalized_objective:
        return False

    haystack = section_search_text(section)
    if not haystack:
        return False

    if normalized_objective in haystack:
        return True

    objective_tokens = set(extract_keyword_tokens(objective))
    section_tokens = set(extract_keyword_tokens(haystack, filter_generic=False))
    if not objective_tokens:
        return False

    overlap_count = len(objective_tokens & section_tokens)
    if len(objective_tokens) == 1:
        return overlap_count == 1

    required_overlap = len(objective_tokens) if len(objective_tokens) <= 2 else max(
        2,
        (len(objective_tokens) * 3 + 3) // 4,
    )
    return overlap_count >= required_overlap


def pick_objective_for_section(
    section: dict[str, Any],
    client_reflection_goals: list[str],
    *,
    scenario_context: dict[str, Any] | None = None,
    request: AdminScenarioGenerationRequest | None = None,
    fallback_index: int = 0,
) -> str:
    normalized_objectives = unique_strings(client_reflection_goals)
    for objective in normalized_objectives:
        if section_represents_objective(
            section,
            objective,
            scenario_context=scenario_context,
            request=request,
        ):
            return objective

    if not normalized_objectives:
        return ""

    return normalized_objectives[min(fallback_index, len(normalized_objectives) - 1)]


def build_scenario_generation_schema() -> dict[str, Any]:
    return {
        "type": "object",
        "additionalProperties": False,
        "properties": {
            "scenarioData": {
                "type": "object",
                "additionalProperties": False,
                "properties": {
                    "scenario_id": {"type": "string"},
                    "title": {"type": "string"},
                    "specialty": {"type": "string"},
                    "setting": {"type": "string"},
                    "difficulty": {"type": "string"},
                    "coach_profile": {
                        "type": "object",
                        "additionalProperties": False,
                        "properties": {
                            "name": {"type": "string"},
                            "age": {"type": ["string", "number", "integer"]},
                            "gender": {"type": "string"},
                            "occupation": {"type": "string"},
                        },
                        "required": ["name", "age", "gender", "occupation"],
                    },
                    "coaching_concept": {"type": "string"},
                    "opening_statement": {"type": "string"},
                    "dialogue_instructions": {"type": "array", "items": {"type": "string"}},
                    "concept_details": {
                        "type": "object",
                        "additionalProperties": False,
                        "properties": {
                            "concept_summary": {"type": "string"},
                            "practice_prompt": {"type": "string"},
                            "practice_steps": {"type": "array", "items": {"type": "string"}},
                            "common_barriers": {"type": "array", "items": {"type": "string"}},
                            "reflection_boundaries": {"type": "array", "items": {"type": "string"}},
                            "success_signals": {"type": "array", "items": {"type": "string"}},
                        },
                        "required": [
                            "concept_summary",
                            "practice_prompt",
                            "practice_steps",
                            "common_barriers",
                            "reflection_boundaries",
                            "success_signals",
                        ],
                    },
                    "prior_experience_notes": {"type": "array", "items": {"type": "string"}},
                    "current_practices": {"type": "array", "items": {"type": "string"}},
                    "avoidances": {"type": "array", "items": {"type": "string"}},
                    "support_context": {"type": "array", "items": {"type": "string"}},
                    "reflection_context": {
                        "type": "object",
                        "additionalProperties": False,
                        "properties": {
                            "life_context": {"type": "string"},
                            "current_pattern": {"type": "string"},
                            "likely_barriers": {"type": "array", "items": {"type": "string"}},
                            "relevant_supports": {"type": "array", "items": {"type": "string"}},
                            "preferred_practice_context": {"type": "string"},
                        },
                        "required": [
                            "life_context",
                            "current_pattern",
                            "likely_barriers",
                            "relevant_supports",
                            "preferred_practice_context",
                        ],
                    },
                    "coach_notes": {
                        "type": "object",
                        "additionalProperties": False,
                        "properties": {
                            "general": {"type": "string"},
                            "boundaries": {"type": "string"},
                            "encouragement_style": {"type": "string"},
                            "pacing_notes": {"type": "string"},
                            "escalation_boundary": {"type": "string"},
                        },
                        "required": [
                            "general",
                            "boundaries",
                            "encouragement_style",
                            "pacing_notes",
                            "escalation_boundary",
                        ],
                    },
                    "target_concept": {"type": "string"},
                    "client_reflection_goals": {"type": "array", "items": {"type": "string"}},
                    "evaluation_id": {"type": "string"},
                    "response_rules": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "additionalProperties": False,
                            "properties": {
                                "keywords": {"type": "array", "items": {"type": "string"}},
                                "response": {"type": "string"},
                            },
                            "required": ["keywords", "response"],
                        },
                    },
                    "fallback_response": {"type": "string"},
                    "replay_variation": {
                        "type": "object",
                        "additionalProperties": False,
                        "properties": {
                            "enabled": {"type": "boolean"},
                            "selection_mode": {"type": "string"},
                            "variants": {
                                "type": "array",
                                "items": {
                                    "type": "object",
                                    "additionalProperties": False,
                                    "properties": {
                                        "variation_id": {"type": "string"},
                                        "label": {"type": "string"},
                                        "weight": {"type": ["number", "integer"]},
                                        "prebrief_note": {"type": "string"},
                                        "tone": {
                                            "type": "object",
                                            "additionalProperties": False,
                                            "properties": {
                                                "affect": {"type": "string"},
                                                "communication_style": {"type": "string"},
                                            },
                                            "required": ["affect", "communication_style"],
                                        },
                                        "opening_statement_override": {"type": "string"},
                                        "context_overrides": {
                                            "type": "object",
                                            "additionalProperties": False,
                                            "properties": {
                                                "concept_details": {
                                                    "type": "object",
                                                    "additionalProperties": False,
                                                    "properties": {
                                                        "concept_summary": {"type": "string"},
                                                        "practice_prompt": {"type": "string"},
                                                        "practice_steps": {"type": "array", "items": {"type": "string"}},
                                                        "common_barriers": {"type": "array", "items": {"type": "string"}},
                                                        "reflection_boundaries": {"type": "array", "items": {"type": "string"}},
                                                        "success_signals": {"type": "array", "items": {"type": "string"}},
                                                    },
                                                    "required": [
                                                        "concept_summary",
                                                        "practice_prompt",
                                                        "practice_steps",
                                                        "common_barriers",
                                                        "reflection_boundaries",
                                                        "success_signals",
                                                    ],
                                                },
                                                "reflection_context": {
                                                    "type": "object",
                                                    "additionalProperties": False,
                                                    "properties": {
                                                        "life_context": {"type": "string"},
                                                        "current_pattern": {"type": "string"},
                                                        "likely_barriers": {"type": "array", "items": {"type": "string"}},
                                                        "relevant_supports": {"type": "array", "items": {"type": "string"}},
                                                        "preferred_practice_context": {"type": "string"},
                                                    },
                                                    "required": [
                                                        "life_context",
                                                        "current_pattern",
                                                        "likely_barriers",
                                                        "relevant_supports",
                                                        "preferred_practice_context",
                                                    ],
                                                }
                                            },
                                            "required": ["concept_details", "reflection_context"],
                                        },
                                        "distractor_concern": {
                                            "type": "object",
                                            "additionalProperties": False,
                                            "properties": {
                                                "summary": {"type": "string"},
                                                "disclosure_guidance": {"type": "string"},
                                            },
                                            "required": ["summary", "disclosure_guidance"],
                                        },
                                        "hidden_red_flag": {
                                            "type": "object",
                                            "additionalProperties": False,
                                            "properties": {
                                                "summary": {"type": "string"},
                                                "disclosure_guidance": {"type": "string"},
                                            },
                                            "required": ["summary", "disclosure_guidance"],
                                        },
                                        "hidden_context": {
                                            "type": "object",
                                            "additionalProperties": False,
                                            "properties": {
                                                "summary": {"type": "string"},
                                                "disclosure_guidance": {"type": "string"},
                                            },
                                            "required": ["summary", "disclosure_guidance"],
                                        },
                                        "response_rule_overrides": {
                                            "type": "array",
                                            "items": {
                                                "type": "object",
                                                "additionalProperties": False,
                                                "properties": {
                                                    "keywords": {"type": "array", "items": {"type": "string"}},
                                                    "response": {"type": "string"},
                                                },
                                                "required": ["keywords", "response"],
                                            },
                                        },
                                        "core_learning_override": {
                                            "type": "object",
                                            "additionalProperties": False,
                                            "properties": {
                                                "target_concept": {"type": "string"},
                                                "client_reflection_goals": {"type": "array", "items": {"type": "string"}},
                                            },
                                            "required": ["target_concept", "client_reflection_goals"],
                                        },
                                    },
                                    "required": [
                                        "variation_id",
                                        "label",
                                        "weight",
                                        "prebrief_note",
                                        "tone",
                                        "opening_statement_override",
                                        "context_overrides",
                                        "distractor_concern",
                                        "hidden_red_flag",
                                        "hidden_context",
                                        "response_rule_overrides",
                                        "core_learning_override",
                                    ],
                                },
                            },
                        },
                        "required": ["enabled", "selection_mode", "variants"],
                    },
                },
                "required": [
                    "scenario_id",
                    "title",
                    "specialty",
                    "setting",
                    "difficulty",
                    "coach_profile",
                    "coaching_concept",
                    "opening_statement",
                    "dialogue_instructions",
                    "concept_details",
                    "prior_experience_notes",
                    "current_practices",
                    "avoidances",
                    "support_context",
                    "reflection_context",
                    "coach_notes",
                    "target_concept",
                    "client_reflection_goals",
                    "evaluation_id",
                    "response_rules",
                    "fallback_response",
                    "replay_variation",
                ],
            },
            "evaluationData": {
                "type": "object",
                "additionalProperties": False,
                "properties": {
                    "evaluation_id": {"type": "string"},
                    "title": {"type": "string"},
                    "description": {"type": "string"},
                    "specialty": {"type": "string"},
                    "max_points": {"type": ["number", "integer"]},
                    "sections": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "additionalProperties": False,
                            "properties": {
                                "section_id": {"type": "string"},
                                "title": {"type": "string"},
                                "max_points": {"type": ["number", "integer"]},
                                "items": {
                                    "type": "array",
                                    "items": {
                                        "type": "object",
                                        "additionalProperties": False,
                                        "properties": {
                                            "item_id": {"type": "string"},
                                            "title": {"type": "string"},
                                            "max_points": {"type": ["number", "integer"]},
                                            "minimum_matches": {"type": ["number", "integer"]},
                                            "scoring_keywords": {
                                                "type": "array",
                                                "items": {"type": "string"},
                                            },
                                        },
                                        "required": [
                                            "item_id",
                                            "title",
                                            "max_points",
                                            "minimum_matches",
                                            "scoring_keywords",
                                        ],
                                    },
                                },
                            },
                            "required": ["section_id", "title", "max_points", "items"],
                        },
                    },
                },
                "required": ["evaluation_id", "title", "description", "specialty", "max_points", "sections"],
            },
        },
        "required": ["scenarioData", "evaluationData"],
    }


def bootstrap_storage_data() -> None:
    configure_storage_paths()
    ensure_storage_dirs()
    seed_storage_dir_if_empty(SCENARIOS_DIR, BUNDLED_SCENARIOS_DIR)
    seed_storage_dir_if_empty(EVALUATIONS_DIR, BUNDLED_EVALUATIONS_DIR)
    seed_missing_bundled_storage_files(SCENARIOS_DIR, BUNDLED_SCENARIOS_DIR)
    seed_missing_bundled_storage_files(EVALUATIONS_DIR, BUNDLED_EVALUATIONS_DIR)


def get_scenario_path(scenario_id: str) -> Path:
    return SCENARIOS_DIR / f"{scenario_id}.json"


def get_evaluation_path(evaluation_id: str) -> Path:
    return EVALUATIONS_DIR / f"{evaluation_id}.json"


def list_scenario_files() -> list[Path]:
    ensure_storage_dirs()
    return sorted(SCENARIOS_DIR.glob("*.json"))


def list_evaluation_files() -> list[Path]:
    ensure_storage_dirs()
    return sorted(EVALUATIONS_DIR.glob("*.json"))


def read_scenario_file(path: Path) -> dict[str, Any]:
    raw_payload = read_json_file(path)
    normalized_payload = normalize_stored_scenario_payload(raw_payload)
    if normalized_payload != raw_payload:
        write_json_file(path, normalized_payload)
    return normalized_payload


def read_evaluation_file(path: Path) -> dict[str, Any]:
    raw_payload = read_json_file(path)
    normalized_payload = normalize_stored_evaluation_payload(raw_payload)
    if normalized_payload != raw_payload:
        write_json_file(path, normalized_payload)
    return normalized_payload


def get_default_scenario_id() -> str:
    scenario_files = list_scenario_files()
    if scenario_files:
        return scenario_files[0].stem

    raise HTTPException(status_code=500, detail="No scenario files are available.")


def load_scenario_by_id(scenario_id: str) -> dict[str, Any]:
    normalized_scenario_id = require_valid_storage_id(scenario_id, "scenario_id")
    scenario_path = get_scenario_path(normalized_scenario_id)
    if not scenario_path.exists():
        raise HTTPException(status_code=404, detail=f"Scenario '{normalized_scenario_id}' was not found.")
    return read_scenario_file(scenario_path)


def load_evaluation_by_id(evaluation_id: str) -> dict[str, Any]:
    normalized_evaluation_id = require_valid_storage_id(evaluation_id, "evaluation_id")
    evaluation_path = get_evaluation_path(normalized_evaluation_id)
    if not evaluation_path.exists():
        raise HTTPException(status_code=404, detail=f"Evaluation '{normalized_evaluation_id}' was not found.")
    evaluation_data = read_evaluation_file(evaluation_path)
    if not coerce_string(evaluation_data.get("evaluation_id")):
        evaluation_data["evaluation_id"] = normalized_evaluation_id
    return evaluation_data


def resolve_scenario(scenario_id: str | None = None) -> dict[str, Any]:
    resolved_scenario_id = require_valid_storage_id(scenario_id, "scenario_id") if scenario_id else get_default_scenario_id()
    return load_scenario_by_id(resolved_scenario_id)


def list_scenario_summaries() -> list[dict[str, Any]]:
    return [build_scenario_summary(read_scenario_file(path)) for path in list_scenario_files()]


def list_evaluation_summaries() -> list[dict[str, Any]]:
    return [build_evaluation_summary(read_evaluation_file(path)) for path in list_evaluation_files()]



def is_scenario_approved_for_clients(scenario_data: dict[str, Any]) -> bool:
    content_review = normalize_content_review_payload(
        scenario_data.get("content_review") or scenario_data.get("content_review")
    )
    return content_review.get("review_status") == CONTENT_APPROVED_REVIEW_STATUS


def require_scenario_approved_for_clients(scenario_data: dict[str, Any]) -> dict[str, Any]:
    if not is_scenario_approved_for_clients(scenario_data):
        raise HTTPException(
            status_code=403,
            detail="This scenario is not approved for client-facing coaching use yet.",
        )
    return scenario_data


def list_approved_scenario_summaries() -> list[dict[str, Any]]:
    approved_summaries: list[dict[str, Any]] = []
    for path in list_scenario_files():
        scenario_data = read_scenario_file(path)
        if is_scenario_approved_for_clients(scenario_data):
            approved_summaries.append(build_scenario_summary(scenario_data))
    return approved_summaries


def get_default_approved_scenario_id() -> str:
    for path in list_scenario_files():
        scenario_data = read_scenario_file(path)
        if is_scenario_approved_for_clients(scenario_data):
            return require_valid_storage_id(scenario_data.get("scenario_id"), "scenario_id")
    raise HTTPException(status_code=404, detail="No approved coaching scenarios are available.")


def resolve_scenario_for_learner(
    username: str,
    *,
    scenario_id: str | None = None,
    preview_token: str | None = None,
) -> dict[str, Any]:
    if preview_token:
        preview_scenario, _ = resolve_preview_bundle(preview_token, username)
        return preview_scenario

    resolved_scenario_id = require_valid_storage_id(scenario_id, "scenario_id") if scenario_id else get_default_approved_scenario_id()
    scenario_data = load_scenario_by_id(resolved_scenario_id)
    return require_scenario_approved_for_clients(scenario_data)


def build_scenario_generation_prompt(request: AdminScenarioGenerationRequest) -> str:
    requested_scenario_variant_count = normalize_requested_scenario_variant_count(request)
    intake_lines = [
        f"Describe the coaching scenario to create: {request.scenario_description}",
        f"Client learning objectives: {json.dumps(request.client_reflection_goals)}",
        f"Coaching theme / audience: {request.specialty_context}",
        f"Target concept: {request.target_concept}",
        f"Related concepts or contrast points: {request.alternate_framings}",
        f"Reflection prompts or practices: {request.reflection_prompts}",
        f"Source notes or concept references: {request.supporting_details}",
        f"Who is being coached: {request.client_role}",
        f"Client context: {request.client_context}",
        f"Primary goal of the coaching session: {request.primary_session_goal}",
        f"Primary client reflection concern: {request.client_reflection_concern}",
        f"Coaching boundaries / what the coach should not claim: {request.knowledge_boundaries}",
        f"Additional concept details: {request.additional_knowledge_details}",
        f"Voice or pacing notes: {request.voice_cues}",
        f"Client emotional states: {request.emotional_states}",
        f"Additional reflection details: {request.additional_emotional_details}",
        f"Generate scenario variants: {'yes' if request.generate_scenario_variants else 'no'}",
        f"Number of requested scenario variants: {requested_scenario_variant_count}",
        f"Whether the coach proactively asks questions: {request.proactively_asks_questions}",
        f"Questions the coach should ask: {request.questions_for_coach}",
        f"Ideal client reflection signals: {request.ideal_answers}",
    ]
    supporting_material_lines = [
        "Supporting material rules:",
        "- Supporting materials are supplemental evidence for the draft.",
        "- Administrator-entered intake requirements take precedence over uploaded supporting materials unless reflective safety requires otherwise.",
        "- Use the supporting materials to refine realism, educational framing, and evidence-supported details when they are relevant.",
    ]

    if request.source_materials:
        supporting_material_lines.extend(
            [
                "",
                "UPLOADED SUPPORTING MATERIALS:",
            ]
        )
        for index, material in enumerate(request.source_materials, start=1):
            supporting_material_lines.extend(
                [
                    (
                        f"{index}. {material.file_name} "
                        f"| kind={material.source_kind} "
                        f"| processing_status={material.processing_status}"
                    ),
                    f"   Brief: {material.brief}",
                    f"   Excerpt: {material.excerpt}",
                ]
            )
    else:
        supporting_material_lines.append("- No supporting materials were uploaded for this draft.")

    replay_variation_rules = [
        "Replay variation requirements:",
        "- If Generate scenario variants is no, set replay_variation.enabled to false and return an empty variants array.",
    ]

    if requested_scenario_variant_count:
        replay_variation_rules.extend(
            [
                f"- Generate replay_variation.enabled = true with exactly {requested_scenario_variant_count} variants.",
                "- replay_variation.selection_mode must stay deterministic_by_session.",
                "- Keep the same core concept, chief reflective problem, and learning goals across every variant.",
                "- Variants may differ only in bounded, coaching-relevant ways such as emotional tone, practical barriers, distracting concerns, hidden red flags, hidden context, opening statement phrasing, and small detail overrides.",
                "- Do not make the variants feel like different diseases or entirely different scenarios.",
                "- Do not leave replay_variation.variants empty when variant generation was requested.",
            ]
        )

    return "\n".join(
        [
            "Create one coherent, teaching-appropriate life-coaching reflective journal scenario bundle.",
            "The output will be edited by an admin after generation, so keep it detailed but not bloated.",
            "The human user is the client. The AI is the life coach leading the session.",
            "The coach should open with a reflective prompt, teach briefly when useful, and ask one focused question at a time.",
            "This is coaching and reflective practice, not therapy, impression, wellbeing advice, or crisis counseling.",
            "Make the scenario skills-based: help the client notice the situation, name the thought or story, notice a feeling or body signal, check evidence, find a balanced perspective, and choose one tiny next action or experiment when relevant.",
            "Do not name CBT, cognitive distortions, diagnoses, or clinical labels in learner-facing copy unless the admin explicitly asks for that framing.",
            "Treat the client learning objectives as the main evaluation blueprint.",
            "Build the evaluation primarily from the learning objectives, then refine it using the scenario details.",
            "Learning objectives are the primary driver of evaluation structure, weighting, and item design.",
            "Every major learning objective should be represented in the evaluation.",
            "Every evaluation section and item should map back to one or more learning objectives whenever appropriate.",
            "Do not generate evaluation items that drift away from the stated learning objectives unless required for coaching safety.",
            "When choosing sections, titles, scoring items, and keywords, prioritize the learning objectives over generic evaluation patterns.",
            "Derive scoring keywords from the learning objectives plus scenario-specific details, not from generic boilerplate.",
            "Evaluation weighting and section design should reflect the relative importance of the learning objectives.",
            "Make it obvious what successful performance looks like for each learning objective.",
            "Use warm, client-friendly language for the opening prompt and coach responses.",
            "Keep all wellbeing claims modest, balanced, and non-therapeutic.",
            "If the supporting context is uncertain or incomplete, keep the coaching language exploratory rather than overstating confidence.",
            "Do not write brand-forward promotional phrasing or unsupported outcome claims.",
            "Surface source limits, uncertainty, and need for admin review instead of smoothing them over.",
            "Use coaching-native schema fields such as concept_summary, practice_steps, common_barriers, reflection_boundaries, success_signals, life_context, and pacing_notes.",
            "Do not generate clinical fields such as legacy_notes, vitals, clinical label, clinical complaint, clinical exam, or organ-system notes.",
            "Do not include markdown or commentary outside the requested JSON.",
            "Prefer realistic, internally consistent detail.",
            *supporting_material_lines,
            *replay_variation_rules,
            "",
            "ADMIN INTAKE:",
            *intake_lines,
        ]
    )


def parse_generation_response_text(response_text: str) -> dict[str, Any]:
    cleaned_text = response_text.strip()
    if cleaned_text.startswith("```"):
        cleaned_text = re.sub(r"^```(?:json)?\s*", "", cleaned_text)
        cleaned_text = re.sub(r"\s*```$", "", cleaned_text)
    return json.loads(cleaned_text)


def build_scenario_generation_defaults(request: AdminScenarioGenerationRequest) -> tuple[dict[str, Any], dict[str, Any]]:
    base_title = coerce_string(request.target_concept) or "Generated Coaching Scenario"
    scenario_id = slugify_storage_id(base_title, "generated_scenario")
    evaluation_id = f"evaluation_{scenario_id}"
    specialty = coerce_string(request.specialty_context)

    default_scenario = {
        "scenario_id": scenario_id,
        "title": base_title,
        "specialty": specialty,
        "setting": "Reflective journal session",
        "difficulty": "Intermediate",
        "coach_profile": {
            "name": "Reflection Coach",
            "age": "",
            "gender": "",
            "occupation": "",
        },
        "coaching_concept": coerce_string(request.target_concept) or "Reflective coaching concept",
        "opening_statement": "Let's begin with one real moment from your life. What would you like to understand more clearly?",
        "dialogue_instructions": [
            "You are the life coach guiding the client's reflective journaling session.",
            "Ask one focused question at a time.",
            "Use warm, client-friendly language.",
            "Reflect before redirecting, and treat thoughts as hypotheses rather than facts.",
            "When relevant, help the client check evidence, find a balanced perspective, and choose one tiny next action or experiment.",
            "Stay consistent with the approved scenario details.",
            "Do not provide therapy, impression, wellbeing advice, or crisis counseling.",
        ],
        "concept_details": {
            "concept_summary": request.scenario_description,
            "practice_prompt": coerce_string(request.reflection_prompts),
            "practice_steps": coerce_string_list(request.ideal_answers),
            "common_barriers": [],
            "reflection_boundaries": coerce_string_list(request.knowledge_boundaries),
            "success_signals": request.client_reflection_goals,
        },
        "prior_experience_notes": [],
        "current_practices": [],
        "avoidances": [],
        "support_context": [],
        "reflection_context": {
            "life_context": coerce_string(request.client_context),
            "current_pattern": coerce_string(request.client_reflection_concern),
            "likely_barriers": coerce_string_list(request.additional_emotional_details),
            "relevant_supports": [],
            "preferred_practice_context": coerce_string(request.client_role),
        },
        "coach_notes": {
            "general": coerce_string(request.supporting_details),
            "boundaries": coerce_string(request.knowledge_boundaries),
            "encouragement_style": coerce_string(request.emotional_states),
            "pacing_notes": coerce_string(request.proactively_asks_questions),
            "escalation_boundary": "Pause coaching and direct the client to immediate local emergency or crisis support for imminent danger, self-harm, harm to others, abuse, or crisis.",
        },
        "target_concept": coerce_string(request.target_concept),
        "client_reflection_goals": request.client_reflection_goals,
        "evaluation_id": evaluation_id,
        "response_rules": [],
        "fallback_response": "Let's bring this back to your own experience. What is one specific example you can reflect on?",
        "replay_variation": {
            "enabled": False,
            "selection_mode": "deterministic_by_session",
            "variants": [],
        },
    }

    default_evaluation = build_objective_centered_evaluation(
        evaluation_id=evaluation_id,
        evaluation_title=f"{base_title} Evaluation",
        specialty=specialty,
        client_reflection_goals=request.client_reflection_goals,
        scenario_context=default_scenario,
        request=request,
    )

    return default_scenario, default_evaluation


def build_generated_replay_variant_placeholder(
    index: int,
    *,
    scenario_data: dict[str, Any],
) -> dict[str, Any]:
    target_concept = coerce_string(scenario_data.get("target_concept"))
    client_reflection_goals = coerce_string_list(scenario_data.get("client_reflection_goals"))

    return {
        "variation_id": f"variation_{index}",
        "label": f"Variant {index}",
        "weight": 1,
        "prebrief_note": (
            "Alternate version of the same core scenario with bounded changes in presentation style or context."
        ),
        "tone": {
            "affect": "",
            "communication_style": "",
        },
        "opening_statement_override": "",
        "context_overrides": {
            "concept_details": {},
            "reflection_context": {},
        },
        "distractor_concern": {
            "summary": "",
            "disclosure_guidance": "",
        },
        "hidden_red_flag": {
            "summary": "",
            "disclosure_guidance": "",
        },
        "hidden_context": {
            "summary": "",
            "disclosure_guidance": "",
        },
        "response_rule_overrides": [],
        "core_learning_override": {
            "target_concept": target_concept,
            "client_reflection_goals": client_reflection_goals,
        },
    }


def normalize_generated_replay_variation(
    replay_variation: Any,
    request: AdminScenarioGenerationRequest,
    *,
    scenario_data: dict[str, Any],
) -> dict[str, Any]:
    requested_variant_count = normalize_requested_scenario_variant_count(request)
    if not requested_variant_count:
        return {
            "enabled": False,
            "selection_mode": "deterministic_by_session",
            "variants": [],
        }

    source = coerce_object(replay_variation)
    raw_variants = source.get("variants")
    normalized_variants: list[dict[str, Any]] = []

    if isinstance(raw_variants, list):
        for index in range(requested_variant_count):
            raw_variant = raw_variants[index] if index < len(raw_variants) and isinstance(raw_variants[index], dict) else {}
            placeholder = build_generated_replay_variant_placeholder(index + 1, scenario_data=scenario_data)
            candidate_variation_id = coerce_string(raw_variant.get("variation_id"))
            try:
                normalized_weight = int(raw_variant.get("weight", placeholder["weight"]))
            except (TypeError, ValueError):
                normalized_weight = placeholder["weight"]
            if normalized_weight <= 0:
                normalized_weight = placeholder["weight"]
            normalized_variants.append(
                {
                    **placeholder,
                    **raw_variant,
                    "variation_id": (
                        candidate_variation_id
                        if is_valid_storage_id(candidate_variation_id)
                        else placeholder["variation_id"]
                    ),
                    "weight": normalized_weight,
                    "label": coerce_string(raw_variant.get("label"), placeholder["label"]),
                    "prebrief_note": coerce_string(raw_variant.get("prebrief_note"), placeholder["prebrief_note"]),
                    "tone": {
                        **placeholder["tone"],
                        **coerce_object(raw_variant.get("tone")),
                    },
                    "opening_statement_override": coerce_string(
                        raw_variant.get("opening_statement_override"),
                        placeholder["opening_statement_override"],
                    ),
                    "context_overrides": {
                        "concept_details": coerce_object(
                            coerce_object(raw_variant.get("context_overrides")).get("concept_details")
                        ),
                        "reflection_context": coerce_object(
                            coerce_object(raw_variant.get("context_overrides")).get("reflection_context")
                        ),
                    },
                    "distractor_concern": {
                        **placeholder["distractor_concern"],
                        **coerce_object(raw_variant.get("distractor_concern")),
                    },
                    "hidden_red_flag": {
                        **placeholder["hidden_red_flag"],
                        **coerce_object(raw_variant.get("hidden_red_flag")),
                    },
                    "hidden_context": {
                        **placeholder["hidden_context"],
                        **coerce_object(raw_variant.get("hidden_context")),
                    },
                    "response_rule_overrides": [
                        rule for rule in raw_variant.get("response_rule_overrides", []) if isinstance(rule, dict)
                    ]
                    if isinstance(raw_variant.get("response_rule_overrides"), list)
                    else placeholder["response_rule_overrides"],
                    "core_learning_override": {
                        **placeholder["core_learning_override"],
                        **coerce_object(raw_variant.get("core_learning_override")),
                        "client_reflection_goals": (
                            coerce_string_list(
                                coerce_object(raw_variant.get("core_learning_override")).get("client_reflection_goals")
                            )
                            or placeholder["core_learning_override"]["client_reflection_goals"]
                        ),
                        "target_concept": coerce_string(
                            coerce_object(raw_variant.get("core_learning_override")).get("target_concept"),
                            placeholder["core_learning_override"]["target_concept"],
                        ),
                    },
                }
            )
    else:
        normalized_variants = [
            build_generated_replay_variant_placeholder(index + 1, scenario_data=scenario_data)
            for index in range(requested_variant_count)
        ]

    return {
        "enabled": True,
        "selection_mode": "deterministic_by_session",
        "variants": normalized_variants,
    }


def normalize_generated_scenario_bundle(generated_bundle: dict[str, Any], request: AdminScenarioGenerationRequest) -> dict[str, Any]:
    default_scenario, _ = build_scenario_generation_defaults(request)
    scenario_data = {**default_scenario, **coerce_object(generated_bundle.get("scenarioData"))}
    raw_evaluation_data = coerce_object(generated_bundle.get("evaluationData"))

    normalized_title = coerce_string(scenario_data.get("title")) or coerce_string(request.target_concept) or "Generated Reflective Scenario"
    requested_scenario_id = coerce_string(scenario_data.get("scenario_id"))
    normalized_scenario_id = (
        requested_scenario_id
        if is_valid_storage_id(requested_scenario_id)
        else slugify_storage_id(normalized_title or request.target_concept, "generated_scenario")
    )
    requested_evaluation_id = coerce_string(raw_evaluation_data.get("evaluation_id"))
    normalized_evaluation_id = (
        requested_evaluation_id
        if is_valid_storage_id(requested_evaluation_id)
        else slugify_storage_id(requested_evaluation_id or f"evaluation_{normalized_scenario_id}", f"evaluation_{normalized_scenario_id}")
    )

    coach_profile = {
        **default_scenario["coach_profile"],
        **coerce_object(scenario_data.get("coach_profile")),
    }
    coach_profile["name"] = coerce_string(coach_profile.get("name"), "Reflection Coach")

    scenario_data["scenario_id"] = normalized_scenario_id
    scenario_data["title"] = normalized_title
    scenario_data["specialty"] = coerce_string(scenario_data.get("specialty")) or coerce_string(request.specialty_context)
    scenario_data["setting"] = coerce_string(scenario_data.get("setting"), default_scenario["setting"])
    scenario_data["difficulty"] = coerce_string(scenario_data.get("difficulty"), default_scenario["difficulty"])
    scenario_data["coach_profile"] = coach_profile
    scenario_data["coaching_concept"] = coerce_string(scenario_data.get("coaching_concept"), default_scenario["coaching_concept"])
    scenario_data["opening_statement"] = coerce_string(scenario_data.get("opening_statement"), default_scenario["opening_statement"])
    scenario_data["dialogue_instructions"] = coerce_string_list(scenario_data.get("dialogue_instructions")) or default_scenario["dialogue_instructions"]
    scenario_data["concept_details"] = (
        normalize_concept_details_keys(scenario_data.get("concept_details")) or default_scenario["concept_details"]
    )
    scenario_data["prior_experience_notes"] = coerce_string_list(scenario_data.get("prior_experience_notes"))
    scenario_data["current_practices"] = coerce_string_list(scenario_data.get("current_practices"))
    scenario_data["avoidances"] = coerce_string_list(scenario_data.get("avoidances"))
    scenario_data["support_context"] = coerce_string_list(scenario_data.get("support_context"))
    scenario_data["reflection_context"] = (
        normalize_reflection_context_keys(scenario_data.get("reflection_context"))
        or default_scenario["reflection_context"]
    )
    scenario_data["coach_notes"] = normalize_coach_notes_keys(scenario_data.get("coach_notes")) or default_scenario["coach_notes"]
    scenario_data["target_concept"] = coerce_string(scenario_data.get("target_concept")) or coerce_string(request.target_concept)
    scenario_data["client_reflection_goals"] = unique_strings(
        coerce_string_list(scenario_data.get("client_reflection_goals"))
        + coerce_string_list(request.client_reflection_goals)
    )
    scenario_data["evaluation_id"] = normalized_evaluation_id
    scenario_data["response_rules"] = [
        normalize_response_rule(rule, "response_rules")
        for rule in (scenario_data.get("response_rules") or [])
        if isinstance(rule, dict)
    ]
    if not scenario_data["response_rules"]:
        scenario_data["response_rules"] = default_scenario["response_rules"]
    scenario_data["fallback_response"] = coerce_string(scenario_data.get("fallback_response"), default_scenario["fallback_response"])
    scenario_data["replay_variation"] = validate_replay_variation_payload(
        normalize_generated_replay_variation(scenario_data.get("replay_variation"), request, scenario_data=scenario_data)
    )

    default_evaluation = build_objective_centered_evaluation(
        evaluation_id=normalized_evaluation_id,
        evaluation_title=f"{normalized_title} Evaluation",
        specialty=coerce_string(scenario_data.get("specialty")),
        client_reflection_goals=scenario_data["client_reflection_goals"],
        scenario_context=scenario_data,
        request=request,
    )
    fallback_sections = deepcopy(default_evaluation["sections"])
    evaluation_data = {**default_evaluation, **raw_evaluation_data}

    evaluation_data["evaluation_id"] = normalized_evaluation_id
    evaluation_data["title"] = coerce_string(evaluation_data.get("title"), f"{normalized_title} Evaluation")
    evaluation_data["description"] = coerce_string(evaluation_data.get("description"), default_evaluation["description"])
    evaluation_data["specialty"] = coerce_string(evaluation_data.get("specialty")) or scenario_data["specialty"]
    evaluation_data["max_points"] = int(evaluation_data.get("max_points") or default_evaluation["max_points"])

    normalized_sections: list[dict[str, Any]] = []
    for section_index, raw_section in enumerate(evaluation_data.get("sections") or [], start=1):
        section = coerce_object(raw_section)
        section_title = coerce_string(section.get("title"), f"Section {section_index}")
        section_id = slugify_storage_id(section.get("section_id") or section_title, f"section_{section_index}")
        section_objective = pick_objective_for_section(
            section,
            scenario_data["client_reflection_goals"],
            scenario_context=scenario_data,
            request=request,
            fallback_index=section_index - 1,
        )
        items: list[dict[str, Any]] = []

        for item_index, raw_item in enumerate(section.get("items") or [], start=1):
            item = coerce_object(raw_item)
            item_title = coerce_string(item.get("title"), f"Item {item_index}")
            item_id = slugify_storage_id(item.get("item_id") or item_title, f"{section_id}_item_{item_index}")
            scoring_keywords = coerce_string_list(item.get("scoring_keywords")) or build_objective_scoring_keywords(
                section_objective,
                scenario_context=scenario_data,
                request=request,
            )
            items.append(
                {
                    "item_id": item_id,
                    "title": item_title,
                    "max_points": int(item.get("max_points") or 1),
                    "minimum_matches": int(item.get("minimum_matches") or 1),
                    "scoring_keywords": scoring_keywords,
                }
            )

        if not items:
            fallback_section_index = min(section_index - 1, len(fallback_sections) - 1)
            items = deepcopy(fallback_sections[fallback_section_index]["items"])

        normalized_sections.append(
            {
                "section_id": section_id,
                "title": section_title,
                "max_points": int(section.get("max_points") or max(sum(item["max_points"] for item in items), 1)),
                "items": items,
            }
        )

    if not normalized_sections:
        normalized_sections = deepcopy(fallback_sections)

    for objective_index, objective in enumerate(scenario_data["client_reflection_goals"], start=1):
        if any(
            section_represents_objective(
                section,
                objective,
                scenario_context=scenario_data,
                request=request,
            )
            for section in normalized_sections
        ):
            continue

        fallback_section_index = min(objective_index - 1, len(fallback_sections) - 1)
        normalized_sections.append(deepcopy(fallback_sections[fallback_section_index]))

    evaluation_data["sections"] = normalized_sections
    evaluation_data["max_points"] = max(
        int(evaluation_data.get("max_points") or 0),
        sum(section.get("max_points", 0) for section in normalized_sections),
        1,
    )
    scenario_data["content_review"] = build_content_review_review(
        scenario_data,
        evaluation_data,
        request.source_materials,
    )

    return {
        "scenarioData": scenario_data,
        "evaluationData": evaluation_data,
    }


def generate_scenario_bundle(
    request: AdminScenarioGenerationRequest,
    *,
    username: str | None = None,
) -> dict[str, Any]:
    response = create_openai_response(
        "admin_scenario_generation",
        model=SCENARIO_GENERATION_MODEL,
        username=username,
        route="/admin/generate-scenario-bundle",
        instructions=(
            "You generate life-coaching reflective journal scenario bundles for an admin authoring tool. "
            "Return only valid JSON matching the requested schema. "
            "The human user is the client and the AI voice is the life coach. "
            "Treat the client learning objectives as the primary concept-understanding blueprint for the evaluation. "
            "Build evaluation sections and items mainly from those objectives, map each major objective into the evaluation whenever appropriate, "
            "derive scoring keywords from the objectives plus scenario specifics, and make successful reflection obvious in the evaluation language. "
            "Use uploaded supporting materials as supplemental context, but keep explicit administrator requirements in control unless coaching safety requires refinement. "
            "Keep the content balanced, non-therapeutic, non-promotional, and explicit about limits when support is weak."
        ),
        input=[{"role": "user", "content": build_scenario_generation_prompt(request)}],
        text={
            "format": {
                "type": "json_schema",
                "name": "scenario_bundle",
                "strict": True,
                "schema": build_scenario_generation_schema(),
            }
        },
        max_output_tokens=SCENARIO_GENERATION_MAX_OUTPUT_TOKENS,
    )

    generated_text = coerce_string(getattr(response, "output_text", ""))
    if not generated_text:
        raise HTTPException(status_code=500, detail="OpenAI generation returned no draft content.")

    try:
        generated_bundle = parse_generation_response_text(generated_text)
    except json.JSONDecodeError:
        logger.exception("Could not parse generated draft JSON")
        raise HTTPException(status_code=500, detail="Could not parse generated draft response.")

    return normalize_generated_scenario_bundle(generated_bundle, request)


def build_corroboration_generation_schema() -> dict[str, Any]:
    return {
        "type": "object",
        "additionalProperties": False,
        "properties": {
            "evidence_links": {
                "type": "array",
                "maxItems": 6,
                "items": {
                    "type": "object",
                    "additionalProperties": False,
                    "properties": {
                        "source_name": {"type": "string"},
                        "url": {"type": "string"},
                        "publisher": {"type": "string"},
                        "published_at": {"type": "string"},
                        "source_type": {"type": "string"},
                        "evidence_tier": {"type": "string"},
                        "commercial_risk": {"type": "string"},
                        "is_primary_evidence": {"type": "boolean"},
                        "requires_corroboration": {"type": "boolean"},
                        "claim_scope": {"type": "string"},
                        "summary": {"type": "string"},
                        "review_notes": {"type": "string"},
                    },
                    "required": [
                        "source_name",
                        "url",
                        "publisher",
                        "published_at",
                        "source_type",
                        "evidence_tier",
                        "commercial_risk",
                        "is_primary_evidence",
                        "requires_corroboration",
                        "claim_scope",
                        "summary",
                        "review_notes",
                    ],
                },
            }
        },
        "required": ["evidence_links"],
    }


def build_scenario_source_notes_prompt(scenario_data: dict[str, Any], evaluation_data: dict[str, Any]) -> str:
    key_findings = unique_strings(
        coerce_string_list(scenario_data.get("prior_experience_notes"))
        + coerce_string_list(scenario_data.get("current_practices"))
        + coerce_string_list(scenario_data.get("support_context"))
        + coerce_string_list(scenario_data.get("client_reflection_goals"))
    )
    evaluation_titles = [
        coerce_string(section.get("title"))
        for section in evaluation_data.get("sections") or []
        if coerce_string(section.get("title"))
    ]
    return "\n".join(
        [
            "Find optional source-note links for this client-facing coaching scenario.",
            "Return only neutral, client-safe hyperlinks that could help an administrator review the concept, boundaries, or practice framing.",
            "Prefer canonical educational, research, nonprofit, book/publisher, or professional-organization URLs.",
            "Do not return press releases, company marketing pages, sponsored content, paywall-bypass pages, or social media links.",
            "Return fewer links instead of guessing. Do not invent URLs.",
            "",
            f"Scenario title: {coerce_string(scenario_data.get('title'))}",
            f"Target concept: {coerce_string(scenario_data.get('target_concept'))}",
            f"Reflection focus: {coerce_string(scenario_data.get('coaching_concept'))}",
            f"Opening statement: {coerce_string(scenario_data.get('opening_statement'))}",
            f"Client objectives: {json.dumps(coerce_string_list(scenario_data.get('client_reflection_goals')))}",
            f"Key findings/context: {json.dumps(key_findings[:12])}",
            f"Evaluation emphasis: {json.dumps(evaluation_titles[:6])}",
        ]
    )


def build_ai_evidence_suggestion_entry(raw_item: dict[str, Any]) -> dict[str, Any] | None:
    normalized_entry = normalize_evidence_ledger(
        [
            {
                **raw_item,
                "source_origin": "ai_search",
                "review_state": "suggested",
                "processing_status": "AI web corroboration suggestion",
            }
        ]
    )
    if not normalized_entry:
        return None

    entry = normalized_entry[0]
    entry["review_notes"] = coerce_string(
        entry.get("review_notes"),
        "AI-generated corroboration suggestion. Review and confirm before client release.",
    )
    entry["corroboration_status"] = "required" if entry.get("requires_corroboration") else "not_needed"
    return entry


def merge_scenario_source_ledger(existing_ledger: list[dict[str, Any]], ai_suggestions: list[dict[str, Any]]) -> list[dict[str, Any]]:
    preserved_entries = [
        entry
        for entry in normalize_evidence_ledger(existing_ledger)
        if not (entry.get("source_origin") == "ai_search" and entry.get("review_state") == "suggested")
    ]
    merged_entries: list[dict[str, Any]] = []
    seen_urls: set[str] = set()

    for entry in preserved_entries + normalize_evidence_ledger(ai_suggestions):
        canonical_url = canonicalize_evidence_url(entry.get("url"))
        if canonical_url:
            if canonical_url in seen_urls:
                continue
            seen_urls.add(canonical_url)
        merged_entries.append(entry)

    return merged_entries


def generate_scenario_source_note_suggestions(
    scenario_data: dict[str, Any],
    evaluation_data: dict[str, Any],
    *,
    username: str | None = None,
) -> list[dict[str, Any]]:
    scenario_id = coerce_string(scenario_data.get("scenario_id"))
    evaluation_id = coerce_string(evaluation_data.get("evaluation_id"))
    response = create_openai_response(
        "admin_evidence_links",
        model=SCENARIO_GENERATION_MODEL,
        username=username,
        scenario_id=scenario_id,
        evaluation_id=evaluation_id,
        route="/admin/scenarios/{scenario_id}/generate-source-notes",
        instructions=(
            "You produce optional source-note link suggestions for Content Review scenario review. "
            "Use web search to find neutral, client-safe references for reflective coaching concepts and boundaries. "
            "Return only valid JSON matching the schema. "
            "Do not fabricate links, sources, or publication details. "
            "Exclude press releases, sponsored content, investor pages, and commercial marketing pages."
        ),
        input=[{"role": "user", "content": build_scenario_source_notes_prompt(scenario_data, evaluation_data)}],
        tools=[
            {
                "type": "web_search",
                "search_context_size": "high",
                "user_location": {
                    "type": "approximate",
                    "country": "US",
                    "region": "United States",
                    "timezone": "America/New_York",
                },
            }
        ],
        include=["web_search_call.action.sources"],
        text={
            "format": {
                "type": "json_schema",
                "name": "scenario_source_notes",
                "strict": True,
                "schema": build_corroboration_generation_schema(),
            }
        },
        max_tool_calls=6,
        max_output_tokens=CORROBORATION_MAX_OUTPUT_TOKENS,
    )

    raw_output = coerce_string(getattr(response, "output_text", ""))
    if not raw_output:
        raise HTTPException(status_code=500, detail="OpenAI corroboration returned no evidence suggestions.")

    try:
        parsed_output = parse_generation_response_text(raw_output)
    except json.JSONDecodeError:
        logger.exception("Could not parse corroboration JSON")
        raise HTTPException(status_code=500, detail="Could not parse evidence suggestions response.")

    suggestions: list[dict[str, Any]] = []
    for raw_item in parsed_output.get("evidence_links") or []:
        if not isinstance(raw_item, dict):
            continue
        suggestion = build_ai_evidence_suggestion_entry(raw_item)
        if suggestion:
            suggestions.append(suggestion)

    return suggestions


def build_coach_avatar_prompt(scenario_data: dict[str, Any], intake_data: dict[str, Any] | None = None) -> str:
    coach_profile = coerce_object(scenario_data.get("coach_profile"))
    intake_data = coerce_object(intake_data)
    fields = [
        f"Scenario description: {coerce_string(intake_data.get('scenario_description'))}",
        f"Scenario title: {coerce_string(scenario_data.get('title'))}",
        f"Specialty: {coerce_string(scenario_data.get('specialty'))}",
        f"Setting: {coerce_string(scenario_data.get('setting'))}",
        f"Coach name: {coerce_string(coach_profile.get('name'))}",
        f"Age: {coerce_string(coach_profile.get('age'))}",
        f"Gender: {coerce_string(coach_profile.get('gender'))}",
        f"Occupation: {coerce_string(coach_profile.get('occupation'))}",
        f"Reflection focus: {coerce_string(scenario_data.get('coaching_concept'))}",
        f"Opening statement: {coerce_string(scenario_data.get('opening_statement'))}",
    ]
    return "\n".join(
        [
            "Generate a neutral, realistic square coach avatar for a simulated coaching reflection scenario.",
            "Use the scenario details only to infer broad age, presentation, and professional styling.",
            "Do not create a celebrity, public figure, real person likeness, text, logos, hospital branding, injuries, supporting imagery, current_practices, devices, or graphic reflective details.",
            "Use a simple studio-style coaching portrait: shoulders-up, direct but natural expression, plain background, natural lighting, realistic proportions.",
            "The output should be appropriate for client-facing coaching education and should not imply a real coach identity.",
            "",
            "Scenario details:",
            *fields,
        ]
    )


def extract_image_generation_result(response: Any) -> str:
    for output in getattr(response, "output", []) or []:
        output_type = getattr(output, "type", None)
        if output_type is None and isinstance(output, dict):
            output_type = output.get("type")
        if output_type != "image_generation_call":
            continue

        result = getattr(output, "result", None)
        if result is None and isinstance(output, dict):
            result = output.get("result")
        if result:
            return str(result)

    raise RuntimeError("OpenAI image generation returned no image.")


def build_coach_avatar_alt_text(scenario_data: dict[str, Any]) -> str:
    coach_profile = coerce_object(scenario_data.get("coach_profile"))
    name = coerce_string(coach_profile.get("name")) or "Simulated coach"
    age = coerce_string(coach_profile.get("age"))
    gender = coerce_string(coach_profile.get("gender"))
    descriptors = ", ".join(part for part in [age, gender] if part)
    return f"Generated avatar for {name}{f' ({descriptors})' if descriptors else ''}."


def generate_coach_avatar_payload(
    request: AdminCoachAvatarGenerationRequest,
    *,
    username: str | None = None,
) -> dict[str, Any]:
    scenario_data = coerce_object(request.scenarioData)
    coach_profile = coerce_object(scenario_data.get("coach_profile"))
    coach_name = coerce_string(coach_profile.get("name"))
    scenario_title = coerce_string(scenario_data.get("title"))
    coaching_concept = coerce_string(scenario_data.get("coaching_concept"))

    if not coach_name and not scenario_title and not coaching_concept:
        raise HTTPException(
            status_code=400,
            detail="Add at least a coach name, scenario title, or reflection focus before generating an avatar.",
        )

    prompt = build_coach_avatar_prompt(scenario_data, request.intakeData)
    response = create_openai_response(
        "admin_coach_avatar",
        model=PATIENT_HEADSHOT_MODEL,
        username=username,
        scenario_id=coerce_string(scenario_data.get("scenario_id")),
        evaluation_id=coerce_string(scenario_data.get("evaluation_id")),
        route="/admin/generate-coach-avatar",
        input=prompt,
        tools=[
            {
                "type": "image_generation",
                "model": PATIENT_HEADSHOT_IMAGE_MODEL,
                "action": "generate",
                "size": "1024x1024",
                "quality": "medium",
                "output_format": "webp",
                "output_compression": 75,
                "background": "opaque",
                "moderation": "auto",
            }
        ],
        tool_choice={"type": "image_generation"},
    )
    image_base64 = extract_image_generation_result(response)
    return {
        "source": "generated",
        "data_url": f"data:image/webp;base64,{image_base64}",
        "mime_type": "image/webp",
        "alt_text": build_coach_avatar_alt_text(scenario_data),
        "prompt_summary": "Neutral realistic coaching avatar based on the current scenario draft.",
        "updated_at": format_iso_timestamp(),
    }


def normalize_response_rule(rule: Any, field_name: str) -> dict[str, Any]:
    if not isinstance(rule, dict):
        raise HTTPException(status_code=400, detail=f"{field_name} entries must be objects.")

    keywords = rule.get("keywords") or []
    if isinstance(keywords, str):
        keywords = [keywords]
    if not isinstance(keywords, list):
        raise HTTPException(status_code=400, detail=f"{field_name}.keywords must be a list of strings.")

    return {
        "keywords": [str(keyword).strip() for keyword in keywords if str(keyword).strip()],
        "response": str(rule.get("response") or "").strip(),
    }


def validate_replay_variation_payload(replay_variation: Any) -> dict[str, Any]:
    if replay_variation is None:
        return {
            "enabled": False,
            "selection_mode": "deterministic_by_session",
            "variants": [],
        }

    if not isinstance(replay_variation, dict):
        raise HTTPException(status_code=400, detail="replay_variation must be an object when provided.")

    selection_mode = str(replay_variation.get("selection_mode") or "deterministic_by_session").strip()
    if selection_mode != "deterministic_by_session":
        raise HTTPException(
            status_code=400,
            detail="replay_variation.selection_mode must be 'deterministic_by_session'.",
        )

    raw_variants = replay_variation.get("variants") or []
    if not isinstance(raw_variants, list):
        raise HTTPException(status_code=400, detail="replay_variation.variants must be a list.")

    normalized_variants: list[dict[str, Any]] = []
    seen_variation_ids: set[str] = set()

    for index, raw_variant in enumerate(raw_variants):
        field_prefix = f"replay_variation.variants[{index}]"
        if not isinstance(raw_variant, dict):
            raise HTTPException(status_code=400, detail=f"{field_prefix} must be an object.")

        variation_id = require_valid_storage_id(raw_variant.get("variation_id"), f"{field_prefix}.variation_id")
        if variation_id in seen_variation_ids:
            raise HTTPException(
                status_code=400,
                detail=f"Duplicate replay variation id '{variation_id}' is not allowed.",
            )
        seen_variation_ids.add(variation_id)

        weight = raw_variant.get("weight", 1)
        try:
            normalized_weight = int(weight)
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail=f"{field_prefix}.weight must be a positive integer.")

        if normalized_weight <= 0:
            raise HTTPException(status_code=400, detail=f"{field_prefix}.weight must be a positive integer.")

        tone = raw_variant.get("tone") or {}
        context_overrides = raw_variant.get("context_overrides") or {}
        distractor_concern = raw_variant.get("distractor_concern") or {}
        hidden_red_flag = raw_variant.get("hidden_red_flag") or {}
        hidden_context = raw_variant.get("hidden_context") or {}
        core_learning_override = raw_variant.get("core_learning_override") or {}

        for object_field_name, object_value in (
            ("tone", tone),
            ("context_overrides", context_overrides),
            ("distractor_concern", distractor_concern),
            ("hidden_red_flag", hidden_red_flag),
            ("hidden_context", hidden_context),
            ("core_learning_override", core_learning_override),
        ):
            if not isinstance(object_value, dict):
                raise HTTPException(
                    status_code=400,
                    detail=f"{field_prefix}.{object_field_name} must be an object.",
                )

        response_rule_overrides = raw_variant.get("response_rule_overrides") or []
        if not isinstance(response_rule_overrides, list):
            raise HTTPException(
                status_code=400,
                detail=f"{field_prefix}.response_rule_overrides must be a list.",
            )

        client_reflection_goals_override = core_learning_override.get("client_reflection_goals") or []
        if isinstance(client_reflection_goals_override, str):
            client_reflection_goals_override = [client_reflection_goals_override]
        if not isinstance(client_reflection_goals_override, list):
            raise HTTPException(
                status_code=400,
                detail=f"{field_prefix}.core_learning_override.client_reflection_goals must be a list of strings.",
            )

        normalized_variants.append(
            {
                "variation_id": variation_id,
                "label": str(raw_variant.get("label") or "").strip(),
                "weight": normalized_weight,
                "prebrief_note": str(raw_variant.get("prebrief_note") or "").strip(),
                "tone": {
                    "affect": str(tone.get("affect") or "").strip(),
                    "communication_style": str(tone.get("communication_style") or "").strip(),
                },
                "opening_statement_override": str(raw_variant.get("opening_statement_override") or "").strip(),
                "context_overrides": {
                    **context_overrides,
                    "concept_details": normalize_concept_details_keys(
                        coerce_object(context_overrides).get("concept_details")
                    ),
                    "reflection_context": normalize_reflection_context_keys(
                        coerce_object(context_overrides).get("reflection_context")
                    ),
                },
                "distractor_concern": {
                    "summary": str(distractor_concern.get("summary") or "").strip(),
                    "disclosure_guidance": str(distractor_concern.get("disclosure_guidance") or "").strip(),
                },
                "hidden_red_flag": {
                    "summary": str(hidden_red_flag.get("summary") or "").strip(),
                    "disclosure_guidance": str(hidden_red_flag.get("disclosure_guidance") or "").strip(),
                },
                "hidden_context": {
                    "summary": str(hidden_context.get("summary") or "").strip(),
                    "disclosure_guidance": str(hidden_context.get("disclosure_guidance") or "").strip(),
                },
                "response_rule_overrides": [
                    normalize_response_rule(rule, f"{field_prefix}.response_rule_overrides")
                    for rule in response_rule_overrides
                ],
                "core_learning_override": {
                    "target_concept": str(core_learning_override.get("target_concept") or "").strip(),
                    "client_reflection_goals": [
                        str(objective).strip()
                        for objective in client_reflection_goals_override
                        if str(objective).strip()
                    ],
                },
            }
        )

    return {
        "enabled": bool(replay_variation.get("enabled")) and bool(normalized_variants),
        "selection_mode": selection_mode,
        "variants": normalized_variants,
    }


def build_export_scenario_defaults() -> dict[str, Any]:
    return {
        "scenario_id": "",
        "title": "",
        "specialty": "",
        "setting": "",
        "difficulty": "",
        "coach_profile": {
            "name": "",
            "age": "",
            "gender": "",
            "occupation": "",
        },
        "coaching_concept": "",
        "opening_statement": "",
        "dialogue_instructions": [],
        "concept_details": {},
        "prior_experience_notes": [],
        "current_practices": [],
        "avoidances": [],
        "support_context": [],
        "reflection_context": {},
        "coach_notes": {},
        "target_concept": "",
        "client_reflection_goals": [],
        "evaluation_id": "",
        "response_rules": [],
        "fallback_response": "",
        "content_review": build_default_content_review(),
        "replay_variation": {
            "enabled": False,
            "selection_mode": "deterministic_by_session",
            "variants": [],
        },
    }


def build_export_evaluation_defaults(scenario_data: dict[str, Any] | None = None) -> dict[str, Any]:
    scenario_context = coerce_object(scenario_data)
    scenario_title = coerce_string(scenario_context.get("title"), "Content Review")

    return {
        "evaluation_id": coerce_string(scenario_context.get("evaluation_id")),
        "title": f"{scenario_title} Evaluation",
        "description": "",
        "specialty": coerce_string(scenario_context.get("specialty")),
        "max_points": 0,
        "sections": [],
    }


def normalize_scenario_payload_for_export(scenario_data: dict[str, Any]) -> dict[str, Any]:
    defaults = build_export_scenario_defaults()
    source = coerce_object(scenario_data)
    normalized_scenario = {**defaults, **source}

    coach_profile = {
        **defaults["coach_profile"],
        **coerce_object(source.get("coach_profile")),
    }
    coach_age = coach_profile.get("age")
    if isinstance(coach_age, str):
        coach_profile["age"] = coach_age.strip()

    normalized_scenario["scenario_id"] = coerce_string(source.get("scenario_id"))
    normalized_scenario["title"] = coerce_string(source.get("title"))
    normalized_scenario["specialty"] = coerce_string(source.get("specialty"))
    normalized_scenario["setting"] = coerce_string(source.get("setting"))
    normalized_scenario["difficulty"] = coerce_string(source.get("difficulty"))
    normalized_scenario["coach_profile"] = coach_profile
    normalized_scenario["coaching_concept"] = coerce_string(source.get("coaching_concept"))
    normalized_scenario["opening_statement"] = coerce_string(source.get("opening_statement"))
    normalized_scenario["dialogue_instructions"] = coerce_string_list(source.get("dialogue_instructions"))
    normalized_scenario["concept_details"] = normalize_concept_details_keys(source.get("concept_details"))
    normalized_scenario["prior_experience_notes"] = coerce_string_list(source.get("prior_experience_notes"))
    normalized_scenario["current_practices"] = coerce_string_list(source.get("current_practices"))
    normalized_scenario["avoidances"] = coerce_string_list(source.get("avoidances"))
    normalized_scenario["support_context"] = coerce_string_list(source.get("support_context"))
    normalized_scenario["reflection_context"] = normalize_reflection_context_keys(source.get("reflection_context"))
    normalized_scenario["coach_notes"] = normalize_coach_notes_keys(source.get("coach_notes"))
    normalized_scenario["target_concept"] = coerce_string(source.get("target_concept"))
    normalized_scenario["client_reflection_goals"] = coerce_string_list(source.get("client_reflection_goals"))
    normalized_scenario["evaluation_id"] = coerce_string(source.get("evaluation_id"))
    normalized_scenario["response_rules"] = [
        normalize_response_rule(rule, "response_rules")
        for rule in (source.get("response_rules") or [])
        if isinstance(rule, dict)
    ]
    normalized_scenario["fallback_response"] = coerce_string(source.get("fallback_response"))
    normalized_scenario["content_review"] = normalize_content_review_payload(source.get("content_review"))
    normalized_scenario["replay_variation"] = validate_replay_variation_payload(source.get("replay_variation"))
    return normalized_scenario


def normalize_evaluation_payload_for_export(
    evaluation_data: dict[str, Any],
    *,
    scenario_data: dict[str, Any],
) -> dict[str, Any]:
    defaults = build_export_evaluation_defaults(scenario_data)
    source = coerce_object(evaluation_data)
    normalized_evaluation = {**defaults, **source}

    normalized_sections: list[dict[str, Any]] = []
    raw_sections = source.get("sections") if isinstance(source.get("sections"), list) else []
    for raw_section in raw_sections:
        section = coerce_object(raw_section)
        raw_items = section.get("items") if isinstance(section.get("items"), list) else []
        items = [
            {
                "item_id": coerce_string(item.get("item_id")),
                "title": coerce_string(item.get("title")),
                "max_points": coerce_int(item.get("max_points"), 0),
                "minimum_matches": max(1, coerce_int(item.get("minimum_matches"), 1)),
                "scoring_keywords": coerce_string_list(item.get("scoring_keywords")),
            }
            for item in raw_items
            if isinstance(item, dict)
        ]

        normalized_sections.append(
            {
                "section_id": coerce_string(section.get("section_id")),
                "title": coerce_string(section.get("title")),
                "max_points": coerce_int(section.get("max_points"), 0),
                "items": items,
            }
        )

    normalized_evaluation["evaluation_id"] = coerce_string(source.get("evaluation_id"), defaults["evaluation_id"])
    normalized_evaluation["title"] = coerce_string(source.get("title"), defaults["title"])
    normalized_evaluation["description"] = coerce_string(source.get("description"))
    normalized_evaluation["specialty"] = coerce_string(source.get("specialty"), defaults["specialty"])
    normalized_evaluation["max_points"] = coerce_int(source.get("max_points"), defaults["max_points"])
    normalized_evaluation["sections"] = normalized_sections
    return normalized_evaluation


def normalize_bundle_for_content_review_export(
    scenario_data: dict[str, Any],
    evaluation_data: dict[str, Any],
) -> tuple[dict[str, Any], dict[str, Any]]:
    normalized_scenario = normalize_scenario_payload_for_export(scenario_data)
    normalized_evaluation = normalize_evaluation_payload_for_export(evaluation_data, scenario_data=normalized_scenario)
    validated_evaluation = validate_evaluation_payload(normalized_evaluation)
    validated_scenario = validate_scenario_payload(
        normalized_scenario,
        require_linked_evaluation_exists=False,
        expected_evaluation_id=validated_evaluation["evaluation_id"],
    )
    return validated_scenario, validated_evaluation


def format_export_timestamp() -> str:
    return datetime.now().astimezone().strftime("%Y-%m-%d %H:%M %Z")


def format_scalar_for_doc(value: Any) -> str:
    if isinstance(value, bool):
        return "Yes" if value else "No"
    if value is None:
        return "Not provided"

    normalized_value = str(value).strip()
    return normalized_value or "Not provided"


def add_doc_heading(document: Any, text: str, level: int = 1) -> None:
    document.add_heading(text, level=level)


def add_doc_bullet(document: Any, text: str, level: int = 0) -> None:
    style_name = {
        0: "List Bullet",
        1: "List Bullet 2",
        2: "List Bullet 3",
    }.get(min(level, 2), "List Bullet 3")

    try:
        document.add_paragraph(text, style=style_name)
    except KeyError:
        document.add_paragraph(text)


def make_doc_field_node(label: str, value: Any) -> dict[str, Any]:
    return {
        "type": "field",
        "label": label,
        "value": format_scalar_for_doc(value),
    }


def make_doc_list_node(label: str, values: list[Any]) -> dict[str, Any]:
    return {
        "type": "list",
        "label": label,
        "values": [format_scalar_for_doc(value) for value in values] or ["Not provided"],
    }


def make_doc_group_node(label: str, children: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "type": "group",
        "label": label,
        "children": children,
    }


def make_doc_object_node(label: str, values: dict[str, Any]) -> dict[str, Any]:
    children: list[dict[str, Any]] = []

    for key, value in values.items():
        if isinstance(value, list):
            children.append(make_doc_list_node(key, value))
        else:
            children.append(make_doc_field_node(key, value))

    return make_doc_group_node(label, children)


def make_doc_response_rules_node(label: str, rules: list[dict[str, Any]]) -> dict[str, Any]:
    children: list[dict[str, Any]] = []

    if not rules:
        return make_doc_list_node(label, [])

    for index, rule in enumerate(rules, start=1):
        children.append(
            make_doc_group_node(
                f"Rule {index}",
                [
                    make_doc_list_node("Keywords", coerce_string_list(rule.get("keywords"))),
                    make_doc_field_node("Response", rule.get("response")),
                ],
            )
        )

    return make_doc_group_node(label, children)


def flatten_doc_nodes_for_preview(nodes: list[dict[str, Any]], depth: int = 0) -> list[str]:
    preview_lines: list[str] = []
    indent = "  " * depth

    for node in nodes:
        node_type = node.get("type")
        if node_type == "field":
            preview_lines.append(f"{indent}{node['label']}: {node['value']}")
            continue

        if node_type == "list":
            preview_lines.append(f"{indent}{node['label']}:")
            for value in node.get("values", []) or ["Not provided"]:
                preview_lines.append(f"{indent}  - {value}")
            continue

        if node_type == "group":
            preview_lines.append(f"{indent}{node['label']}:")
            children = node.get("children", [])
            if not children:
                preview_lines.append(f"{indent}  Not provided")
            else:
                preview_lines.extend(flatten_doc_nodes_for_preview(children, depth + 1))

    return preview_lines


def get_content_review_section_titles() -> dict[str, str]:
    return dict(FACULTY_REVIEW_SECTION_SPECS)


def build_content_review_source_block(
    block_id: str,
    section_key: str,
    block_title: str,
    nodes: list[dict[str, Any]],
) -> dict[str, Any]:
    return {
        "block_id": block_id,
        "section_key": section_key,
        "default_section_title": get_content_review_section_titles()[section_key],
        "block_title": block_title,
        "nodes": nodes,
        "preview_lines": flatten_doc_nodes_for_preview(nodes),
    }


def build_content_review_source_blocks(
    scenario_data: dict[str, Any],
    evaluation_data: dict[str, Any],
) -> list[dict[str, Any]]:
    replay_variation = coerce_object(scenario_data.get("replay_variation"))
    replay_variants = replay_variation.get("variants") or []
    evaluation_sections = evaluation_data.get("sections") or []
    response_rules = scenario_data.get("response_rules") or []
    content_review = normalize_content_review_payload(scenario_data.get("content_review"))
    bias_review = coerce_object(content_review.get("bias_review"))
    content_attestation = coerce_object(content_review.get("content_attestation"))
    evidence_ledger = content_review.get("evidence_ledger") or []

    blocks = [
        build_content_review_source_block(
            "scenario_overview",
            "basic_scenario_information",
            "Scenario Overview",
            [
                make_doc_field_node("Scenario Title", scenario_data.get("title")),
                make_doc_field_node("Scenario ID", scenario_data.get("scenario_id")),
                make_doc_field_node("Specialty", scenario_data.get("specialty")),
                make_doc_field_node("Setting", scenario_data.get("setting")),
                make_doc_field_node("Difficulty", scenario_data.get("difficulty")),
                make_doc_field_node("Linked Evaluation ID", scenario_data.get("evaluation_id")),
            ],
        ),
        build_content_review_source_block(
            "coach_information",
            "coach_session_setup",
            "Coach Information",
            [
                make_doc_field_node("Name", coerce_object(scenario_data.get("coach_profile")).get("name")),
                make_doc_field_node("Age", coerce_object(scenario_data.get("coach_profile")).get("age")),
                make_doc_field_node("Gender", coerce_object(scenario_data.get("coach_profile")).get("gender")),
                make_doc_field_node("Occupation", coerce_object(scenario_data.get("coach_profile")).get("occupation")),
            ],
        ),
        build_content_review_source_block(
            "encounter_framing",
            "coach_session_setup",
            "Session Framing",
            [
                make_doc_field_node("Coaching Concept", scenario_data.get("coaching_concept")),
                make_doc_field_node("Opening Statement", scenario_data.get("opening_statement")),
            ],
        ),
        build_content_review_source_block(
            "concept_details",
            "concept_details",
            "Concept And Practice Details",
            [make_doc_object_node("Concept Details", coerce_object(scenario_data.get("concept_details")))],
        ),
        build_content_review_source_block(
            "prior_experience_notes",
            "background_history",
            "Prior Experience Notes",
            [make_doc_list_node("Prior Experience Notes", scenario_data.get("prior_experience_notes") or [])],
        ),
        build_content_review_source_block(
            "current_practices",
            "background_history",
            "Current Practices",
            [make_doc_list_node("Current Practices", scenario_data.get("current_practices") or [])],
        ),
        build_content_review_source_block(
            "avoidances",
            "background_history",
            "Avoidances",
            [make_doc_list_node("Avoidances", scenario_data.get("avoidances") or [])],
        ),
        build_content_review_source_block(
            "support_context",
            "background_history",
            "Support Context",
            [make_doc_list_node("Support Context", scenario_data.get("support_context") or [])],
        ),
        build_content_review_source_block(
            "reflection_context",
            "background_history",
            "Reflection Context",
            [make_doc_object_node("Reflection Context", coerce_object(scenario_data.get("reflection_context")))],
        ),
        build_content_review_source_block(
            "reflection_prompts",
            "reflection_prompts",
            "Coach Notes",
            [make_doc_object_node("Coach Notes", coerce_object(scenario_data.get("coach_notes")))],
        ),
        build_content_review_source_block(
            "dialogue_instructions",
            "dialogue_response_rules",
            "Dialogue Instructions",
            [make_doc_list_node("Dialogue Instructions", scenario_data.get("dialogue_instructions") or [])],
        ),
        build_content_review_source_block(
            "replay_overview",
            "replay_variations",
            "Replay Variation Overview",
            [
                make_doc_field_node("Replay Variations Enabled", replay_variation.get("enabled")),
                make_doc_field_node("Selection Mode", replay_variation.get("selection_mode")),
            ],
        ),
        build_content_review_source_block(
            "evaluation_overview",
            "evaluation_information",
            "Evaluation Overview",
            [
                make_doc_field_node("Evaluation ID", evaluation_data.get("evaluation_id")),
                make_doc_field_node("Title", evaluation_data.get("title")),
                make_doc_field_node("Description", evaluation_data.get("description")),
                make_doc_field_node("Specialty", evaluation_data.get("specialty")),
                make_doc_field_node("Max Points", evaluation_data.get("max_points")),
            ],
        ),
        build_content_review_source_block(
            "client_reflection_goals",
            "evaluation_information",
            "Learning Objectives",
            [make_doc_list_node("Learning Objectives", scenario_data.get("client_reflection_goals") or [])],
        ),
        build_content_review_source_block(
            "content_review_status",
            "content_review_review",
            "Content Review Integrity Status",
            [
                make_doc_field_node("Review Status", content_review.get("review_status")),
                make_doc_field_node("Last Reviewed At", content_review.get("last_reviewed_at")),
                make_doc_field_node("Commercial Bias Risk", bias_review.get("commercial_bias_risk")),
                make_doc_field_node("Balance Status", bias_review.get("balance_status")),
                make_doc_field_node("Primary Source Count", bias_review.get("primary_evidence_count")),
                make_doc_field_node("Promotional Source Count", bias_review.get("promotional_source_count")),
                make_doc_field_node("Bias Review Summary", bias_review.get("summary")),
            ],
        ),
        build_content_review_source_block(
            "content_review_issues",
            "content_review_review",
            "Blocking Issues And Warnings",
            [
                make_doc_list_node(
                    "Blocking Issues",
                    [
                        issue.get("message")
                        for issue in content_review.get("blocking_issues") or []
                        if coerce_string(issue.get("message"))
                    ],
                ),
                make_doc_list_node(
                    "Warnings",
                    [
                        issue.get("message")
                        for issue in content_review.get("warnings") or []
                        if coerce_string(issue.get("message"))
                    ],
                ),
            ],
        ),
        build_content_review_source_block(
            "content_attestation",
            "content_review_review",
            "Content Attestation",
            [
                make_doc_field_node("Reviewer Name", content_attestation.get("reviewer_name")),
                make_doc_field_node("Attested", content_attestation.get("attested")),
                make_doc_field_node("Attested At", content_attestation.get("attested_at")),
                make_doc_field_node("Attestation Statement", content_attestation.get("attestation_statement")),
            ],
        ),
        build_content_review_source_block(
            "concept_summary",
            "concept_summary",
            "Concept Summary",
            [
                make_doc_field_node("Target Concept", scenario_data.get("target_concept")),
                make_doc_field_node("Fallback Response", scenario_data.get("fallback_response")),
            ],
        ),
    ]

    if response_rules:
        for index, rule in enumerate(response_rules, start=1):
            blocks.append(
                build_content_review_source_block(
                    f"response_rule_{index}",
                    "dialogue_response_rules",
                    f"Response Rule {index}",
                    [
                        make_doc_list_node("Keywords", coerce_string_list(rule.get("keywords"))),
                        make_doc_field_node("Response", rule.get("response")),
                    ],
                )
            )
    else:
        blocks.append(
            build_content_review_source_block(
                "response_rules",
                "dialogue_response_rules",
                "Response Rules",
                [make_doc_list_node("Response Rules", [])],
            )
        )

    if replay_variants:
        for index, variation in enumerate(replay_variants, start=1):
            core_learning_override = coerce_object(variation.get("core_learning_override"))
            block_suffix = slugify_storage_id(
                variation.get("variation_id") or variation.get("label"),
                f"variation_{index}",
            )
            blocks.append(
                build_content_review_source_block(
                    f"replay_variation_{index}_{block_suffix}",
                    "replay_variations",
                    f"Variation {index}: {coerce_string(variation.get('label'), f'Variation {index}')}",
                    [
                        make_doc_field_node("Variation ID", variation.get("variation_id")),
                        make_doc_field_node("Label", variation.get("label")),
                        make_doc_field_node("Weight", variation.get("weight")),
                        make_doc_field_node("Prebrief Note", variation.get("prebrief_note")),
                        make_doc_object_node("Tone", coerce_object(variation.get("tone"))),
                        make_doc_field_node("Opening Statement Override", variation.get("opening_statement_override")),
                        make_doc_object_node(
                            "Context Detail Overrides",
                            coerce_object(coerce_object(variation.get("context_overrides")).get("concept_details")),
                        ),
                        make_doc_object_node(
                            "Lifestyle / Context Overrides",
                            coerce_object(coerce_object(variation.get("context_overrides")).get("reflection_context")),
                        ),
                        make_doc_object_node("Distractor Concern", coerce_object(variation.get("distractor_concern"))),
                        make_doc_object_node("Hidden Red Flag", coerce_object(variation.get("hidden_red_flag"))),
                        make_doc_object_node("Hidden Context / Barrier", coerce_object(variation.get("hidden_context"))),
                        make_doc_response_rules_node(
                            "Variation-Specific Response Rules",
                            variation.get("response_rule_overrides") or [],
                        ),
                        make_doc_group_node(
                            "Advanced: Override Educational Core",
                            [
                                make_doc_field_node(
                                    "Target Concept Override",
                                    core_learning_override.get("target_concept"),
                                ),
                                make_doc_list_node(
                                    "Client Objectives Override",
                                    coerce_string_list(core_learning_override.get("client_reflection_goals")),
                                ),
                            ],
                        ),
                    ],
                )
            )
    else:
        blocks.append(
            build_content_review_source_block(
                "replay_variants",
                "replay_variations",
                "Variants",
                [make_doc_list_node("Variants", [])],
            )
        )

    for section_index, section in enumerate(evaluation_sections, start=1):
        block_suffix = slugify_storage_id(
            section.get("section_id") or section.get("title"),
            f"evaluation_section_{section_index}",
        )
        item_children = []

        for item_index, item in enumerate(section.get("items") or [], start=1):
            item_children.append(
                make_doc_group_node(
                    f"Item {item_index}",
                    [
                        make_doc_field_node("Item ID", item.get("item_id")),
                        make_doc_field_node("Title", item.get("title")),
                        make_doc_field_node("Max Points", item.get("max_points")),
                        make_doc_field_node("Minimum Matches", item.get("minimum_matches")),
                        make_doc_list_node("Scoring Keywords", coerce_string_list(item.get("scoring_keywords"))),
                    ],
                )
            )

        blocks.append(
            build_content_review_source_block(
                f"evaluation_section_{section_index}_{block_suffix}",
                "evaluation_information",
                f"Evaluation Section {section_index}: {coerce_string(section.get('title'), f'Section {section_index}')}",
                [
                    make_doc_field_node("Section ID", section.get("section_id")),
                    make_doc_field_node("Title", section.get("title")),
                    make_doc_field_node("Max Points", section.get("max_points")),
                    make_doc_group_node("Items", item_children or [make_doc_list_node("Items", [])]),
                ],
            )
        )

    if evidence_ledger:
        for entry_index, entry in enumerate(evidence_ledger, start=1):
            block_suffix = slugify_storage_id(entry.get("source_name"), f"evidence_{entry_index}")
            blocks.append(
                build_content_review_source_block(
                    f"evidence_ledger_{entry_index}_{block_suffix}",
                    "content_review_review",
                    f"Evidence Source {entry_index}: {coerce_string(entry.get('source_name'), f'Source {entry_index}')}",
                    [
                        make_doc_field_node("URL", entry.get("url")),
                        make_doc_field_node("Publisher", entry.get("publisher")),
                        make_doc_field_node("Published At", entry.get("published_at")),
                        make_doc_field_node("Source Origin", entry.get("source_origin")),
                        make_doc_field_node("Review State", entry.get("review_state")),
                        make_doc_field_node("Validation State", entry.get("validation_state")),
                        make_doc_field_node("Validation Reason", entry.get("validation_reason")),
                        make_doc_field_node("Approval Eligible", entry.get("approval_eligible")),
                        make_doc_field_node("Source Type", entry.get("source_type")),
                        make_doc_field_node("Source Strength", entry.get("evidence_tier")),
                        make_doc_field_node("Commercial Risk", entry.get("commercial_risk")),
                        make_doc_field_node("Primary Source", entry.get("is_primary_evidence")),
                        make_doc_field_node("Requires Corroboration", entry.get("requires_corroboration")),
                        make_doc_field_node("Corroboration Status", entry.get("corroboration_status")),
                        make_doc_field_node("Processing Status", entry.get("processing_status")),
                        make_doc_field_node("Claim Scope", entry.get("claim_scope")),
                        make_doc_field_node("Summary", entry.get("summary")),
                        make_doc_field_node("Review Notes", entry.get("review_notes")),
                    ],
                )
            )
    else:
        blocks.append(
            build_content_review_source_block(
                "evidence_ledger",
                "content_review_review",
                "Source Notes",
                [make_doc_list_node("Source Notes", [])],
            )
        )

    return blocks


def build_content_review_formatting_schema(block_catalog: list[dict[str, Any]]) -> dict[str, Any]:
    block_ids = [block["block_id"] for block in block_catalog]
    section_keys = [section_key for section_key, _ in FACULTY_REVIEW_SECTION_SPECS]

    return {
        "type": "object",
        "additionalProperties": False,
        "properties": {
            "document_title": {"type": "string"},
            "document_subtitle": {"type": "string"},
            "sections": {
                "type": "array",
                "minItems": len(section_keys),
                "maxItems": len(section_keys),
                "items": {
                    "type": "object",
                    "additionalProperties": False,
                    "properties": {
                        "section_key": {"type": "string", "enum": section_keys},
                        "section_title": {"type": "string"},
                        "section_intro": {"type": "string"},
                        "groups": {
                            "type": "array",
                            "minItems": 1,
                            "items": {
                                "type": "object",
                                "additionalProperties": False,
                                "properties": {
                                    "group_title": {"type": "string"},
                                    "block_ids": {
                                        "type": "array",
                                        "minItems": 1,
                                        "items": {"type": "string", "enum": block_ids},
                                    },
                                },
                                "required": ["group_title", "block_ids"],
                            },
                        },
                    },
                    "required": ["section_key", "section_title", "section_intro", "groups"],
                },
            },
        },
        "required": ["document_title", "document_subtitle", "sections"],
    }


def build_content_review_formatting_prompt(
    scenario_data: dict[str, Any],
    evaluation_data: dict[str, Any],
    *,
    export_source: str,
    block_catalog: list[dict[str, Any]],
) -> str:
    section_titles = get_content_review_section_titles()
    lines = [
        "You are formatting a content review packet for readability and clarity.",
        "Return only valid JSON matching the schema.",
        "Do not invent, omit, merge, paraphrase, or alter any coaching content.",
        "You are only allowed to organize the provided content blocks into clearer groups and titles.",
        "Use every block_id exactly once.",
        "Do not place a block_id into a different top-level section_key than the one provided.",
        "Keep the overall content-review order by section_key as given.",
        "Use concise, content-friendly section titles and group titles.",
        "Blank values already appear as 'Not provided'; preserve that wording by keeping the source blocks intact.",
        f"Scenario title: {coerce_string(scenario_data.get('title'))}",
        f"Evaluation title: {coerce_string(evaluation_data.get('title'))}",
        f"Export source: {export_source}",
        "",
        "Required section keys in document order:",
    ]

    for section_key, section_title in FACULTY_REVIEW_SECTION_SPECS:
        lines.append(f"- {section_key}: {section_title}")

    lines.extend(
        [
            "",
            "Available content blocks:",
        ]
    )

    for block in block_catalog:
        lines.append(
            f"- block_id={block['block_id']} | section_key={block['section_key']} | block_title={block['block_title']}"
        )
        for preview_line in block["preview_lines"]:
            lines.append(f"  {preview_line}")
        lines.append("")

    lines.extend(
        [
            "Formatting guidance:",
            "- Make the packet easy to scan in Microsoft Word.",
            "- Group related blocks together under clear mini-headings.",
            "- Keep section titles recognizable for content review.",
            "- Prioritize clarity in dense areas like response rules, replay variations, and evaluation sections.",
            f"- Default section titles should stay close to: {json.dumps(section_titles)}",
        ]
    )

    return "\n".join(lines)


def format_content_review_with_gpt(
    scenario_data: dict[str, Any],
    evaluation_data: dict[str, Any],
    *,
    export_source: str,
    block_catalog: list[dict[str, Any]],
    username: str | None = None,
) -> dict[str, Any]:
    try:
        response = create_openai_response(
            "content_review_formatting",
            model=FACULTY_REVIEW_FORMATTING_MODEL,
            username=username,
            scenario_id=coerce_string(scenario_data.get("scenario_id")),
            evaluation_id=coerce_string(evaluation_data.get("evaluation_id")),
            route="/admin/export/content-review-docx",
            extra_metadata={"export_source": export_source},
            instructions=(
                "You organize structured content-review content into a clearer Word-document layout. "
                "Preserve exact source content by arranging block_ids only."
            ),
            input=[
                {
                    "role": "user",
                    "content": build_content_review_formatting_prompt(
                        scenario_data,
                        evaluation_data,
                        export_source=export_source,
                        block_catalog=block_catalog,
                    ),
                }
            ],
            text={
                "format": {
                    "type": "json_schema",
                    "name": "content_review_layout",
                    "strict": True,
                    "schema": build_content_review_formatting_schema(block_catalog),
                }
            },
            max_output_tokens=FACULTY_REVIEW_MAX_OUTPUT_TOKENS,
        )
    except Exception:
        logger.exception("Content review export formatting failed")
        raise HTTPException(
            status_code=500,
            detail="Content review export could not be formatted. Please try again.",
        )

    layout_text = coerce_string(getattr(response, "output_text", ""))
    if not layout_text:
        raise HTTPException(
            status_code=500,
            detail="Content review export could not be formatted (empty response).",
        )

    try:
        return json.loads(layout_text)
    except json.JSONDecodeError:
        logger.exception("Content review export returned invalid JSON")
        raise HTTPException(
            status_code=500,
            detail="Content review export could not be formatted (invalid response).",
        )


def validate_content_review_layout(
    layout_plan: dict[str, Any],
    block_catalog: list[dict[str, Any]],
) -> dict[str, Any]:
    blocks_by_id = {block["block_id"]: block for block in block_catalog}
    sections_by_key = {section_key: None for section_key, _ in FACULTY_REVIEW_SECTION_SPECS}
    used_block_ids: set[str] = set()

    for section in layout_plan.get("sections", []):
        section_key = section.get("section_key")
        if section_key not in sections_by_key:
            raise HTTPException(
                status_code=500,
                detail=f"Content review export layout is invalid: unknown section_key '{section_key}'.",
            )
        if sections_by_key[section_key] is not None:
            raise HTTPException(
                status_code=500,
                detail=f"Content review export layout is invalid: duplicate section_key '{section_key}'.",
            )

        for group in section.get("groups", []):
            for block_id in group.get("block_ids", []):
                if block_id not in blocks_by_id:
                    raise HTTPException(
                        status_code=500,
                        detail=f"Content review export layout is invalid: unknown block_id '{block_id}'.",
                    )
                if blocks_by_id[block_id]["section_key"] != section_key:
                    raise HTTPException(
                        status_code=500,
                        detail=f"Content review export layout is invalid: block_id '{block_id}' is in the wrong section.",
                    )
                if block_id in used_block_ids:
                    raise HTTPException(
                        status_code=500,
                        detail=f"Content review export layout is invalid: block_id '{block_id}' was used more than once.",
                    )
                used_block_ids.add(block_id)

        sections_by_key[section_key] = {
            "section_key": section_key,
            "section_title": coerce_string(section.get("section_title"), get_content_review_section_titles()[section_key]),
            "section_intro": coerce_string(section.get("section_intro")),
            "groups": [
                {
                    "group_title": coerce_string(group.get("group_title"), "Review Group"),
                    "block_ids": list(group.get("block_ids") or []),
                }
                for group in section.get("groups", [])
            ],
        }

    missing_section_keys = [section_key for section_key, section in sections_by_key.items() if section is None]
    if missing_section_keys:
        raise HTTPException(
            status_code=500,
            detail=f"Content review export layout is invalid: missing section_keys {missing_section_keys}.",
        )

    missing_block_ids = [block_id for block_id in blocks_by_id if block_id not in used_block_ids]
    if missing_block_ids:
        raise HTTPException(
            status_code=500,
            detail=f"Content review export layout is invalid: missing block_ids {missing_block_ids}.",
        )

    return {
        "document_title": coerce_string(layout_plan.get("document_title"), "Content Review Packet"),
        "document_subtitle": coerce_string(
            layout_plan.get("document_subtitle"),
            "Combined scenario draft and evaluation for content review.",
        ),
        "sections": [
            sections_by_key[section_key]
            for section_key, _ in FACULTY_REVIEW_SECTION_SPECS
        ],
    }


def add_doc_group_heading(document: Any, text: str) -> None:
    document.add_heading(text, level=2)


def render_doc_node(document: Any, node: dict[str, Any], level: int = 0) -> None:
    node_type = node.get("type")
    if node_type == "field":
        add_doc_bullet(document, f"{node['label']}: {node['value']}", level=level)
        return

    if node_type == "list":
        add_doc_bullet(document, node["label"], level=level)
        for value in node.get("values", []) or ["Not provided"]:
            add_doc_bullet(document, value, level=level + 1)
        return

    if node_type == "group":
        add_doc_bullet(document, node["label"], level=level)
        children = node.get("children", [])
        if not children:
            add_doc_bullet(document, "Not provided", level=level + 1)
            return

        for child in children:
            render_doc_node(document, child, level=level + 1)


def render_doc_block(document: Any, block: dict[str, Any]) -> None:
    block_heading = document.add_paragraph()
    block_heading.add_run(block["block_title"]).bold = True

    for node in block.get("nodes", []):
        render_doc_node(document, node, level=0)


def add_doc_metadata_table(document: Any, scenario_data: dict[str, Any], export_source: str) -> None:
    add_doc_heading(document, "Export Metadata", level=1)
    table = document.add_table(rows=0, cols=2)

    try:
        table.style = "Light List Accent 1"
    except KeyError:
        try:
            table.style = "Table Grid"
        except KeyError:
            pass

    metadata_rows = [
        ("Export Source", export_source),
        ("Scenario Title", scenario_data.get("title")),
        ("Scenario ID", scenario_data.get("scenario_id")),
        ("Linked Evaluation ID", scenario_data.get("evaluation_id")),
        ("Export Timestamp", format_export_timestamp()),
    ]

    for label, value in metadata_rows:
        cells = table.add_row().cells
        cells[0].text = label
        cells[1].text = format_scalar_for_doc(value)


def build_content_review_docx(
    scenario_data: dict[str, Any],
    evaluation_data: dict[str, Any],
    *,
    export_source: str,
    username: str | None = None,
) -> bytes:
    try:
        from docx import Document
    except ImportError as exc:
        raise HTTPException(
            status_code=500,
            detail="python-docx is required for content review exports.",
        ) from exc

    block_catalog = build_content_review_source_blocks(scenario_data, evaluation_data)
    raw_layout_plan = format_content_review_with_gpt(
        scenario_data,
        evaluation_data,
        export_source=export_source,
        block_catalog=block_catalog,
        username=username,
    )
    layout_plan = validate_content_review_layout(raw_layout_plan, block_catalog)
    blocks_by_id = {block["block_id"]: block for block in block_catalog}

    document = Document()
    document.add_heading(layout_plan["document_title"], level=0)
    if layout_plan["document_subtitle"]:
        document.add_paragraph(layout_plan["document_subtitle"])

    add_doc_metadata_table(document, scenario_data, export_source)

    for section in layout_plan["sections"]:
        add_doc_heading(document, section["section_title"], level=1)
        if section["section_intro"]:
            document.add_paragraph(section["section_intro"])

        for group in section["groups"]:
            add_doc_group_heading(document, group["group_title"])
            for block_id in group["block_ids"]:
                render_doc_block(document, blocks_by_id[block_id])

    output_buffer = BytesIO()
    document.save(output_buffer)
    return output_buffer.getvalue()


def build_content_review_docx_response(
    scenario_data: dict[str, Any],
    evaluation_data: dict[str, Any],
    *,
    export_source: str,
    username: str | None = None,
) -> Response:
    document_bytes = build_content_review_docx(
        scenario_data,
        evaluation_data,
        export_source=export_source,
        username=username,
    )
    safe_scenario_id = slugify_storage_id(scenario_data.get("scenario_id"), "content_review")
    filename = f"{safe_scenario_id}_content_review.docx"

    return Response(
        content=document_bytes,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
        },
    )


def normalize_coach_avatar_payload(value: Any) -> dict[str, Any] | None:
    if not value:
        return None
    if not isinstance(value, dict):
        raise HTTPException(status_code=400, detail="coach_profile.avatar must be an object.")

    data_url = coerce_string(value.get("data_url"))
    if not data_url:
        return None

    match = re.fullmatch(r"data:(image/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)", data_url)
    if not match:
        raise HTTPException(
            status_code=400,
            detail="coach_profile.avatar.data_url must be a PNG, JPEG, or WebP data URL.",
        )

    mime_type = match.group(1)
    if mime_type not in PATIENT_HEADSHOT_ALLOWED_MIME_TYPES:
        raise HTTPException(status_code=400, detail="coach_profile.avatar mime_type is not supported.")

    try:
        image_bytes = base64.b64decode(match.group(2), validate=True)
    except Exception:
        raise HTTPException(status_code=400, detail="coach_profile.avatar.data_url is not valid base64.")

    if len(image_bytes) > PATIENT_HEADSHOT_MAX_BYTES:
        raise HTTPException(status_code=400, detail="coach_profile.avatar must be 2 MB or smaller.")

    source = coerce_string(value.get("source")) or "uploaded"
    if source not in {"generated", "uploaded"}:
        source = "uploaded"

    return {
        "source": source,
        "data_url": data_url,
        "mime_type": mime_type,
        "alt_text": coerce_string(value.get("alt_text"))[:240],
        "prompt_summary": coerce_string(value.get("prompt_summary"))[:500],
        "updated_at": coerce_string(value.get("updated_at")) or format_iso_timestamp(),
    }


def get_coach_avatar_from_profile(coach_profile: dict[str, Any]) -> dict[str, Any] | None:
    return normalize_coach_avatar_payload(coach_profile.get("avatar"))


def validate_scenario_payload(
    scenario_data: dict[str, Any],
    *,
    require_linked_evaluation_exists: bool = True,
    expected_evaluation_id: str | None = None,
) -> dict[str, Any]:
    scenario_id = require_valid_storage_id(scenario_data.get("scenario_id"), "scenario_id")
    evaluation_id = require_valid_storage_id(scenario_data.get("evaluation_id"), "evaluation_id")
    coach_profile = scenario_data.get("coach_profile") or {}

    required_errors = []
    if not str(scenario_data.get("title") or "").strip():
        required_errors.append("title is required.")
    if not str(coach_profile.get("name") or "").strip():
        required_errors.append("coach_profile.name is required.")
    if not str(scenario_data.get("coaching_concept") or "").strip():
        required_errors.append("coaching_concept is required.")
    if not str(scenario_data.get("opening_statement") or "").strip():
        required_errors.append("opening_statement is required.")
    if not str(scenario_data.get("fallback_response") or "").strip():
        required_errors.append("fallback_response is required.")

    if required_errors:
        raise HTTPException(status_code=400, detail=" ".join(required_errors))

    if expected_evaluation_id and evaluation_id != expected_evaluation_id:
        raise HTTPException(
            status_code=400,
            detail="evaluation_id must match the evaluation bundle evaluation_id.",
        )

    if require_linked_evaluation_exists and not get_evaluation_path(evaluation_id).exists():
        raise HTTPException(
            status_code=400,
            detail=f"evaluation_id '{evaluation_id}' does not exist yet.",
        )

    scenario_data["scenario_id"] = scenario_id
    scenario_data["evaluation_id"] = evaluation_id
    normalized_avatar = normalize_coach_avatar_payload(coach_profile.get("avatar"))
    if normalized_avatar:
        coach_profile["avatar"] = normalized_avatar
    else:
        coach_profile.pop("avatar", None)
    scenario_data["coach_profile"] = coach_profile
    scenario_data["content_review"] = normalize_content_review_payload(scenario_data.get("content_review"))
    scenario_data["replay_variation"] = validate_replay_variation_payload(scenario_data.get("replay_variation"))
    return scenario_data


def validate_evaluation_payload(evaluation_data: dict[str, Any]) -> dict[str, Any]:
    evaluation_id = require_valid_storage_id(evaluation_data.get("evaluation_id"), "evaluation_id")
    sections = evaluation_data.get("sections") or []

    required_errors = []
    if not str(evaluation_data.get("title") or "").strip():
        required_errors.append("title is required.")
    if evaluation_data.get("max_points") in (None, ""):
        required_errors.append("max_points is required.")
    if not sections:
        required_errors.append("At least one evaluation section is required.")

    for section in sections:
        section_id = section.get("section_id")
        if section_id:
            require_valid_storage_id(section_id, "section_id")

        items = section.get("items") or []
        if not items:
            required_errors.append(
                f"Section '{section.get('title') or section.get('section_id') or 'unknown'}' must include at least one item."
            )

        for item in items:
            item_id = item.get("item_id")
            if item_id:
                require_valid_storage_id(item_id, "item_id")

    if required_errors:
        raise HTTPException(status_code=400, detail=" ".join(required_errors))

    evaluation_data["evaluation_id"] = evaluation_id
    return evaluation_data


def build_scenario_substantive_snapshot(scenario_data: dict[str, Any]) -> dict[str, Any]:
    normalized_scenario = normalize_scenario_payload_for_export(scenario_data)
    snapshot = deepcopy(normalized_scenario)
    snapshot["content_review"] = {
        "evidence_ledger": normalize_content_review_payload(snapshot.get("content_review")).get("evidence_ledger")
    }
    return snapshot


def build_evaluation_substantive_snapshot(evaluation_data: dict[str, Any]) -> dict[str, Any]:
    return normalize_evaluation_payload_for_export(evaluation_data, scenario_data={})


def clear_scenario_approval_status(
    scenario_data: dict[str, Any],
    *,
    preserve_reviewer_identity: bool = True,
) -> dict[str, Any]:
    content_review = normalize_content_review_payload(scenario_data.get("content_review"))
    content_attestation = {
        **content_review["content_attestation"],
        "attested": False,
        "attested_at": None,
    }

    if not preserve_reviewer_identity:
        content_attestation["reviewer_name"] = ""
        content_attestation["attestation_statement"] = CONTENT_REVIEW_DEFAULT_ATTESTATION_STATEMENT

    scenario_data["content_review"] = {
        **content_review,
        "review_status": "review_required",
        "content_attestation": content_attestation,
        "last_reviewed_at": content_review.get("last_reviewed_at"),
    }
    return scenario_data


def save_scenario(scenario_data: dict[str, Any], require_existing: bool) -> dict[str, Any]:
    validated_scenario = validate_scenario_payload(scenario_data)
    scenario_path = get_scenario_path(validated_scenario["scenario_id"])
    existing_scenario = read_scenario_file(scenario_path) if scenario_path.exists() else None

    if require_existing and not scenario_path.exists():
        raise HTTPException(status_code=404, detail=f"Scenario '{validated_scenario['scenario_id']}' was not found.")

    if not require_existing and scenario_path.exists():
        raise HTTPException(status_code=409, detail=f"Scenario '{validated_scenario['scenario_id']}' already exists.")

    if existing_scenario:
        scenario_changed = build_scenario_substantive_snapshot(existing_scenario) != build_scenario_substantive_snapshot(validated_scenario)
        if scenario_changed:
            validated_scenario = clear_scenario_approval_status(validated_scenario)

    write_json_file(scenario_path, validated_scenario)
    return validated_scenario


def save_evaluation(evaluation_data: dict[str, Any], require_existing: bool) -> dict[str, Any]:
    validated_evaluation = validate_evaluation_payload(evaluation_data)
    evaluation_path = get_evaluation_path(validated_evaluation["evaluation_id"])
    existing_evaluation = read_evaluation_file(evaluation_path) if evaluation_path.exists() else None

    if require_existing and not evaluation_path.exists():
        raise HTTPException(status_code=404, detail=f"Evaluation '{validated_evaluation['evaluation_id']}' was not found.")

    if not require_existing and evaluation_path.exists():
        raise HTTPException(status_code=409, detail=f"Evaluation '{validated_evaluation['evaluation_id']}' already exists.")

    write_json_file(evaluation_path, validated_evaluation)

    evaluation_changed = (
        existing_evaluation is not None
        and build_evaluation_substantive_snapshot(existing_evaluation) != build_evaluation_substantive_snapshot(validated_evaluation)
    )
    if evaluation_changed:
        for scenario_path in list_scenario_files():
            scenario_data = read_scenario_file(scenario_path)
            if coerce_string(scenario_data.get("evaluation_id")) != validated_evaluation["evaluation_id"]:
                continue
            updated_scenario = clear_scenario_approval_status(scenario_data)
            write_json_file(scenario_path, updated_scenario)

    return validated_evaluation


def delete_scenario_bundle(scenario_id: str) -> dict[str, Any]:
    normalized_scenario_id = require_valid_storage_id(scenario_id, "scenario_id")
    scenario_path = get_scenario_path(normalized_scenario_id)
    if not scenario_path.exists():
        raise HTTPException(status_code=404, detail=f"Scenario '{normalized_scenario_id}' was not found.")

    scenario_data = read_scenario_file(scenario_path)
    evaluation_id = require_valid_storage_id(scenario_data.get("evaluation_id"), "evaluation_id")
    evaluation_path = get_evaluation_path(evaluation_id)
    if not evaluation_path.exists():
        raise HTTPException(status_code=404, detail=f"Evaluation '{evaluation_id}' was not found.")

    for other_scenario_path in list_scenario_files():
        if other_scenario_path == scenario_path:
            continue

        other_scenario = read_scenario_file(other_scenario_path)
        if coerce_string(other_scenario.get("evaluation_id")) != evaluation_id:
            continue

        conflicting_scenario_id = coerce_string(other_scenario.get("scenario_id"), other_scenario_path.stem)
        raise HTTPException(
            status_code=409,
            detail=(
                f"Evaluation '{evaluation_id}' is still linked to scenario "
                f"'{conflicting_scenario_id}'. Delete that reference first."
            ),
        )

    scenario_path.chmod(0o666)
    evaluation_path.chmod(0o666)
    scenario_path.unlink()
    evaluation_path.unlink()

    return {
        "scenario_id": normalized_scenario_id,
        "evaluation_id": evaluation_id,
        "deleted": True,
    }


def refresh_scenario_content_review(
    scenario_data: dict[str, Any],
    evaluation_data: dict[str, Any],
) -> dict[str, Any]:
    existing_integrity = normalize_content_review_payload(scenario_data.get("content_review"))
    refreshed_integrity = build_content_review_review(
        scenario_data,
        evaluation_data,
        existing_integrity.get("evidence_ledger"),
        existing_integrity=existing_integrity,
    )
    refreshed_integrity["content_attestation"] = existing_integrity["content_attestation"]
    if refreshed_integrity["review_status"] == CONTENT_APPROVED_REVIEW_STATUS:
        refreshed_integrity["review_status"] = "review_required"
    return refreshed_integrity


def run_saved_scenario_content_review(scenario_id: str) -> dict[str, Any]:
    scenario_data = load_scenario_by_id(scenario_id)
    evaluation_id = require_valid_storage_id(scenario_data.get("evaluation_id"), "evaluation_id")
    evaluation_data = load_evaluation_by_id(evaluation_id)
    scenario_data["content_review"] = refresh_scenario_content_review(scenario_data, evaluation_data)
    write_json_file(get_scenario_path(scenario_id), scenario_data)
    return scenario_data


def generate_saved_scenario_source_notes(scenario_id: str, *, username: str | None = None) -> dict[str, Any]:
    scenario_data = load_scenario_by_id(scenario_id)
    evaluation_id = require_valid_storage_id(scenario_data.get("evaluation_id"), "evaluation_id")
    evaluation_data = load_evaluation_by_id(evaluation_id)
    existing_integrity = normalize_content_review_payload(scenario_data.get("content_review"))
    ai_suggestions = generate_scenario_source_note_suggestions(scenario_data, evaluation_data, username=username)
    merged_ledger = merge_scenario_source_ledger(existing_integrity.get("evidence_ledger") or [], ai_suggestions)

    content_attestation = dict(existing_integrity.get("content_attestation") or {})
    if merged_ledger != existing_integrity.get("evidence_ledger"):
        content_attestation["attested"] = False
        content_attestation["attested_at"] = None

    scenario_data["content_review"] = build_content_review_review(
        scenario_data,
        evaluation_data,
        merged_ledger,
        existing_integrity={
            **existing_integrity,
            "evidence_ledger": merged_ledger,
            "content_attestation": content_attestation,
        },
    )
    scenario_data["content_review"]["content_attestation"] = {
        **normalize_content_review_payload(scenario_data.get("content_review")).get("content_attestation", {}),
        **content_attestation,
    }
    write_json_file(get_scenario_path(scenario_id), scenario_data)
    return scenario_data


def approve_scenario_for_clients(scenario_id: str, approval_request: AdminScenarioApprovalRequest) -> dict[str, Any]:
    reviewed_scenario = run_saved_scenario_content_review(scenario_id)
    content_review = normalize_content_review_payload(reviewed_scenario.get("content_review"))

    if content_review.get("blocking_issues"):
        raise HTTPException(
            status_code=409,
            detail="Resolve all blocking Content Review integrity issues before client approval.",
        )

    reviewer_name = coerce_string(approval_request.reviewer_name)
    if not reviewer_name:
        raise HTTPException(status_code=400, detail="reviewer_name is required for approval.")
    if not approval_request.attested:
        raise HTTPException(status_code=400, detail="Content attestation is required for approval.")

    reviewed_scenario["content_review"] = {
        **content_review,
        "review_status": CONTENT_APPROVED_REVIEW_STATUS,
        "content_attestation": {
            "reviewer_name": reviewer_name,
            "attested": True,
            "attested_at": format_iso_timestamp(),
            "attestation_statement": coerce_string(
                approval_request.attestation_statement,
                CONTENT_REVIEW_DEFAULT_ATTESTATION_STATEMENT,
            ),
        },
        "last_reviewed_at": format_iso_timestamp(),
    }
    write_json_file(get_scenario_path(scenario_id), reviewed_scenario)
    return reviewed_scenario


def revoke_scenario_approval(scenario_id: str) -> dict[str, Any]:
    scenario_data = load_scenario_by_id(scenario_id)
    scenario_data = clear_scenario_approval_status(scenario_data)
    scenario_data["content_review"]["last_reviewed_at"] = format_iso_timestamp()
    write_json_file(get_scenario_path(scenario_id), scenario_data)
    return scenario_data


def get_session_state(
    session_id: str,
    scenario_id: str | None = None,
    evaluation_id: str | None = None,
) -> dict[str, Any]:
    if session_id not in SESSION_STORE:
        while len(SESSION_STORE) >= MAX_ACTIVE_SESSIONS:
            SESSION_STORE.pop(next(iter(SESSION_STORE)), None)
        SESSION_STORE[session_id] = {
            "session_id": session_id,
            "previous_response_id": None,
            "turn_count": 0,
            "scenario_id": scenario_id,
            "evaluation_id": evaluation_id,
            "variation_id": None,
            "variation_label": None,
            "variation_seed": None,
            "resolved_scenario": None,
            "prebrief_context": None,
            "surfaced_discovery_ids": [],
            "surfaced_discoveries": [],
            "reflection_momentum": None,
            "reflection_momentum_history": [],
            "reflection_momentum_last_shift_turn": 0,
            "reflection_summary": None,
        }

    session_state = SESSION_STORE[session_id]
    if scenario_id and session_state.get("scenario_id") and session_state["scenario_id"] != scenario_id:
        session_state["previous_response_id"] = None
        session_state["turn_count"] = 0
        session_state["variation_id"] = None
        session_state["variation_label"] = None
        session_state["variation_seed"] = None
        session_state["resolved_scenario"] = None
        session_state["prebrief_context"] = None
        session_state["surfaced_discovery_ids"] = []
        session_state["surfaced_discoveries"] = []
        session_state["reflection_momentum"] = None
        session_state["reflection_momentum_history"] = []
        session_state["reflection_momentum_last_shift_turn"] = 0
        session_state["reflection_summary"] = None

    if scenario_id:
        session_state["scenario_id"] = scenario_id
    if evaluation_id:
        session_state["evaluation_id"] = evaluation_id

    return session_state


def deep_merge_dict(base_value: dict[str, Any], override_value: dict[str, Any]) -> dict[str, Any]:
    merged = deepcopy(base_value)

    for key, value in override_value.items():
        if isinstance(value, dict) and isinstance(merged.get(key), dict):
            merged[key] = deep_merge_dict(merged[key], value)
        else:
            merged[key] = deepcopy(value)

    return merged


def select_replay_variant(
    scenario_data: dict[str, Any],
    session_id: str,
) -> tuple[dict[str, Any] | None, str | None]:
    replay_variation = scenario_data.get("replay_variation") or {}
    variants = replay_variation.get("variants") or []

    if not replay_variation.get("enabled") or not variants:
        return None, None

    seed_input = f"{scenario_data.get('scenario_id', 'unknown_scenario')}:{session_id}"
    variation_seed = hashlib.sha256(seed_input.encode("utf-8")).hexdigest()
    selection_value = int(variation_seed, 16)
    total_weight = sum(max(1, int(variant.get("weight") or 1)) for variant in variants)
    selected_slot = selection_value % total_weight

    running_total = 0
    for variant in variants:
        running_total += max(1, int(variant.get("weight") or 1))
        if selected_slot < running_total:
            return deepcopy(variant), variation_seed

    return deepcopy(variants[-1]), variation_seed


def build_replay_prebrief_context(
    session_id: str,
    resolved_scenario: dict[str, Any],
    active_variation: dict[str, Any] | None,
) -> dict[str, Any]:
    coach_profile = resolved_scenario.get("coach_profile") or {}
    return {
        "session_id": session_id,
        "scenario_id": resolved_scenario.get("scenario_id"),
        "evaluation_id": resolved_scenario.get("evaluation_id"),
        "title": resolved_scenario.get("title"),
        "coach_name": coach_profile.get("name"),
        "coach_avatar": get_coach_avatar_from_profile(coach_profile),
        "coaching_concept": resolved_scenario.get("coaching_concept"),
        "opening_statement": resolved_scenario.get("opening_statement"),
        "prebrief_note": (active_variation or {}).get("prebrief_note") or "",
        "variation_id": (active_variation or {}).get("variation_id"),
        "variation_label": (active_variation or {}).get("label"),
    }


def resolve_scenario_with_variation(
    scenario_data: dict[str, Any],
    session_id: str | None = None,
) -> tuple[dict[str, Any], dict[str, Any] | None, str | None]:
    normalized_scenario = deepcopy(scenario_data)
    normalized_scenario["replay_variation"] = validate_replay_variation_payload(
        normalized_scenario.get("replay_variation")
    )
    resolved_scenario = deepcopy(normalized_scenario)
    active_variation = None
    variation_seed = None

    if session_id:
        active_variation, variation_seed = select_replay_variant(normalized_scenario, session_id)

    if active_variation:
        context_overrides = active_variation.get("context_overrides") or {}
        core_learning_override = active_variation.get("core_learning_override") or {}
        response_rule_overrides = active_variation.get("response_rule_overrides") or []

        if context_overrides:
            resolved_scenario = deep_merge_dict(resolved_scenario, context_overrides)

        opening_statement_override = active_variation.get("opening_statement_override")
        if opening_statement_override:
            resolved_scenario["opening_statement"] = opening_statement_override

        target_concept_override = str(core_learning_override.get("target_concept") or "").strip()
        if target_concept_override:
            resolved_scenario["target_concept"] = target_concept_override

        client_reflection_goals_override = core_learning_override.get("client_reflection_goals") or []
        if client_reflection_goals_override:
            resolved_scenario["client_reflection_goals"] = list(client_reflection_goals_override)

        if response_rule_overrides:
            resolved_scenario["response_rules"] = [
                *response_rule_overrides,
                *(resolved_scenario.get("response_rules") or []),
            ]

    resolved_scenario["_active_variation"] = deepcopy(active_variation) if active_variation else None
    return resolved_scenario, active_variation, variation_seed


def resolve_scenario_for_session(
    session_id: str,
    scenario_id: str | None = None,
    scenario_data: dict[str, Any] | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    base_scenario = deepcopy(scenario_data) if scenario_data else resolve_scenario(scenario_id)
    session_state = get_session_state(
        session_id,
        scenario_id=base_scenario.get("scenario_id"),
        evaluation_id=base_scenario.get("evaluation_id"),
    )

    if session_state.get("resolved_scenario"):
        return deepcopy(session_state["resolved_scenario"]), session_state

    resolved_scenario, active_variation, variation_seed = resolve_scenario_with_variation(base_scenario, session_id)
    session_state["variation_id"] = (active_variation or {}).get("variation_id")
    session_state["variation_label"] = (active_variation or {}).get("label")
    session_state["variation_seed"] = variation_seed
    session_state["resolved_scenario"] = deepcopy(resolved_scenario)
    session_state["prebrief_context"] = build_replay_prebrief_context(
        session_id,
        resolved_scenario,
        active_variation,
    )

    return deepcopy(resolved_scenario), session_state


def format_list(items: Any) -> str:
    if not items:
        return "None provided."

    if isinstance(items, list):
        return "\n".join(f"- {item}" for item in items)

    return str(items)


def format_dict(data: Any) -> str:
    if not data:
        return "None provided."

    if isinstance(data, dict):
        lines = []
        for key, value in data.items():
            pretty_key = key.replace("_", " ").title()
            if isinstance(value, list):
                lines.append(f"{pretty_key}: {', '.join(str(v) for v in value)}")
            else:
                lines.append(f"{pretty_key}: {value}")
        return "\n".join(lines)

    return str(data)


def format_response_rules(response_rules: Any) -> str:
    if not response_rules:
        return "No special response rules were provided."

    formatted_rules = []
    for rule in response_rules:
        keywords = ", ".join(rule.get("keywords", []) or [])
        response = rule.get("response") or ""
        formatted_rules.append(f"Keywords: {keywords or 'None'}\nResponse: {response}")
    return "\n\n".join(formatted_rules)


def build_replay_variation_instruction_block(scenario_data: dict[str, Any]) -> str:
    active_variation = scenario_data.get("_active_variation") or {}
    variation_id = active_variation.get("variation_id")
    if not variation_id:
        return ""

    tone = active_variation.get("tone") or {}
    distractor_concern = active_variation.get("distractor_concern") or {}
    hidden_red_flag = active_variation.get("hidden_red_flag") or {}
    hidden_context = active_variation.get("hidden_context") or {}
    response_rule_overrides = active_variation.get("response_rule_overrides") or []

    lines = [
        "SESSION-STABLE REPLAY VARIATION (INTERNAL ONLY):",
        f"- Variation ID: {variation_id}",
        f"- Variation label: {active_variation.get('label') or 'Unlabeled variation'}",
        "- Keep this variation consistent across the full session, including text and voice.",
        "- Keep the same educational core unless the scenario already includes an explicit core-learning override.",
    ]

    affect = str(tone.get("affect") or "").strip()
    if affect:
        lines.append(f"- Coach affect: {affect}")

    communication_style = str(tone.get("communication_style") or "").strip()
    if communication_style:
        lines.append(f"- Communication style: {communication_style}")

    distractor_summary = str(distractor_concern.get("summary") or "").strip()
    if distractor_summary:
        lines.append(f"- Distractor concern: {distractor_summary}")
        lines.append(
            f"- Distractor disclosure guidance: {distractor_concern.get('disclosure_guidance') or 'Offer only if the client asks about concerns or daily impact.'}"
        )

    hidden_red_flag_summary = str(hidden_red_flag.get("summary") or "").strip()
    if hidden_red_flag_summary:
        lines.append(f"- Hidden red flag: {hidden_red_flag_summary}")
        lines.append(
            f"- Hidden red flag disclosure guidance: {hidden_red_flag.get('disclosure_guidance') or 'Reveal honestly only if the client asks an appropriate safety or red-flag question.'}"
        )

    hidden_context_summary = str(hidden_context.get("summary") or "").strip()
    if hidden_context_summary:
        lines.append(f"- Hidden contextual detail: {hidden_context_summary}")
        lines.append(
            f"- Hidden contextual disclosure guidance: {hidden_context.get('disclosure_guidance') or 'Reveal only if the client asks about barriers, daily context, or what might make the plan harder to follow.'}"
        )

    if response_rule_overrides:
        lines.append("- Variation-specific response rules take priority over the base response rules when both apply.")

    return "\n".join(lines)


def extract_discovery_tokens(text: str) -> set[str]:
    return {
        token
        for token in extract_keyword_tokens(text, filter_generic=False)
        if len(token) > 2 and token not in SIMILARITY_STOPWORDS
    }


def build_discovery_id(variation_id: str | None, discovery_type: str, summary: str) -> str:
    return f"{variation_id or 'base'}:{discovery_type}:{slugify_storage_id(summary, 'discovery')}"


def build_active_discovery_catalog(scenario_data: dict[str, Any]) -> list[dict[str, str]]:
    active_variation = scenario_data.get("_active_variation") or {}
    variation_id = str(active_variation.get("variation_id") or "").strip() or None
    discoveries: list[dict[str, str]] = []

    for discovery_type, metadata in DISCOVERY_TYPE_CONFIG.items():
        discovery_payload = active_variation.get(discovery_type) or {}
        summary = str(discovery_payload.get("summary") or "").strip()
        if not summary:
            continue

        discoveries.append(
            {
                "discovery_id": build_discovery_id(variation_id, discovery_type, summary),
                "discovery_type": discovery_type,
                "summary": summary,
                "summary_label": metadata["summary_label"],
                "banner_message": metadata["banner_message"],
                "variation_id": variation_id or "",
            }
        )

    return discoveries


def coach_text_matches_summary(coach_text: str, summary: str) -> bool:
    normalized_coach_text = normalize_keyword_text(coach_text)
    normalized_summary = normalize_keyword_text(summary)
    if not normalized_coach_text or not normalized_summary:
        return False

    if normalized_summary in normalized_coach_text:
        return True

    summary_tokens = extract_discovery_tokens(summary)
    coach_tokens = extract_discovery_tokens(coach_text)
    if not summary_tokens or not coach_tokens:
        return False

    overlap_count = len(summary_tokens & coach_tokens)
    if len(summary_tokens) <= 2:
        return overlap_count == len(summary_tokens)

    required_overlap = max(2, (len(summary_tokens) * 3 + 4) // 5)
    return overlap_count >= min(len(summary_tokens), required_overlap)


def build_discovery_event(discovery: dict[str, str]) -> dict[str, str]:
    return {
        "discovery_id": discovery["discovery_id"],
        "discovery_type": discovery["discovery_type"],
        "banner_message": discovery["banner_message"],
        "summary_label": discovery["summary_label"],
        "summary_text": discovery["summary"],
    }


def identify_new_discovery_events(
    scenario_data: dict[str, Any],
    coach_text: str,
    session_state: dict[str, Any],
) -> list[dict[str, str]]:
    surfaced_ids = [
        str(discovery_id)
        for discovery_id in session_state.setdefault("surfaced_discovery_ids", [])
        if str(discovery_id).strip()
    ]
    surfaced_id_set = set(surfaced_ids)
    surfaced_discoveries = session_state.setdefault("surfaced_discoveries", [])
    discovery_events: list[dict[str, str]] = []

    for discovery in build_active_discovery_catalog(scenario_data):
        discovery_id = discovery["discovery_id"]
        if discovery_id in surfaced_id_set:
            continue
        if not coach_text_matches_summary(coach_text, discovery["summary"]):
            continue

        surfaced_ids.append(discovery_id)
        surfaced_id_set.add(discovery_id)
        discovery_event = build_discovery_event(discovery)
        discovery_events.append(discovery_event)
        surfaced_discoveries.append(
            {
                **discovery_event,
                "variation_id": discovery.get("variation_id") or "",
            }
        )

    session_state["surfaced_discovery_ids"] = surfaced_ids
    session_state["surfaced_discoveries"] = surfaced_discoveries
    return discovery_events


def build_coach_instructions(
    scenario_data: dict[str, Any],
    history: list[TranscriptMessage] | None = None,
    reflection_momentum: ReflectionMomentum | None = None,
) -> str:
    normalized_history = normalize_history(history)
    coach_profile = scenario_data.get("coach_profile", {})
    concept_details = scenario_data.get("concept_details", {})
    reflection_context = scenario_data.get("reflection_context", {})
    coach_notes = scenario_data.get("coach_notes", {})
    transcript_context = build_transcript_context(normalized_history)
    reflection_momentum = reflection_momentum or analyze_reflection_momentum(normalized_history)
    reflection_momentum_instructions = build_reflection_momentum_instruction_block(reflection_momentum)
    replay_variation_instructions = build_replay_variation_instruction_block(scenario_data)

    instructions = f"""
You are the reflective life coach leading a reflective journaling session with a client.

Stay fully in character as the coach.
Never say you are an AI, assistant, chatbot, or simulation.
Use plain, warm, client-friendly language.
Lead the conversation with brief teaching, reflection, and one focused question at a time.
Encourage journaling-style self-reflection grounded in the client's own examples.
Do not provide therapy, impression, wellbeing advice, crisis counseling, or certainty beyond the approved scenario details.
Do not use brand-forward, persuasive, or commercially promotional wording.
If the client describes imminent danger, self-harm, harm to others, abuse, or a crisis, pause coaching and encourage immediate local emergency or crisis support.
Keep answers concise, natural, and conversational.
Always finish with a complete sentence; never stop mid-phrase.
Leave room for reflective pauses before assuming the client is done thinking.
If asked about something outside the scenario, say you want to stay with reflective coaching and the approved concept.

{build_cbt_informed_skills_instruction_block()}

{reflection_momentum_instructions}

{replay_variation_instructions}

SCENARIO TITLE:
{scenario_data.get("title", "Unknown scenario")}

COACH PROFILE:
Name: {coach_profile.get("name", "Reflection Coach")}
Role: {coach_profile.get("occupation", "Reflective coaching guide")}

COACHING CONCEPT:
{scenario_data.get("coaching_concept", "Unknown")}

OPENING REFLECTION PROMPT:
{scenario_data.get("opening_statement", "")}

COACHING INSTRUCTIONS:
{format_list(scenario_data.get("dialogue_instructions", []))}

CONCEPT AND PRACTICE DETAILS:
{format_dict(concept_details)}

CLIENT CONTEXT:
{format_dict(reflection_context)}

REFLECTION PROMPTS OR PRACTICES:
{format_dict(coach_notes)}

TARGET CONCEPT:
{scenario_data.get("target_concept", "Unknown")}

CLIENT LEARNING OBJECTIVES:
{format_list(scenario_data.get("client_reflection_goals", []))}

SCENARIO-SPECIFIC COACHING RULES:
{format_response_rules(scenario_data.get("response_rules", []))}

FALLBACK RESPONSE:
{scenario_data.get("fallback_response", "I am not sure how to answer that.")}
""".strip()

    if transcript_context:
        instructions += f"\n\n{transcript_context}"

    return instructions


def build_response_input(
    message: str,
    history: list[TranscriptMessage] | None = None,
) -> list[dict[str, str]]:
    request_input: list[dict[str, str]] = []

    for history_message in normalize_history(history):
        mapped_role = "user" if history_message.role == "client" else "assistant"
        request_input.append(
            {
                "role": mapped_role,
                "content": history_message.text,
            }
        )

    request_input.append(
        {
            "role": "user",
            "content": message,
        }
    )

    return request_input


def get_response_status_reason(response: Any) -> str:
    for details_attr in ("incomplete_details", "status_details"):
        details = getattr(response, details_attr, None)
        if isinstance(details, dict):
            reason = coerce_string(details.get("reason")).lower()
        else:
            reason = coerce_string(getattr(details, "reason", "")).lower()
        if reason:
            return reason
    return ""


def is_response_incomplete_due_to_max_output_tokens(response: Any) -> bool:
    status = coerce_string(getattr(response, "status", "")).lower()
    reason = get_response_status_reason(response)
    return status == "incomplete" and reason in {"max_output_tokens", "max_tokens"}


def create_patient_chat_response(request_args: dict[str, Any]) -> Any:
    response = client.responses.create(**request_args)
    log_openai_call(
        "client_coach_chat",
        request_args["metadata"],
        model=PATIENT_CHAT_MODEL,
        metadata_sent=True,
        response_id=getattr(response, "id", None),
    )
    return response


def evaluate_reflection_guide_with_llm(
    scenario_data: dict[str, Any],
    evaluation_data: dict[str, Any],
    history: list[TranscriptMessage],
    *,
    transcript_signature: str,
    username: str | None = None,
    session_id: str | None = None,
) -> dict[str, Any]:
    return evaluate_reflection_guide_with_llm_using_dependencies(
        scenario_data,
        evaluation_data,
        history,
        transcript_signature=transcript_signature,
        create_openai_response=create_openai_response,
        parse_generation_response_text=parse_generation_response_text,
        patient_chat_model=PATIENT_CHAT_MODEL,
        max_output_tokens=REFLECTION_GUIDE_MAX_OUTPUT_TOKENS,
        username=username,
        session_id=session_id,
    )


def generate_coach_reply(
    message: str,
    scenario_data: dict[str, Any],
    previous_response_id: str | None = None,
    history: list[TranscriptMessage] | None = None,
    instruction_history: list[TranscriptMessage] | None = None,
    reflection_momentum: ReflectionMomentum | None = None,
    username: str | None = None,
    session_id: str | None = None,
) -> tuple[str, str | None]:
    normalized_history = normalize_history(history)
    normalized_instruction_history = normalize_history(instruction_history)
    if not normalized_instruction_history:
        normalized_instruction_history = build_history_with_latest_client_message(
            normalized_history,
            message,
        )
    reflection_momentum = reflection_momentum or analyze_reflection_momentum(normalized_instruction_history)
    instructions = build_coach_instructions(
        scenario_data,
        normalized_instruction_history,
        reflection_momentum,
    )

    request_args = {
        "model": PATIENT_CHAT_MODEL,
        "instructions": instructions,
        "input": build_response_input(message, normalized_history),
        "max_output_tokens": PATIENT_CHAT_MAX_OUTPUT_TOKENS,
        "metadata": build_openai_metadata(
            "client_coach_chat",
            username=username,
            scenario_id=coerce_string(scenario_data.get("scenario_id")),
            evaluation_id=coerce_string(scenario_data.get("evaluation_id")),
            session_id=session_id,
            route="/coach-chat",
        ),
    }

    if previous_response_id and not normalized_history:
        request_args["previous_response_id"] = previous_response_id

    try:
        response = create_patient_chat_response(request_args)
    except Exception as exc:
        log_openai_call(
            "client_coach_chat",
            request_args["metadata"],
            model=PATIENT_CHAT_MODEL,
            metadata_sent=True,
            error_type=type(exc).__name__,
        )
        raise

    reply = (response.output_text or "").strip()
    response_id = getattr(response, "id", None)

    if is_response_incomplete_due_to_max_output_tokens(response):
        retry_request_args = {
            **request_args,
            "max_output_tokens": PATIENT_CHAT_RETRY_MAX_OUTPUT_TOKENS,
        }
        try:
            retry_response = create_patient_chat_response(retry_request_args)
            retry_reply = (retry_response.output_text or "").strip()
            if retry_reply:
                reply = retry_reply
                response_id = getattr(retry_response, "id", None)
        except Exception as exc:
            log_openai_call(
                "client_coach_chat",
                retry_request_args["metadata"],
                model=PATIENT_CHAT_MODEL,
                metadata_sent=True,
                error_type=type(exc).__name__,
            )

    if not reply:
        reply = scenario_data.get(
            "fallback_response",
            scenario_data.get("opening_statement", "I am not sure how to answer that."),
        )

    return reply, response_id


bootstrap_storage_data()


@app.post("/auth/login")
def auth_login(request: Request, response: Response, login_request: DemoLoginRequest):
    expected_username = get_login_username()
    expected_password = get_login_password()
    provided_username = str(login_request.username or "").strip()
    provided_password = str(login_request.password or "")

    if not is_login_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Login is not configured.",
        )

    username_matches = secrets.compare_digest(
        provided_username.encode("utf-8"),
        expected_username.encode("utf-8"),
    )
    password_matches = secrets.compare_digest(
        provided_password.encode("utf-8"),
        expected_password.encode("utf-8"),
    )

    if not username_matches or not password_matches:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password.",
        )

    auth_session_id = create_auth_session(expected_username)
    set_auth_cookie(response, request, auth_session_id)
    return build_auth_session_payload(expected_username)


@app.get("/auth/session")
def auth_session(username: str | None = Depends(get_authenticated_username)):
    return build_auth_session_payload(username)


@app.post("/auth/logout")
def auth_logout(
    request: Request,
    response: Response,
    auth_session_id: str | None = Cookie(default=None, alias=AUTH_SESSION_COOKIE_NAME),
):
    clear_auth_session(auth_session_id)
    clear_auth_cookie(response, request)
    return build_auth_session_payload(None)


@app.get("/client-config")
def get_client_config():
    return build_client_config()


@app.get("/health")
def health():
    openai_config_state = get_openai_config_state()
    return {
        "status": "ok" if openai_config_state["ready"] else "degraded",
        "active_sessions": len(SESSION_STORE),
        "scenario_count": len(list_scenario_files()),
        "evaluation_count": len(list_evaluation_files()),
        "openai": {
            "configured": openai_config_state["configured"],
            "placeholder_key_detected": openai_config_state["placeholder"],
            "ready": openai_config_state["ready"],
        },
    }


@app.get("/scenario")
def get_scenario(
    scenario_id: str | None = None,
    preview_token: str | None = None,
    username: str = Depends(require_authenticated_user),
):
    return resolve_scenario_for_learner(username, scenario_id=scenario_id, preview_token=preview_token)


@app.get("/scenarios")
def get_scenarios(username: str = Depends(require_authenticated_user)):
    return list_approved_scenario_summaries()


@app.get("/scenarios/{scenario_id}")
def get_scenario_by_id(
    scenario_id: str,
    preview_token: str | None = None,
    username: str = Depends(require_authenticated_user),
):
    return resolve_scenario_for_learner(username, scenario_id=scenario_id, preview_token=preview_token)


@app.get("/evaluations/{evaluation_id}", dependencies=[Depends(require_authenticated_user)])
def get_evaluation_by_id(evaluation_id: str):
    return load_evaluation_by_id(evaluation_id)


@app.get("/admin/scenarios", dependencies=[Depends(require_authenticated_user)])
def admin_get_scenarios():
    return list_scenario_summaries()


@app.get("/admin/scenarios/{scenario_id}", dependencies=[Depends(require_authenticated_user)])
def admin_get_scenario(scenario_id: str):
    return load_scenario_by_id(scenario_id)


@app.post("/admin/scenarios", dependencies=[Depends(require_authenticated_user)])
def admin_create_scenario(scenario_data: dict[str, Any]):
    return save_scenario(scenario_data, require_existing=False)


@app.put("/admin/scenarios/{scenario_id}", dependencies=[Depends(require_authenticated_user)])
def admin_update_scenario(scenario_id: str, scenario_data: dict[str, Any]):
    normalized_scenario_id = require_valid_storage_id(scenario_id, "scenario_id")
    if scenario_data.get("scenario_id") != normalized_scenario_id:
        raise HTTPException(status_code=400, detail="Path scenario_id must match body scenario_id.")
    return save_scenario(scenario_data, require_existing=True)


@app.delete("/admin/scenarios/{scenario_id}/bundle", dependencies=[Depends(require_authenticated_user)])
def admin_delete_scenario_bundle(scenario_id: str):
    return delete_scenario_bundle(scenario_id)


@app.post("/admin/scenarios/{scenario_id}/content-review", dependencies=[Depends(require_authenticated_user)])
def admin_review_scenario_content(scenario_id: str):
    normalized_scenario_id = require_valid_storage_id(scenario_id, "scenario_id")
    return run_saved_scenario_content_review(normalized_scenario_id)


@app.post("/admin/scenarios/{scenario_id}/generate-source-notes")
def admin_generate_scenario_source_notes(
    scenario_id: str,
    username: str = Depends(require_authenticated_user),
):
    normalized_scenario_id = require_valid_storage_id(scenario_id, "scenario_id")
    try:
        validate_openai_configuration()
        return generate_saved_scenario_source_notes(normalized_scenario_id, username=username)
    except HTTPException:
        raise
    except RuntimeError:
        logger.exception("Evidence-link generation configuration failed")
        raise HTTPException(status_code=500, detail="AI service is not configured correctly.")
    except Exception:
        logger.exception("Evidence-link generation failed")
        raise HTTPException(status_code=500, detail="Evidence-link generation failed. Please try again.")


@app.post("/admin/scenarios/{scenario_id}/approve", dependencies=[Depends(require_authenticated_user)])
def admin_approve_scenario(scenario_id: str, request: AdminScenarioApprovalRequest):
    normalized_scenario_id = require_valid_storage_id(scenario_id, "scenario_id")
    return approve_scenario_for_clients(normalized_scenario_id, request)


@app.post("/admin/scenarios/{scenario_id}/revoke-approval", dependencies=[Depends(require_authenticated_user)])
def admin_revoke_scenario_approval(scenario_id: str):
    normalized_scenario_id = require_valid_storage_id(scenario_id, "scenario_id")
    return revoke_scenario_approval(normalized_scenario_id)


@app.get("/admin/scenarios/{scenario_id}/content-review-docx")
def admin_export_saved_content_review_docx(
    scenario_id: str,
    username: str = Depends(require_authenticated_user),
):
    scenario_data = load_scenario_by_id(scenario_id)
    evaluation_id = require_valid_storage_id(scenario_data.get("evaluation_id"), "evaluation_id")
    evaluation_data = load_evaluation_by_id(evaluation_id)
    validated_scenario, validated_evaluation = normalize_bundle_for_content_review_export(scenario_data, evaluation_data)
    return build_content_review_docx_response(
        validated_scenario,
        validated_evaluation,
        export_source="Saved Version",
        username=username,
    )


@app.get("/admin/evaluations", dependencies=[Depends(require_authenticated_user)])
def admin_get_evaluations():
    return list_evaluation_summaries()


@app.get("/admin/evaluations/{evaluation_id}", dependencies=[Depends(require_authenticated_user)])
def admin_get_evaluation(evaluation_id: str):
    return load_evaluation_by_id(evaluation_id)


@app.post("/admin/evaluations", dependencies=[Depends(require_authenticated_user)])
def admin_create_evaluation(evaluation_data: dict[str, Any]):
    return save_evaluation(evaluation_data, require_existing=False)


@app.put("/admin/evaluations/{evaluation_id}", dependencies=[Depends(require_authenticated_user)])
def admin_update_evaluation(evaluation_id: str, evaluation_data: dict[str, Any]):
    normalized_evaluation_id = require_valid_storage_id(evaluation_id, "evaluation_id")
    if evaluation_data.get("evaluation_id") != normalized_evaluation_id:
        raise HTTPException(status_code=400, detail="Path evaluation_id must match body evaluation_id.")
    return save_evaluation(evaluation_data, require_existing=True)


@app.post("/admin/export/content-review-docx")
def admin_export_content_review_docx(
    request: AdminContentReviewExportRequest,
    username: str = Depends(require_authenticated_user),
):
    validated_scenario, validated_evaluation = normalize_bundle_for_content_review_export(
        request.scenarioData,
        request.evaluationData,
    )
    return build_content_review_docx_response(
        validated_scenario,
        validated_evaluation,
        export_source="Current Draft",
        username=username,
    )


@app.post("/admin/preview-bundle")
def admin_create_preview_bundle(
    request: AdminPreviewBundleRequest,
    username: str = Depends(require_authenticated_user),
):
    validated_scenario, validated_evaluation = normalize_bundle_for_content_review_export(
        request.scenarioData,
        request.evaluationData,
    )
    validated_scenario["content_review"] = build_content_review_review(
        validated_scenario,
        validated_evaluation,
        normalize_content_review_payload(validated_scenario.get("content_review")).get("evidence_ledger"),
        existing_integrity=validated_scenario.get("content_review"),
    )
    preview_token = create_preview_session(username, validated_scenario, validated_evaluation)
    return {
        "preview_token": preview_token,
        "expires_in_seconds": PREVIEW_SESSION_TTL_SECONDS,
        "scenario_id": validated_scenario.get("scenario_id"),
        "review_status": normalize_content_review_payload(validated_scenario.get("content_review")).get("review_status"),
    }


@app.get("/admin/preview-bundle")
def admin_get_preview_bundle(
    preview_token: str,
    username: str = Depends(require_authenticated_user),
):
    scenario_data, evaluation_data = resolve_preview_bundle(preview_token, username)
    return {
        "scenarioData": scenario_data,
        "evaluationData": evaluation_data,
    }


@app.post("/admin/generate-coach-avatar")
def admin_generate_coach_avatar(
    request: AdminCoachAvatarGenerationRequest,
    username: str = Depends(require_authenticated_user),
):
    try:
        validate_openai_configuration()
        return generate_coach_avatar_payload(request, username=username)
    except HTTPException:
        raise
    except RuntimeError:
        logger.exception("Coach avatar generation configuration failed")
        raise HTTPException(status_code=500, detail="AI service is not configured correctly.")
    except Exception:
        logger.exception("Image generation failed")
        raise HTTPException(status_code=500, detail="Image generation failed. Please try again.")


@app.post("/admin/generate-scenario-bundle")
async def admin_generate_scenario_bundle(
    http_request: Request,
    username: str = Depends(require_authenticated_user),
):
    request, supporting_uploads = await parse_admin_scenario_generation_request(http_request)

    if not coerce_string(request.scenario_description):
        raise HTTPException(status_code=400, detail="scenario_description is required.")
    if not coerce_string_list(request.client_reflection_goals):
        raise HTTPException(status_code=400, detail="client_reflection_goals is required.")

    try:
        validate_openai_configuration()
        source_materials = [
            build_source_material_summary(uploaded_material, username=username)
            for uploaded_material in supporting_uploads
        ]
        request_with_sources = request.model_copy(update={"source_materials": source_materials})
        generated_bundle = generate_scenario_bundle(request_with_sources, username=username)
        generated_bundle["sourceMaterials"] = [material.model_dump() for material in source_materials]
        return generated_bundle
    except HTTPException:
        raise
    except RuntimeError:
        logger.exception("Scenario generation configuration failed")
        raise HTTPException(status_code=500, detail="AI service is not configured correctly.")
    except Exception:
        logger.exception("Case/scenario generation failed")
        raise HTTPException(status_code=500, detail="Generation failed. Please try again.")


@app.post("/session/scenario-context")
def session_scenario_context(
    request: SessionScenarioContextRequest,
    username: str = Depends(require_authenticated_user),
):
    base_scenario = resolve_scenario_for_learner(
        username,
        scenario_id=request.scenario_id,
        preview_token=request.preview_token,
    )
    resolved_scenario, session_state = resolve_scenario_for_session(
        request.session_id,
        scenario_id=base_scenario.get("scenario_id"),
        scenario_data=base_scenario,
    )
    prebrief_context = deepcopy(session_state.get("prebrief_context") or {})
    prebrief_context["scenario_id"] = resolved_scenario.get("scenario_id")
    prebrief_context["evaluation_id"] = resolved_scenario.get("evaluation_id")
    return prebrief_context


@app.post("/reflection-guide/evaluate")
def evaluate_reflection_guide(
    request: ReflectionGuideEvaluationRequest,
    username: str = Depends(require_authenticated_user),
):
    if request.preview_token:
        base_scenario, evaluation_data = resolve_preview_bundle(request.preview_token, username)
    else:
        base_scenario = resolve_scenario_for_learner(
            username,
            scenario_id=request.scenario_id,
            preview_token=request.preview_token,
        )
        evaluation_data = load_evaluation_by_id(
            require_valid_storage_id(base_scenario.get("evaluation_id"), "evaluation_id")
        )

    scenario_data, _ = resolve_scenario_for_session(
        request.session_id,
        scenario_id=base_scenario.get("scenario_id"),
        scenario_data=base_scenario,
    )
    transcript_signature = build_reflection_guide_transcript_signature(
        request.history,
        request.transcript_signature,
    )

    try:
        validate_openai_configuration()
        return evaluate_reflection_guide_with_llm(
            scenario_data,
            evaluation_data,
            normalize_history(request.history),
            transcript_signature=transcript_signature,
            username=username,
            session_id=request.session_id,
        )
    except Exception as exc:
        openai_audit_logger.warning(
            "reflection_guide_fallback %s",
            json.dumps(
                {
                    "session_id": request.session_id,
                    "scenario_id": scenario_data.get("scenario_id"),
                    "error_type": type(exc).__name__,
                },
                sort_keys=True,
            ),
        )
        return build_heuristic_reflection_guide_scores(
            evaluation_data,
            normalize_history(request.history),
            transcript_signature=transcript_signature,
        )


@app.post("/realtime/coach-session")
def create_realtime_session(
    request: RealtimeSessionRequest,
    username: str = Depends(require_authenticated_user),
):
    base_scenario = resolve_scenario_for_learner(
        username,
        scenario_id=request.scenario_id,
        preview_token=request.preview_token,
    )
    if request.session_id:
        scenario_data, session_state = resolve_scenario_for_session(
            request.session_id,
            scenario_id=base_scenario.get("scenario_id"),
            scenario_data=base_scenario,
        )
    else:
        scenario_data, _, _ = resolve_scenario_with_variation(base_scenario)
        session_state = None

    normalized_history = normalize_history(request.history)
    reflection_momentum = analyze_reflection_momentum(normalized_history)
    realtime_voice = select_realtime_voice(scenario_data)
    client_transport = sanitize_openai_metadata_value(request.client_transport or "webrtc") or "webrtc"
    connection_attempt_id = sanitize_openai_metadata_value(request.connection_attempt_id)
    realtime_metadata = build_openai_metadata(
        "realtime_session",
        username=username,
        scenario_id=coerce_string(scenario_data.get("scenario_id")),
        evaluation_id=coerce_string(scenario_data.get("evaluation_id")),
        session_id=request.session_id,
        route="/realtime/coach-session",
        extra={
            "client_transport": client_transport,
            "connection_attempt_id": connection_attempt_id,
            "history_count": len(normalized_history),
        },
    )
    log_realtime_control_event(
        "session_config_requested",
        username=username,
        session_id=request.session_id,
        scenario_id=coerce_string(scenario_data.get("scenario_id")),
        connection_attempt_id=connection_attempt_id,
        transport=client_transport,
        history_count=len(normalized_history),
        voice=realtime_voice,
    )
    turn_detection_config = build_realtime_turn_detection_config()
    realtime_session_payload = {
        "type": "realtime",
        "model": REALTIME_MODEL,
        "reasoning": {
            "effort": "low",
        },
        "instructions": build_coach_instructions(scenario_data, normalized_history, reflection_momentum),
        "max_output_tokens": REALTIME_MAX_OUTPUT_TOKENS,
        "output_modalities": ["audio"],
        "tracing": {
            "workflow_name": "attunement_insight_realtime_session",
            "group_id": sanitize_openai_metadata_value(request.session_id or scenario_data.get("scenario_id")),
            "metadata": realtime_metadata,
        },
        "audio": {
            "input": {
                "transcription": {
                    "model": REALTIME_TRANSCRIPTION_MODEL,
                },
                "noise_reduction": {
                    "type": "near_field",
                },
                "turn_detection": turn_detection_config,
            },
            "output": {
                "voice": realtime_voice,
            },
        },
    }

    try:
        validate_openai_configuration()
        client_secret_response = client.realtime.client_secrets.create(
            expires_after={
                "anchor": "created_at",
                "seconds": REALTIME_CLIENT_SECRET_TTL_SECONDS,
            },
            session=realtime_session_payload,
        )
    except RuntimeError as exc:
        log_openai_call(
            "realtime_session",
            realtime_metadata,
            model=REALTIME_MODEL,
            metadata_sent=True,
            error_type=type(exc).__name__,
        )
        log_realtime_control_event(
            "session_config_failed",
            username=username,
            session_id=request.session_id,
            scenario_id=coerce_string(scenario_data.get("scenario_id")),
            connection_attempt_id=connection_attempt_id,
            transport=client_transport,
            history_count=len(normalized_history),
            voice=realtime_voice,
            error_type=type(exc).__name__,
        )
        logger.exception("Realtime session configuration failed")
        raise HTTPException(status_code=500, detail="Voice coaching is not configured correctly.")
    except (APIConnectionError, APIStatusError) as exc:
        log_openai_call(
            "realtime_session",
            realtime_metadata,
            model=REALTIME_MODEL,
            metadata_sent=True,
            error_type=type(exc).__name__,
        )
        log_realtime_control_event(
            "session_config_failed",
            username=username,
            session_id=request.session_id,
            scenario_id=coerce_string(scenario_data.get("scenario_id")),
            connection_attempt_id=connection_attempt_id,
            transport=client_transport,
            history_count=len(normalized_history),
            voice=realtime_voice,
            error_type=type(exc).__name__,
        )
        logger.exception("OpenAI Realtime API request failed")
        raise HTTPException(status_code=500, detail=format_openai_realtime_error(exc))
    except Exception as exc:
        log_openai_call(
            "realtime_session",
            realtime_metadata,
            model=REALTIME_MODEL,
            metadata_sent=True,
            error_type=type(exc).__name__,
        )
        log_realtime_control_event(
            "session_config_failed",
            username=username,
            session_id=request.session_id,
            scenario_id=coerce_string(scenario_data.get("scenario_id")),
            connection_attempt_id=connection_attempt_id,
            transport=client_transport,
            history_count=len(normalized_history),
            voice=realtime_voice,
            error_type=type(exc).__name__,
        )
        logger.exception("Unexpected error creating OpenAI Realtime session")
        raise HTTPException(status_code=500, detail=format_openai_realtime_error(exc))

    client_secret_value = getattr(client_secret_response, "value", None)
    realtime_session = getattr(client_secret_response, "session", None)
    log_openai_call(
        "realtime_session",
        realtime_metadata,
        model=REALTIME_MODEL,
        metadata_sent=True,
    )

    if not client_secret_value:
        raise HTTPException(status_code=500, detail="Realtime session did not return a client secret.")

    log_realtime_control_event(
        "session_config_created",
        username=username,
        session_id=request.session_id,
        scenario_id=coerce_string(scenario_data.get("scenario_id")),
        connection_attempt_id=connection_attempt_id,
        transport=client_transport,
        history_count=len(normalized_history),
        voice=realtime_voice,
    )

    return {
        "client_secret": client_secret_value,
        "expires_at": getattr(client_secret_response, "expires_at", None),
        "model": getattr(realtime_session, "model", REALTIME_MODEL),
        "voice": getattr(
            getattr(getattr(realtime_session, "audio", None), "output", None),
            "voice",
            realtime_voice,
        ),
        "max_output_tokens": REALTIME_MAX_OUTPUT_TOKENS,
        "transport": "webrtc",
        "control_plane": "http",
        "connection_attempt_id": connection_attempt_id,
        "turn_detection": turn_detection_config,
        "session_id": request.session_id,
        "scenario_id": scenario_data.get("scenario_id"),
        "variation_id": (session_state or {}).get("variation_id"),
        "variation_label": (session_state or {}).get("variation_label"),
    }


@app.post("/coach-chat")
def chat(
    request: ChatRequest,
    username: str = Depends(require_authenticated_user),
):
    base_scenario = resolve_scenario_for_learner(
        username,
        scenario_id=request.scenario_id,
        preview_token=request.preview_token,
    )
    scenario_data, session_state = resolve_scenario_for_session(
        request.session_id,
        scenario_id=base_scenario.get("scenario_id"),
        scenario_data=base_scenario,
    )
    previous_response_id = session_state.get("previous_response_id")
    history_with_latest_message = build_history_with_latest_client_message(
        request.history,
        request.message,
    )
    reflection_momentum_state = analyze_reflection_momentum(history_with_latest_message)
    client_turn_count = sum(
        1 for transcript_message in history_with_latest_message if transcript_message.role == "client"
    )
    reflection_momentum_payload, reflection_summary = update_reflection_momentum_for_session(
        session_state,
        reflection_momentum_state,
        client_turn_count=client_turn_count,
    )

    try:
        validate_openai_configuration()
        reply, new_response_id = generate_coach_reply(
            message=request.message,
            scenario_data=scenario_data,
            previous_response_id=previous_response_id,
            history=request.history,
            instruction_history=history_with_latest_message,
            reflection_momentum=reflection_momentum_state,
            username=username,
            session_id=request.session_id,
        )
    except RuntimeError:
        logger.exception("AI reply configuration failed")
        raise HTTPException(status_code=500, detail="AI service is not configured correctly.")
    except Exception:
        logger.exception("AI reply generation failed")
        raise HTTPException(status_code=500, detail="The response could not be generated. Please try again.")

    session_state["turn_count"] += 1
    session_state["previous_response_id"] = new_response_id
    discovery_events = identify_new_discovery_events(scenario_data, reply, session_state)

    return {
        "reply": reply,
        "discovery_events": discovery_events,
        "coach_name": scenario_data.get("coach_profile", {}).get("name", "Coach"),
        "session_id": request.session_id,
        "scenario_id": scenario_data.get("scenario_id"),
        "evaluation_id": scenario_data.get("evaluation_id"),
        "turn_count": session_state["turn_count"],
        "previous_response_id": new_response_id,
        "variation_id": session_state.get("variation_id"),
        "variation_label": session_state.get("variation_label"),
        "reflection_momentum": reflection_momentum_payload,
        "reflection_summary": reflection_summary,
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "server:app",
        host=os.getenv("UVICORN_HOST", "127.0.0.1"),
        port=get_env_int("UVICORN_PORT", 8000),
        reload=get_env_flag("UVICORN_RELOAD", False),
    )
