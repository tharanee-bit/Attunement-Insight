from dataclasses import dataclass
from typing import Any

from pydantic import BaseModel, Field


CONTENT_REVIEW_DEFAULT_ATTESTATION_STATEMENT = (
    "I attest that this coaching scenario is appropriate, balanced, non-therapeutic, "
    "and ready for client-facing reflective practice."
)


class TranscriptMessage(BaseModel):
    role: str = Field(max_length=32)
    text: str = Field(max_length=4000)


@dataclass(frozen=True)
class ReflectionMomentum:
    trust: int = 0
    openness: int = 0
    anxiety: int = 0
    frustration: int = 0
    reassurance: int = 0
    cues: tuple[str, ...] = ()
    detected_thinking_patterns: tuple[str, ...] = ()


class ChatRequest(BaseModel):
    session_id: str = Field(max_length=128)
    message: str = Field(max_length=4000)
    scenario_id: str | None = Field(default=None, max_length=128)
    preview_token: str | None = Field(default=None, max_length=256)
    history: list[TranscriptMessage] = Field(default_factory=list, max_length=80)


class DemoLoginRequest(BaseModel):
    username: str = Field(default="", max_length=256)
    password: str = Field(default="", max_length=512)


class RealtimeSessionRequest(BaseModel):
    session_id: str | None = Field(default=None, max_length=128)
    scenario_id: str | None = Field(default=None, max_length=128)
    preview_token: str | None = Field(default=None, max_length=256)
    client_transport: str = Field(default="webrtc", max_length=32)
    connection_attempt_id: str | None = Field(default=None, max_length=128)
    history: list[TranscriptMessage] = Field(default_factory=list, max_length=80)


class ReflectionGuideEvaluationRequest(BaseModel):
    session_id: str = Field(max_length=128)
    scenario_id: str | None = Field(default=None, max_length=128)
    preview_token: str | None = Field(default=None, max_length=256)
    transcript_signature: str | None = Field(default=None, max_length=400_000)
    history: list[TranscriptMessage] = Field(default_factory=list, max_length=80)


class SessionScenarioContextRequest(BaseModel):
    session_id: str = Field(max_length=128)
    scenario_id: str | None = Field(default=None, max_length=128)
    preview_token: str | None = Field(default=None, max_length=256)


class AdminScenarioGenerationRequest(BaseModel):
    scenario_description: str
    client_reflection_goals: list[str] = Field(default_factory=list)
    specialty_context: str = ""
    target_concept: str = ""
    alternate_framings: str = ""
    reflection_prompts: str = ""
    supporting_details: str = ""
    client_role: str = ""
    client_context: str = ""
    primary_session_goal: str = ""
    client_reflection_concern: str = ""
    knowledge_boundaries: str = ""
    additional_knowledge_details: str = ""
    voice_cues: str = ""
    emotional_states: str = ""
    additional_emotional_details: str = ""
    generate_scenario_variants: bool = False
    scenario_variant_count: int = 0
    proactively_asks_questions: str = ""
    questions_for_coach: str = ""
    ideal_answers: str = ""
    source_materials: list["SourceMaterialSummary"] = Field(default_factory=list)


class SourceMaterialSummary(BaseModel):
    material_id: str
    file_name: str
    content_type: str = ""
    file_size: int = 0
    source_kind: str
    processing_status: str
    brief: str = ""
    excerpt: str = ""
    source_type: str = "reference_material"
    evidence_tier: str = "unknown"
    commercial_risk: str = "moderate"
    is_primary_evidence: bool = False
    requires_corroboration: bool = False
    corroboration_status: str = "unknown"


class AdminEvidenceLinkSuggestion(BaseModel):
    source_name: str = ""
    url: str = ""
    publisher: str = ""
    published_at: str = ""
    source_type: str = "reference_material"
    evidence_tier: str = "unknown"
    commercial_risk: str = "moderate"
    is_primary_evidence: bool = False
    requires_corroboration: bool = False
    claim_scope: str = ""
    summary: str = ""
    review_notes: str = ""


class AdminContentReviewExportRequest(BaseModel):
    scenarioData: dict[str, Any] = Field(default_factory=dict)
    evaluationData: dict[str, Any] = Field(default_factory=dict)


class AdminScenarioApprovalRequest(BaseModel):
    reviewer_name: str = ""
    attested: bool = False
    attestation_statement: str = CONTENT_REVIEW_DEFAULT_ATTESTATION_STATEMENT


class AdminPreviewBundleRequest(BaseModel):
    scenarioData: dict[str, Any] = Field(default_factory=dict)
    evaluationData: dict[str, Any] = Field(default_factory=dict)


class AdminCoachAvatarGenerationRequest(BaseModel):
    scenarioData: dict[str, Any] = Field(default_factory=dict)
    intakeData: dict[str, Any] = Field(default_factory=dict)


AdminScenarioGenerationRequest.model_rebuild()
