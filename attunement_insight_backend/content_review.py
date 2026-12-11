import hashlib
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from attunement_insight_backend.normalization import (
    coerce_bool,
    coerce_int,
    coerce_object,
    coerce_string,
    coerce_string_list,
    format_iso_timestamp,
)
from attunement_insight_backend.schemas import (
    CONTENT_REVIEW_DEFAULT_ATTESTATION_STATEMENT,
    SourceMaterialSummary,
)


LOW_QUALITY_EVIDENCE_DOMAINS = {
    "facebook.com",
    "instagram.com",
    "linkedin.com",
    "x.com",
    "twitter.com",
    "youtube.com",
}
VALIDATION_ACCEPTED = "accepted"
VALIDATION_NEEDS_REVIEW = "needs_review"
VALIDATION_REJECTED = "rejected"
EVIDENCE_SOURCE_TYPE_OPTIONS = (
    "guideline",
    "systematic_review",
    "review_article",
    "research_study",
    "reference_material",
    "conference_abstract",
    "press_release",
    "grant_or_promotional_material",
)
EVIDENCE_TIER_OPTIONS = ("high", "moderate", "low", "unknown")
EVIDENCE_COMMERCIAL_RISK_OPTIONS = ("low", "moderate", "high")
EVIDENCE_REVIEW_STATE_OPTIONS = ("suggested", "confirmed")
EVIDENCE_SOURCE_ORIGIN_OPTIONS = ("ai_search", "admin_manual")
REPUTABLE_EVIDENCE_SOURCE_TYPES = {
    "guideline",
    "systematic_review",
    "review_article",
    "research_study",
}
SOURCE_TYPE_ALIASES = {
    "guidelines": "guideline",
    "consensus_statement": "guideline",
    "consensus_guideline": "guideline",
    "recommendation": "guideline",
    "peer_reviewed_article": "review_article",
    "peer_reviewed_review": "review_article",
    "journal_article": "review_article",
    "journal_review": "review_article",
    "narrative_review": "review_article",
    "review": "review_article",
    "meta_analysis": "systematic_review",
    "meta-analysis": "systematic_review",
    "systematic_review_article": "systematic_review",
    "systematic-review": "systematic_review",
    "randomized_trial": "research_study",
    "randomized_controlled_trial": "research_study",
    "phase_iii_trial": "research_study",
    "phase_3_trial": "research_study",
}
PROMOTIONAL_EVIDENCE_SOURCE_TYPES = {
    "press_release",
    "grant_or_promotional_material",
}
PROMOTIONAL_DOMAIN_KEYWORDS = (
    "sponsor",
    "sponsored",
    "pharma",
    "biotech",
    "investor",
    "newsroom",
    "press",
    "marketing",
    "brand",
)


def normalize_content_review_issue(
    message: Any,
    *,
    code: str,
    severity: str,
    source: str = "system",
) -> dict[str, str]:
    return {
        "code": coerce_string(code, "issue"),
        "severity": coerce_string(severity, "warning"),
        "message": coerce_string(message),
        "source": coerce_string(source, "system"),
    }


def normalize_content_review_issue_list(value: Any, *, default_severity: str) -> list[dict[str, str]]:
    normalized_items: list[dict[str, str]] = []

    for item in value if isinstance(value, list) else []:
        if isinstance(item, dict):
            message = coerce_string(item.get("message"))
            if not message:
                continue
            normalized_items.append(
                normalize_content_review_issue(
                    message,
                    code=coerce_string(item.get("code"), "issue"),
                    severity=coerce_string(item.get("severity"), default_severity),
                    source=coerce_string(item.get("source"), "system"),
                )
            )
            continue

        message = coerce_string(item)
        if not message:
            continue
        normalized_items.append(
            normalize_content_review_issue(
                message,
                code="issue",
                severity=default_severity,
                source="system",
            )
        )

    return normalized_items


def build_default_content_review() -> dict[str, Any]:
    return {
        "review_status": "draft",
        "blocking_issues": [],
        "warnings": [],
        "evidence_ledger": [],
        "bias_review": {
            "commercial_bias_risk": "unknown",
            "balance_status": "needs_review",
            "promotional_source_count": 0,
            "primary_evidence_count": 0,
            "summary": "",
        },
        "content_attestation": {
            "reviewer_name": "",
            "attested": False,
            "attested_at": None,
            "attestation_statement": CONTENT_REVIEW_DEFAULT_ATTESTATION_STATEMENT,
        },
        "last_reviewed_at": None,
    }


def canonicalize_evidence_url(value: Any) -> str:
    raw_value = coerce_string(value)
    if not raw_value:
        return ""

    parsed_value = urlparse(raw_value)
    if parsed_value.scheme.lower() not in {"http", "https"} or not parsed_value.netloc:
        return ""

    filtered_query = [
        (key, entry_value)
        for key, entry_value in parse_qsl(parsed_value.query, keep_blank_values=False)
        if not key.lower().startswith("utm_")
    ]

    return urlunparse(
        (
            parsed_value.scheme.lower(),
            parsed_value.netloc.lower(),
            parsed_value.path.rstrip("/") or "/",
            "",
            urlencode(filtered_query, doseq=True),
            "",
        )
    )


def infer_evidence_source_origin(value: Any, *, has_url: bool, source_name: str) -> str:
    normalized_value = coerce_string(value).lower()
    if normalized_value in {"ai_search", "admin_manual"}:
        return normalized_value
    return "admin_manual" if has_url or source_name else "ai_search"


def infer_evidence_review_state(value: Any, *, source_origin: str, has_url: bool) -> str:
    normalized_value = coerce_string(value).lower()
    if normalized_value in {"suggested", "confirmed"}:
        return normalized_value
    if source_origin == "ai_search":
        return "suggested"
    return "confirmed" if has_url else "suggested"


def infer_evidence_material_id(item: dict[str, Any], canonical_url: str) -> str:
    existing_material_id = coerce_string(item.get("material_id"))
    if existing_material_id:
        return existing_material_id

    digest = hashlib.sha256()
    digest.update(coerce_string(item.get("source_name") or item.get("file_name")).encode("utf-8", errors="ignore"))
    digest.update(canonical_url.encode("utf-8", errors="ignore"))
    return digest.hexdigest()[:16]


def get_url_domain(value: Any) -> str:
    parsed_value = urlparse(coerce_string(value))
    return parsed_value.netloc.lower().lstrip("www.")


def infer_source_name(item: dict[str, Any], canonical_url: str) -> str:
    explicit_name = coerce_string(item.get("source_name") or item.get("file_name") or item.get("publisher"))
    if explicit_name:
        return explicit_name

    domain = get_url_domain(canonical_url)
    if domain:
        return domain

    return ""


def normalize_evidence_source_type(value: Any) -> str:
    normalized_value = coerce_string(value, "reference_material").lower().replace("-", "_").replace(" ", "_")
    return SOURCE_TYPE_ALIASES.get(normalized_value, normalized_value or "reference_material")


def classify_evidence_entry_validation(entry: dict[str, Any]) -> dict[str, Any]:
    raw_url = coerce_string(entry.get("raw_url") or entry.get("url"))
    canonical_url = canonicalize_evidence_url(entry.get("url"))
    source_type = normalize_evidence_source_type(entry.get("source_type"))
    commercial_risk = coerce_string(entry.get("commercial_risk"), "moderate").lower()
    domain = get_url_domain(canonical_url)

    validation_state = VALIDATION_NEEDS_REVIEW
    validation_reason = ""
    approval_eligible = False

    if raw_url and not canonical_url:
        validation_state = VALIDATION_REJECTED
        validation_reason = "The source link is not a valid http or https URL."
    elif not canonical_url:
        validation_state = VALIDATION_NEEDS_REVIEW
        validation_reason = "No hyperlink is attached. This can remain as a source note, but it will not be treated as a reviewed link."
    elif is_promotional_domain(domain):
        validation_state = VALIDATION_REJECTED
        validation_reason = "Domain appears promotional, social, or otherwise unsuitable for client-facing coaching content review."
    elif source_type in PROMOTIONAL_EVIDENCE_SOURCE_TYPES or commercial_risk == "high":
        validation_state = VALIDATION_REJECTED
        validation_reason = "Source appears commercially influenced or promotional."
    elif canonical_url:
        validation_state = VALIDATION_ACCEPTED
        approval_eligible = True

    return {
        "source_type": source_type,
        "validation_state": validation_state,
        "validation_reason": validation_reason,
        "approval_eligible": approval_eligible,
    }


def is_promotional_domain(domain: str) -> bool:
    return bool(domain) and (domain in LOW_QUALITY_EVIDENCE_DOMAINS or any(keyword in domain for keyword in PROMOTIONAL_DOMAIN_KEYWORDS))


def is_valid_evidence_link(entry: dict[str, Any]) -> bool:
    return bool(canonicalize_evidence_url(entry.get("url")))


def is_reputable_evidence_entry(entry: dict[str, Any]) -> bool:
    if not coerce_bool(entry.get("approval_eligible")):
        return False
    if not is_valid_evidence_link(entry):
        return False
    if coerce_string(entry.get("commercial_risk"), "moderate").lower() == "high":
        return False
    return not is_promotional_domain(get_url_domain(entry.get("url")))


def normalize_evidence_ledger(value: Any) -> list[dict[str, Any]]:
    normalized_entries: list[dict[str, Any]] = []

    for item in value if isinstance(value, list) else []:
        if not isinstance(item, dict):
            continue

        canonical_url = canonicalize_evidence_url(item.get("url"))
        raw_url = coerce_string(item.get("url"))
        source_name = infer_source_name(item, canonical_url)
        if not source_name and not canonical_url:
            continue

        source_origin = infer_evidence_source_origin(
            item.get("source_origin"),
            has_url=bool(canonical_url),
            source_name=source_name,
        )
        review_state = infer_evidence_review_state(
            item.get("review_state"),
            source_origin=source_origin,
            has_url=bool(canonical_url),
        )
        source_type = normalize_evidence_source_type(item.get("source_type"))
        commercial_risk = coerce_string(item.get("commercial_risk"), "moderate")
        if is_promotional_domain(get_url_domain(canonical_url)):
            commercial_risk = "high"
            if source_type == "reference_material":
                source_type = "grant_or_promotional_material"
        validation = classify_evidence_entry_validation(
            {
                **item,
                "raw_url": raw_url,
                "url": canonical_url,
                "source_type": source_type,
                "commercial_risk": commercial_risk,
            }
        )

        normalized_entries.append(
            {
                "material_id": infer_evidence_material_id(item, canonical_url),
                "source_name": source_name or "Evidence source",
                "url": canonical_url,
                "publisher": coerce_string(item.get("publisher")),
                "published_at": coerce_string(item.get("published_at")),
                "source_origin": source_origin,
                "review_state": review_state,
                "review_notes": coerce_string(item.get("review_notes")),
                "source_type": validation["source_type"],
                "evidence_tier": coerce_string(item.get("evidence_tier"), "unknown"),
                "commercial_risk": commercial_risk,
                "is_primary_evidence": coerce_bool(item.get("is_primary_evidence")),
                "requires_corroboration": coerce_bool(item.get("requires_corroboration")),
                "corroboration_status": coerce_string(item.get("corroboration_status"), "unknown"),
                "processing_status": coerce_string(item.get("processing_status")),
                "claim_scope": coerce_string(
                    item.get("claim_scope"),
                    "General coaching and educational support for this scenario draft.",
                ),
                "summary": coerce_string(item.get("summary") or item.get("brief")),
                "validation_state": validation["validation_state"],
                "validation_reason": validation["validation_reason"],
                "approval_eligible": validation["approval_eligible"],
            }
        )

    return normalized_entries


def normalize_content_review_payload(value: Any) -> dict[str, Any]:
    defaults = build_default_content_review()
    source = coerce_object(value)
    bias_review = {
        **defaults["bias_review"],
        **coerce_object(source.get("bias_review")),
    }
    content_attestation = {
        **defaults["content_attestation"],
        **coerce_object(source.get("content_attestation")),
    }

    return {
        "review_status": coerce_string(source.get("review_status"), defaults["review_status"]),
        "blocking_issues": normalize_content_review_issue_list(source.get("blocking_issues"), default_severity="blocking"),
        "warnings": normalize_content_review_issue_list(source.get("warnings"), default_severity="warning"),
        "evidence_ledger": normalize_evidence_ledger(source.get("evidence_ledger")),
        "bias_review": {
            "commercial_bias_risk": coerce_string(
                bias_review.get("commercial_bias_risk"),
                defaults["bias_review"]["commercial_bias_risk"],
            ),
            "balance_status": coerce_string(
                bias_review.get("balance_status"),
                defaults["bias_review"]["balance_status"],
            ),
            "promotional_source_count": coerce_int(
                bias_review.get("promotional_source_count"),
                defaults["bias_review"]["promotional_source_count"],
            ),
            "primary_evidence_count": coerce_int(
                bias_review.get("primary_evidence_count"),
                defaults["bias_review"]["primary_evidence_count"],
            ),
            "summary": coerce_string(bias_review.get("summary")),
        },
        "content_attestation": {
            "reviewer_name": coerce_string(content_attestation.get("reviewer_name")),
            "attested": coerce_bool(content_attestation.get("attested")),
            "attested_at": content_attestation.get("attested_at"),
            "attestation_statement": coerce_string(
                content_attestation.get("attestation_statement"),
                CONTENT_REVIEW_DEFAULT_ATTESTATION_STATEMENT,
            ),
        },
        "last_reviewed_at": source.get("last_reviewed_at"),
    }


def infer_source_metadata(file_name: str, brief: str, excerpt: str, source_kind: str) -> dict[str, Any]:
    haystack = " ".join([file_name, brief, excerpt, source_kind]).lower()

    if any(keyword in haystack for keyword in ("guideline", "consensus", "recommendation", "society")):
        return {
            "source_type": "guideline",
            "evidence_tier": "high",
            "commercial_risk": "low",
            "is_primary_evidence": True,
            "requires_corroboration": False,
        }
    if any(keyword in haystack for keyword in ("systematic review", "meta-analysis", "meta analysis")):
        return {
            "source_type": "systematic_review",
            "evidence_tier": "high",
            "commercial_risk": "low",
            "is_primary_evidence": True,
            "requires_corroboration": False,
        }
    if any(keyword in haystack for keyword in ("phase iii", "phase 3", "randomized", "trial", "cohort study")):
        return {
            "source_type": "research_study",
            "evidence_tier": "moderate",
            "commercial_risk": "low",
            "is_primary_evidence": True,
            "requires_corroboration": False,
        }
    if any(keyword in haystack for keyword in ("abstract", "poster", "conference")):
        return {
            "source_type": "conference_abstract",
            "evidence_tier": "low",
            "commercial_risk": "moderate",
            "is_primary_evidence": False,
            "requires_corroboration": True,
        }
    if any(keyword in haystack for keyword in ("press release", "news release", "media announcement")):
        return {
            "source_type": "press_release",
            "evidence_tier": "low",
            "commercial_risk": "high",
            "is_primary_evidence": False,
            "requires_corroboration": True,
        }
    if any(keyword in haystack for keyword in ("grant", "sponsor", "sponsored", "commercial", "promotional")):
        return {
            "source_type": "grant_or_promotional_material",
            "evidence_tier": "low",
            "commercial_risk": "high",
            "is_primary_evidence": False,
            "requires_corroboration": True,
        }
    if "review" in haystack:
        return {
            "source_type": "review_article",
            "evidence_tier": "moderate",
            "commercial_risk": "low",
            "is_primary_evidence": False,
            "requires_corroboration": False,
        }
    if source_kind in {"audio", "video"}:
        return {
            "source_type": "media_transcript",
            "evidence_tier": "low",
            "commercial_risk": "moderate",
            "is_primary_evidence": False,
            "requires_corroboration": True,
        }

    return {
        "source_type": "reference_material",
        "evidence_tier": "unknown",
        "commercial_risk": "moderate",
        "is_primary_evidence": False,
        "requires_corroboration": True,
    }


def classify_source_material_summary(summary: SourceMaterialSummary) -> SourceMaterialSummary:
    metadata = infer_source_metadata(
        summary.file_name,
        summary.brief,
        summary.excerpt,
        summary.source_kind,
    )
    corroboration_status = "required" if metadata["requires_corroboration"] else "not_needed"
    return summary.model_copy(
        update={
            **metadata,
            "corroboration_status": corroboration_status,
        }
    )


def build_evidence_ledger(source_materials: list[SourceMaterialSummary] | list[dict[str, Any]] | None) -> list[dict[str, Any]]:
    ledger: list[dict[str, Any]] = []

    for raw_material in source_materials or []:
        if isinstance(raw_material, SourceMaterialSummary):
            material = raw_material
        elif isinstance(raw_material, dict) and raw_material.get("source_name"):
            ledger.append(
                {
                    "material_id": coerce_string(raw_material.get("material_id")),
                    "source_name": coerce_string(raw_material.get("source_name")),
                    "url": coerce_string(raw_material.get("url")),
                    "publisher": coerce_string(raw_material.get("publisher")),
                    "published_at": coerce_string(raw_material.get("published_at")),
                    "source_origin": coerce_string(raw_material.get("source_origin"), "admin_manual"),
                    "review_state": coerce_string(raw_material.get("review_state"), "suggested"),
                    "review_notes": coerce_string(raw_material.get("review_notes")),
                    "source_type": coerce_string(raw_material.get("source_type"), "reference_material"),
                    "evidence_tier": coerce_string(raw_material.get("evidence_tier"), "unknown"),
                    "commercial_risk": coerce_string(raw_material.get("commercial_risk"), "moderate"),
                    "is_primary_evidence": coerce_bool(raw_material.get("is_primary_evidence")),
                    "requires_corroboration": coerce_bool(raw_material.get("requires_corroboration")),
                    "corroboration_status": coerce_string(raw_material.get("corroboration_status"), "unknown"),
                    "processing_status": coerce_string(raw_material.get("processing_status")),
                    "claim_scope": coerce_string(
                        raw_material.get("claim_scope"),
                        "General coaching and educational support for this scenario draft.",
                    ),
                    "summary": coerce_string(raw_material.get("summary")),
                    "validation_state": coerce_string(raw_material.get("validation_state")),
                    "validation_reason": coerce_string(raw_material.get("validation_reason")),
                    "approval_eligible": coerce_bool(raw_material.get("approval_eligible")),
                }
            )
            continue
        else:
            material = SourceMaterialSummary(**raw_material)
        ledger.append(
            {
                "material_id": material.material_id,
                "source_name": material.file_name,
                "url": "",
                "publisher": "",
                "published_at": "",
                "source_origin": "admin_manual",
                "review_state": "suggested",
                "review_notes": "Derived from uploaded supporting material and awaiting hyperlink corroboration.",
                "source_type": material.source_type,
                "evidence_tier": material.evidence_tier,
                "commercial_risk": material.commercial_risk,
                "is_primary_evidence": material.is_primary_evidence,
                "requires_corroboration": material.requires_corroboration,
                "corroboration_status": material.corroboration_status,
                "processing_status": material.processing_status,
                "claim_scope": "General coaching and educational support for this scenario draft.",
                "summary": material.brief,
                "validation_state": VALIDATION_NEEDS_REVIEW,
                "validation_reason": "Uploaded source summary still needs hyperlink corroboration before it can count toward client release.",
                "approval_eligible": False,
            }
        )

    return ledger


def build_content_review_review(
    scenario_data: dict[str, Any],
    evaluation_data: dict[str, Any],
    source_materials: list[SourceMaterialSummary] | list[dict[str, Any]] | None = None,
    existing_integrity: dict[str, Any] | None = None,
) -> dict[str, Any]:
    defaults = build_default_content_review()
    prior_integrity = normalize_content_review_payload(existing_integrity)
    evidence_ledger = normalize_evidence_ledger(
        build_evidence_ledger(source_materials) or prior_integrity["evidence_ledger"]
    )
    blocking_issues: list[dict[str, str]] = []
    warnings: list[dict[str, str]] = []
    confirmed_source_links = [
        entry
        for entry in evidence_ledger
        if coerce_string(entry.get("review_state"), "suggested") == "confirmed"
        and coerce_bool(entry.get("approval_eligible"))
        and is_valid_evidence_link(entry)
    ]
    primary_evidence_count = sum(1 for entry in confirmed_source_links if entry.get("is_primary_evidence"))
    promotional_source_count = sum(
        1
        for entry in evidence_ledger
        if entry.get("commercial_risk") == "high"
        or entry.get("source_type") in PROMOTIONAL_EVIDENCE_SOURCE_TYPES
        or is_promotional_domain(get_url_domain(entry.get("url")))
    )
    suggested_ai_count = sum(
        1
        for entry in evidence_ledger
        if entry.get("source_origin") == "ai_search" and entry.get("review_state") == "suggested"
    )
    rejected_evidence_count = sum(
        1 for entry in evidence_ledger if coerce_string(entry.get("validation_state")) == VALIDATION_REJECTED
    )
    needs_review_count = sum(
        1 for entry in evidence_ledger if coerce_string(entry.get("validation_state")) == VALIDATION_NEEDS_REVIEW
    )

    if promotional_source_count:
        blocking_issues.append(
            normalize_content_review_issue(
                "Promotional or commercially influenced source material is present. Remove it or replace it with neutral coaching source notes before client release.",
                code="promotional_source_risk",
                severity="blocking",
            )
        )

    for entry in evidence_ledger:
        source_name = coerce_string(entry.get("source_name"), "source")
        review_state = coerce_string(entry.get("review_state"), "suggested")

        if review_state == "confirmed" and coerce_string(entry.get("validation_state")) == VALIDATION_REJECTED:
            blocking_issues.append(
                normalize_content_review_issue(
                    f"{source_name} is marked confirmed but still has a rejected source-link review.",
                    code="invalid_evidence_link",
                    severity="blocking",
                    source=source_name,
                )
            )
            continue

        if entry.get("requires_corroboration") and confirmed_source_links:
            entry["corroboration_status"] = "reviewed"

    if not coerce_string(scenario_data.get("target_concept")):
        warnings.append(
            normalize_content_review_issue(
                "Target concept is blank, so content reviewers should verify the educational end-state manually.",
                code="missing_target_concept",
                severity="warning",
            )
        )

    if not coerce_string_list(scenario_data.get("client_reflection_goals")):
        blocking_issues.append(
            normalize_content_review_issue(
                "Client objectives are required so scoring can be reviewed against explicit reflective goals.",
                code="missing_client_reflection_goals",
                severity="blocking",
            )
        )

    if promotional_source_count:
        warnings.append(
            normalize_content_review_issue(
                "Commercially influenced source material is present. Keep wording balanced and use neutral coaching references.",
                code="commercial_bias_risk",
                severity="warning",
            )
        )

    if suggested_ai_count:
        warnings.append(
            normalize_content_review_issue(
                "AI-suggested source notes are present and should be reviewed by an administrator before client-facing use.",
                code="ai_suggestions_pending_confirmation",
                severity="warning",
            )
        )

    if rejected_evidence_count:
        warnings.append(
            normalize_content_review_issue(
                f"{rejected_evidence_count} source suggestion(s) were rejected and need administrator repair or removal.",
                code="rejected_evidence_suggestions",
                severity="warning",
            )
        )

    if needs_review_count:
        warnings.append(
            normalize_content_review_issue(
                f"{needs_review_count} source suggestion(s) still need administrator review.",
                code="review_needed_evidence_suggestions",
                severity="warning",
            )
        )

    bias_review = {
        "commercial_bias_risk": (
            "high" if promotional_source_count else
            "moderate" if promotional_source_count else
            "low"
        ),
        "balance_status": "needs_review" if blocking_issues or promotional_source_count else "balanced",
        "promotional_source_count": promotional_source_count,
        "primary_evidence_count": primary_evidence_count,
        "summary": (
            "Promotional material must be removed or replaced before client release."
            if promotional_source_count
            else "AI-suggested source notes still need administrator confirmation."
            if suggested_ai_count
            else "Some source suggestions still need administrator review or repair."
            if rejected_evidence_count or needs_review_count
            else "No obvious commercial-risk source signals were detected in the current source notes."
        ),
    }

    review_status = "blocked" if blocking_issues else "review_required"
    attestation = prior_integrity["content_attestation"] if prior_integrity else defaults["content_attestation"]

    return {
        "review_status": review_status,
        "blocking_issues": blocking_issues,
        "warnings": warnings,
        "evidence_ledger": evidence_ledger,
        "bias_review": bias_review,
        "content_attestation": attestation,
        "last_reviewed_at": format_iso_timestamp(),
    }
