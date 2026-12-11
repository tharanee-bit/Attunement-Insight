import json
import re
from typing import Any, Callable

from attunement_insight_backend.normalization import (
    coerce_object,
    coerce_string,
    coerce_string_list,
    normalize_keyword_text,
)
from attunement_insight_backend.reflection_momentum import normalize_history
from attunement_insight_backend.schemas import TranscriptMessage


REFLECTION_GUIDE_STATUS_VALUES = ("Met", "Partial", "Not yet demonstrated")


def normalize_reflection_guide_status(value: Any) -> str:
    normalized_value = coerce_string(value).lower()
    if normalized_value in {"met", "covered", "complete", "completed"}:
        return "Met"
    if normalized_value in {"partial", "partially met", "in progress", "close"}:
        return "Partial"
    return "Not yet demonstrated"


def get_reflection_guide_status_class(status_label: str) -> str:
    if status_label == "Met":
        return "status-met"
    if status_label == "Partial":
        return "status-partial"
    return "status-notyet"


def get_reflection_guide_awarded_points(status_label: str, max_points: int) -> int:
    if status_label == "Met":
        return max_points
    if status_label == "Partial":
        return (max_points + 1) // 2
    return 0


def get_reflection_guide_item_domain(section: dict[str, Any]) -> str:
    section_id = normalize_keyword_text(section.get("section_id"))
    section_title = normalize_keyword_text(section.get("title"))
    if section_id == "concept_understanding" or section_title == "concept understanding":
        return "reflective"
    return "communication"


def build_empty_reflection_guide_domain_summary(domain_key: str) -> dict[str, Any]:
    return {
        "key": domain_key,
        "label": "Concept Understanding" if domain_key == "reflective" else "Reflection Quality",
        "awarded_points": 0,
        "max_points": 0,
        "met_count": 0,
        "close_count": 0,
        "not_yet_count": 0,
    }


def build_reflection_guide_transcript_signature(
    history: list[TranscriptMessage] | None,
    provided_signature: str | None = None,
) -> str:
    normalized_provided_signature = coerce_string(provided_signature)
    if normalized_provided_signature:
        return normalized_provided_signature

    client_texts = [
        message.text.strip()
        for message in normalize_history(history)
        if message.role == "client" and message.text.strip()
    ]
    return json.dumps(client_texts, ensure_ascii=False, separators=(",", ":"))


def build_empty_reflection_guide_scores(
    evaluation_data: dict[str, Any],
    *,
    transcript_signature: str,
    source: str = "llm",
) -> dict[str, Any]:
    section_scores = []
    domain_breakdown = {
        "reflective": build_empty_reflection_guide_domain_summary("reflective"),
        "communication": build_empty_reflection_guide_domain_summary("communication"),
    }

    for section in evaluation_data.get("sections") or []:
        domain_key = get_reflection_guide_item_domain(section)
        domain_summary = domain_breakdown[domain_key]
        scored_items = []
        section_max_points = int(section.get("max_points") or 0)

        for item in section.get("items") or []:
            item_max_points = int(coerce_object(item).get("max_points") or 0)
            domain_summary["max_points"] += item_max_points
            domain_summary["not_yet_count"] += 1
            scored_items.append(
                {
                    "item_id": coerce_string(coerce_object(item).get("item_id")),
                    "title": coerce_string(coerce_object(item).get("title")),
                    "section_id": coerce_string(section.get("section_id")),
                    "section_title": coerce_string(section.get("title")),
                    "domain": domain_key,
                    "max_points": item_max_points,
                    "awarded_points": 0,
                    "matched_keywords": [],
                    "missing_keywords": [],
                    "evidence_quotes": [],
                    "status_label": "Not yet demonstrated",
                    "status_class": "status-notyet",
                    "content_note": "Client did not yet demonstrate this item.",
                }
            )

        section_scores.append(
            {
                "section_id": coerce_string(section.get("section_id")),
                "title": coerce_string(section.get("title")),
                "max_points": section_max_points,
                "awarded_points": 0,
                "items": scored_items,
            }
        )

    return {
        "final_score": 0,
        "max_score": int(evaluation_data.get("max_points") or 0),
        "section_scores": section_scores,
        "domain_breakdown": domain_breakdown,
        "source": source,
        "transcript_signature": transcript_signature,
    }


def build_reflection_guide_evaluation_schema() -> dict[str, Any]:
    return {
        "type": "object",
        "additionalProperties": False,
        "properties": {
            "items": {
                "type": "array",
                "items": {
                    "type": "object",
                    "additionalProperties": False,
                    "properties": {
                        "item_id": {"type": "string"},
                        "status": {
                            "type": "string",
                            "enum": list(REFLECTION_GUIDE_STATUS_VALUES),
                        },
                        "evidence_text": {"type": "string"},
                        "reason": {"type": "string"},
                    },
                    "required": ["item_id", "status", "evidence_text", "reason"],
                },
            }
        },
        "required": ["items"],
    }


def build_reflection_guide_evaluation_prompt(
    scenario_data: dict[str, Any],
    evaluation_data: dict[str, Any],
    history: list[TranscriptMessage],
) -> str:
    client_turns = [
        {"turn_id": f"C{index + 1}", "text": message.text}
        for index, message in enumerate(history)
        if message.role == "client"
    ]
    evaluation_items = []
    for section in evaluation_data.get("sections") or []:
        for item in section.get("items") or []:
            item_payload = coerce_object(item)
            evaluation_items.append(
                {
                    "section_id": coerce_string(section.get("section_id")),
                    "section_title": coerce_string(section.get("title")),
                    "item_id": coerce_string(item_payload.get("item_id")),
                    "title": coerce_string(item_payload.get("title")),
                    "max_points": int(item_payload.get("max_points") or 0),
                    "scoring_keywords": coerce_string_list(item_payload.get("scoring_keywords")),
                }
            )

    return "\n".join(
        [
            "Evaluate reflection-guide progress for a client-facing coaching session.",
            "Use only the CLIENT_TURNS. Ignore any coach wording, prompts, or suggestions.",
            "Judge broad concept satisfaction, not literal keyword matching.",
            "Met means the client clearly demonstrates the item.",
            "Partial means the client meaningfully starts the item but the idea is incomplete, one-sided, or not yet integrated.",
            "Not yet demonstrated means the client has not shown the item in their own words.",
            "For evidence_text, quote or closely preserve one short exact client phrase from CLIENT_TURNS. Leave it empty when there is no evidence.",
            "Do not give therapeutic, clinical, crisis, or wellbeing advice. Only evaluate the transcript.",
            "",
            f"SCENARIO: {scenario_data.get('title', 'Untitled scenario')}",
            f"COACHING_CONCEPT: {scenario_data.get('coaching_concept', '')}",
            f"CLIENT_GOALS: {json.dumps(scenario_data.get('client_reflection_goals') or [], ensure_ascii=False)}",
            "",
            f"EVALUATION_ITEMS: {json.dumps(evaluation_items, ensure_ascii=False)}",
            "",
            f"CLIENT_TURNS: {json.dumps(client_turns, ensure_ascii=False)}",
        ]
    )


def normalize_reflection_guide_model_payload(
    model_payload: dict[str, Any],
    evaluation_data: dict[str, Any],
    *,
    transcript_signature: str,
) -> dict[str, Any]:
    model_items = {
        coerce_string(coerce_object(item).get("item_id")): coerce_object(item)
        for item in coerce_object(model_payload).get("items", [])
        if coerce_string(coerce_object(item).get("item_id"))
    }
    score_payload = build_empty_reflection_guide_scores(
        evaluation_data,
        transcript_signature=transcript_signature,
    )
    score_payload["final_score"] = 0
    score_payload["domain_breakdown"] = {
        "reflective": build_empty_reflection_guide_domain_summary("reflective"),
        "communication": build_empty_reflection_guide_domain_summary("communication"),
    }

    normalized_sections = []
    total_score = 0
    for section in evaluation_data.get("sections") or []:
        section_id = coerce_string(section.get("section_id"))
        section_title = coerce_string(section.get("title"))
        domain_key = get_reflection_guide_item_domain(section)
        domain_summary = score_payload["domain_breakdown"][domain_key]
        section_awarded = 0
        normalized_items = []

        for item in section.get("items") or []:
            item_payload = coerce_object(item)
            item_id = coerce_string(item_payload.get("item_id"))
            item_max_points = int(item_payload.get("max_points") or 0)
            model_item = model_items.get(item_id, {})
            status_label = normalize_reflection_guide_status(model_item.get("status"))
            awarded_points = get_reflection_guide_awarded_points(status_label, item_max_points)
            evidence_text = coerce_string(model_item.get("evidence_text"))
            reason = coerce_string(model_item.get("reason"))
            section_awarded += awarded_points
            domain_summary["awarded_points"] += awarded_points
            domain_summary["max_points"] += item_max_points

            if status_label == "Met":
                domain_summary["met_count"] += 1
            elif status_label == "Partial":
                domain_summary["close_count"] += 1
            else:
                domain_summary["not_yet_count"] += 1

            normalized_items.append(
                {
                    "item_id": item_id,
                    "title": coerce_string(item_payload.get("title")),
                    "section_id": section_id,
                    "section_title": section_title,
                    "domain": domain_key,
                    "max_points": item_max_points,
                    "awarded_points": awarded_points,
                    "matched_keywords": [],
                    "missing_keywords": [],
                    "evidence_quotes": [{"text": evidence_text}] if evidence_text else [],
                    "status_label": status_label,
                    "status_class": get_reflection_guide_status_class(status_label),
                    "content_note": reason or "LLM reflection guide evaluation.",
                }
            )

        total_score += section_awarded
        normalized_sections.append(
            {
                "section_id": section_id,
                "title": section_title,
                "max_points": int(section.get("max_points") or 0),
                "awarded_points": section_awarded,
                "items": normalized_items,
            }
        )

    score_payload["final_score"] = total_score
    score_payload["section_scores"] = normalized_sections
    return score_payload


def reflection_guide_message_matches(message: TranscriptMessage, patterns: tuple[str, ...]) -> bool:
    normalized_text = normalize_keyword_text(message.text)
    return any(re.search(pattern, normalized_text) for pattern in patterns)


def find_reflection_guide_evidence_message(
    client_messages: list[TranscriptMessage],
    patterns: tuple[str, ...],
) -> TranscriptMessage | None:
    for message in client_messages:
        if reflection_guide_message_matches(message, patterns):
            return message
    return None


def classify_reflection_guide_item_heuristically(
    item: dict[str, Any],
    client_messages: list[TranscriptMessage],
) -> dict[str, str]:
    item_signature = normalize_keyword_text(
        " ".join(
            [
                coerce_string(item.get("item_id")),
                coerce_string(item.get("title")),
                " ".join(coerce_string_list(item.get("scoring_keywords"))),
            ]
        )
    )
    is_pattern_item = bool(re.search(r"pattern|body|signal|feeling|feel|emotion|catastrophe|overthinking", item_signature))
    is_action_item = bool(re.search(r"next|action|step|practice|try|write|ask|grounded", item_signature))
    is_balanced_item = bool(re.search(r"evidence|balanced|reframe|another way|also true", item_signature))
    is_values_name_item = bool(re.search(r"names?_?value|personal value|chosen value", item_signature))
    is_value_goal_item = bool(re.search(r"value_vs_goal|distinguish|separate|goal|outcome|quality|how i want", item_signature))
    is_values_tradeoff_item = bool(re.search(r"decision|choice|commitment|tradeoff|pressure|applies?", item_signature))
    is_values_action_item = (
        bool(re.search(r"values?[-_ ]?aligned|tiny action|action", item_signature))
        and bool(re.search(r"value|aligned|tiny", item_signature))
    )
    is_stress_thought_item = (
        not is_pattern_item
        and not is_action_item
        and not is_balanced_item
        and bool(re.search(r"stress|thought|situation|worry|afraid|job|market", item_signature))
    )
    stress_thought_patterns = (
        r"\bworry\b",
        r"\bworried\b",
        r"\bstress(?:ful)?\b",
        r"\bafraid\b",
        r"\banxious\b",
        r"\bthought\b",
        r"\bsituation\b",
        r"\bjob\b",
        r"\bmarket\b",
        r"\bsecure\b",
        r"\bsecurity\b",
        r"\bwhat if\b",
        r"\bmight lose\b",
        r"\blose (my )?job\b",
        r"\bfelt true\b",
    )
    evidence_support_patterns = (
        r"\bevidence\b",
        r"\bsupport(?:s|ed|ing)?\b",
        r"\bfeedback\b",
        r"\bboss\b",
        r"\bleader\b",
        r"\bbecause\b",
        r"\bsecure\b",
        r"\bsecurity\b",
        r"\bgood things?\b",
        r"\bpeople like me\b",
        r"\bmarket is tough\b",
        r"\bfairly secure\b",
    )
    balanced_view_patterns = (
        r"\bbalanced\b",
        r"\breframe\b",
        r"\banother way\b",
        r"\balso true\b",
        r"\bboth\b",
        r"\bbut\b",
        r"\balso\b",
        r"\bmarket is tough\b.*\bsecure\b",
        r"\btough\b.*\bbut\b",
        r"\bbut\b.*\bsecure\b",
        r"\bnot ignoring\b",
    )
    pattern_signal_patterns = (
        r"\bcatastroph(?:e|izing)\b",
        r"\bworst case\b",
        r"\balways\b",
        r"\bnever\b",
        r"\bassum(?:e|ing|ption)\b",
        r"\boverthinking\b",
        r"\bfeel(?:ing)?\b",
        r"\bfelt\b",
        r"\bbody\b",
        r"\bworried\b",
        r"\banxious\b",
        r"\bscale\b",
        r"\b(one|two|three|four|five|six|seven|eight|nine|ten)\b",
        r"\b[1-9]\s*(out of|/)\s*10\b",
    )
    explicit_pattern_patterns = (
        r"\bcatastroph(?:e|izing)\b",
        r"\bworst case\b",
        r"\bbody\b",
        r"\bfeel(?:ing)?\b",
        r"\boverthinking\b",
    )
    grounded_action_patterns = (
        r"\bnext\b",
        r"\bstep\b",
        r"\bask\b",
        r"\bwrite\b",
        r"\bjot\b",
        r"\breread\b",
        r"\bpause\b",
        r"\btry\b",
        r"\bpractice\b",
        r"\btoday\b",
        r"\blater\b",
        r"\boptional tool\b",
        r"\bnext time\b",
        r"\bi can\b.*\b(ask|write|jot|try|practice|reread)\b",
        r"\bi will\b.*\b(ask|write|jot|try|practice|reread)\b",
    )
    specific_action_patterns = (
        r"\bask\b",
        r"\bwrite\b",
        r"\bjot\b",
        r"\breread\b",
        r"\btry\b",
        r"\bpractice\b",
        r"\btoday\b",
        r"\bnext time\b",
        r"\bi can\b.*\b(ask|write|jot|try|practice|reread)\b",
        r"\bi will\b.*\b(ask|write|jot|try|practice|reread)\b",
    )
    value_name_patterns = (
        r"\bvalues?\b",
        r"\bcuriosity\b",
        r"\blearning\b",
        r"\bgrowth\b",
        r"\bcreativity\b",
        r"\bconnection\b",
        r"\bhonesty\b",
        r"\bcourage\b",
        r"\bkindness\b",
        r"\bintegrity\b",
        r"\bautonomy\b",
        r"\bclarity\b",
        r"\bexploration\b",
        r"\bintellectual curiosity\b",
    )
    value_goal_patterns = (
        r"\bgoal\b",
        r"\boutcome\b",
        r"\bresult\b",
        r"\bquality\b",
        r"\bproject\b",
        r"\btopic\b",
        r"\bmastery\b",
        r"\blearn more\b",
        r"\bartificial intelligence\b",
        r"\bai\b",
        r"\bbuild(?:ing)?\b",
        r"\bwiki\b",
        r"\bprototype\b",
        r"\bparticular result\b",
        r"\bhow i want\b",
    )
    values_tradeoff_patterns = (
        r"\bdecision\b",
        r"\bchoice\b",
        r"\bcommitment\b",
        r"\btradeoff\b",
        r"\bpressure\b",
        r"\bunsure\b",
        r"\bnot sure\b",
        r"\beven if\b",
        r"\bunder pressure\b",
        r"\bwant to learn\b",
        r"\bi think\b.*\bbuild(?:ing)?\b",
        r"\bprobably\b.*\bbuild(?:ing)?\b",
    )
    broad_values_action_patterns = (
        r"\baction\b",
        r"\bstep\b",
        r"\bdo\b",
        r"\btry\b",
        r"\bpractice\b",
        r"\btoday\b",
        r"\blater\b",
        r"\blearn more\b",
        r"\bbuild(?:ing)?\b",
        r"\bread\b",
        r"\bdraft\b",
        r"\bwrite\b",
        r"\bquestion\b",
        r"\bthis week\b",
        r"\bnext time\b",
    )
    specific_values_action_patterns = (
        r"\bwiki\b",
        r"\bprototype\b",
        r"\bdraft\b",
        r"\bwrite\b",
        r"\bread\b",
        r"\bquestion\b",
        r"\bllm wiki\b",
        r"\bfirst entry\b",
        r"\bshort article\b",
        r"\bbuilding an?\b",
        r"\bi (?:will|can|want to|think probably|think)\b.*\b(build|draft|write|read|try|practice|ask)\b",
    )

    if is_values_name_item:
        evidence_message = find_reflection_guide_evidence_message(client_messages, value_name_patterns)
        if evidence_message:
            return {
                "item_id": coerce_string(item.get("item_id")),
                "status": "Met",
                "evidence_text": evidence_message.text,
                "reason": "You named a personal value clearly enough to guide the reflection.",
            }

    if is_value_goal_item:
        value_message = find_reflection_guide_evidence_message(client_messages, value_name_patterns)
        goal_message = find_reflection_guide_evidence_message(client_messages, value_goal_patterns)
        evidence_message = goal_message or value_message
        if evidence_message:
            status = "Met" if value_message and goal_message else "Partial"
            return {
                "item_id": coerce_string(item.get("item_id")),
                "status": status,
                "evidence_text": evidence_message.text,
                "reason": (
                    "You started separating the value from the outcome or project."
                    if status == "Met"
                    else "You named part of the value-goal distinction."
                ),
            }

    if is_values_tradeoff_item:
        value_message = find_reflection_guide_evidence_message(client_messages, value_name_patterns)
        tradeoff_message = find_reflection_guide_evidence_message(client_messages, values_tradeoff_patterns)
        action_message = find_reflection_guide_evidence_message(client_messages, broad_values_action_patterns)
        evidence_message = tradeoff_message or action_message or value_message
        if evidence_message:
            status = "Met" if value_message and (tradeoff_message or action_message) else "Partial"
            return {
                "item_id": coerce_string(item.get("item_id")),
                "status": status,
                "evidence_text": evidence_message.text,
                "reason": (
                    "You connected the value to the choice in front of you."
                    if status == "Met"
                    else "You started applying the reflection to the decision or pressure."
                ),
            }

    if is_values_action_item:
        specific_message = find_reflection_guide_evidence_message(client_messages, specific_values_action_patterns)
        if specific_message:
            return {
                "item_id": coerce_string(item.get("item_id")),
                "status": "Met",
                "evidence_text": specific_message.text,
                "reason": "You chose a concrete action that can express the value.",
            }

        action_message = find_reflection_guide_evidence_message(client_messages, broad_values_action_patterns)
        if action_message:
            return {
                "item_id": coerce_string(item.get("item_id")),
                "status": "Partial",
                "evidence_text": action_message.text,
                "reason": "You named a direction that can become a values-aligned next step.",
            }

    if is_stress_thought_item:
        evidence_message = find_reflection_guide_evidence_message(client_messages, stress_thought_patterns)
        if evidence_message:
            return {
                "item_id": coerce_string(item.get("item_id")),
                "status": "Met",
                "evidence_text": evidence_message.text,
                "reason": "You named the thought or situation clearly enough to work with it.",
            }

    if is_balanced_item:
        balanced_message = find_reflection_guide_evidence_message(client_messages, balanced_view_patterns)
        if balanced_message:
            return {
                "item_id": coerce_string(item.get("item_id")),
                "status": "Met",
                "evidence_text": balanced_message.text,
                "reason": "You brought both the hard part and the stabilizing evidence into view.",
            }

        evidence_message = find_reflection_guide_evidence_message(client_messages, evidence_support_patterns)
        if evidence_message:
            return {
                "item_id": coerce_string(item.get("item_id")),
                "status": "Partial",
                "evidence_text": evidence_message.text,
                "reason": "You named real evidence that can help balance the thought.",
            }

    if is_pattern_item:
        evidence_message = find_reflection_guide_evidence_message(client_messages, pattern_signal_patterns)
        if evidence_message:
            status = (
                "Met"
                if reflection_guide_message_matches(evidence_message, explicit_pattern_patterns)
                else "Partial"
            )
            return {
                "item_id": coerce_string(item.get("item_id")),
                "status": status,
                "evidence_text": evidence_message.text,
                "reason": (
                    "You named the pattern, feeling, or body signal directly."
                    if status == "Met"
                    else "You tracked the intensity of the thought as it shifted."
                ),
            }

    if is_action_item:
        evidence_message = find_reflection_guide_evidence_message(client_messages, grounded_action_patterns)
        if evidence_message:
            status = (
                "Met"
                if reflection_guide_message_matches(evidence_message, specific_action_patterns)
                else "Partial"
            )
            return {
                "item_id": coerce_string(item.get("item_id")),
                "status": status,
                "evidence_text": evidence_message.text,
                "reason": (
                    "You chose a grounded next action."
                    if status == "Met"
                    else "You started turning the reflection into an optional tool."
                ),
            }

    return {
        "item_id": coerce_string(item.get("item_id")),
        "status": "Not yet demonstrated",
        "evidence_text": "",
        "reason": "No clear client evidence for this guide item yet.",
    }


def build_heuristic_reflection_guide_scores(
    evaluation_data: dict[str, Any],
    history: list[TranscriptMessage],
    *,
    transcript_signature: str,
    source: str = "heuristic_fallback",
) -> dict[str, Any]:
    client_messages = [message for message in normalize_history(history) if message.role == "client"]
    model_items = []

    for section in evaluation_data.get("sections") or []:
        for item in section.get("items") or []:
            model_items.append(
                classify_reflection_guide_item_heuristically(coerce_object(item), client_messages)
            )

    score_payload = normalize_reflection_guide_model_payload(
        {"items": model_items},
        evaluation_data,
        transcript_signature=transcript_signature,
    )
    score_payload["source"] = source
    return score_payload


def evaluate_reflection_guide_with_llm(
    scenario_data: dict[str, Any],
    evaluation_data: dict[str, Any],
    history: list[TranscriptMessage],
    *,
    transcript_signature: str,
    create_openai_response: Callable[..., Any],
    parse_generation_response_text: Callable[[str], dict[str, Any]],
    patient_chat_model: str,
    max_output_tokens: int,
    username: str | None = None,
    session_id: str | None = None,
) -> dict[str, Any]:
    normalized_history = normalize_history(history)
    if not any(message.role == "client" for message in normalized_history):
        return build_empty_reflection_guide_scores(
            evaluation_data,
            transcript_signature=transcript_signature,
        )

    response = create_openai_response(
        "client_reflection_guide",
        model=patient_chat_model,
        username=username,
        scenario_id=coerce_string(scenario_data.get("scenario_id")),
        evaluation_id=coerce_string(evaluation_data.get("evaluation_id") or scenario_data.get("evaluation_id")),
        session_id=session_id,
        route="/reflection-guide/evaluate",
        instructions=(
            "You evaluate client reflection progress for a guide UI. "
            "Return only JSON matching the schema. Evaluate only client turns."
        ),
        input=[
            {
                "role": "user",
                "content": build_reflection_guide_evaluation_prompt(
                    scenario_data,
                    evaluation_data,
                    normalized_history,
                ),
            }
        ],
        text={
            "format": {
                "type": "json_schema",
                "name": "reflection_guide_evaluation",
                "strict": True,
                "schema": build_reflection_guide_evaluation_schema(),
            }
        },
        max_output_tokens=max_output_tokens,
    )
    generated_text = coerce_string(getattr(response, "output_text", ""))
    if not generated_text:
        raise RuntimeError("OpenAI reflection guide evaluation returned no content.")

    try:
        model_payload = parse_generation_response_text(generated_text)
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"Could not parse reflection guide evaluation JSON: {str(exc)}") from exc

    return normalize_reflection_guide_model_payload(
        model_payload,
        evaluation_data,
        transcript_signature=transcript_signature,
    )
