import re
from typing import Any

from attunement_insight_backend.schemas import ReflectionMomentum, TranscriptMessage


PRACTICE_MOMENTUM_WINDOW_TURNS = 12
CBT_INFORMED_SKILLS_LOOP = (
    "Notice the situation",
    "Name the thought or story",
    "Notice the feeling or body signal",
    "Check the evidence",
    "Find a balanced perspective",
    "Choose one tiny next action or experiment",
)
SIMILARITY_STOPWORDS = {
    "a",
    "an",
    "and",
    "are",
    "can",
    "could",
    "did",
    "do",
    "for",
    "get",
    "has",
    "have",
    "how",
    "i",
    "is",
    "it",
    "just",
    "me",
    "please",
    "tell",
    "the",
    "this",
    "to",
    "what",
    "when",
    "where",
    "which",
    "you",
    "your",
}
EMPATHY_PATTERNS = (
    re.compile(r"\b(i'?m sorry|i am sorry|sorry you(?:'re| are)|that sounds|that must be|that seems)\b"),
    re.compile(r"\b(i understand|i can understand|that makes sense|that sounds frustrating)\b"),
)
ORGANIZATION_PATTERNS = (
    re.compile(r"\b(i('d| would) like to ask|i want to ask|let me ask|first .* then|a few questions)\b"),
    re.compile(r"\b(so i can understand|to understand better|just to make sure i understand)\b"),
)
OPENNESS_PATTERNS = (
    re.compile(r"\b(can you|could you|would you) (walk me through|tell me more|describe)\b"),
    re.compile(r"\b(help me understand|what happens when|what worries you most|what concerns you most)\b"),
)
PACING_PATTERNS = (
    re.compile(r"\b(take your time|no rush|when you(?:'re| are) ready)\b"),
    re.compile(r"\b(whenever you(?:'re| are) ready|if you don'?t mind)\b"),
)
DISMISSIVE_PATTERNS = (
    re.compile(r"\b(just answer|just tell me|stop|focus|hurry|quickly)\b"),
    re.compile(r"\b(that'?s not what i asked|that isn'?t what i asked|calm down|whatever)\b"),
)
PATIENT_CONCERN_PATTERNS = (
    re.compile(r"\b(worried|anxious|concerned|scared|afraid|stress|interfere|frustrated)\b"),
    re.compile(r"\b(bothers me|makes me nervous|i hate|i don't like)\b"),
)
THINKING_PATTERN_SIGNALS: dict[str, tuple[re.Pattern[str], ...]] = {
    "catastrophizing": (
        re.compile(r"\b(worst|ruined|disaster|destroyed|terrible|everything.*wrong)\b"),
        re.compile(r"\b(it'?ll never|nothing will|always fail|it'?s over)\b"),
    ),
    "all_or_nothing": (
        re.compile(r"\b(always|never|everyone|no one|nobody|everybody)\b"),
        re.compile(r"\b(completely|totally|absolutely|perfectly|nothing|everything)\b"),
    ),
    "mind_reading": (
        re.compile(r"\b(they think|they must think|they probably think|he thinks|she thinks)\b"),
        re.compile(r"\b(everyone thinks|people think|they must feel)\b"),
    ),
    "harsh_self_judgment": (
        re.compile(r"\b(i'?m so (stupid|useless|worthless|terrible|awful|bad))\b"),
        re.compile(r"\b(what'?s wrong with me|i'?m a failure|i can'?t do anything right)\b"),
    ),
    "certainty_about_future": (
        re.compile(r"\b(it'?ll never work|nothing will change|no point|it'?s hopeless)\b"),
        re.compile(r"\b(will never get better|always be like this|no way out)\b"),
    ),
}
JARGON_TERMS = (
    "analgesic",
    "aphasia",
    "aura",
    "cephalgia",
    "cranial",
    "diplopia",
    "focal deficit",
    "focal deficits",
    "migraineur",
    "neurologic",
    "neurological",
    "paresthesia",
    "phonophobia",
    "photophobia",
    "prodrome",
    "syncope",
    "unilateral",
)
PATIENT_CLIMATE_DEFINITIONS = {
    "holding_steady": {
        "label": "You are staying engaged",
        "note": "Your reflection is workable, with room for one more concrete detail.",
        "tone": "neutral",
        "group": "neutral",
        "reflection_summary": (
            "The client stayed generally engaged throughout the session. "
            "Their reflection remained workable, without a strong shift toward greater specificity or guardedness."
        ),
    },
    "feels_heard": {
        "label": "You seem to feel heard",
        "note": "You sound more comfortable and willing to stay with the reflection.",
        "tone": "positive",
        "group": "positive",
        "reflection_summary": (
            "The exchange helped the client feel heard. "
            "That increased openness and made the reflection more grounded."
        ),
    },
    "opening_up": {
        "label": "You are getting clearer",
        "note": "Your example is becoming more specific and easier to work with.",
        "tone": "positive",
        "group": "positive",
        "reflection_summary": (
            "Clear, client-centered prompts helped the client open up "
            "and connect the concept to more personal detail."
        ),
    },
    "seems_reassured": {
        "label": "You seem more reassured",
        "note": "You sound calmer and less uncertain.",
        "tone": "positive",
        "group": "positive",
        "reflection_summary": (
            "Acknowledgment and calm structure helped the client feel steadier. "
            "That made the reflection more comfortable."
        ),
    },
    "less_at_ease": {
        "label": "This may need gentler self-talk",
        "note": "The reflection sounds less settled and may benefit from a softer pace.",
        "tone": "negative",
        "group": "negative",
        "reflection_summary": (
            "Some of the exchange felt harder for the client to settle into. "
            "As a result, the client seemed less ready to elaborate."
        ),
    },
    "becoming_guarded": {
        "label": "The reflection is getting guarded",
        "note": "Your answers are becoming more cautious and less detailed.",
        "tone": "negative",
        "group": "negative",
        "reflection_summary": (
            "Abrupt, repetitive, or jargon-heavy phrasing made the client more guarded. "
            "That reduced openness and made reflection harder to deepen."
        ),
    },
}


def format_list(items: Any) -> str:
    values = [str(item).strip() for item in items if str(item).strip()] if isinstance(items, list) else []
    return "\n".join(f"- {item}" for item in values) if values else "- Not specified."


def normalize_history(history: list[TranscriptMessage] | None) -> list[TranscriptMessage]:
    normalized_messages: list[TranscriptMessage] = []
    for message in history or []:
        text = message.text.strip()
        if not text or message.role not in {"client", "coach"}:
            continue
        normalized_messages.append(TranscriptMessage(role=message.role, text=text))

    return normalized_messages


def clamp_reflection_momentum_score(value: int) -> int:
    return max(-2, min(2, value))


def text_matches_any_pattern(text: str, patterns: tuple[re.Pattern[str], ...]) -> bool:
    return any(pattern.search(text) for pattern in patterns)


def extract_similarity_tokens(text: str) -> set[str]:
    return {
        token
        for token in re.findall(r"[a-z]+", text.lower())
        if token not in SIMILARITY_STOPWORDS
    }


def count_jargon_terms(text: str) -> int:
    lowered_text = text.lower()
    return sum(1 for term in JARGON_TERMS if term in lowered_text)


def is_stacked_question(text: str) -> bool:
    question_marks = text.count("?")
    lowered_text = text.lower()
    connector_count = len(re.findall(r"\b(and|or)\b", lowered_text))
    return question_marks > 1 or ("?" in text and connector_count >= 3)


def is_repetitive_question(text: str, previous_texts: list[str]) -> bool:
    current_tokens = extract_similarity_tokens(text)
    if len(current_tokens) < 3:
        return False

    for previous_text in previous_texts:
        previous_tokens = extract_similarity_tokens(previous_text)
        if len(previous_tokens) < 3:
            continue

        overlap = len(current_tokens & previous_tokens)
        union = len(current_tokens | previous_tokens)
        if union and overlap / union >= 0.8:
            return True

    return False


def find_previous_coach_message(history: list[TranscriptMessage], index: int) -> TranscriptMessage | None:
    for prior_index in range(index - 1, -1, -1):
        if history[prior_index].role == "coach":
            return history[prior_index]
    return None


def format_reflection_momentum_label(score: int, low: str, neutral: str, high: str) -> str:
    if score <= -1:
        return low
    if score >= 1:
        return high
    return neutral


def build_history_with_latest_client_message(
    history: list[TranscriptMessage] | None,
    message: str,
) -> list[TranscriptMessage]:
    normalized_history = normalize_history(history)
    client_text = str(message or "").strip()
    if not client_text:
        return normalized_history

    return [
        *normalized_history,
        TranscriptMessage(role="client", text=client_text),
    ]


def analyze_reflection_momentum(history: list[TranscriptMessage] | None) -> ReflectionMomentum:
    normalized_history = normalize_history(history)
    if not normalized_history:
        return ReflectionMomentum()

    recent_history = normalized_history[-(PRACTICE_MOMENTUM_WINDOW_TURNS * 2):]
    client_indices = [index for index, message in enumerate(recent_history) if message.role == "client"]
    client_indices = client_indices[-PRACTICE_MOMENTUM_WINDOW_TURNS:]

    scores = {
        "trust": 0,
        "openness": 0,
        "anxiety": 0,
        "frustration": 0,
        "reassurance": 0,
    }
    cues: list[str] = []
    prior_client_texts: list[str] = []

    for client_index in client_indices:
        client_text = recent_history[client_index].text
        client_text_lower = client_text.lower()
        previous_coach_message = find_previous_coach_message(recent_history, client_index)

        matched_empathy = text_matches_any_pattern(client_text_lower, EMPATHY_PATTERNS)
        matched_organization = text_matches_any_pattern(client_text_lower, ORGANIZATION_PATTERNS)
        matched_open_question = text_matches_any_pattern(client_text_lower, OPENNESS_PATTERNS)
        matched_pacing = text_matches_any_pattern(client_text_lower, PACING_PATTERNS)
        matched_dismissive = text_matches_any_pattern(client_text_lower, DISMISSIVE_PATTERNS)
        jargon_count = count_jargon_terms(client_text_lower)
        stacked_question = is_stacked_question(client_text)
        repetitive_question = is_repetitive_question(client_text, prior_client_texts)

        if matched_empathy:
            scores["trust"] += 1
            scores["reassurance"] += 1
            cues.append("empathy or acknowledgment")

        if matched_organization:
            scores["trust"] += 1
            scores["reassurance"] += 1
            cues.append("organized signposting")

        if matched_open_question:
            scores["trust"] += 1
            scores["openness"] += 1
            cues.append("open, coach-friendly questions")

        if matched_pacing:
            scores["openness"] += 1
            scores["reassurance"] += 1
            cues.append("coach-paced language")

        if matched_dismissive:
            scores["trust"] -= 2
            scores["openness"] -= 1
            scores["anxiety"] += 1
            scores["frustration"] += 2
            cues.append("abrupt or dismissive phrasing")

        if jargon_count >= 2:
            scores["trust"] -= 1
            scores["openness"] -= 1
            scores["anxiety"] += 1
            cues.append("jargon-heavy questioning")

        if stacked_question:
            scores["anxiety"] += 1
            scores["frustration"] += 1
            cues.append("rapid-fire questions")

        if repetitive_question:
            scores["trust"] -= 1
            scores["openness"] -= 1
            scores["frustration"] += 1
            cues.append("repetition without progression")

        if previous_coach_message and text_matches_any_pattern(
            previous_coach_message.text.lower(),
            PATIENT_CONCERN_PATTERNS,
        ) and not matched_empathy:
            scores["anxiety"] += 1
            scores["reassurance"] -= 1
            cues.append("coach concern not acknowledged")

        prior_client_texts.append(client_text)

    recent_client_texts = [recent_history[i].text.lower() for i in client_indices[-3:]]
    detected_thinking_patterns: list[str] = []
    for pattern_name, patterns in THINKING_PATTERN_SIGNALS.items():
        if any(
            text_matches_any_pattern(text, patterns)
            for text in recent_client_texts
        ):
            detected_thinking_patterns.append(pattern_name)

    return ReflectionMomentum(
        trust=clamp_reflection_momentum_score(scores["trust"]),
        openness=clamp_reflection_momentum_score(scores["openness"]),
        anxiety=clamp_reflection_momentum_score(scores["anxiety"]),
        frustration=clamp_reflection_momentum_score(scores["frustration"]),
        reassurance=clamp_reflection_momentum_score(scores["reassurance"]),
        cues=tuple(dict.fromkeys(cues)),
        detected_thinking_patterns=tuple(detected_thinking_patterns),
    )


def classify_reflection_momentum(reflection_momentum: ReflectionMomentum) -> dict[str, str]:
    climate_key = "holding_steady"

    if reflection_momentum.frustration >= 1 and (reflection_momentum.trust <= -1 or reflection_momentum.openness <= -1):
        climate_key = "becoming_guarded"
    elif reflection_momentum.trust <= -1 or reflection_momentum.openness <= -1 or (
        reflection_momentum.anxiety >= 1 and reflection_momentum.reassurance <= 0
    ):
        climate_key = "less_at_ease"
    elif reflection_momentum.openness >= 1 and reflection_momentum.trust >= 1:
        climate_key = "opening_up"
    elif reflection_momentum.reassurance >= 1 and reflection_momentum.anxiety <= 0:
        climate_key = "seems_reassured"
    elif reflection_momentum.trust >= 1:
        climate_key = "feels_heard"

    climate_definition = PATIENT_CLIMATE_DEFINITIONS[climate_key]
    return {
        "key": climate_key,
        "label": climate_definition["label"],
        "note": climate_definition["note"],
        "tone": climate_definition["tone"],
        "group": climate_definition["group"],
    }


def build_reflection_summary(reflection_momentum: ReflectionMomentum, climate: dict[str, str]) -> dict[str, str]:
    reflection_summary = PATIENT_CLIMATE_DEFINITIONS[climate["key"]]["reflection_summary"]
    cues = list(reflection_momentum.cues)
    if cues:
        reflection_summary += f" The strongest communication signals were {', '.join(cues[:2])}."

    return {
        "title": "Communication shaped the session",
        "summary": reflection_summary,
    }


def build_reflection_momentum_response_payload(
    climate: dict[str, str] | None,
    *,
    changed: bool = False,
) -> dict[str, Any]:
    if not climate:
        climate = classify_reflection_momentum(ReflectionMomentum())

    return {
        "label": climate["label"],
        "note": climate["note"],
        "tone": climate["tone"],
        "changed": changed,
    }


def update_reflection_momentum_for_session(
    session_state: dict[str, Any],
    reflection_momentum: ReflectionMomentum,
    *,
    client_turn_count: int,
) -> tuple[dict[str, Any], dict[str, str]]:
    candidate_climate = classify_reflection_momentum(reflection_momentum)
    previous_climate = session_state.get("reflection_momentum") or {}
    previous_key = str(previous_climate.get("key") or "").strip()
    previous_group = str(previous_climate.get("group") or "").strip()
    previous_shift_turn = int(session_state.get("reflection_momentum_last_shift_turn") or 0)
    changed = False
    active_climate = candidate_climate

    if not previous_key:
        session_state["reflection_momentum_history"] = [
            {
                "key": candidate_climate["key"],
                "label": candidate_climate["label"],
                "note": candidate_climate["note"],
                "tone": candidate_climate["tone"],
                "turn_count": client_turn_count,
            }
        ]
        session_state["reflection_momentum_last_shift_turn"] = client_turn_count
    elif candidate_climate["key"] != previous_key:
        should_change = (
            candidate_climate["group"] != previous_group
            or client_turn_count - previous_shift_turn >= 2
        )
        if should_change:
            changed = True
            session_state.setdefault("reflection_momentum_history", []).append(
                {
                    "key": candidate_climate["key"],
                    "label": candidate_climate["label"],
                    "note": candidate_climate["note"],
                    "tone": candidate_climate["tone"],
                    "turn_count": client_turn_count,
                }
            )
            session_state["reflection_momentum_last_shift_turn"] = client_turn_count
        else:
            active_climate = {
                "key": previous_key,
                "label": previous_climate.get("label") or PATIENT_CLIMATE_DEFINITIONS["holding_steady"]["label"],
                "note": previous_climate.get("note") or PATIENT_CLIMATE_DEFINITIONS["holding_steady"]["note"],
                "tone": previous_climate.get("tone") or PATIENT_CLIMATE_DEFINITIONS["holding_steady"]["tone"],
                "group": previous_group or PATIENT_CLIMATE_DEFINITIONS["holding_steady"]["group"],
            }

    session_state["reflection_momentum"] = active_climate
    reflection = build_reflection_summary(reflection_momentum, active_climate)
    session_state["reflection_summary"] = reflection
    return build_reflection_momentum_response_payload(active_climate, changed=changed), reflection


def build_reflection_momentum_instruction_block(reflection_momentum: ReflectionMomentum) -> str:
    momentum_climate = classify_reflection_momentum(reflection_momentum)
    trust_label = format_reflection_momentum_label(
        reflection_momentum.trust,
        low="lowered",
        neutral="steady",
        high="stronger",
    )
    openness_label = format_reflection_momentum_label(
        reflection_momentum.openness,
        low="guarded",
        neutral="moderate",
        high="open",
    )
    anxiety_label = format_reflection_momentum_label(
        reflection_momentum.anxiety,
        low="settled",
        neutral="mild baseline worry",
        high="more anxious",
    )
    frustration_label = format_reflection_momentum_label(
        reflection_momentum.frustration,
        low="low",
        neutral="minimal",
        high="slightly elevated",
    )
    reassurance_label = format_reflection_momentum_label(
        reflection_momentum.reassurance,
        low="low",
        neutral="moderate",
        high="high",
    )
    observed_cues = format_list(list(reflection_momentum.cues) or ["Neutral baseline communication so far."])
    climate_label = momentum_climate["label"]
    climate_note = momentum_climate["note"]

    lines = [
        "CLIENT REFLECTION STATE (INTERNAL ONLY):",
        "Use the client's reflection quality to subtly shape coaching while staying fair, supportive, and non-therapeutic.",
        f"- Trust: {trust_label}",
        f"- Openness: {openness_label}",
        f"- Anxiety: {anxiety_label}",
        f"- Frustration: {frustration_label}",
        f"- Reassurance: {reassurance_label}",
        f"- Reflection momentum: {climate_label}",
        f"- Momentum note: {climate_note}",
        "OBSERVED REFLECTION CUES:",
        observed_cues,
        "BEHAVIOR GUIDANCE:",
        "- Keep coaching shifts subtle, realistic, and brief.",
        "- If openness or reassurance are higher, invite a slightly deeper reflection or next-step commitment.",
        "- If the client is opening up, ask a gently more specific follow-up.",
        "- If anxiety or frustration are higher, slow down, validate briefly, and simplify the prompt.",
        "- If the client is guarded, use shorter, lower-pressure questions.",
        "- Never change, hide, or contradict scenario facts because of reflection state.",
        "- Never become melodramatic, sarcastic, chaotic, punitive, or randomly forceful.",
    ]

    if reflection_momentum.detected_thinking_patterns:
        pattern_guidance: dict[str, str] = {
            "catastrophizing": "Ask 'What's the most realistic outcome?' or 'What would need to be true for that to happen?'",
            "all_or_nothing": "Invite a middle ground: 'Is there a version of this that's somewhere in between?'",
            "mind_reading": "Gently surface the assumption: 'How do you know that's what they're thinking?'",
            "harsh_self_judgment": "Redirect with self-compassion: 'Would you say that to a friend in the same situation?'",
            "certainty_about_future": "Ask 'What's one thing that could make this feel slightly more possible?'",
        }
        lines.append("INTERNAL COACHING NOTES - do not label or name these patterns to the client:")
        for pattern in reflection_momentum.detected_thinking_patterns:
            guidance = pattern_guidance.get(pattern)
            if guidance:
                lines.append(f"- Detected '{pattern}' in recent client messages. {guidance}")
        lines.append("- Address at most one of these per response. Use a single natural question - never a label.")

    return "\n".join(lines)


def build_transcript_context(history: list[TranscriptMessage] | None) -> str:
    normalized_history = normalize_history(history)

    if not normalized_history:
        return ""

    recent_messages = normalized_history[-24:]
    transcript_lines = []

    for message in recent_messages:
        speaker = "Client" if message.role == "client" else "Coach"
        transcript_lines.append(f"{speaker}: {message.text}")

    return "\n".join(
        [
            "PRIOR CONVERSATION TRANSCRIPT:",
            "Use this transcript to preserve continuity if the client switches between text and voice.",
            *transcript_lines,
        ]
    )


def build_cbt_informed_skills_instruction_block() -> str:
    return "\n".join(
        [
            "SKILLS-BASED REFLECTION LOOP:",
            "Use CBT-informed coaching skills without calling the session CBT or therapy.",
            "When relevant, help the client move through this plain-language loop:",
            format_list(list(CBT_INFORMED_SKILLS_LOOP)),
            "COACHING HABITS:",
            "- Reflect before redirecting: briefly mirror the client's wording before asking the next question.",
            "- Treat thoughts as hypotheses, not facts; help the client separate the situation from the story their mind is telling.",
            "- Use curiosity over correction. Invite evidence, alternative views, and small experiments instead of arguing with the client.",
            "- Ask for evidence, alternative views, and action only when relevant to the current concept and client pace.",
            "- Avoid clinical labels unless already present in the approved scenario.",
            "- End with a doable next step when the client has enough clarity; keep it small, specific, and voluntary.",
            "- Keep the tone warm and non-clinical: skill practice, not treatment.",
        ]
    )
