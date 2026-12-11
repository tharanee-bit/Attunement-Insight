from copy import deepcopy
from typing import Any

from attunement_insight_backend.config import unique_strings
from attunement_insight_backend.normalization import (
    coerce_object,
    coerce_string,
    coerce_string_list,
    normalize_keyword_text,
)


def slugify_storage_id(value: str | None, fallback: str) -> str:
    import re

    slug = re.sub(r"[^a-z0-9]+", "_", str(value or "").lower().strip())
    slug = re.sub(r"_+", "_", slug).strip("_")
    return slug or fallback


def normalize_content_review_keys(content_review: Any) -> dict[str, Any]:
    normalized = coerce_object(content_review)
    legacy_attestation = normalized.pop("faculty_attestation", None)
    if legacy_attestation is not None and "content_attestation" not in normalized:
        normalized["content_attestation"] = legacy_attestation
    return normalized


def normalize_concept_details_keys(value: Any) -> dict[str, Any]:
    source = coerce_object(value)
    if not source:
        return {}

    normalized = dict(source)
    if "concept_summary" not in normalized:
        normalized["concept_summary"] = coerce_string(source.get("concept_summary"))
    if "practice_prompt" not in normalized:
        normalized["practice_prompt"] = coerce_string(source.get("practice_prompt"))
    if "practice_steps" not in normalized:
        normalized["practice_steps"] = unique_strings(coerce_string_list(source.get("practice_steps")))
    if "common_barriers" not in normalized:
        normalized["common_barriers"] = unique_strings(coerce_string_list(source.get("common_barriers")))
    if "reflection_boundaries" not in normalized:
        normalized["reflection_boundaries"] = unique_strings(coerce_string_list(source.get("reflection_boundaries")))
    if "success_signals" not in normalized:
        normalized["success_signals"] = coerce_string_list(source.get("success_signals"))

    return normalized


def normalize_reflection_context_keys(value: Any) -> dict[str, Any]:
    source = coerce_object(value)
    if not source:
        return {}

    normalized = dict(source)
    if "life_context" not in normalized:
        normalized["life_context"] = coerce_string(source.get("life_context"))
    if "current_pattern" not in normalized:
        normalized["current_pattern"] = coerce_string(source.get("current_pattern"))
    if "likely_barriers" not in normalized:
        normalized["likely_barriers"] = unique_strings(coerce_string_list(source.get("likely_barriers")))
    if "relevant_supports" not in normalized:
        normalized["relevant_supports"] = coerce_string_list(source.get("relevant_supports"))
    if "preferred_practice_context" not in normalized:
        normalized["preferred_practice_context"] = coerce_string(source.get("preferred_practice_context"))

    return normalized


def normalize_coach_notes_keys(value: Any) -> dict[str, Any]:
    source = coerce_object(value)
    if not source:
        return {}

    normalized = dict(source)
    if "general" not in normalized:
        normalized["general"] = coerce_string(source.get("general"))
    if "boundaries" not in normalized:
        normalized["boundaries"] = coerce_string(source.get("boundaries"))
    if "encouragement_style" not in normalized:
        normalized["encouragement_style"] = coerce_string(
            source.get("encouragement_style") or source.get("general")
        )
    if "pacing_notes" not in normalized:
        normalized["pacing_notes"] = coerce_string(source.get("pacing_notes"))
    if "escalation_boundary" not in normalized:
        normalized["escalation_boundary"] = coerce_string(source.get("escalation_boundary"))

    for legacy_key in (
        "vitals",
        "heent",
        "cardiovascular",
        "respiratory",
        "abdominal",
        "extremities",
        "neurologic",
        "skin",
        "musculoskeletal",
    ):
        normalized.pop(legacy_key, None)

    return normalized


def normalize_stored_scenario_payload(payload: dict[str, Any]) -> dict[str, Any]:
    migrated = deepcopy(coerce_object(payload))
    coach_profile = coerce_object(migrated.get("coach_profile"))
    retired_default_name = "AI " + "Life Coach"
    if coerce_string(coach_profile.get("name")) == retired_default_name:
        coach_profile["name"] = "Reflection Coach"
        migrated["coach_profile"] = coach_profile
    if "content_review" in migrated:
        migrated["content_review"] = normalize_content_review_keys(migrated["content_review"])
    if "concept_details" in migrated:
        migrated["concept_details"] = normalize_concept_details_keys(migrated["concept_details"])
    if "reflection_context" in migrated:
        migrated["reflection_context"] = normalize_reflection_context_keys(migrated["reflection_context"])
    if "coach_notes" in migrated:
        migrated["coach_notes"] = normalize_coach_notes_keys(migrated["coach_notes"])
    return migrated


LEGACY_REFLECTION_SECTION_IDS = {
    "practice_commitment",
    "repair_practice",
    "relationship_practice",
    "scenario_specific_reflection",
}
LEGACY_REFLECTION_SECTION_TITLES = {
    "practice commitment",
    "repair practice",
    "relationship practice",
    "scenario specific performance",
}


def section_should_be_reflection_quality(section: dict[str, Any]) -> bool:
    section_id = slugify_storage_id(section.get("section_id") or "", "")
    section_title = normalize_keyword_text(section.get("title"))

    if section_id == "concept_understanding" or section_title == "concept understanding":
        return False

    if section_id == "reflection_quality" or section_title == "reflection quality":
        return True

    if section_id in LEGACY_REFLECTION_SECTION_IDS or section_title in LEGACY_REFLECTION_SECTION_TITLES:
        return True

    return bool(section_id or section_title)


def get_section_point_total(section: dict[str, Any]) -> int:
    return sum(int(coerce_object(item).get("max_points") or 0) for item in section.get("items") or [])


def rebalance_section_points(section: dict[str, Any], target_points: int) -> None:
    section["max_points"] = target_points
    items = [coerce_object(item) for item in section.get("items") or []]
    if not items:
        return

    current_points = get_section_point_total({"items": items})
    point_delta = target_points - current_points
    if point_delta > 0:
        items[-1]["max_points"] = int(items[-1].get("max_points") or 0) + point_delta
    elif point_delta < 0:
        points_to_remove = abs(point_delta)
        for item in reversed(items):
            item_points = int(item.get("max_points") or 1)
            removable_points = max(0, item_points - 1)
            removed_points = min(removable_points, points_to_remove)
            item["max_points"] = item_points - removed_points
            points_to_remove -= removed_points
            if points_to_remove <= 0:
                break

    section["items"] = items


def normalize_stored_evaluation_payload(payload: dict[str, Any]) -> dict[str, Any]:
    normalized = deepcopy(coerce_object(payload))
    sections = normalized.get("sections")
    if not isinstance(sections, list):
        return normalized

    concept_section = None
    reflection_section = None
    for section_index, raw_section in enumerate(sections):
        section = coerce_object(raw_section)
        if section_should_be_reflection_quality(section):
            section["section_id"] = "reflection_quality"
            section["title"] = "Reflection Quality"
            sections[section_index] = section
            reflection_section = section
        elif slugify_storage_id(section.get("section_id") or "", "") == "concept_understanding":
            concept_section = section
            sections[section_index] = section

    section_total = sum(int(coerce_object(section).get("max_points") or 0) for section in sections)
    evaluation_max_points = int(normalized.get("max_points") or 0)
    if concept_section and reflection_section and max(evaluation_max_points, section_total) == 10:
        rebalance_section_points(concept_section, 4)
        rebalance_section_points(reflection_section, 6)
        normalized["max_points"] = 10

    return normalized


def build_scenario_summary(scenario_data: dict[str, Any]) -> dict[str, Any]:
    return {
        "scenario_id": scenario_data.get("scenario_id"),
        "title": scenario_data.get("title"),
        "specialty": scenario_data.get("specialty"),
        "setting": scenario_data.get("setting"),
        "difficulty": scenario_data.get("difficulty"),
        "coach_name": scenario_data.get("coach_profile", {}).get("name"),
        "evaluation_id": scenario_data.get("evaluation_id"),
    }


def build_evaluation_summary(evaluation_data: dict[str, Any]) -> dict[str, Any]:
    return {
        "evaluation_id": evaluation_data.get("evaluation_id"),
        "title": evaluation_data.get("title"),
        "specialty": evaluation_data.get("specialty"),
        "max_points": evaluation_data.get("max_points"),
        "section_count": len(evaluation_data.get("sections", []) or []),
    }
