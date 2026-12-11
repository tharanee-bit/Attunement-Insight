from typing import Any

from attunement_insight_backend.content_review import (
    EVIDENCE_COMMERCIAL_RISK_OPTIONS,
    EVIDENCE_REVIEW_STATE_OPTIONS,
    EVIDENCE_SOURCE_ORIGIN_OPTIONS,
    EVIDENCE_SOURCE_TYPE_OPTIONS,
    EVIDENCE_TIER_OPTIONS,
    LOW_QUALITY_EVIDENCE_DOMAINS,
    PROMOTIONAL_DOMAIN_KEYWORDS,
    PROMOTIONAL_EVIDENCE_SOURCE_TYPES,
    REPUTABLE_EVIDENCE_SOURCE_TYPES,
    VALIDATION_ACCEPTED,
    VALIDATION_NEEDS_REVIEW,
    VALIDATION_REJECTED,
)
from attunement_insight_backend.supporting_materials import (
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
)


CLIENT_CONFIG_VERSION = 1


def _sorted_values(values: set[str] | tuple[str, ...] | list[str]) -> list[str]:
    return sorted(str(value) for value in values)


def build_client_config() -> dict[str, Any]:
    return {
        "version": CLIENT_CONFIG_VERSION,
        "supportingMaterials": {
            "maxFiles": SUPPORTING_MATERIAL_MAX_FILES,
            "maxFileSizeBytes": SUPPORTING_MATERIAL_MAX_FILE_SIZE_BYTES,
            "maxTotalBytes": SUPPORTING_MATERIAL_MAX_TOTAL_BYTES,
            "extensionGroups": {
                "text": _sorted_values(SUPPORTING_TEXT_EXTENSIONS),
                "docx": _sorted_values(SUPPORTING_DOCX_EXTENSIONS),
                "slides": _sorted_values(SUPPORTING_SLIDES_EXTENSIONS),
                "spreadsheet": _sorted_values(SUPPORTING_SPREADSHEET_EXTENSIONS),
                "pdf": _sorted_values(SUPPORTING_PDF_EXTENSIONS),
                "image": _sorted_values(SUPPORTING_IMAGE_EXTENSIONS),
                "audio": _sorted_values(SUPPORTING_AUDIO_EXTENSIONS),
                "video": _sorted_values(SUPPORTING_VIDEO_EXTENSIONS),
            },
            "contentKinds": [
                {"kind": "text", "status": "Ready"},
                {"kind": "docx", "status": "Will be summarized"},
                {"kind": "slides", "status": "Will be summarized"},
                {"kind": "spreadsheet", "status": "Will be summarized"},
                {"kind": "pdf", "status": "Will be summarized"},
                {"kind": "image", "status": "Will be summarized"},
                {"kind": "audio", "status": "Will be transcribed"},
                {"kind": "video", "status": "Will be transcribed"},
            ],
        },
        "evidenceReview": {
            "sourceTypeOptions": list(EVIDENCE_SOURCE_TYPE_OPTIONS),
            "tierOptions": list(EVIDENCE_TIER_OPTIONS),
            "commercialRiskOptions": list(EVIDENCE_COMMERCIAL_RISK_OPTIONS),
            "reviewStateOptions": list(EVIDENCE_REVIEW_STATE_OPTIONS),
            "sourceOriginOptions": list(EVIDENCE_SOURCE_ORIGIN_OPTIONS),
            "validationStates": {
                "accepted": VALIDATION_ACCEPTED,
                "needsReview": VALIDATION_NEEDS_REVIEW,
                "rejected": VALIDATION_REJECTED,
            },
            "reputableSourceTypes": _sorted_values(REPUTABLE_EVIDENCE_SOURCE_TYPES),
            "promotionalSourceTypes": _sorted_values(PROMOTIONAL_EVIDENCE_SOURCE_TYPES),
            "lowQualityDomains": _sorted_values(LOW_QUALITY_EVIDENCE_DOMAINS),
            "promotionalDomainKeywords": list(PROMOTIONAL_DOMAIN_KEYWORDS),
        },
        "reflectionGuide": {
            "statuses": [
                {
                    "key": "met",
                    "statusLabel": "Met",
                    "statusClass": "status-met",
                    "clientLabel": "Covered",
                    "rank": 2,
                },
                {
                    "key": "partial",
                    "statusLabel": "Partial",
                    "statusClass": "status-partial",
                    "clientLabel": "In progress",
                    "rank": 1,
                },
                {
                    "key": "notYet",
                    "statusLabel": "Not yet demonstrated",
                    "statusClass": "status-notyet",
                    "clientLabel": "Still to explore",
                    "rank": 0,
                },
            ],
        },
    }
