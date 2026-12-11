import { getEvidenceReviewConfig } from './client-config.js';

let EVIDENCE_SOURCE_TYPE_OPTIONS = [
  'guideline',
  'systematic_review',
  'review_article',
  'research_study',
  'reference_material',
  'conference_abstract',
  'press_release',
  'grant_or_promotional_material'
];
let EVIDENCE_TIER_OPTIONS = ['high', 'moderate', 'low', 'unknown'];
let EVIDENCE_COMMERCIAL_RISK_OPTIONS = ['low', 'moderate', 'high'];
let EVIDENCE_REVIEW_STATE_OPTIONS = ['suggested', 'confirmed'];
let EVIDENCE_SOURCE_ORIGIN_OPTIONS = ['ai_search', 'admin_manual'];
let EVIDENCE_VALIDATION_ACCEPTED = 'accepted';
let EVIDENCE_VALIDATION_NEEDS_REVIEW = 'needs_review';
let EVIDENCE_VALIDATION_REJECTED = 'rejected';
let EVIDENCE_REPUTABLE_SOURCE_TYPES = new Set([
  'guideline',
  'systematic_review',
  'review_article',
  'research_study'
]);
let EVIDENCE_PROMOTIONAL_SOURCE_TYPES = new Set(['press_release', 'grant_or_promotional_material']);
const EVIDENCE_SOURCE_TYPE_ALIASES = {
  guidelines: 'guideline',
  consensus_statement: 'guideline',
  consensus_guideline: 'guideline',
  recommendation: 'guideline',
  peer_reviewed_article: 'review_article',
  peer_reviewed_review: 'review_article',
  journal_article: 'review_article',
  journal_review: 'review_article',
  narrative_review: 'review_article',
  review: 'review_article',
  meta_analysis: 'systematic_review',
  'meta-analysis': 'systematic_review',
  systematic_review_article: 'systematic_review',
  'systematic-review': 'systematic_review',
  randomized_trial: 'research_study',
  randomized_controlled_trial: 'research_study',
  phase_iii_trial: 'research_study',
  phase_3_trial: 'research_study'
};
let EVIDENCE_LOW_QUALITY_DOMAINS = new Set([
  'facebook.com',
  'instagram.com',
  'linkedin.com',
  'x.com',
  'twitter.com',
  'youtube.com'
]);
let EVIDENCE_PROMOTIONAL_DOMAIN_KEYWORDS = [
  'sponsor',
  'sponsored',
  'pharma',
  'biotech',
  'investor',
  'newsroom',
  'press',
  'marketing',
  'brand'
];

function applyEvidenceReviewConfig(config = getEvidenceReviewConfig()) {
  const validationStates = config.validationStates || {};

  EVIDENCE_SOURCE_TYPE_OPTIONS = [...config.sourceTypeOptions];
  EVIDENCE_TIER_OPTIONS = [...config.tierOptions];
  EVIDENCE_COMMERCIAL_RISK_OPTIONS = [...config.commercialRiskOptions];
  EVIDENCE_REVIEW_STATE_OPTIONS = [...config.reviewStateOptions];
  EVIDENCE_SOURCE_ORIGIN_OPTIONS = [...config.sourceOriginOptions];
  EVIDENCE_VALIDATION_ACCEPTED = validationStates.accepted || EVIDENCE_VALIDATION_ACCEPTED;
  EVIDENCE_VALIDATION_NEEDS_REVIEW = validationStates.needsReview || EVIDENCE_VALIDATION_NEEDS_REVIEW;
  EVIDENCE_VALIDATION_REJECTED = validationStates.rejected || EVIDENCE_VALIDATION_REJECTED;
  EVIDENCE_REPUTABLE_SOURCE_TYPES = new Set(config.reputableSourceTypes);
  EVIDENCE_PROMOTIONAL_SOURCE_TYPES = new Set(config.promotionalSourceTypes);
  EVIDENCE_LOW_QUALITY_DOMAINS = new Set(config.lowQualityDomains);
  EVIDENCE_PROMOTIONAL_DOMAIN_KEYWORDS = [...config.promotionalDomainKeywords];
}

applyEvidenceReviewConfig();

function createDefaultEvidenceEntry(overrides = {}) {
  const sourceOrigin = overrides.source_origin || 'admin_manual';
  const reviewState = overrides.review_state || (sourceOrigin === 'ai_search' ? 'suggested' : 'confirmed');

  return {
    material_id: overrides.material_id || '',
    source_name: overrides.source_name || 'New source link',
    url: overrides.url || '',
    publisher: overrides.publisher || '',
    published_at: overrides.published_at || '',
    source_origin: sourceOrigin,
    review_state: reviewState,
    review_notes: overrides.review_notes || '',
    source_type: overrides.source_type || 'reference_material',
    evidence_tier: overrides.evidence_tier || 'unknown',
    commercial_risk: overrides.commercial_risk || 'low',
    is_primary_evidence:
      typeof overrides.is_primary_evidence === 'boolean' ? overrides.is_primary_evidence : false,
    requires_corroboration: Boolean(overrides.requires_corroboration),
    corroboration_status: overrides.corroboration_status || 'not_needed',
    processing_status: overrides.processing_status || '',
    claim_scope: overrides.claim_scope || '',
    summary: overrides.summary || '',
    validation_state: overrides.validation_state || EVIDENCE_VALIDATION_NEEDS_REVIEW,
    validation_reason: overrides.validation_reason || '',
    approval_eligible: Boolean(overrides.approval_eligible)
  };
}

function normalizeEvidenceSourceType(value) {
  const normalizedValue = String(value || 'reference_material')
    .trim()
    .toLowerCase()
    .replace(/-/g, '_')
    .replace(/\s+/g, '_');
  return EVIDENCE_SOURCE_TYPE_ALIASES[normalizedValue] || normalizedValue || 'reference_material';
}

function canonicalizeEvidenceUrl(value) {
  try {
    const url = new URL(String(value || '').trim());
    if (!['http:', 'https:'].includes(url.protocol)) {
      return '';
    }
    const keptParams = Array.from(url.searchParams.entries()).filter(([key]) => !key.toLowerCase().startsWith('utm_'));
    url.search = '';
    keptParams.forEach(([key, entryValue]) => url.searchParams.append(key, entryValue));
    url.hash = '';
    url.pathname = url.pathname.replace(/\/+$/, '') || '/';
    return url.toString();
  } catch (error) {
    return '';
  }
}

function getEvidenceDomain(value) {
  try {
    return new URL(String(value || '').trim()).hostname.replace(/^www\./, '').toLowerCase();
  } catch (error) {
    return '';
  }
}

function isPromotionalEvidenceDomain(domain) {
  return (
    Boolean(domain) &&
    (EVIDENCE_LOW_QUALITY_DOMAINS.has(domain) ||
      EVIDENCE_PROMOTIONAL_DOMAIN_KEYWORDS.some((term) => domain.includes(term)))
  );
}

function classifyEvidenceEntry(entry) {
  const canonicalUrl = canonicalizeEvidenceUrl(entry.url);
  const domain = getEvidenceDomain(canonicalUrl);
  const sourceType = normalizeEvidenceSourceType(entry.source_type);
  const commercialRisk = String(entry.commercial_risk || 'moderate').toLowerCase();

  if (!canonicalUrl) {
    return {
      source_type: sourceType,
      validation_state: EVIDENCE_VALIDATION_REJECTED,
      validation_reason: 'Missing or invalid hyperlink.',
      approval_eligible: false
    };
  }

  if (isPromotionalEvidenceDomain(domain)) {
    return {
      source_type: sourceType,
      validation_state: EVIDENCE_VALIDATION_REJECTED,
      validation_reason: 'Domain appears promotional, social, or otherwise unsuitable for Content Review corroboration.',
      approval_eligible: false
    };
  }

  if (EVIDENCE_PROMOTIONAL_SOURCE_TYPES.has(sourceType) || commercialRisk === 'high') {
    return {
      source_type: sourceType,
      validation_state: EVIDENCE_VALIDATION_REJECTED,
      validation_reason: 'Source appears commercially influenced or promotional.',
      approval_eligible: false
    };
  }

  if (EVIDENCE_REPUTABLE_SOURCE_TYPES.has(sourceType)) {
    return {
      source_type: sourceType,
      validation_state: EVIDENCE_VALIDATION_ACCEPTED,
      validation_reason: '',
      approval_eligible: true
    };
  }

  if (['conference_abstract', 'reference_material', 'media_transcript'].includes(sourceType)) {
    return {
      source_type: sourceType,
      validation_state: EVIDENCE_VALIDATION_NEEDS_REVIEW,
      validation_reason: 'Source type does not yet qualify as reputable Content Review corroboration without administrator repair.',
      approval_eligible: false
    };
  }

  return {
    source_type: sourceType,
    validation_state: EVIDENCE_VALIDATION_NEEDS_REVIEW,
    validation_reason: 'Source type needs administrator review before it can count toward client release.',
    approval_eligible: false
  };
}

export {
  EVIDENCE_COMMERCIAL_RISK_OPTIONS,
  EVIDENCE_REVIEW_STATE_OPTIONS,
  EVIDENCE_SOURCE_ORIGIN_OPTIONS,
  EVIDENCE_SOURCE_TYPE_OPTIONS,
  EVIDENCE_TIER_OPTIONS,
  EVIDENCE_VALIDATION_ACCEPTED,
  EVIDENCE_VALIDATION_NEEDS_REVIEW,
  EVIDENCE_VALIDATION_REJECTED,
  applyEvidenceReviewConfig,
  canonicalizeEvidenceUrl,
  classifyEvidenceEntry,
  createDefaultEvidenceEntry
};
