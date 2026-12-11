import { AttunementInsightConfig } from './config.js';
import { AttunementInsightAuth } from './auth.js';
import {
  fetchJson,
  fetchBlobResponse,
  getDownloadFilename,
  triggerBlobDownload
} from './admin-api.js';
import {
  getSupportingMaterialConfig,
  loadClientConfig
} from './client-config.js';
import {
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
} from './admin-evidence.js';

const ATTUNEMENT_INSIGHT_CONFIG = window.AttunementInsightConfig || {};
const API_BASE = ATTUNEMENT_INSIGHT_CONFIG.apiBase || '';
const CLIENT_APP_URL = ATTUNEMENT_INSIGHT_CONFIG.learnerAppUrl || './index.html';
const ADMIN_DRAFT_STORAGE_KEY = 'attunementInsightAdminDraftBundle';
const ADMIN_INTAKE_STORAGE_KEY = 'attunementInsightAdminIntakeDraft';
let SUPPORTING_MATERIAL_MAX_FILES = 10;
let SUPPORTING_MATERIAL_MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024;
let SUPPORTING_MATERIAL_MAX_TOTAL_BYTES = 50 * 1024 * 1024;
const PATIENT_HEADSHOT_MAX_DIMENSION = 512;
const PATIENT_HEADSHOT_MAX_BYTES = 2 * 1024 * 1024;
const PATIENT_HEADSHOT_ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
let SUPPORTING_TEXT_EXTENSIONS = new Set(['txt', 'md', 'csv', 'json']);
let SUPPORTING_DOC_EXTENSIONS = new Set(['docx']);
let SUPPORTING_SLIDE_EXTENSIONS = new Set(['pptx']);
let SUPPORTING_SPREADSHEET_EXTENSIONS = new Set(['xlsx', 'xlsm']);
let SUPPORTING_PDF_EXTENSIONS = new Set(['pdf']);
let SUPPORTING_IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif']);
let SUPPORTING_AUDIO_EXTENSIONS = new Set(['mp3', 'm4a', 'wav', 'mpga']);
let SUPPORTING_VIDEO_EXTENSIONS = new Set(['mp4', 'mpeg', 'webm']);
let SUPPORTING_MATERIAL_CONTENT_KIND_STATUS = new Map([
  ['text', 'Ready'],
  ['docx', 'Will be summarized'],
  ['slides', 'Will be summarized'],
  ['spreadsheet', 'Will be summarized'],
  ['pdf', 'Will be summarized'],
  ['image', 'Will be summarized'],
  ['audio', 'Will be transcribed'],
  ['video', 'Will be transcribed']
]);
const adminState = {
  scenarios: [],
  evaluations: [],
  currentView: 'intake',
  isGenerating: false,
  hasGeneratedDraft: false,
  intakeData: createDefaultIntakeData(),
  scenarioData: createDefaultScenario(),
  evaluationData: createDefaultEvaluation(),
  manualScenarioId: false,
  manualEvaluationId: false,
  loadedScenarioId: null,
  loadedEvaluationId: null,
  activeEvaluationSectionIndex: 0,
  isContentReviewExportMenuOpen: false,
  isScenarioPickerOpen: false,
  supportingFiles: [],
  sourceMaterials: []
};
let adminAppInitialized = false;

function applySupportingMaterialConfig(config = getSupportingMaterialConfig()) {
  const extensionGroups = config.extensionGroups || {};

  SUPPORTING_MATERIAL_MAX_FILES = config.maxFiles;
  SUPPORTING_MATERIAL_MAX_FILE_SIZE_BYTES = config.maxFileSizeBytes;
  SUPPORTING_MATERIAL_MAX_TOTAL_BYTES = config.maxTotalBytes;
  SUPPORTING_TEXT_EXTENSIONS = new Set(extensionGroups.text || []);
  SUPPORTING_DOC_EXTENSIONS = new Set(extensionGroups.docx || []);
  SUPPORTING_SLIDE_EXTENSIONS = new Set(extensionGroups.slides || []);
  SUPPORTING_SPREADSHEET_EXTENSIONS = new Set(extensionGroups.spreadsheet || []);
  SUPPORTING_PDF_EXTENSIONS = new Set(extensionGroups.pdf || []);
  SUPPORTING_IMAGE_EXTENSIONS = new Set(extensionGroups.image || []);
  SUPPORTING_AUDIO_EXTENSIONS = new Set(extensionGroups.audio || []);
  SUPPORTING_VIDEO_EXTENSIONS = new Set(extensionGroups.video || []);
  SUPPORTING_MATERIAL_CONTENT_KIND_STATUS = new Map(
    (config.contentKinds || []).map((item) => [item.kind, item.status])
  );
}

applySupportingMaterialConfig();

function getSupportingFileExtension(fileName) {
  const parts = String(fileName || '').toLowerCase().split('.');
  return parts.length > 1 ? parts.pop() : '';
}

function formatFileSize(bytes) {
  const value = Number(bytes) || 0;
  if (value >= 1024 * 1024) {
    return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  }
  if (value >= 1024) {
    return `${Math.round(value / 1024)} KB`;
  }
  return `${value} B`;
}

function detectSupportingFileKind(file) {
  const extension = getSupportingFileExtension(file?.name);
  const type = String(file?.type || '').toLowerCase();

  if (
    SUPPORTING_TEXT_EXTENSIONS.has(extension) ||
    type.startsWith('text/') ||
    type === 'application/json'
  ) {
    return { sourceKind: 'text', status: SUPPORTING_MATERIAL_CONTENT_KIND_STATUS.get('text') || 'Ready' };
  }
  if (SUPPORTING_DOC_EXTENSIONS.has(extension)) {
    return { sourceKind: 'docx', status: SUPPORTING_MATERIAL_CONTENT_KIND_STATUS.get('docx') || 'Will be summarized' };
  }
  if (SUPPORTING_SLIDE_EXTENSIONS.has(extension)) {
    return { sourceKind: 'slides', status: SUPPORTING_MATERIAL_CONTENT_KIND_STATUS.get('slides') || 'Will be summarized' };
  }
  if (SUPPORTING_SPREADSHEET_EXTENSIONS.has(extension)) {
    return { sourceKind: 'spreadsheet', status: SUPPORTING_MATERIAL_CONTENT_KIND_STATUS.get('spreadsheet') || 'Will be summarized' };
  }
  if (SUPPORTING_PDF_EXTENSIONS.has(extension)) {
    return { sourceKind: 'pdf', status: SUPPORTING_MATERIAL_CONTENT_KIND_STATUS.get('pdf') || 'Will be summarized' };
  }
  if (SUPPORTING_IMAGE_EXTENSIONS.has(extension)) {
    return { sourceKind: 'image', status: SUPPORTING_MATERIAL_CONTENT_KIND_STATUS.get('image') || 'Will be summarized' };
  }
  if (SUPPORTING_AUDIO_EXTENSIONS.has(extension)) {
    return { sourceKind: 'audio', status: SUPPORTING_MATERIAL_CONTENT_KIND_STATUS.get('audio') || 'Will be transcribed' };
  }
  if (SUPPORTING_VIDEO_EXTENSIONS.has(extension)) {
    return { sourceKind: 'video', status: SUPPORTING_MATERIAL_CONTENT_KIND_STATUS.get('video') || 'Will be transcribed' };
  }
  return { sourceKind: 'unsupported', status: 'Unsupported' };
}

function buildSupportingFileValidationMessage(file, totalBytesAfterAdd) {
  if (!file) {
    return 'File could not be read.';
  }
  if (file.size > SUPPORTING_MATERIAL_MAX_FILE_SIZE_BYTES) {
    return `${file.name} exceeds the 20 MB per-file limit.`;
  }
  if (totalBytesAfterAdd > SUPPORTING_MATERIAL_MAX_TOTAL_BYTES) {
    return 'Supporting materials exceed the 50 MB total upload limit.';
  }
  const profile = detectSupportingFileKind(file);
  if (profile.sourceKind === 'unsupported') {
    return `${file.name} is not a supported file type.`;
  }
  return '';
}

function createSupportingFileEntry(file, duplicateIndex = 1, existingTotalBytes = 0) {
  const profile = detectSupportingFileKind(file);
  const validationMessage = buildSupportingFileValidationMessage(file, existingTotalBytes + (file?.size || 0));

  return {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
    file,
    fileName: file?.name || 'uploaded_file',
    fileSize: Number(file?.size) || 0,
    contentType: file?.type || '',
    sourceKind: profile.sourceKind,
    status: validationMessage ? 'Unsupported' : profile.status,
    note:
      duplicateIndex > 1
        ? `Duplicate filename retained separately (${duplicateIndex}).`
        : validationMessage,
    isError: Boolean(validationMessage)
  };
}

function normalizeSourceMaterials(sourceMaterials) {
  if (!Array.isArray(sourceMaterials)) {
    return [];
  }

  return sourceMaterials
    .filter((material) => material && typeof material === 'object')
    .map((material) => ({
      material_id: String(material.material_id || ''),
      file_name: String(material.file_name || ''),
      content_type: String(material.content_type || ''),
      file_size: Number(material.file_size) || 0,
      source_kind: String(material.source_kind || ''),
      processing_status: String(material.processing_status || ''),
      brief: String(material.brief || ''),
      excerpt: String(material.excerpt || ''),
      source_type: String(material.source_type || 'reference_material'),
      evidence_tier: String(material.evidence_tier || 'unknown'),
      commercial_risk: String(material.commercial_risk || 'moderate'),
      is_primary_evidence: Boolean(material.is_primary_evidence),
      requires_corroboration: Boolean(material.requires_corroboration),
      corroboration_status: String(material.corroboration_status || 'unknown')
    }))
    .filter((material) => material.file_name || material.brief);
}

function createDefaultContentReview() {
  return {
    review_status: 'draft',
    blocking_issues: [],
    warnings: [],
    evidence_ledger: [],
    bias_review: {
      commercial_bias_risk: 'unknown',
      balance_status: 'needs_review',
      promotional_source_count: 0,
      primary_evidence_count: 0,
      summary: ''
    },
    content_attestation: {
      reviewer_name: '',
      attested: false,
      attested_at: null,
      attestation_statement:
        'I attest that this coaching scenario is appropriate, balanced, non-therapeutic, and ready for client-facing reflective practice.'
    },
    last_reviewed_at: null
  };
}

function normalizeContentReviewIssueList(value) {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((item) => {
      if (item && typeof item === 'object') {
        return {
          code: String(item.code || 'issue'),
          severity: String(item.severity || 'warning'),
          message: String(item.message || ''),
          source: String(item.source || 'system')
        };
      }

      return {
        code: 'issue',
        severity: 'warning',
        message: String(item || ''),
        source: 'system'
      };
    })
    .filter((item) => item.message);
}

function normalizeEvidenceLedger(value) {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .filter((item) => item && typeof item === 'object')
    .map((item) =>
      (() => {
        const normalizedEntry = createDefaultEvidenceEntry({
        material_id: String(item.material_id || ''),
        source_name: String(item.source_name || item.file_name || ''),
        url: String(item.url || ''),
        publisher: String(item.publisher || ''),
        published_at: String(item.published_at || ''),
        source_origin: String(item.source_origin || ''),
        review_state: String(item.review_state || ''),
        review_notes: String(item.review_notes || ''),
        source_type: String(item.source_type || 'reference_material'),
        evidence_tier: String(item.evidence_tier || 'unknown'),
        commercial_risk: String(item.commercial_risk || 'moderate'),
        is_primary_evidence: Boolean(item.is_primary_evidence),
        requires_corroboration: Boolean(item.requires_corroboration),
        corroboration_status: String(item.corroboration_status || 'unknown'),
        processing_status: String(item.processing_status || ''),
        claim_scope: String(item.claim_scope || ''),
        summary: String(item.summary || item.brief || ''),
        validation_state: String(item.validation_state || ''),
        validation_reason: String(item.validation_reason || ''),
        approval_eligible: Boolean(item.approval_eligible)
      });
        const classification = classifyEvidenceEntry(normalizedEntry);

        return {
          ...normalizedEntry,
          url: canonicalizeEvidenceUrl(normalizedEntry.url),
          source_type: classification.source_type,
          validation_state: classification.validation_state,
          validation_reason: classification.validation_reason,
          approval_eligible: classification.approval_eligible
        };
      })()
    )
    .filter((item) => item.source_name);
}

function normalizeContentReview(value) {
  const defaults = createDefaultContentReview();
  const source = value && typeof value === 'object' ? value : {};
  const biasReview =
    source.bias_review && typeof source.bias_review === 'object' ? source.bias_review : {};
  const contentAttestation =
    source.content_attestation && typeof source.content_attestation === 'object'
      ? source.content_attestation
      : {};

  return {
    review_status: String(source.review_status || defaults.review_status),
    blocking_issues: normalizeContentReviewIssueList(source.blocking_issues),
    warnings: normalizeContentReviewIssueList(source.warnings),
    evidence_ledger: normalizeEvidenceLedger(source.evidence_ledger),
    bias_review: {
      ...defaults.bias_review,
      ...biasReview
    },
    content_attestation: {
      ...defaults.content_attestation,
      ...contentAttestation,
      attested: Boolean(contentAttestation.attested)
    },
    last_reviewed_at: source.last_reviewed_at || null
  };
}

function createDefaultReplayVariationConfig() {
  return {
    enabled: false,
    selection_mode: 'deterministic_by_session',
    variants: []
  };
}

function createDefaultReplayVariant(index = 1) {
  return {
    variation_id: `variation_${index}`,
    label: '',
    weight: 1,
    prebrief_note: '',
    tone: {
      affect: '',
      communication_style: ''
    },
    opening_statement_override: '',
    context_overrides: {
      concept_details: {},
      reflection_context: {}
    },
    distractor_concern: {
      summary: '',
      disclosure_guidance: ''
    },
    hidden_red_flag: {
      summary: '',
      disclosure_guidance: ''
    },
    hidden_context: {
      summary: '',
      disclosure_guidance: ''
    },
    response_rule_overrides: [],
    core_learning_override: {
      target_concept: '',
      client_reflection_goals: []
    }
  };
}

function normalizeReplayVariation(config) {
  const source = config && typeof config === 'object' ? config : {};
  const variants = Array.isArray(source.variants) ? source.variants : [];

  return {
    enabled: Boolean(source.enabled),
    selection_mode: source.selection_mode || 'deterministic_by_session',
    variants: variants.map((variant, index) => {
      const defaults = createDefaultReplayVariant(index + 1);
      const tone = variant?.tone && typeof variant.tone === 'object' ? variant.tone : {};
      const distractorConcern =
        variant?.distractor_concern && typeof variant.distractor_concern === 'object'
          ? variant.distractor_concern
          : {};
      const hiddenRedFlag =
        variant?.hidden_red_flag && typeof variant.hidden_red_flag === 'object'
          ? variant.hidden_red_flag
          : {};
      const hiddenContext =
        variant?.hidden_context && typeof variant.hidden_context === 'object'
          ? variant.hidden_context
          : {};
      const coreLearningOverride =
        variant?.core_learning_override && typeof variant.core_learning_override === 'object'
          ? variant.core_learning_override
          : {};
      const contextOverrides =
        variant?.context_overrides && typeof variant.context_overrides === 'object'
          ? variant.context_overrides
          : {};

      return {
        ...defaults,
        ...variant,
        tone: {
          ...defaults.tone,
          ...tone
        },
        context_overrides: {
          concept_details:
            contextOverrides.concept_details && typeof contextOverrides.concept_details === 'object'
              ? contextOverrides.concept_details
              : {},
          reflection_context:
            contextOverrides.reflection_context && typeof contextOverrides.reflection_context === 'object'
              ? contextOverrides.reflection_context
              : {}
        },
        distractor_concern: {
          ...defaults.distractor_concern,
          ...distractorConcern
        },
        hidden_red_flag: {
          ...defaults.hidden_red_flag,
          ...hiddenRedFlag
        },
        hidden_context: {
          ...defaults.hidden_context,
          ...hiddenContext
        },
        response_rule_overrides: Array.isArray(variant?.response_rule_overrides)
          ? variant.response_rule_overrides
          : [],
        core_learning_override: {
          target_concept: coreLearningOverride.target_concept || '',
          client_reflection_goals: Array.isArray(coreLearningOverride.client_reflection_goals)
            ? coreLearningOverride.client_reflection_goals
            : []
        }
      };
    })
  };
}

function createDefaultScenario() {
  return {
    scenario_id: 'new_scenario',
    title: 'New Scenario',
    specialty: 'Core Wellbeing',
    setting: 'Reflective journal session',
    difficulty: '',
    coach_profile: {
      name: 'Reflection Coach',
      age: '',
      gender: '',
      occupation: '',
      avatar: null
    },
    coaching_concept: '',
    opening_statement: '',
    dialogue_instructions: ['Lead the client with one focused reflective question at a time.'],
    concept_details: {
      concept_summary: '',
      practice_prompt: '',
      practice_steps: [],
      common_barriers: [],
      reflection_boundaries: [],
      success_signals: []
    },
    prior_experience_notes: [],
    current_practices: [],
    avoidances: [],
    support_context: [],
    reflection_context: {
      life_context: '',
      current_pattern: '',
      likely_barriers: [],
      relevant_supports: [],
      preferred_practice_context: ''
    },
    coach_notes: {
      general: '',
      boundaries: '',
      encouragement_style: '',
      pacing_notes: '',
      escalation_boundary: ''
    },
    target_concept: '',
    client_reflection_goals: [],
    evaluation_id: 'evaluation_new_scenario',
    response_rules: [
      {
        keywords: ['example reflection'],
        response: 'Example coach response.'
      }
    ],
    fallback_response: '',
    content_review: createDefaultContentReview(),
    replay_variation: createDefaultReplayVariationConfig()
  };
}

function createDefaultEvaluation() {
  return {
    evaluation_id: 'evaluation_new_scenario',
    title: 'New Scenario Evaluation',
    description: '',
    specialty: '',
    max_points: 10,
    sections: [
      {
        section_id: 'concept_understanding',
        title: 'Concept Understanding',
        max_points: 4,
        items: [
          {
            item_id: 'core_item',
            title: 'Core concept item',
            max_points: 4,
            minimum_matches: 1,
            scoring_keywords: ['reflect']
          }
        ]
      },
      {
        section_id: 'reflection_quality',
        title: 'Reflection Quality',
        max_points: 6,
        items: [
          {
            item_id: 'reflection_depth',
            title: 'Connects the concept to a specific personal moment',
            max_points: 3,
            minimum_matches: 1,
            scoring_keywords: ['I noticed', 'I felt', 'when I', 'because', 'pattern']
          },
          {
            item_id: 'reflection_next_step',
            title: 'Names one realistic next reflection or practice step',
            max_points: 3,
            minimum_matches: 1,
            scoring_keywords: ['next', 'try', 'practice', 'step', 'today']
          }
        ]
      }
    ]
  };
}

function createDefaultIntakeData() {
  return {
    scenario_description: '',
    client_reflection_goals: [],
    specialty_context: '',
    target_concept: '',
    alternate_framings: '',
    reflection_prompts: '',
    supporting_details: '',
    client_role: '',
    client_context: '',
    primary_session_goal: '',
    client_reflection_concern: '',
    knowledge_boundaries: '',
    additional_knowledge_details: '',
    voice_cues: '',
    emotional_states: '',
    additional_emotional_details: '',
    generate_scenario_variants: false,
    scenario_variant_count: 0,
    proactively_asks_questions: '',
    questions_for_coach: '',
    ideal_answers: ''
  };
}

function normalizeScenarioVariantCount(value, generateScenarioVariants = false) {
  if (!generateScenarioVariants) {
    return 0;
  }

  const normalizedValue = Number.parseInt(String(value ?? '').trim(), 10);
  return Number.isInteger(normalizedValue) && normalizedValue >= 1 ? normalizedValue : 2;
}

function normalizeIntakeData(intakeData) {
  const source = intakeData && typeof intakeData === 'object' ? intakeData : {};
  const generateScenarioVariants = Boolean(source.generate_scenario_variants);

  return {
    ...createDefaultIntakeData(),
    ...source,
    client_reflection_goals: Array.isArray(source.client_reflection_goals)
      ? source.client_reflection_goals.map((objective) => String(objective || '').trim()).filter(Boolean)
      : splitMultilineValue(source.client_reflection_goals || ''),
    generate_scenario_variants: generateScenarioVariants,
    scenario_variant_count: normalizeScenarioVariantCount(source.scenario_variant_count, generateScenarioVariants)
  };
}

function normalizeEvaluationData(evaluationData) {
  const defaults = createDefaultEvaluation();
  const source = evaluationData && typeof evaluationData === 'object' ? evaluationData : {};

  return {
    ...defaults,
    ...source,
    sections: Array.isArray(source.sections) ? source.sections : defaults.sections
  };
}

function normalizeCoachAvatar(avatar) {
  if (!avatar || typeof avatar !== 'object') {
    return null;
  }

  const dataUrl = String(avatar.data_url || '').trim();
  const mimeType = String(avatar.mime_type || '').trim();
  if (
    !dataUrl ||
    !PATIENT_HEADSHOT_ALLOWED_TYPES.has(mimeType) ||
    !dataUrl.startsWith(`data:${mimeType};base64,`)
  ) {
    return null;
  }

  return {
    source: avatar.source === 'generated' ? 'generated' : 'uploaded',
    data_url: dataUrl,
    mime_type: mimeType,
    alt_text: String(avatar.alt_text || '').trim(),
    prompt_summary: String(avatar.prompt_summary || '').trim(),
    updated_at: String(avatar.updated_at || '').trim()
  };
}

function normalizeScenarioData(scenarioData) {
  const defaults = createDefaultScenario();
  const source = scenarioData && typeof scenarioData === 'object' ? scenarioData : {};
  const coachProfile = {
    ...defaults.coach_profile,
    ...(source.coach_profile || {})
  };
  coachProfile.avatar = normalizeCoachAvatar(coachProfile.avatar);

  return {
    ...defaults,
    ...source,
    coach_profile: coachProfile,
    concept_details:
      source.concept_details && typeof source.concept_details === 'object'
        ? source.concept_details
        : defaults.concept_details,
    reflection_context:
      source.reflection_context && typeof source.reflection_context === 'object'
        ? source.reflection_context
        : defaults.reflection_context,
    coach_notes:
      source.coach_notes && typeof source.coach_notes === 'object'
        ? source.coach_notes
        : defaults.coach_notes,
    dialogue_instructions: Array.isArray(source.dialogue_instructions)
      ? source.dialogue_instructions
      : defaults.dialogue_instructions,
    prior_experience_notes: Array.isArray(source.prior_experience_notes)
      ? source.prior_experience_notes
      : defaults.prior_experience_notes,
    current_practices: Array.isArray(source.current_practices) ? source.current_practices : defaults.current_practices,
    avoidances: Array.isArray(source.avoidances) ? source.avoidances : defaults.avoidances,
    support_context: Array.isArray(source.support_context)
      ? source.support_context
      : defaults.support_context,
    client_reflection_goals: Array.isArray(source.client_reflection_goals)
      ? source.client_reflection_goals
      : defaults.client_reflection_goals,
    response_rules: Array.isArray(source.response_rules)
      ? source.response_rules
      : defaults.response_rules,
    content_review: normalizeContentReview(source.content_review),
    replay_variation: normalizeReplayVariation(source.replay_variation)
  };
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');
}

function deriveEvaluationId(scenarioId) {
  const normalizedScenarioId = slugify(scenarioId) || 'new_scenario';
  return `evaluation_${normalizedScenarioId}`;
}

function syncLinkedEvaluationField(evaluationId) {
  document.getElementById('evaluationIdLinkInput').value = evaluationId || '';
}

function applyBundleIdSync(scenarioId, options = {}) {
  const normalizedScenarioId = slugify(scenarioId) || 'new_scenario';
  const nextEvaluationId = deriveEvaluationId(normalizedScenarioId);

  document.getElementById('scenarioIdInput').value = normalizedScenarioId;

  if (options.forceEvaluationSync || !adminState.manualEvaluationId) {
    document.getElementById('evaluationIdInput').value = nextEvaluationId;
  }

  syncLinkedEvaluationField(document.getElementById('evaluationIdInput').value.trim());
}

function createDefaultBundle() {
  const scenarioData = createDefaultScenario();
  const evaluationData = createDefaultEvaluation();

  scenarioData.evaluation_id = evaluationData.evaluation_id;

  return {
    scenarioData,
    evaluationData
  };
}

function splitMultilineValue(value) {
  return String(value || '')
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function objectValueToTextarea(value) {
  if (Array.isArray(value)) {
    return value.join('\n');
  }

  return value ?? '';
}

function parseMaybeList(text) {
  const lines = splitMultilineValue(text);
  if (lines.length > 1) {
    return lines;
  }
  return lines[0] || '';
}

function getViewElement(viewId) {
  return document.getElementById(viewId);
}

function showView(viewId) {
  const view = getViewElement(viewId);
  if (!view) {
    return;
  }

  view.classList.remove('is-hidden');
  view.setAttribute('aria-hidden', 'false');
}

function hideView(viewId) {
  const view = getViewElement(viewId);
  if (!view) {
    return;
  }

  view.classList.add('is-hidden');
  view.setAttribute('aria-hidden', 'true');
}

function toggleElementVisibility(elementId, isVisible) {
  const element = document.getElementById(elementId);
  if (!element) {
    return;
  }

  element.classList.toggle('is-hidden', !isVisible);
  element.setAttribute('aria-hidden', isVisible ? 'false' : 'true');
}

let _editorScrollSpyObserver = null;

function initEditorScrollSpy() {
  if (_editorScrollSpyObserver) {
    _editorScrollSpyObserver.disconnect();
  }

  const navLinks = document.querySelectorAll('#editorSidebarNavPanel .admin-editor-rail-link');
  const sections = document.querySelectorAll('.admin-editor-content .admin-editor-section');

  if (!navLinks.length || !sections.length) {
    return;
  }

  const linkBySection = new Map();
  navLinks.forEach((link) => {
    const id = link.getAttribute('href')?.replace('#', '');
    if (id) linkBySection.set(id, link);
  });

  function setActiveLink(id) {
    navLinks.forEach((link) => link.classList.remove('is-active'));
    const active = linkBySection.get(id);
    if (active) active.classList.add('is-active');
  }

  _editorScrollSpyObserver = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          setActiveLink(entry.target.id);
        }
      });
    },
    { rootMargin: '-10% 0px -60% 0px', threshold: 0 }
  );

  sections.forEach((section) => _editorScrollSpyObserver.observe(section));
}

function setCurrentView(viewName) {
  adminState.currentView = viewName;
  const isEditorView = viewName === 'editor';
  setContentReviewExportMenuOpen(false);
  setScenarioPickerOpen(false);

  toggleElementVisibility('editorSidebarNavPanel', isEditorView);

  if (isEditorView) {
    hideView('intakeView');
    showView('editorView');
    requestAnimationFrame(initEditorScrollSpy);
    return;
  }

  if (_editorScrollSpyObserver) {
    _editorScrollSpyObserver.disconnect();
    _editorScrollSpyObserver = null;
  }

  showView('intakeView');
  hideView('editorView');
}

function serializeDraftBundle() {
  return JSON.stringify({
    intakeData: adminState.intakeData,
    scenarioData: adminState.scenarioData,
    evaluationData: adminState.evaluationData,
    sourceMaterials: adminState.sourceMaterials
  });
}

function persistDraftBundle() {
  if (!adminState.hasGeneratedDraft || adminState.loadedScenarioId) {
    sessionStorage.removeItem(ADMIN_DRAFT_STORAGE_KEY);
    return;
  }

  sessionStorage.setItem(ADMIN_DRAFT_STORAGE_KEY, serializeDraftBundle());
}

function clearDraftBundle() {
  adminState.hasGeneratedDraft = false;
  sessionStorage.removeItem(ADMIN_DRAFT_STORAGE_KEY);
}

function persistIntakeDraft() {
  sessionStorage.setItem(ADMIN_INTAKE_STORAGE_KEY, JSON.stringify(adminState.intakeData));
}

function clearIntakeDraft() {
  adminState.intakeData = createDefaultIntakeData();
  sessionStorage.removeItem(ADMIN_INTAKE_STORAGE_KEY);
}

function loadStoredJson(storageKey) {
  const rawValue = sessionStorage.getItem(storageKey);
  if (!rawValue) {
    return null;
  }

  try {
    return JSON.parse(rawValue);
  } catch (error) {
    sessionStorage.removeItem(storageKey);
    return null;
  }
}

function setIntakeStatus(message, isError = false) {
  const element = document.getElementById('intakeStatus');
  element.textContent = message;
  element.classList.toggle('is-error', isError);
}

function setSaveStatus(message, isError = false) {
  const element = document.getElementById('adminSaveStatus');
  element.textContent = message;
  element.classList.toggle('is-error', isError);
}

function setCoachAvatarStatus(message, isError = false) {
  const element = document.getElementById('coachAvatarStatus');
  if (!element) {
    return;
  }
  element.textContent = message;
  element.classList.toggle('is-error', isError);
}

function buildCoachAvatarAltText() {
  const coachProfile = adminState.scenarioData.coach_profile || {};
  const name = coachProfile.name || 'Reflection Coach';
  return `Avatar for ${name}`;
}

function setCoachAvatarLoading(isLoading) {
  const generateButton = document.getElementById('generateCoachAvatarButton');
  const uploadButton = document.getElementById('uploadCoachAvatarButton');
  const removeButton = document.getElementById('removeCoachAvatarButton');

  if (generateButton) {
    generateButton.disabled = isLoading;
    generateButton.textContent = isLoading ? 'Generating...' : 'Generate Avatar';
  }
  if (uploadButton) {
    uploadButton.disabled = isLoading;
  }
  if (removeButton) {
    removeButton.disabled = isLoading;
  }
}

function renderCoachAvatarCard() {
  const preview = document.getElementById('coachAvatarPreview');
  const removeButton = document.getElementById('removeCoachAvatarButton');
  const uploadButton = document.getElementById('uploadCoachAvatarButton');
  const avatar = normalizeCoachAvatar(adminState.scenarioData.coach_profile?.avatar);

  if (!preview) {
    return;
  }

  if (!avatar) {
    preview.innerHTML = '<div class="admin-coach-avatar-empty">No coach avatar added yet.</div>';
    if (removeButton) {
      removeButton.classList.add('is-hidden');
    }
    if (uploadButton) {
      uploadButton.textContent = 'Upload';
    }
    return;
  }

  preview.innerHTML = `
    <img
      class="admin-coach-avatar-image"
      src="${escapeHtml(avatar.data_url)}"
      alt="${escapeHtml(avatar.alt_text || buildCoachAvatarAltText())}"
    />
    <div class="admin-coach-avatar-meta">
      <div>${avatar.source === 'generated' ? 'Generated avatar' : 'Uploaded avatar'}</div>
      ${avatar.updated_at ? `<div>${escapeHtml(avatar.updated_at)}</div>` : ''}
    </div>
  `;
  if (removeButton) {
    removeButton.classList.remove('is-hidden');
  }
  if (uploadButton) {
    uploadButton.textContent = 'Change Upload';
  }
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.readAsDataURL(blob);
  });
}

function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not load the selected image.'));
    };
    image.src = objectUrl;
  });
}

function canvasToBlob(canvas, mimeType, quality) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

async function buildCompressedCoachAvatar(file) {
  if (!file) {
    return null;
  }
  if (!PATIENT_HEADSHOT_ALLOWED_TYPES.has(file.type)) {
    throw new Error('Use a PNG, JPEG, or WebP image for the coach avatar.');
  }

  const image = await loadImageFromFile(file);
  const sourceSize = Math.min(image.naturalWidth || image.width, image.naturalHeight || image.height);
  if (!sourceSize) {
    throw new Error('The selected image is too small or unreadable.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = PATIENT_HEADSHOT_MAX_DIMENSION;
  canvas.height = PATIENT_HEADSHOT_MAX_DIMENSION;
  const context = canvas.getContext('2d');
  const offsetX = ((image.naturalWidth || image.width) - sourceSize) / 2;
  const offsetY = ((image.naturalHeight || image.height) - sourceSize) / 2;
  context.drawImage(
    image,
    offsetX,
    offsetY,
    sourceSize,
    sourceSize,
    0,
    0,
    PATIENT_HEADSHOT_MAX_DIMENSION,
    PATIENT_HEADSHOT_MAX_DIMENSION
  );

  let blob = await canvasToBlob(canvas, 'image/webp', 0.82);
  let mimeType = 'image/webp';
  if (!blob) {
    blob = await canvasToBlob(canvas, 'image/jpeg', 0.86);
    mimeType = 'image/jpeg';
  }
  if (!blob) {
    throw new Error('Could not compress the selected image.');
  }
  if (blob.size > PATIENT_HEADSHOT_MAX_BYTES) {
    throw new Error('The coach avatar must be 2 MB or smaller after compression.');
  }

  return {
    source: 'uploaded',
    data_url: await blobToDataUrl(blob),
    mime_type: mimeType,
    alt_text: buildCoachAvatarAltText(),
    prompt_summary: '',
    updated_at: new Date().toISOString()
  };
}

function getSupportingFilesTotalBytes(entries = adminState.supportingFiles) {
  return entries.reduce((sum, entry) => sum + (Number(entry.fileSize) || 0), 0);
}

function renderSupportingMaterialsList() {
  const container = document.getElementById('supportingMaterialsList');
  if (!container) {
    return;
  }

  if (!adminState.supportingFiles.length) {
    container.innerHTML =
      '<div class="admin-empty-state admin-supporting-empty">No draft-only source files uploaded yet.</div>';
    return;
  }

  container.innerHTML = adminState.supportingFiles
    .map((entry) => {
      const duplicateCount = adminState.supportingFiles.filter((candidate) => candidate.fileName === entry.fileName).length;
      const note = entry.note || (duplicateCount > 1 ? 'Duplicate filename retained separately.' : '');

      return `
        <article class="admin-supporting-item" data-supporting-file-id="${escapeHtml(entry.id)}">
          <div class="admin-supporting-item-header">
            <div>
              <div class="admin-supporting-item-title">${escapeHtml(entry.fileName)}</div>
              <div class="admin-supporting-item-meta">
                ${escapeHtml(entry.sourceKind || 'unknown')} • ${escapeHtml(formatFileSize(entry.fileSize))}
              </div>
            </div>
            <button class="secondary-button danger-button" type="button" data-action="remove-supporting-file">Remove</button>
          </div>
          <div class="admin-supporting-item-status${entry.isError ? ' is-error' : ''}">${escapeHtml(entry.status)}</div>
          ${note ? `<div class="admin-supporting-item-note">${escapeHtml(note)}</div>` : ''}
        </article>
      `;
    })
    .join('');
}

function renderSourceMaterialsSummary() {
  const container = document.getElementById('sourceMaterialsSummary');
  if (!container) {
    return;
  }

  if (!adminState.sourceMaterials.length) {
    container.innerHTML =
      '<div class="admin-empty-state admin-supporting-empty">No draft-only supporting materials have been considered for this scenario draft yet.</div>';
    return;
  }

  container.innerHTML = adminState.sourceMaterials
    .map(
      (material) => `
        <article class="admin-source-material-card">
          <div class="admin-source-material-header">
            <div>
              <div class="admin-source-material-title">${escapeHtml(material.file_name || 'Uploaded material')}</div>
              <div class="admin-source-material-meta">
                ${escapeHtml(material.source_kind || 'unknown')} • ${escapeHtml(formatFileSize(material.file_size))} • ${escapeHtml(
                  material.processing_status || 'Considered'
                )}
              </div>
              <div class="admin-source-material-meta">
                ${escapeHtml(material.source_type || 'reference_material')} • source strength ${escapeHtml(
                  material.evidence_tier || 'unknown'
                )} • commercial risk ${escapeHtml(material.commercial_risk || 'moderate')}
              </div>
              <div class="admin-source-material-meta">
                ${material.is_primary_evidence ? 'Primary source' : 'Supporting source'} • ${
                  material.requires_corroboration ? 'Needs corroboration' : 'No corroboration required'
                } • ${escapeHtml(material.corroboration_status || 'unknown')}
              </div>
            </div>
          </div>
          ${material.brief ? `<div class="admin-source-material-brief">${escapeHtml(material.brief)}</div>` : ''}
          ${material.excerpt ? `<div class="admin-source-material-excerpt">${escapeHtml(material.excerpt)}</div>` : ''}
        </article>
      `
    )
    .join('');
}

function collectEvidenceLedgerFromForm() {
  const ledgerContainer = document.getElementById('integrityEvidenceLedger');
  if (!ledgerContainer) {
    return normalizeEvidenceLedger(adminState.scenarioData?.content_review?.evidence_ledger);
  }

  const entries = Array.from(ledgerContainer.querySelectorAll('[data-evidence-index]')).map((card) =>
    (() => {
      const baseEntry = createDefaultEvidenceEntry({
      material_id: card.dataset.materialId || '',
      source_name: card.querySelector('.evidence-source-name')?.value.trim() || '',
      url: card.querySelector('.evidence-url')?.value.trim() || '',
      publisher: card.querySelector('.evidence-publisher')?.value.trim() || '',
      published_at: card.querySelector('.evidence-published-at')?.value.trim() || '',
      source_origin: card.querySelector('.evidence-source-origin')?.value || card.dataset.sourceOrigin || 'admin_manual',
      review_state: card.querySelector('.evidence-review-state')?.value || 'suggested',
      review_notes: card.querySelector('.evidence-review-notes')?.value.trim() || '',
      source_type: card.querySelector('.evidence-source-type')?.value || 'reference_material',
      evidence_tier: card.querySelector('.evidence-tier')?.value || 'unknown',
      commercial_risk: card.querySelector('.evidence-commercial-risk')?.value || 'moderate',
      is_primary_evidence: Boolean(card.querySelector('.evidence-is-primary')?.checked),
      requires_corroboration: Boolean(card.querySelector('.evidence-requires-corroboration')?.checked),
      corroboration_status: card.querySelector('.evidence-corroboration-status')?.value || 'unknown',
      processing_status: card.querySelector('.evidence-processing-status')?.value.trim() || '',
      claim_scope: card.querySelector('.evidence-claim-scope')?.value.trim() || '',
      summary: card.querySelector('.evidence-summary')?.value.trim() || ''
    });
      const classification = classifyEvidenceEntry(baseEntry);

      return {
        ...baseEntry,
        url: canonicalizeEvidenceUrl(baseEntry.url),
        source_type: classification.source_type,
        validation_state: classification.validation_state,
        validation_reason: classification.validation_reason,
        approval_eligible: classification.approval_eligible
      };
    })()
  );

  return normalizeEvidenceLedger(entries);
}

function collectContentReviewFromForm() {
  const currentIntegrity = normalizeContentReview(adminState.scenarioData.content_review);
  const reviewerNameInput = document.getElementById('integrityReviewerNameInput');
  const attestationInput = document.getElementById('integrityAttestationInput');
  const statementInput = document.getElementById('integrityAttestationStatementInput');

  return {
    ...currentIntegrity,
    evidence_ledger: collectEvidenceLedgerFromForm(),
    content_attestation: {
      ...currentIntegrity.content_attestation,
      reviewer_name: reviewerNameInput ? reviewerNameInput.value.trim() : currentIntegrity.content_attestation.reviewer_name,
      attested: attestationInput ? Boolean(attestationInput.checked) : currentIntegrity.content_attestation.attested,
      attestation_statement: statementInput
        ? statementInput.value.trim() || currentIntegrity.content_attestation.attestation_statement
        : currentIntegrity.content_attestation.attestation_statement
    }
  };
}

function renderSelectOptions(options, selectedValue) {
  return options
    .map((option) => `<option value="${escapeHtml(option)}"${option === selectedValue ? ' selected' : ''}>${escapeHtml(option)}</option>`)
    .join('');
}

function buildEvidenceEntryBadges(entry) {
  const badges = [];

  if (entry.source_origin === 'ai_search') {
    badges.push(entry.review_state === 'confirmed' ? 'AI Confirmed' : 'AI Suggested');
  } else {
    badges.push('Admin Added');
  }

  if (entry.review_state === 'confirmed') {
    badges.push('Confirmed');
  }

  if (entry.validation_state === EVIDENCE_VALIDATION_ACCEPTED) {
    badges.push('Accepted');
  } else if (entry.validation_state === EVIDENCE_VALIDATION_REJECTED) {
    badges.push('Rejected');
  } else {
    badges.push('Needs Review');
  }

  return badges;
}

function formatReviewStatusLabel(status) {
  const normalizedStatus = String(status || 'draft').toLowerCase();

  if (normalizedStatus === 'approved') {
    return 'Approved for client release';
  }
  if (normalizedStatus === 'needs_revision') {
    return 'Needs revision before release';
  }
  if (normalizedStatus === 'reviewed') {
    return 'Reviewed, awaiting approval';
  }

  return 'Draft, not released';
}

function getReleaseReadinessMessage(integrity) {
  const reviewStatus = String(integrity.review_status || 'draft').toLowerCase();
  const blockingCount = integrity.blocking_issues.length;
  const warningCount = integrity.warnings.length;
  const attested = Boolean(integrity.content_attestation?.attested);

  if (reviewStatus === 'approved' && attested && blockingCount === 0) {
    return {
      tone: 'ready',
      text: warningCount
        ? `Client release ready with ${warningCount} warning${warningCount === 1 ? '' : 's'} to monitor.`
        : 'Client release ready. Content boundaries, review status, and attestation are aligned.'
    };
  }

  if (blockingCount > 0) {
    return {
      tone: 'blocked',
      text: `Release blocked by ${blockingCount} issue${blockingCount === 1 ? '' : 's'}. Resolve blocking issues before approval.`
    };
  }

  if (!attested) {
    return {
      tone: 'review',
      text: 'Awaiting reviewer attestation before client-facing release.'
    };
  }

  return {
    tone: 'review',
    text: 'Review complete enough to inspect. Approve when the scenario is ready for client-facing reflective practice.'
  };
}

function renderContentReviewPanel() {
  const integrity = normalizeContentReview(adminState.scenarioData.content_review);
  const statusElement = document.getElementById('integrityReviewStatus');
  const timestampElement = document.getElementById('integrityLastReviewed');
  const biasSummaryElement = document.getElementById('integrityBiasSummary');
  const releaseReadinessElement = document.getElementById('integrityReleaseReadiness');
  const blockingList = document.getElementById('integrityBlockingIssues');
  const warningList = document.getElementById('integrityWarnings');
  const evidenceList = document.getElementById('integrityEvidenceLedger');
  const reviewerNameInput = document.getElementById('integrityReviewerNameInput');
  const attestationInput = document.getElementById('integrityAttestationInput');
  const statementInput = document.getElementById('integrityAttestationStatementInput');
  const generateEvidenceButton = document.getElementById('generateEvidenceLinksButton');
  const addManualEvidenceButton = document.getElementById('addManualEvidenceLinkButton');
  const reviewButton = document.getElementById('runIntegrityReviewButton');
  const approveButton = document.getElementById('approveScenarioButton');
  const revokeButton = document.getElementById('revokeApprovalButton');

  if (statusElement) {
    statusElement.textContent = formatReviewStatusLabel(integrity.review_status);
  }
  if (timestampElement) {
    timestampElement.textContent = integrity.last_reviewed_at || 'Not reviewed yet';
  }
  if (biasSummaryElement) {
    const biasReview = integrity.bias_review || {};
    biasSummaryElement.textContent = [
      `Commercial risk: ${biasReview.commercial_bias_risk || 'unknown'}`,
      `Balance: ${biasReview.balance_status || 'needs_review'}`,
      biasReview.summary || ''
    ]
      .filter(Boolean)
      .join(' • ');
  }
  if (releaseReadinessElement) {
    const releaseReadiness = getReleaseReadinessMessage(integrity);
    releaseReadinessElement.textContent = releaseReadiness.text;
    releaseReadinessElement.dataset.releaseTone = releaseReadiness.tone;
  }
  if (blockingList) {
    blockingList.innerHTML = integrity.blocking_issues.length
      ? integrity.blocking_issues
          .map((issue) => `<li>${escapeHtml(issue.message)}</li>`)
          .join('')
      : '<li>No blocking issues detected.</li>';
  }
  if (warningList) {
    warningList.innerHTML = integrity.warnings.length
      ? integrity.warnings.map((issue) => `<li>${escapeHtml(issue.message)}</li>`).join('')
      : '<li>No warnings detected.</li>';
  }
  if (evidenceList) {
    evidenceList.innerHTML = integrity.evidence_ledger.length
      ? integrity.evidence_ledger
          .map(
            (entry, index) => `
              <article class="admin-source-material-card evidence-ledger-card" data-evidence-index="${index}" data-material-id="${escapeHtml(
                entry.material_id
              )}" data-source-origin="${escapeHtml(entry.source_origin)}">
                <div class="admin-source-material-header evidence-ledger-header">
                  <div>
                    <div class="admin-source-material-title">${escapeHtml(entry.source_name || 'Source note')}</div>
                    <div class="admin-source-material-meta">
                      ${buildEvidenceEntryBadges(entry)
                        .map((badge) => escapeHtml(badge))
                        .join(' • ')}
                    </div>
                    <div class="admin-source-material-meta">
                      ${entry.is_primary_evidence ? 'Primary source' : 'Supporting source'} • ${
                        entry.requires_corroboration ? 'Needs corroboration' : 'No corroboration required'
                      } • ${escapeHtml(entry.corroboration_status)} • ${
                        entry.approval_eligible ? 'Approval-eligible once confirmed' : 'Not approval-eligible yet'
                      }
                    </div>
                  </div>
                  <div class="toolbar admin-toolbar evidence-ledger-actions">
                    ${entry.review_state !== 'confirmed' ? '<button class="secondary-button" type="button" data-action="confirm-evidence-entry">Confirm</button>' : ''}
                    <button class="secondary-button danger-button" type="button" data-action="remove-evidence-entry">Remove</button>
                  </div>
                </div>
                ${entry.url ? `<div class="admin-source-material-meta"><a href="${escapeHtml(entry.url)}" target="_blank" rel="noreferrer">${escapeHtml(entry.url)}</a></div>` : ''}
                ${
                  entry.validation_reason
                    ? `<div class="admin-source-material-excerpt">${escapeHtml(entry.validation_reason)}</div>`
                    : ''
                }
                <div class="admin-grid admin-grid-two evidence-ledger-primary-grid">
                  <div>
                    <label class="label">Source Name</label>
                    <input class="field-input evidence-source-name" type="text" value="${escapeHtml(entry.source_name)}" />
                  </div>
                  <div>
                    <label class="label">URL</label>
                    <input class="field-input evidence-url" type="url" value="${escapeHtml(entry.url)}" placeholder="https://..." />
                  </div>
                </div>
                <div class="admin-grid evidence-ledger-metadata-grid">
                  <div>
                    <label class="label">Publisher / Journal</label>
                    <input class="field-input evidence-publisher" type="text" value="${escapeHtml(entry.publisher)}" />
                  </div>
                  <div>
                    <label class="label">Published At</label>
                    <input class="field-input evidence-published-at" type="text" value="${escapeHtml(entry.published_at)}" placeholder="YYYY-MM-DD or citation date" />
                  </div>
                  <div>
                    <label class="label">Source Type</label>
                    <select class="field-input evidence-source-type">${renderSelectOptions(
                      EVIDENCE_SOURCE_TYPE_OPTIONS,
                      entry.source_type
                    )}</select>
                  </div>
                  <div>
                    <label class="label">Source Strength</label>
                    <select class="field-input evidence-tier">${renderSelectOptions(
                      EVIDENCE_TIER_OPTIONS,
                      entry.evidence_tier
                    )}</select>
                  </div>
                  <div>
                    <label class="label">Commercial Risk</label>
                    <select class="field-input evidence-commercial-risk">${renderSelectOptions(
                      EVIDENCE_COMMERCIAL_RISK_OPTIONS,
                      entry.commercial_risk
                    )}</select>
                  </div>
                  <div>
                    <label class="label">Review State</label>
                    <select class="field-input evidence-review-state">${renderSelectOptions(
                      EVIDENCE_REVIEW_STATE_OPTIONS,
                      entry.review_state
                    )}</select>
                  </div>
                  <div>
                    <label class="label">Source Origin</label>
                    <select class="field-input evidence-source-origin">${renderSelectOptions(
                      EVIDENCE_SOURCE_ORIGIN_OPTIONS,
                      entry.source_origin
                    )}</select>
                  </div>
                  <div>
                    <label class="label">Corroboration Status</label>
                    <input class="field-input evidence-corroboration-status" type="text" value="${escapeHtml(
                      entry.corroboration_status
                    )}" />
                  </div>
                </div>
                <div class="admin-grid admin-grid-two evidence-ledger-check-grid">
                  <label class="checkbox-row">
                    <input class="evidence-is-primary" type="checkbox"${entry.is_primary_evidence ? ' checked' : ''} />
                    <span>Primary source</span>
                  </label>
                  <label class="checkbox-row">
                    <input class="evidence-requires-corroboration" type="checkbox"${entry.requires_corroboration ? ' checked' : ''} />
                    <span>Requires corroboration</span>
                  </label>
                </div>
                <div class="evidence-ledger-text-field">
                  <label class="label">Claim Scope</label>
                  <textarea class="field-textarea evidence-ledger-textarea evidence-claim-scope" rows="2">${escapeHtml(entry.claim_scope)}</textarea>
                </div>
                <div class="evidence-ledger-text-field">
                  <label class="label">Summary</label>
                  <textarea class="field-textarea evidence-ledger-textarea evidence-summary" rows="2">${escapeHtml(entry.summary)}</textarea>
                </div>
                <div class="evidence-ledger-text-field">
                  <label class="label">Review Notes</label>
                  <textarea class="field-textarea evidence-ledger-textarea evidence-review-notes" rows="2">${escapeHtml(entry.review_notes)}</textarea>
                </div>
                <input class="field-input evidence-validation-state" type="hidden" value="${escapeHtml(entry.validation_state)}" />
                <input class="field-input evidence-validation-reason" type="hidden" value="${escapeHtml(entry.validation_reason)}" />
                <input class="field-input evidence-approval-eligible" type="hidden" value="${entry.approval_eligible ? 'true' : 'false'}" />
                <input class="field-input evidence-processing-status" type="hidden" value="${escapeHtml(entry.processing_status)}" />
              </article>
            `
          )
          .join('')
      : '<div class="admin-empty-state admin-supporting-empty">No source note entries are stored for this scenario yet.</div>';
  }
  if (reviewerNameInput) {
    reviewerNameInput.value = integrity.content_attestation.reviewer_name || '';
  }
  if (attestationInput) {
    attestationInput.checked = Boolean(integrity.content_attestation.attested);
  }
  if (statementInput) {
    statementInput.value = integrity.content_attestation.attestation_statement || '';
  }

  if (reviewButton) {
    reviewButton.disabled = !adminState.loadedScenarioId;
  }
  if (generateEvidenceButton) {
    generateEvidenceButton.disabled = !adminState.loadedScenarioId;
  }
  if (addManualEvidenceButton) {
    addManualEvidenceButton.disabled = !adminState.scenarioData?.scenario_id;
  }
  if (approveButton) {
    approveButton.disabled = !adminState.loadedScenarioId;
  }
  if (revokeButton) {
    revokeButton.disabled = !adminState.loadedScenarioId || integrity.review_status !== 'approved';
  }
}

function clearSupportingFiles() {
  adminState.supportingFiles = [];
  const input = document.getElementById('supportingMaterialsInput');
  if (input) {
    input.value = '';
  }
  renderSupportingMaterialsList();
}

function clearSourceMaterials() {
  adminState.sourceMaterials = [];
  renderSourceMaterialsSummary();
}

function addSupportingFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) {
    return;
  }

  const nextEntries = [...adminState.supportingFiles];
  let runningTotal = getSupportingFilesTotalBytes(nextEntries);

  files.forEach((file) => {
    if (nextEntries.length >= SUPPORTING_MATERIAL_MAX_FILES) {
      return;
    }

    const duplicateIndex = nextEntries.filter((entry) => entry.fileName === file.name).length + 1;
    const entry = createSupportingFileEntry(file, duplicateIndex, runningTotal);
    nextEntries.push(entry);
    runningTotal += entry.fileSize;
  });

  adminState.supportingFiles = nextEntries;
  renderSupportingMaterialsList();
}

function setContentReviewExportMenuOpen(isOpen) {
  adminState.isContentReviewExportMenuOpen = Boolean(isOpen);

  const menuButton = document.getElementById('contentReviewExportMenuButton');
  const menuPanel = document.getElementById('contentReviewExportMenu');

  if (menuButton) {
    menuButton.setAttribute('aria-expanded', adminState.isContentReviewExportMenuOpen ? 'true' : 'false');
  }

  if (menuPanel) {
    menuPanel.classList.toggle('is-hidden', !adminState.isContentReviewExportMenuOpen);
    menuPanel.setAttribute('aria-hidden', adminState.isContentReviewExportMenuOpen ? 'false' : 'true');
  }
}

function updateScenarioPickerLabel() {
  const button = document.getElementById('scenarioPickerButton');
  if (!button) {
    return;
  }

  const activeScenario = adminState.scenarios.find((item) => item.scenario_id === adminState.loadedScenarioId);
  const draftTitle = typeof adminState.scenarioData?.title === 'string' ? adminState.scenarioData.title.trim() : '';
  const title = activeScenario?.title || draftTitle;

  button.textContent = title ? `Scenarios & Evaluations: ${title}` : 'Scenarios & Evaluations';
}

function setScenarioPickerOpen(isOpen) {
  adminState.isScenarioPickerOpen = Boolean(isOpen);

  const button = document.getElementById('scenarioPickerButton');
  const panel = document.getElementById('scenarioPickerPanel');

  if (button) {
    button.setAttribute('aria-expanded', adminState.isScenarioPickerOpen ? 'true' : 'false');
  }

  if (panel) {
    panel.classList.toggle('is-hidden', !adminState.isScenarioPickerOpen);
    panel.setAttribute('aria-hidden', adminState.isScenarioPickerOpen ? 'false' : 'true');
  }
}

function updateContentReviewExportAvailability() {
  const savedVersionButton = document.getElementById('downloadSavedContentReviewButton');
  if (!savedVersionButton) {
    return;
  }

  const hasSavedBundle = Boolean(adminState.loadedScenarioId);
  savedVersionButton.disabled = !hasSavedBundle;
  savedVersionButton.setAttribute(
    'title',
    hasSavedBundle
      ? 'Download the saved scenario and evaluation bundle.'
      : 'Save the scenario and evaluation first to enable this option.'
  );
}

function buildContentReviewFilename(scenarioId) {
  return `${slugify(scenarioId) || 'content_review'}_content_review.docx`;
}

async function downloadCurrentContentReview() {
  syncStateFromForm();
  validateEvaluationData(adminState.evaluationData);
  validateScenarioData(adminState.scenarioData);
  setSaveStatus('Preparing content review document...');

  const response = await fetchBlobResponse(
    `${API_BASE}/admin/export/content-review-docx`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        scenarioData: adminState.scenarioData,
        evaluationData: adminState.evaluationData
      })
    },
    'Could not download the content review document.'
  );

  const filename = getDownloadFilename(
    response.headers,
    buildContentReviewFilename(adminState.scenarioData.scenario_id)
  );
  triggerBlobDownload(response.blob, filename);
  setContentReviewExportMenuOpen(false);
  setSaveStatus('Content review document downloaded.');
}

async function downloadSavedContentReview() {
  if (!adminState.loadedScenarioId) {
    throw new Error('Save the scenario and evaluation first to download the saved version.');
  }

  setSaveStatus('Preparing saved content review document...');

  const response = await fetchBlobResponse(
    `${API_BASE}/admin/scenarios/${encodeURIComponent(adminState.loadedScenarioId)}/content-review-docx`,
    {},
    'Could not download the saved content review document.'
  );

  const filename = getDownloadFilename(
    response.headers,
    buildContentReviewFilename(adminState.loadedScenarioId)
  );
  triggerBlobDownload(response.blob, filename);
  setContentReviewExportMenuOpen(false);
  setSaveStatus('Saved content review document downloaded.');
}

function updateScenarioVariantCountVisibility(options = {}) {
  const generateInput = document.getElementById('generateScenarioVariantsInput');
  const countInput = document.getElementById('scenarioVariantCountInput');
  const countField = document.getElementById('scenarioVariantCountField');

  if (!generateInput || !countInput || !countField) {
    return;
  }

  const shouldEnable = Boolean(generateInput.checked);
  const shouldDefaultCount = shouldEnable && options.defaultToTwo;

  countField.classList.toggle('is-hidden', !shouldEnable);
  countField.setAttribute('aria-hidden', shouldEnable ? 'false' : 'true');
  countInput.disabled = !shouldEnable;

  if (shouldEnable) {
    countInput.min = '1';
    countInput.step = '1';
    if (shouldDefaultCount || !countInput.value.trim()) {
      countInput.value = String(normalizeScenarioVariantCount(countInput.value, true));
    }
  } else {
    countInput.value = '';
  }
}

function populateIntakeForm() {
  const intakeData = normalizeIntakeData(adminState.intakeData);
  adminState.intakeData = intakeData;

  document.getElementById('scenarioDescriptionInput').value = intakeData.scenario_description;
  document.getElementById('learningObjectivesInput').value = intakeData.client_reflection_goals.join('\n');
  document.getElementById('specialtyContextInput').value = intakeData.specialty_context;
  document.getElementById('actualDiagnosisInput').value = intakeData.target_concept;
  document.getElementById('differentialDiagnosesInput').value = intakeData.alternate_framings;
  document.getElementById('practicePromptsInput').value = intakeData.reflection_prompts;
  document.getElementById('labSupportingTestsInput').value = intakeData.supporting_details;
  document.getElementById('clientRoleInput').value = intakeData.client_role;
  document.getElementById('clientContextInput').value = intakeData.client_context;
  document.getElementById('primarySessionGoalInput').value = intakeData.primary_session_goal;
  document.getElementById('clientReflectionConcernInput').value = intakeData.client_reflection_concern;
  document.getElementById('knowledgeBoundariesInput').value = intakeData.knowledge_boundaries;
  document.getElementById('additionalKnowledgeDetailsInput').value = intakeData.additional_knowledge_details;
  document.getElementById('audibleSymptomsInput').value = intakeData.voice_cues;
  document.getElementById('emotionalStatesInput').value = intakeData.emotional_states;
  document.getElementById('additionalEmotionalDetailsInput').value = intakeData.additional_emotional_details;
  document.getElementById('generateScenarioVariantsInput').checked = intakeData.generate_scenario_variants;
  document.getElementById('scenarioVariantCountInput').value = intakeData.generate_scenario_variants
    ? String(intakeData.scenario_variant_count || 2)
    : '';
  document.getElementById('asksQuestionsInput').value = intakeData.proactively_asks_questions;
  document.getElementById('questionsForCoachInput').value = intakeData.questions_for_coach;
  document.getElementById('idealAnswersInput').value = intakeData.ideal_answers;
  updateScenarioVariantCountVisibility();
}

function syncIntakeStateFromForm() {
  const generateScenarioVariants = document.getElementById('generateScenarioVariantsInput').checked;

  adminState.intakeData = normalizeIntakeData({
    scenario_description: document.getElementById('scenarioDescriptionInput').value.trim(),
    client_reflection_goals: splitMultilineValue(document.getElementById('learningObjectivesInput').value),
    specialty_context: document.getElementById('specialtyContextInput').value.trim(),
    target_concept: document.getElementById('actualDiagnosisInput').value.trim(),
    alternate_framings: document.getElementById('differentialDiagnosesInput').value.trim(),
    reflection_prompts: document.getElementById('practicePromptsInput').value.trim(),
    supporting_details: document.getElementById('labSupportingTestsInput').value.trim(),
    client_role: document.getElementById('clientRoleInput').value.trim(),
    client_context: document.getElementById('clientContextInput').value.trim(),
    primary_session_goal: document.getElementById('primarySessionGoalInput').value.trim(),
    client_reflection_concern: document.getElementById('clientReflectionConcernInput').value.trim(),
    knowledge_boundaries: document.getElementById('knowledgeBoundariesInput').value.trim(),
    additional_knowledge_details: document.getElementById('additionalKnowledgeDetailsInput').value.trim(),
    voice_cues: document.getElementById('audibleSymptomsInput').value.trim(),
    emotional_states: document.getElementById('emotionalStatesInput').value.trim(),
    additional_emotional_details: document.getElementById('additionalEmotionalDetailsInput').value.trim(),
    generate_scenario_variants: generateScenarioVariants,
    scenario_variant_count: generateScenarioVariants ? document.getElementById('scenarioVariantCountInput').value : 0,
    proactively_asks_questions: document.getElementById('asksQuestionsInput').value.trim(),
    questions_for_coach: document.getElementById('questionsForCoachInput').value.trim(),
    ideal_answers: document.getElementById('idealAnswersInput').value.trim()
  });

  if (generateScenarioVariants) {
    document.getElementById('scenarioVariantCountInput').value = String(adminState.intakeData.scenario_variant_count);
  }

  persistIntakeDraft();
}

function validateIntakeData(intakeData) {
  const errors = [];

  if (!intakeData.scenario_description) {
    errors.push('Describe the coaching scenario you would like to create.');
  }

  if (!intakeData.client_reflection_goals.length) {
    errors.push('Add at least one learning objective.');
  }

  if (intakeData.generate_scenario_variants && intakeData.scenario_variant_count < 1) {
    errors.push('Enter a variant count of at least 1 when reflection variants are enabled.');
  }

  if (adminState.supportingFiles.length > SUPPORTING_MATERIAL_MAX_FILES) {
    errors.push('Supporting materials are limited to 10 files.');
  }

  if (getSupportingFilesTotalBytes() > SUPPORTING_MATERIAL_MAX_TOTAL_BYTES) {
    errors.push('Supporting materials exceed the 50 MB total upload limit.');
  }

  adminState.supportingFiles.forEach((entry) => {
    if (entry.isError) {
      errors.push(entry.note || `${entry.fileName} is not a supported file.`);
    }
  });

  if (errors.length) {
    throw new Error(errors.join(' '));
  }
}

function setGeneratingState(isGenerating) {
  adminState.isGenerating = isGenerating;
  const fieldset = document.getElementById('intakeFieldset');
  const generateButton = document.getElementById('generateScenarioButton');

  if (fieldset) {
    fieldset.disabled = isGenerating;
  }

  if (generateButton) {
    generateButton.disabled = isGenerating;
    generateButton.textContent = isGenerating ? 'Generating Draft...' : 'Generate Scenario';
  }
}

function populateScalarFields() {
  const scenarioData = adminState.scenarioData;
  const evaluationData = adminState.evaluationData;

  document.getElementById('scenarioIdInput').value = scenarioData.scenario_id || '';
  document.getElementById('scenarioTitleInput').value = scenarioData.title || '';
  document.getElementById('scenarioSpecialtyInput').value = scenarioData.specialty || '';
  document.getElementById('scenarioSettingInput').value = scenarioData.setting || '';
  document.getElementById('scenarioDifficultyInput').value = scenarioData.difficulty || '';
  syncLinkedEvaluationField(evaluationData.evaluation_id || scenarioData.evaluation_id || '');
  document.getElementById('coachNameInput').value = scenarioData.coach_profile?.name || '';
  document.getElementById('coachAgeInput').value = scenarioData.coach_profile?.age || '';
  document.getElementById('coachGenderInput').value = scenarioData.coach_profile?.gender || '';
  document.getElementById('coachOccupationInput').value = scenarioData.coach_profile?.occupation || '';
  renderCoachAvatarCard();
  document.getElementById('coachingConceptInput').value = scenarioData.coaching_concept || '';
  document.getElementById('openingStatementInput').value = scenarioData.opening_statement || '';
  document.getElementById('targetConceptInput').value = scenarioData.target_concept || '';
  document.getElementById('fallbackResponseInput').value = scenarioData.fallback_response || '';
  document.getElementById('replayVariationEnabledInput').checked = Boolean(
    scenarioData.replay_variation?.enabled
  );

  document.getElementById('evaluationIdInput').value = evaluationData.evaluation_id || '';
  document.getElementById('evaluationTitleInput').value = evaluationData.title || '';
  document.getElementById('evaluationDescriptionInput').value = evaluationData.description || '';
  document.getElementById('evaluationSpecialtyInput').value = evaluationData.specialty || '';
  document.getElementById('evaluationMaxPointsInput').value = evaluationData.max_points ?? '';
}

function getSafeEvaluationSections(sections = adminState.evaluationData.sections) {
  return sections && sections.length ? sections : createDefaultEvaluation().sections;
}

function clampActiveEvaluationSectionIndex() {
  const safeSections = getSafeEvaluationSections();
  const maxIndex = safeSections.length - 1;
  adminState.activeEvaluationSectionIndex = Math.min(
    Math.max(adminState.activeEvaluationSectionIndex || 0, 0),
    maxIndex
  );
}

function updateEditorMetaBand() {
  const scenarioData = adminState.scenarioData || createDefaultScenario();
  const evaluationData = adminState.evaluationData || createDefaultEvaluation();

  const metaScenarioId = document.getElementById('editorMetaScenarioId');
  const metaSetting = document.getElementById('editorMetaSetting');
  const metaDifficulty = document.getElementById('editorMetaDifficulty');
  const metaEvaluation = document.getElementById('editorMetaEvaluation');

  if (metaScenarioId) {
    metaScenarioId.textContent = scenarioData.scenario_id || 'Not set';
  }
  if (metaSetting) {
    metaSetting.textContent = scenarioData.setting || 'Not set';
  }
  if (metaDifficulty) {
    metaDifficulty.textContent = scenarioData.difficulty || 'Not set';
  }
  if (metaEvaluation) {
    metaEvaluation.textContent = evaluationData.evaluation_id || scenarioData.evaluation_id || 'Not linked';
  }
}

function syncActiveEvaluationSectionFromForm() {
  const sectionCard = document.querySelector('#evaluationSectionsList .evaluation-section-card');
  if (!sectionCard) {
    return;
  }

  const sectionIndex = Number(sectionCard.dataset.sectionIndex);
  if (Number.isNaN(sectionIndex) || !adminState.evaluationData.sections[sectionIndex]) {
    return;
  }

  adminState.evaluationData.sections[sectionIndex] = {
    section_id: sectionCard.querySelector('.evaluation-section-id').value.trim(),
    title: sectionCard.querySelector('.evaluation-section-title').value.trim(),
    max_points: Number(sectionCard.querySelector('.evaluation-section-points').value || 0),
    items: Array.from(sectionCard.querySelectorAll('.evaluation-item-row'))
      .map((itemRow) => ({
        item_id: itemRow.querySelector('.evaluation-item-id').value.trim(),
        title: itemRow.querySelector('.evaluation-item-title').value.trim(),
        max_points: Number(itemRow.querySelector('.evaluation-item-points').value || 0),
        minimum_matches: Number(itemRow.querySelector('.evaluation-item-minimum').value || 1),
        scoring_keywords: splitMultilineValue(itemRow.querySelector('.evaluation-item-keywords').value)
      }))
      .filter((item) => item.item_id || item.title || item.scoring_keywords.length)
  };

  if (!adminState.evaluationData.sections[sectionIndex].items.length) {
    adminState.evaluationData.sections[sectionIndex].items = [
      {
        item_id: '',
        title: '',
        max_points: 0,
        minimum_matches: 1,
        scoring_keywords: []
      }
    ];
  }
}

function renderStringList(containerId, items, options = {}) {
  const container = document.getElementById(containerId);
  const rows = (items && items.length ? items : ['']).map(
    (item, index) => `
      <div class="repeatable-row string-list-row" data-index="${index}">
        <input class="field-input repeatable-input" type="text" value="${escapeHtml(item)}" placeholder="${escapeHtml(options.placeholder || 'Add item')}" />
        <button class="secondary-button danger-button" type="button" data-action="remove-row">Remove</button>
      </div>
    `
  );

  container.innerHTML = rows.join('');
}

function renderKeyValueEditor(containerId, objectValue, options = {}) {
  const container = document.getElementById(containerId);
  const entries = Object.entries(objectValue || {});
  const safeEntries = entries.length ? entries : [['', '']];
  const rows = safeEntries.map(
    ([key, value], index) => `
      <div class="repeatable-card key-value-row" data-index="${index}">
        <div class="admin-grid admin-grid-two compact-grid">
          <div>
            <label class="label">Key</label>
            <input class="field-input key-field" type="text" value="${escapeHtml(key)}" placeholder="${escapeHtml(options.keyPlaceholder || 'Key')}" />
          </div>
          <div>
            <label class="label">Value</label>
            <textarea class="field-textarea value-field" rows="3" placeholder="${escapeHtml(options.valuePlaceholder || 'Value')}">${escapeHtml(objectValueToTextarea(value))}</textarea>
          </div>
        </div>
        <button class="secondary-button danger-button" type="button" data-action="remove-row">Remove</button>
      </div>
    `
  );

  container.innerHTML = rows.join('');
}

function renderResponseRules(rules) {
  const container = document.getElementById('responseRulesList');
  const safeRules = rules && rules.length ? rules : [{ keywords: [], response: '' }];
  container.innerHTML = safeRules
    .map(
      (rule, index) => `
        <div class="repeatable-card response-rule-row" data-index="${index}">
          <div class="admin-grid admin-grid-two compact-grid">
            <div>
              <label class="label">Keywords</label>
              <textarea class="field-textarea response-rule-keywords" rows="3" placeholder="One keyword per line">${escapeHtml((rule.keywords || []).join('\n'))}</textarea>
            </div>
            <div>
              <label class="label">Response</label>
              <textarea class="field-textarea response-rule-response" rows="3" placeholder="Coach response">${escapeHtml(rule.response || '')}</textarea>
            </div>
          </div>
          <button class="secondary-button danger-button" type="button" data-action="remove-row">Remove</button>
        </div>
      `
    )
    .join('');
}

function renderReplayVariationKeyValueRows(entries, rowClass, options = {}) {
  const safeEntries = entries && entries.length ? entries : [['', '']];

  return safeEntries
    .map(
      ([key, value], index) => `
        <div class="repeatable-card ${rowClass}" data-index="${index}">
          <div class="admin-grid admin-grid-two compact-grid">
            <div>
              <label class="label">${escapeHtml(options.keyLabel || 'Key')}</label>
              <input class="field-input replay-key-field" type="text" value="${escapeHtml(
                key || ''
              )}" placeholder="${escapeHtml(options.keyPlaceholder || 'Key')}" />
            </div>
            <div>
              <label class="label">${escapeHtml(options.valueLabel || 'Value')}</label>
              <textarea class="field-textarea replay-value-field" rows="3" placeholder="${escapeHtml(
                options.valuePlaceholder || 'Value'
              )}">${escapeHtml(objectValueToTextarea(value))}</textarea>
            </div>
          </div>
          <button class="secondary-button danger-button" type="button" data-action="remove-row">Remove</button>
        </div>
      `
    )
    .join('');
}

function renderReplayVariationResponseRules(rules) {
  const safeRules = rules && rules.length ? rules : [{ keywords: [], response: '' }];

  return safeRules
    .map(
      (rule, index) => `
        <div class="repeatable-card replay-response-rule-row" data-index="${index}">
          <div class="admin-grid admin-grid-two compact-grid">
            <div>
              <label class="label">Keywords</label>
              <textarea class="field-textarea replay-response-rule-keywords" rows="3" placeholder="One keyword per line">${escapeHtml(
                (rule.keywords || []).join('\n')
              )}</textarea>
            </div>
            <div>
              <label class="label">Response</label>
              <textarea class="field-textarea replay-response-rule-response" rows="3" placeholder="Variation-specific coach response">${escapeHtml(
                rule.response || ''
              )}</textarea>
            </div>
          </div>
          <button class="secondary-button danger-button" type="button" data-action="remove-row">Remove</button>
        </div>
      `
    )
    .join('');
}

function renderReplayVariations(replayVariationConfig) {
  const container = document.getElementById('replayVariationsList');
  const replayVariation = normalizeReplayVariation(replayVariationConfig);

  if (!replayVariation.variants.length) {
    container.innerHTML =
      '<div class="admin-empty-state">No replay variations yet. Add one to create a stable alternate run for this scenario.</div>';
    return;
  }

  container.innerHTML = replayVariation.variants
    .map((variation, variationIndex) => {
      const detailOverrides = Object.entries(
        variation.context_overrides?.concept_details || {}
      );
      const contextOverrides = Object.entries(
        variation.context_overrides?.reflection_context || {}
      );

      return `
        <div class="repeatable-card replay-variation-card" data-variation-index="${variationIndex}">
          <div class="admin-grid admin-grid-four compact-grid">
            <div>
              <label class="label">Variation ID</label>
              <input class="field-input replay-variation-id" type="text" value="${escapeHtml(
                variation.variation_id || ''
              )}" />
            </div>
            <div>
              <label class="label">Label</label>
              <input class="field-input replay-variation-label" type="text" value="${escapeHtml(
                variation.label || ''
              )}" />
            </div>
            <div>
              <label class="label">Weight</label>
              <input class="field-input replay-variation-weight" type="number" min="1" value="${escapeHtml(
                variation.weight ?? 1
              )}" />
            </div>
            <div class="admin-align-end">
              <button class="secondary-button danger-button" type="button" data-action="remove-replay-variation">Remove Variation</button>
            </div>
          </div>

          <div>
            <label class="label">Prebrief Note</label>
            <textarea class="field-textarea replay-prebrief-note" rows="2" placeholder="What should the client see before the session starts?">${escapeHtml(
              variation.prebrief_note || ''
            )}</textarea>
          </div>

          <div class="admin-grid admin-grid-two compact-grid">
            <div>
              <label class="label">Tone / Affect</label>
              <input class="field-input replay-tone-affect" type="text" value="${escapeHtml(
                variation.tone?.affect || ''
              )}" placeholder="e.g. slightly more anxious than baseline" />
            </div>
            <div>
              <label class="label">Communication Style</label>
              <input class="field-input replay-tone-style" type="text" value="${escapeHtml(
                variation.tone?.communication_style || ''
              )}" placeholder="e.g. cooperative but a little rushed" />
            </div>
          </div>

          <div>
            <label class="label">Opening Statement Override</label>
            <textarea class="field-textarea replay-opening-statement" rows="2" placeholder="Optional opening line for this variation">${escapeHtml(
              variation.opening_statement_override || ''
            )}</textarea>
          </div>

          <div class="admin-repeatable-block">
            <div class="admin-repeatable-header">
              <div>
                <div class="label">Context Detail Overrides</div>
                <div class="admin-inline-help">These update concept and practice details for this variation.</div>
              </div>
              <button class="secondary-button" type="button" data-action="add-replay-detail">Add Context Detail</button>
            </div>
            <div class="replay-detail-list">${renderReplayVariationKeyValueRows(
              detailOverrides,
              'replay-detail-row',
              {
                keyLabel: 'Detail Field',
                keyPlaceholder: 'e.g. timing',
                valuePlaceholder: 'One line for text, multiple for a list'
              }
            )}</div>
          </div>

          <div class="admin-repeatable-block">
            <div class="admin-repeatable-header">
              <div>
                <div class="label">Lifestyle / Context Overrides</div>
                <div class="admin-inline-help">These update day-to-day context for this variation.</div>
              </div>
              <button class="secondary-button" type="button" data-action="add-replay-context">Add Context Detail</button>
            </div>
            <div class="replay-context-list">${renderReplayVariationKeyValueRows(
              contextOverrides,
              'replay-context-row',
              {
                keyLabel: 'Reflection Context Field',
                keyPlaceholder: 'e.g. sleep',
                valuePlaceholder: 'One line for text, multiple for a list'
              }
            )}</div>
          </div>

          <div class="admin-grid admin-grid-two compact-grid">
            <div>
              <label class="label">Distractor Concern</label>
              <textarea class="field-textarea replay-distractor-summary" rows="2" placeholder="Optional side reflection that keeps the scenario fresh">${escapeHtml(
                variation.distractor_concern?.summary || ''
              )}</textarea>
            </div>
            <div>
              <label class="label">Distractor Disclosure Guidance</label>
              <textarea class="field-textarea replay-distractor-guidance" rows="2" placeholder="When should the coach bring this up?">${escapeHtml(
                variation.distractor_concern?.disclosure_guidance || ''
              )}</textarea>
            </div>
          </div>

          <div class="admin-grid admin-grid-two compact-grid">
            <div>
              <label class="label">Hidden Red Flag</label>
              <textarea class="field-textarea replay-hidden-red-flag-summary" rows="2" placeholder="Optional red flag kept hidden unless asked appropriately">${escapeHtml(
                variation.hidden_red_flag?.summary || ''
              )}</textarea>
            </div>
            <div>
              <label class="label">Hidden Red Flag Disclosure Guidance</label>
              <textarea class="field-textarea replay-hidden-red-flag-guidance" rows="2" placeholder="When should the coach raise this boundary?">${escapeHtml(
                variation.hidden_red_flag?.disclosure_guidance || ''
              )}</textarea>
            </div>
          </div>

          <div class="admin-grid admin-grid-two compact-grid">
            <div>
              <label class="label">Hidden Context / Barrier</label>
              <textarea class="field-textarea replay-hidden-context-summary" rows="2" placeholder="Optional practical barrier or important context kept for later reflection">${escapeHtml(
                variation.hidden_context?.summary || ''
              )}</textarea>
            </div>
            <div>
              <label class="label">Hidden Context Disclosure Guidance</label>
              <textarea class="field-textarea replay-hidden-context-guidance" rows="2" placeholder="When should the coach introduce this context?">${escapeHtml(
                variation.hidden_context?.disclosure_guidance || ''
              )}</textarea>
            </div>
          </div>

          <div class="admin-repeatable-block">
            <div class="admin-repeatable-header">
              <div>
                <div class="label">Variation-Specific Response Rules</div>
                <div class="admin-inline-help">These rules take priority over the base scenario response rules for this variation.</div>
              </div>
              <button class="secondary-button" type="button" data-action="add-replay-rule">Add Variation Rule</button>
            </div>
            <div class="replay-response-rules-list">${renderReplayVariationResponseRules(
              variation.response_rule_overrides
            )}</div>
          </div>

          <details class="admin-repeatable-block">
            <summary class="label">Advanced: Override Educational Core</summary>
            <div class="admin-inline-help">Leave blank in most scenarios. Use only if this variation intentionally changes the target concept or client objectives.</div>
            <div>
              <label class="label">Target Concept Override</label>
              <textarea class="field-textarea replay-target-concept" rows="2" placeholder="Optional concept override">${escapeHtml(
                variation.core_learning_override?.target_concept || ''
              )}</textarea>
            </div>
            <div>
              <label class="label">Client Objectives Override</label>
              <textarea class="field-textarea replay-client-objectives" rows="3" placeholder="One objective per line">${escapeHtml(
                (variation.core_learning_override?.client_reflection_goals || []).join('\n')
              )}</textarea>
            </div>
          </details>
        </div>
      `;
    })
    .join('');
}

function renderEvaluationSections(sections) {
  const container = document.getElementById('evaluationSectionsList');
  const safeSections = getSafeEvaluationSections(sections);
  clampActiveEvaluationSectionIndex();

  const activeSection = safeSections[adminState.activeEvaluationSectionIndex];
  const activeItems =
    activeSection.items && activeSection.items.length
      ? activeSection.items
      : [createDefaultEvaluation().sections[0].items[0]];

  const tabsHtml = safeSections
    .map(
      (section, sectionIndex) => `
        <button
          class="admin-evaluation-tab ${sectionIndex === adminState.activeEvaluationSectionIndex ? 'is-active' : ''}"
          type="button"
          role="tab"
          aria-selected="${sectionIndex === adminState.activeEvaluationSectionIndex ? 'true' : 'false'}"
          data-action="select-evaluation-section"
          data-section-index="${sectionIndex}"
        >
          <span class="admin-evaluation-tab-title">${escapeHtml(
            section.title || `Section ${sectionIndex + 1}`
          )}</span>
          <span class="admin-evaluation-tab-meta">${escapeHtml(section.section_id || 'Draft section')}</span>
        </button>
      `
    )
    .join('');

  const itemsHtml = activeItems
    .map(
      (item, itemIndex) => `
        <article class="repeatable-card evaluation-item-row admin-evaluation-item-card" data-item-index="${itemIndex}">
          <div class="admin-evaluation-item-header">
            <div>
              <div class="label">Evaluation Item ${itemIndex + 1}</div>
              <div class="admin-evaluation-item-title-display">${escapeHtml(item.title || 'Untitled item')}</div>
            </div>
            <button class="secondary-button danger-button" type="button" data-action="remove-evaluation-item">Remove Item</button>
          </div>
          <div class="admin-grid admin-grid-four compact-grid">
            <div>
              <label class="label">Item ID</label>
              <input class="field-input evaluation-item-id" type="text" value="${escapeHtml(item.item_id || '')}" />
            </div>
            <div>
              <label class="label">Title</label>
              <input class="field-input evaluation-item-title" type="text" value="${escapeHtml(item.title || '')}" />
            </div>
            <div>
              <label class="label">Max Points</label>
              <input class="field-input evaluation-item-points" type="number" min="0" value="${escapeHtml(item.max_points ?? '')}" />
            </div>
            <div>
              <label class="label">Minimum Matches</label>
              <input class="field-input evaluation-item-minimum" type="number" min="1" value="${escapeHtml(item.minimum_matches ?? 1)}" />
            </div>
          </div>
          <div>
            <label class="label">Scoring Keywords</label>
            <textarea class="field-textarea evaluation-item-keywords" rows="3" placeholder="One keyword per line">${escapeHtml(
              (item.scoring_keywords || []).join('\n')
            )}</textarea>
          </div>
        </article>
      `
    )
    .join('');

  container.innerHTML = `
    <div class="admin-evaluation-sections-shell">
      <div class="admin-panel-header admin-evaluation-sections-header">
        <div>
          <div class="label">Evaluation Sections</div>
          <div class="admin-inline-help">Switch between sections to edit one structured block at a time.</div>
        </div>
        <button class="secondary-button" type="button" data-action="add-evaluation-section">Add Section</button>
      </div>
      <div class="admin-evaluation-tabs" role="tablist" aria-label="Evaluation sections">
        ${tabsHtml}
      </div>
      <div class="repeatable-card evaluation-section-card admin-evaluation-section-card" data-section-index="${adminState.activeEvaluationSectionIndex}">
        <div class="admin-panel-header">
          <div>
            <div class="label">Active Section</div>
            <div class="admin-inline-help">Edit section details and scoring items for the selected evaluation tab.</div>
          </div>
          <button class="secondary-button danger-button" type="button" data-action="remove-evaluation-section">Remove Section</button>
        </div>
        <div class="admin-grid admin-grid-three compact-grid">
          <div>
            <label class="label">Section ID</label>
            <input class="field-input evaluation-section-id" type="text" value="${escapeHtml(activeSection.section_id || '')}" />
          </div>
          <div>
            <label class="label">Title</label>
            <input class="field-input evaluation-section-title" type="text" value="${escapeHtml(activeSection.title || '')}" />
          </div>
          <div>
            <label class="label">Max Points</label>
            <input class="field-input evaluation-section-points" type="number" min="0" value="${escapeHtml(activeSection.max_points ?? '')}" />
          </div>
        </div>
        <div class="admin-repeatable-header nested-header">
          <div>
            <div class="label">Section Items</div>
            <div class="admin-inline-help">Each item should capture one scorable behavior or content target.</div>
          </div>
          <button class="secondary-button" type="button" data-action="add-evaluation-item">Add Item</button>
        </div>
        <div class="evaluation-items-list">${itemsHtml}</div>
      </div>
    </div>
  `;
}

function populateFormFromState() {
  populateScalarFields();
  clampActiveEvaluationSectionIndex();
  renderStringList('dialogueInstructionsList', adminState.scenarioData.dialogue_instructions, {
    placeholder: 'Dialogue instruction'
  });
  renderKeyValueEditor('conceptDetailsList', adminState.scenarioData.concept_details, {
    keyPlaceholder: 'e.g. onset',
    valuePlaceholder: 'Details for this concept key'
  });
  renderStringList('priorReflectionList', adminState.scenarioData.prior_experience_notes, {
    placeholder: 'Prior experience note'
  });
  renderStringList('current_practicesList', adminState.scenarioData.current_practices, {
    placeholder: 'Current practice or support'
  });
  renderStringList('avoidancesList', adminState.scenarioData.avoidances, {
    placeholder: 'Boundary or topic to avoid'
  });
  renderStringList('supportContextList', adminState.scenarioData.support_context, {
    placeholder: 'Support context item'
  });
  renderKeyValueEditor('reflectionContextList', adminState.scenarioData.reflection_context, {
    keyPlaceholder: 'e.g. life_context',
    valuePlaceholder: 'One line for text, multiple for a list'
  });
  renderKeyValueEditor('practicePromptsList', adminState.scenarioData.coach_notes, {
    keyPlaceholder: 'e.g. pacing_notes',
    valuePlaceholder: 'Coach-facing note'
  });
  renderReplayVariations(adminState.scenarioData.replay_variation);
  renderStringList('clientReflectionGoalsList', adminState.scenarioData.client_reflection_goals, {
    placeholder: 'Learning objective'
  });
  renderResponseRules(adminState.scenarioData.response_rules);
  renderEvaluationSections(adminState.evaluationData.sections);
  renderSourceMaterialsSummary();
  renderContentReviewPanel();
  updateEditorMetaBand();
  updateContentReviewExportAvailability();
  updatePreview();
  persistDraftBundle();
}

function collectStringList(containerId) {
  return Array.from(document.querySelectorAll(`#${containerId} .string-list-row input`))
    .map((input) => input.value.trim())
    .filter(Boolean);
}

function collectKeyValueObject(containerId) {
  const objectValue = {};

  document.querySelectorAll(`#${containerId} .key-value-row`).forEach((row) => {
    const key = row.querySelector('.key-field').value.trim();
    const valueText = row.querySelector('.value-field').value;

    if (!key) {
      return;
    }

    const parsedValue = parseMaybeList(valueText);
    if (Array.isArray(parsedValue) ? parsedValue.length : parsedValue) {
      objectValue[key] = parsedValue;
    }
  });

  return objectValue;
}

function collectResponseRules() {
  return Array.from(document.querySelectorAll('#responseRulesList .response-rule-row'))
    .map((row) => ({
      keywords: splitMultilineValue(row.querySelector('.response-rule-keywords').value),
      response: row.querySelector('.response-rule-response').value.trim()
    }))
    .filter((rule) => rule.keywords.length || rule.response);
}

function collectReplayVariationKeyValueObject(card, rowSelector) {
  const objectValue = {};

  card.querySelectorAll(rowSelector).forEach((row) => {
    const key = row.querySelector('.replay-key-field').value.trim();
    const valueText = row.querySelector('.replay-value-field').value;

    if (!key) {
      return;
    }

    const parsedValue = parseMaybeList(valueText);
    if (Array.isArray(parsedValue) ? parsedValue.length : parsedValue) {
      objectValue[key] = parsedValue;
    }
  });

  return objectValue;
}

function collectReplayVariationResponseRules(card) {
  return Array.from(card.querySelectorAll('.replay-response-rule-row'))
    .map((row) => ({
      keywords: splitMultilineValue(row.querySelector('.replay-response-rule-keywords').value),
      response: row.querySelector('.replay-response-rule-response').value.trim()
    }))
    .filter((rule) => rule.keywords.length || rule.response);
}

function collectReplayVariations() {
  const replayVariationEnabled = document.getElementById('replayVariationEnabledInput').checked;

  return {
    enabled: replayVariationEnabled,
    selection_mode: 'deterministic_by_session',
    variants: Array.from(document.querySelectorAll('#replayVariationsList .replay-variation-card'))
      .map((card) => {
        const detailOverrides = collectReplayVariationKeyValueObject(card, '.replay-detail-row');
        const contextOverrides = collectReplayVariationKeyValueObject(card, '.replay-context-row');

        return {
          variation_id: card.querySelector('.replay-variation-id').value.trim(),
          label: card.querySelector('.replay-variation-label').value.trim(),
          weight: Number(card.querySelector('.replay-variation-weight').value || 1),
          prebrief_note: card.querySelector('.replay-prebrief-note').value.trim(),
          tone: {
            affect: card.querySelector('.replay-tone-affect').value.trim(),
            communication_style: card.querySelector('.replay-tone-style').value.trim()
          },
          opening_statement_override: card.querySelector('.replay-opening-statement').value.trim(),
          context_overrides: {
            ...(Object.keys(detailOverrides).length ? { concept_details: detailOverrides } : {}),
            ...(Object.keys(contextOverrides).length ? { reflection_context: contextOverrides } : {})
          },
          distractor_concern: {
            summary: card.querySelector('.replay-distractor-summary').value.trim(),
            disclosure_guidance: card.querySelector('.replay-distractor-guidance').value.trim()
          },
          hidden_red_flag: {
            summary: card.querySelector('.replay-hidden-red-flag-summary').value.trim(),
            disclosure_guidance: card
              .querySelector('.replay-hidden-red-flag-guidance')
              .value.trim()
          },
          hidden_context: {
            summary: card.querySelector('.replay-hidden-context-summary').value.trim(),
            disclosure_guidance: card
              .querySelector('.replay-hidden-context-guidance')
              .value.trim()
          },
          response_rule_overrides: collectReplayVariationResponseRules(card),
          core_learning_override: {
            target_concept: card.querySelector('.replay-target-concept').value.trim(),
            client_reflection_goals: splitMultilineValue(
              card.querySelector('.replay-client-objectives').value
            )
          }
        };
      })
      .filter((variation) => {
        return (
          variation.variation_id ||
          variation.label ||
          variation.prebrief_note ||
          variation.opening_statement_override ||
          Object.keys(variation.context_overrides || {}).length ||
          Object.keys(variation.context_overrides || {}).length ||
          variation.distractor_concern.summary ||
          variation.hidden_red_flag.summary ||
          variation.hidden_context.summary ||
          variation.response_rule_overrides.length ||
          variation.core_learning_override.target_concept ||
          variation.core_learning_override.client_reflection_goals.length
        );
      })
  };
}

function collectEvaluationSections() {
  syncActiveEvaluationSectionFromForm();
  return getSafeEvaluationSections(adminState.evaluationData.sections)
    .map((section) => ({
      section_id: section.section_id || '',
      title: section.title || '',
      max_points: Number(section.max_points || 0),
      items: (section.items || []).filter(
        (item) => item.item_id || item.title || (item.scoring_keywords || []).length
      )
    }))
    .filter((section) => section.section_id || section.title || section.items.length);
}

function syncStateFromForm() {
  const coachAgeValue = document.getElementById('coachAgeInput').value.trim();
  const evaluationId = document.getElementById('evaluationIdInput').value.trim();
  const existingAvatar = normalizeCoachAvatar(adminState.scenarioData.coach_profile?.avatar);
  syncActiveEvaluationSectionFromForm();

  adminState.scenarioData = {
    scenario_id: document.getElementById('scenarioIdInput').value.trim(),
    title: document.getElementById('scenarioTitleInput').value.trim(),
    specialty: document.getElementById('scenarioSpecialtyInput').value.trim(),
    setting: document.getElementById('scenarioSettingInput').value.trim(),
    difficulty: document.getElementById('scenarioDifficultyInput').value.trim(),
    coach_profile: {
      name: document.getElementById('coachNameInput').value.trim(),
      age: coachAgeValue ? Number(coachAgeValue) : '',
      gender: document.getElementById('coachGenderInput').value.trim(),
      occupation: document.getElementById('coachOccupationInput').value.trim(),
      avatar: existingAvatar
    },
    coaching_concept: document.getElementById('coachingConceptInput').value.trim(),
    opening_statement: document.getElementById('openingStatementInput').value.trim(),
    dialogue_instructions: collectStringList('dialogueInstructionsList'),
    concept_details: collectKeyValueObject('conceptDetailsList'),
    prior_experience_notes: collectStringList('priorReflectionList'),
    current_practices: collectStringList('current_practicesList'),
    avoidances: collectStringList('avoidancesList'),
    support_context: collectStringList('supportContextList'),
    reflection_context: collectKeyValueObject('reflectionContextList'),
    coach_notes: collectKeyValueObject('practicePromptsList'),
    target_concept: document.getElementById('targetConceptInput').value.trim(),
    client_reflection_goals: collectStringList('clientReflectionGoalsList'),
    evaluation_id: evaluationId,
    response_rules: collectResponseRules(),
    fallback_response: document.getElementById('fallbackResponseInput').value.trim(),
    content_review: collectContentReviewFromForm(),
    replay_variation: collectReplayVariations()
  };

  adminState.evaluationData = {
    evaluation_id: document.getElementById('evaluationIdInput').value.trim(),
    title: document.getElementById('evaluationTitleInput').value.trim(),
    description: document.getElementById('evaluationDescriptionInput').value.trim(),
    specialty: document.getElementById('evaluationSpecialtyInput').value.trim(),
    max_points: Number(document.getElementById('evaluationMaxPointsInput').value || 0),
    sections: collectEvaluationSections()
  };

  syncLinkedEvaluationField(adminState.evaluationData.evaluation_id);
}

function updatePreview() {
  syncStateFromForm();
  updateEditorMetaBand();
  persistDraftBundle();
}
function renderSidebarList(items) {
  const container = document.getElementById('scenarioList');

  if (!items.length) {
    container.innerHTML = '<div class="admin-empty-state">No scenario bundles yet.</div>';
    updateScenarioPickerLabel();
    return;
  }

  container.innerHTML = items
    .map((item) => {
      const itemId = item.scenario_id;
      const title = item.title || itemId;
      const subtitleParts = [item.specialty || 'No specialty'];
      const isActive = itemId === adminState.loadedScenarioId;

      if (item.coach_name) {
        subtitleParts.push(item.coach_name);
      }

      if (item.evaluation_id) {
        subtitleParts.push(`Evaluation ${item.evaluation_id}`);
      }

      return `
        <div class="admin-list-row" data-scenario-list-row-id="${escapeHtml(itemId)}">
          <button class="admin-list-item${isActive ? ' is-active' : ''}" type="button" data-id="${escapeHtml(itemId)}">
            <span class="admin-list-item-title">${escapeHtml(title)}</span>
            <span class="admin-list-item-meta">${escapeHtml(subtitleParts.join(' • '))}</span>
          </button>
          <button
            class="secondary-button danger-button admin-list-delete-button"
            type="button"
            data-action="delete-scenario-bundle"
            data-id="${escapeHtml(itemId)}"
          >
            Delete
          </button>
        </div>
      `;
    })
    .join('');

  updateScenarioPickerLabel();
}

async function loadSidebarData() {
  const [scenarios, evaluations] = await Promise.all([
    fetchJson(`${API_BASE}/admin/scenarios`, {}, 'Could not load admin scenarios.'),
    fetchJson(`${API_BASE}/admin/evaluations`, {}, 'Could not load admin evaluations.')
  ]);

  adminState.scenarios = scenarios;
  adminState.evaluations = evaluations;
  renderSidebarList(scenarios);
}

async function deleteScenarioBundle(scenarioId) {
  const selectedScenario = adminState.scenarios.find((item) => item.scenario_id === scenarioId);
  const scenarioLabel = selectedScenario?.title || scenarioId;
  const linkedEvaluationId = selectedScenario?.evaluation_id || 'its linked evaluation';
  const isLoadedBundle = adminState.loadedScenarioId === scenarioId;
  const confirmationMessage = [
    `Delete scenario bundle "${scenarioLabel}"?`,
    '',
    `This will permanently delete scenario "${scenarioId}" and linked evaluation "${linkedEvaluationId}".`,
    'This action cannot be undone.'
  ].join('\n');

  if (!window.confirm(confirmationMessage)) {
    return;
  }

  await fetchJson(
    `${API_BASE}/admin/scenarios/${encodeURIComponent(scenarioId)}/bundle`,
    { method: 'DELETE' },
    'Could not delete scenario bundle.'
  );

  if (isLoadedBundle) {
    createNewBundle();
    setIntakeStatus(`Deleted scenario bundle ${scenarioId}. Start a new scenario when ready.`);
  }

  await loadSidebarData();
  setSaveStatus(`Deleted scenario bundle ${scenarioId}.`);
}

function applyDraftBundle(bundle, options = {}) {
  adminState.intakeData = normalizeIntakeData(bundle?.intakeData);
  adminState.scenarioData = normalizeScenarioData(bundle?.scenarioData);
  adminState.evaluationData = normalizeEvaluationData(bundle?.evaluationData);
  adminState.sourceMaterials = normalizeSourceMaterials(bundle?.sourceMaterials);
  adminState.activeEvaluationSectionIndex = 0;
  adminState.scenarioData.evaluation_id = adminState.evaluationData.evaluation_id;
  adminState.manualScenarioId = Boolean(adminState.scenarioData.scenario_id);
  adminState.manualEvaluationId = Boolean(adminState.evaluationData.evaluation_id);
  adminState.loadedScenarioId = options.loadedScenarioId ?? null;
  adminState.loadedEvaluationId = options.loadedEvaluationId ?? null;
  adminState.hasGeneratedDraft = !adminState.loadedScenarioId;

  populateIntakeForm();
  populateFormFromState();

  if (adminState.hasGeneratedDraft) {
    persistDraftBundle();
  }
}

function resetEditorToDefaultBundle() {
  const bundle = createDefaultBundle();
  adminState.scenarioData = bundle.scenarioData;
  adminState.evaluationData = bundle.evaluationData;
  adminState.sourceMaterials = [];
  adminState.activeEvaluationSectionIndex = 0;
  adminState.manualScenarioId = false;
  adminState.manualEvaluationId = false;
  adminState.loadedScenarioId = null;
  adminState.loadedEvaluationId = null;
  adminState.hasGeneratedDraft = false;
  populateFormFromState();
}

function restorePersistedDraft() {
  const storedDraft = loadStoredJson(ADMIN_DRAFT_STORAGE_KEY);
  if (!storedDraft) {
    return false;
  }

  applyDraftBundle(storedDraft);
  setCurrentView('editor');
  setSaveStatus('Draft generated. Review and edit before saving.');
  setIntakeStatus('Draft restored from this session. Review it or regenerate to replace it.');
  return true;
}

async function generateScenarioBundle() {
  syncIntakeStateFromForm();
  validateIntakeData(adminState.intakeData);
  setGeneratingState(true);
  setIntakeStatus('Generating a scenario-and-evaluation draft with GPT-5.5...');

  try {
    const hasSupportingFiles = adminState.supportingFiles.length > 0;
    const requestOptions = hasSupportingFiles
      ? (() => {
          const formData = new FormData();
          formData.append('intake_json', JSON.stringify(adminState.intakeData));
          adminState.supportingFiles.forEach((entry) => {
            if (entry.file && !entry.isError) {
              formData.append('supporting_files', entry.file, entry.fileName);
            }
          });
          return {
            method: 'POST',
            body: formData
          };
        })()
      : {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(adminState.intakeData)
        };

    const generatedBundle = await fetchJson(
      `${API_BASE}/admin/generate-scenario-bundle`,
      requestOptions,
      'Could not generate scenario bundle.'
    );

    clearDraftBundle();
    applyDraftBundle(generatedBundle);
    if (adminState.supportingFiles.length) {
      adminState.supportingFiles = adminState.supportingFiles.map((entry) => ({
        ...entry,
        status: entry.isError ? entry.status : 'Included in latest draft',
        note: entry.note || 'This file informed the current draft.'
      }));
      renderSupportingMaterialsList();
    }
    setCurrentView('editor');
    setSaveStatus('Draft generated. Review and edit before saving.');
    setIntakeStatus('Draft generated. You can go back to refine the intake or continue editing.');
  } finally {
    setGeneratingState(false);
  }
}

async function generateCoachAvatar() {
  syncStateFromForm();
  setCoachAvatarLoading(true);
  setCoachAvatarStatus('Generating a coach avatar from the current draft...');

  try {
    const avatar = await fetchJson(
      `${API_BASE}/admin/generate-coach-avatar`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          scenarioData: adminState.scenarioData,
          intakeData: adminState.intakeData
        })
      },
      'Could not generate coach avatar.'
    );
    adminState.scenarioData.coach_profile.avatar = normalizeCoachAvatar(avatar);
    renderCoachAvatarCard();
    updatePreview();
    setCoachAvatarStatus('Coach avatar generated. Save the scenario to keep it.');
    setSaveStatus('Coach avatar generated. Review and save the scenario when ready.');
  } finally {
    setCoachAvatarLoading(false);
  }
}

async function handleCoachAvatarUpload(file) {
  setCoachAvatarLoading(true);
  setCoachAvatarStatus('Preparing uploaded avatar...');

  try {
    syncStateFromForm();
    const avatar = await buildCompressedCoachAvatar(file);
    if (!avatar) {
      return;
    }
    adminState.scenarioData.coach_profile.avatar = normalizeCoachAvatar(avatar);
    renderCoachAvatarCard();
    updatePreview();
    setCoachAvatarStatus('Uploaded avatar ready. Save the scenario to keep it.');
    setSaveStatus('Coach avatar uploaded. Review and save the scenario when ready.');
  } finally {
    setCoachAvatarLoading(false);
  }
}

function removeCoachAvatar() {
  syncStateFromForm();
  adminState.scenarioData.coach_profile.avatar = null;
  renderCoachAvatarCard();
  updatePreview();
  setCoachAvatarStatus('Coach avatar removed. Save the scenario to keep this change.');
  setSaveStatus('Coach avatar removed. Review and save the scenario when ready.');
}

function validateScenarioData(scenarioData) {
  const errors = [];
  const replayVariation = normalizeReplayVariation(scenarioData.replay_variation);
  const seenVariationIds = new Set();

  if (!scenarioData.scenario_id) {
    errors.push('scenario_id is required.');
  }
  if (!scenarioData.title) {
    errors.push('title is required.');
  }
  if (!scenarioData.coach_profile?.name) {
    errors.push('coach_profile.name is required.');
  }
  if (!scenarioData.coaching_concept) {
    errors.push('coaching_concept is required.');
  }
  if (!scenarioData.opening_statement) {
    errors.push('opening_statement is required.');
  }
  if (!scenarioData.evaluation_id) {
    errors.push('evaluation_id is required.');
  }
  if (!scenarioData.fallback_response) {
    errors.push('fallback_response is required.');
  }
  if (!/^[a-z0-9_-]+$/.test(scenarioData.scenario_id)) {
    errors.push('scenario_id must use lowercase letters, numbers, underscores, or hyphens.');
  }
  if (!/^[a-z0-9_-]+$/.test(scenarioData.evaluation_id)) {
    errors.push('evaluation_id must use lowercase letters, numbers, underscores, or hyphens.');
  }
  if (scenarioData.evaluation_id !== adminState.evaluationData.evaluation_id) {
    errors.push('evaluation_id must match the evaluation builder evaluation_id in this MVP.');
  }
  if (scenarioData.coach_profile?.avatar && !normalizeCoachAvatar(scenarioData.coach_profile.avatar)) {
    errors.push('coach_profile.avatar must be a PNG, JPEG, or WebP data URL.');
  }
  if (
    replayVariation.selection_mode &&
    replayVariation.selection_mode !== 'deterministic_by_session'
  ) {
    errors.push('replay_variation.selection_mode must stay deterministic_by_session.');
  }
  if (replayVariation.enabled && !replayVariation.variants.length) {
    errors.push('Turn replay variations off or add at least one variation.');
  }

  replayVariation.variants.forEach((variation, index) => {
    if (!variation.variation_id) {
      errors.push(`Replay variation ${index + 1} needs a variation_id.`);
    } else if (!/^[a-z0-9_-]+$/.test(variation.variation_id)) {
      errors.push(`Replay variation ${variation.variation_id} must use lowercase letters, numbers, underscores, or hyphens.`);
    } else if (seenVariationIds.has(variation.variation_id)) {
      errors.push(`Replay variation ${variation.variation_id} must be unique within the scenario.`);
    }

    seenVariationIds.add(variation.variation_id);

    if (!variation.weight || Number(variation.weight) <= 0) {
      errors.push(`Replay variation ${variation.variation_id || index + 1} needs a positive weight.`);
    }
  });

  if (errors.length) {
    throw new Error(errors.join(' '));
  }
}

function validateEvaluationData(evaluationData) {
  const errors = [];

  if (!evaluationData.evaluation_id) {
    errors.push('evaluation_id is required.');
  }
  if (!evaluationData.title) {
    errors.push('evaluation title is required.');
  }
  if (!evaluationData.max_points && evaluationData.max_points !== 0) {
    errors.push('evaluation max_points is required.');
  }
  if (!/^[a-z0-9_-]+$/.test(evaluationData.evaluation_id)) {
    errors.push('evaluation_id must use lowercase letters, numbers, underscores, or hyphens.');
  }
  if (!evaluationData.sections.length) {
    errors.push('Add at least one evaluation section.');
  }

  evaluationData.sections.forEach((section) => {
    if (!section.items.length) {
      errors.push(`Section ${section.title || section.section_id || 'unknown'} needs at least one item.`);
    }
  });

  if (errors.length) {
    throw new Error(errors.join(' '));
  }
}

async function saveEvaluationData() {
  const exists = adminState.evaluations.some((evaluation) => evaluation.evaluation_id === adminState.evaluationData.evaluation_id);
  const method = exists ? 'PUT' : 'POST';
  const url = exists
    ? `${API_BASE}/admin/evaluations/${encodeURIComponent(adminState.evaluationData.evaluation_id)}`
    : `${API_BASE}/admin/evaluations`;

  const savedEvaluation = await fetchJson(
    url,
    {
      method,
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(adminState.evaluationData)
    },
    'Could not save evaluation.'
  );

  adminState.evaluationData = normalizeEvaluationData(savedEvaluation);
  adminState.loadedEvaluationId = savedEvaluation.evaluation_id;
  adminState.scenarioData.evaluation_id = savedEvaluation.evaluation_id;
  syncLinkedEvaluationField(savedEvaluation.evaluation_id);
  return savedEvaluation;
}

async function saveScenarioAndEvaluation() {
  syncStateFromForm();
  validateEvaluationData(adminState.evaluationData);
  validateScenarioData(adminState.scenarioData);

  await saveEvaluationData();

  const exists = adminState.scenarios.some((item) => item.scenario_id === adminState.scenarioData.scenario_id);
  const method = exists ? 'PUT' : 'POST';
  const url = exists
    ? `${API_BASE}/admin/scenarios/${encodeURIComponent(adminState.scenarioData.scenario_id)}`
    : `${API_BASE}/admin/scenarios`;

  const savedScenario = await fetchJson(
    url,
    {
      method,
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(adminState.scenarioData)
    },
    'Could not save scenario.'
  );

  adminState.scenarioData = normalizeScenarioData(savedScenario);
  adminState.loadedScenarioId = savedScenario.scenario_id;
  adminState.hasGeneratedDraft = false;
  clearDraftBundle();
  await loadSidebarData();
  populateFormFromState();
  setSaveStatus('Scenario and evaluation saved.');
}

async function loadScenario(scenarioId) {
  setScenarioPickerOpen(false);
  const scenarioData = await fetchJson(
    `${API_BASE}/admin/scenarios/${encodeURIComponent(scenarioId)}`,
    {},
    'Could not load scenario.'
  );

  adminState.scenarioData = normalizeScenarioData(scenarioData);
  adminState.loadedScenarioId = scenarioId;
  adminState.manualScenarioId = true;

  if (scenarioData.evaluation_id) {
    await loadLinkedEvaluation(scenarioData.evaluation_id);
  } else {
    adminState.evaluationData = normalizeEvaluationData({
      ...createDefaultEvaluation(),
      evaluation_id: deriveEvaluationId(scenarioData.scenario_id)
    });
    adminState.scenarioData.evaluation_id = adminState.evaluationData.evaluation_id;
    adminState.manualEvaluationId = false;
    adminState.loadedEvaluationId = null;
    populateFormFromState();
  }

  clearSupportingFiles();
  clearSourceMaterials();
  clearDraftBundle();
  setCurrentView('editor');
  setSaveStatus(`Loaded scenario bundle ${scenarioId}.`);
  updateScenarioPickerLabel();
}

async function loadLinkedEvaluation(evaluationId) {
  const evaluationData = await fetchJson(
    `${API_BASE}/admin/evaluations/${encodeURIComponent(evaluationId)}`,
    {},
    'Could not load evaluation.'
  );

  adminState.evaluationData = normalizeEvaluationData(evaluationData);
  adminState.loadedEvaluationId = evaluationId;
  adminState.manualEvaluationId = true;
  adminState.scenarioData.evaluation_id = adminState.evaluationData.evaluation_id;
  populateFormFromState();
}

function createNewBundle() {
  setScenarioPickerOpen(false);
  clearDraftBundle();
  clearIntakeDraft();
  clearSupportingFiles();
  clearSourceMaterials();
  populateIntakeForm();
  resetEditorToDefaultBundle();
  setCurrentView('intake');
  setIntakeStatus('Fill out the intake form, then generate an editable scenario-and-evaluation draft.');
  setSaveStatus('Draft generated. Review and edit before saving.');
  updateScenarioPickerLabel();
}

function updateAutoIds(target) {
  if (target.id === 'scenarioTitleInput' && !adminState.manualScenarioId) {
    applyBundleIdSync(target.value, { forceEvaluationSync: false });
  }

  if (target.id === 'scenarioIdInput') {
    adminState.manualScenarioId = true;
    applyBundleIdSync(target.value, { forceEvaluationSync: false });
  }

  if (target.id === 'evaluationIdInput') {
    adminState.manualEvaluationId = true;
    syncLinkedEvaluationField(target.value.trim());
  }
}

function getContainerArray(containerId, fallbackValue) {
  syncStateFromForm();
  if (containerId === 'dialogueInstructionsList') {
    return adminState.scenarioData.dialogue_instructions.length ? adminState.scenarioData.dialogue_instructions : fallbackValue;
  }
  if (containerId === 'priorReflectionList') {
    return adminState.scenarioData.prior_experience_notes.length ? adminState.scenarioData.prior_experience_notes : fallbackValue;
  }
  if (containerId === 'current_practicesList') {
    return adminState.scenarioData.current_practices.length ? adminState.scenarioData.current_practices : fallbackValue;
  }
  if (containerId === 'avoidancesList') {
    return adminState.scenarioData.avoidances.length ? adminState.scenarioData.avoidances : fallbackValue;
  }
  if (containerId === 'supportContextList') {
    return adminState.scenarioData.support_context.length ? adminState.scenarioData.support_context : fallbackValue;
  }
  if (containerId === 'clientReflectionGoalsList') {
    return adminState.scenarioData.client_reflection_goals.length ? adminState.scenarioData.client_reflection_goals : fallbackValue;
  }
  return fallbackValue;
}

function addStringListRow(containerId) {
  const nextList = [...getContainerArray(containerId, []), ''];

  if (containerId === 'dialogueInstructionsList') {
    adminState.scenarioData.dialogue_instructions = nextList;
  } else if (containerId === 'priorReflectionList') {
    adminState.scenarioData.prior_experience_notes = nextList;
  } else if (containerId === 'current_practicesList') {
    adminState.scenarioData.current_practices = nextList;
  } else if (containerId === 'avoidancesList') {
    adminState.scenarioData.avoidances = nextList;
  } else if (containerId === 'supportContextList') {
    adminState.scenarioData.support_context = nextList;
  } else if (containerId === 'clientReflectionGoalsList') {
    adminState.scenarioData.client_reflection_goals = nextList;
  }

  populateFormFromState();
}

function addObjectEntry(targetKey) {
  syncStateFromForm();
  const nextKey = `new_key_${Date.now()}`;

  if (targetKey === 'concept') {
    adminState.scenarioData.concept_details[nextKey] = '';
  }
  if (targetKey === 'reflection') {
    adminState.scenarioData.reflection_context[nextKey] = '';
  }
  if (targetKey === 'practice') {
    adminState.scenarioData.coach_notes[nextKey] = '';
  }

  populateFormFromState();
}

function addResponseRule() {
  syncStateFromForm();
  adminState.scenarioData.response_rules = [
    ...adminState.scenarioData.response_rules,
    { keywords: [], response: '' }
  ];
  populateFormFromState();
}

function addReplayVariation() {
  syncStateFromForm();
  const replayVariation = normalizeReplayVariation(adminState.scenarioData.replay_variation);

  replayVariation.variants = [
    ...replayVariation.variants,
    createDefaultReplayVariant(replayVariation.variants.length + 1)
  ];

  adminState.scenarioData.replay_variation = replayVariation;
  populateFormFromState();
}

function addEvaluationSection() {
  syncStateFromForm();
  adminState.evaluationData.sections = [
    ...adminState.evaluationData.sections,
    {
      section_id: `section_${adminState.evaluationData.sections.length + 1}`,
      title: '',
      max_points: 0,
      items: [
        {
          item_id: `item_${adminState.evaluationData.sections.length + 1}_1`,
          title: '',
          max_points: 0,
          minimum_matches: 1,
          scoring_keywords: []
        }
      ]
    }
  ];
  adminState.activeEvaluationSectionIndex = adminState.evaluationData.sections.length - 1;
  populateFormFromState();
}

function handleRemoveRow(button) {
  const row = button.closest('.repeatable-row, .repeatable-card');
  if (!row) {
    return;
  }

  row.remove();
  updatePreview();
}
function handleEvaluationItemMutation(button, action) {
  syncStateFromForm();
  const sectionCard = button.closest('.evaluation-section-card');
  if (!sectionCard) {
    return;
  }

  const sectionIndex = Number(sectionCard.dataset.sectionIndex);
  const section = adminState.evaluationData.sections[sectionIndex];
  if (!section) {
    return;
  }

  if (action === 'add-evaluation-item') {
    section.items.push({
      item_id: `item_${sectionIndex + 1}_${section.items.length + 1}`,
      title: '',
      max_points: 0,
      minimum_matches: 1,
      scoring_keywords: []
    });
  }

  if (action === 'remove-evaluation-item') {
    const itemRow = button.closest('.evaluation-item-row');
    const itemIndex = Number(itemRow.dataset.itemIndex);
    section.items.splice(itemIndex, 1);
    if (!section.items.length) {
      section.items.push({
        item_id: '',
        title: '',
        max_points: 0,
        minimum_matches: 1,
        scoring_keywords: []
      });
    }
  }

  populateFormFromState();
}

function handleEvaluationSectionTabSelect(button) {
  syncActiveEvaluationSectionFromForm();
  adminState.activeEvaluationSectionIndex = Number(button.dataset.sectionIndex) || 0;
  clampActiveEvaluationSectionIndex();
  renderEvaluationSections(adminState.evaluationData.sections);
}

function handleReplayVariationMutation(button, action) {
  syncStateFromForm();
  const variationCard = button.closest('.replay-variation-card');
  if (!variationCard) {
    return;
  }

  const variationIndex = Number(variationCard.dataset.variationIndex);
  const replayVariation = normalizeReplayVariation(adminState.scenarioData.replay_variation);
  const variation = replayVariation.variants[variationIndex];
  if (!variation) {
    return;
  }

  if (action === 'remove-replay-variation') {
    replayVariation.variants.splice(variationIndex, 1);
    adminState.scenarioData.replay_variation = replayVariation;
    populateFormFromState();
    return;
  }

  if (action === 'add-replay-detail') {
    const detailOverrides = {
      ...(variation.context_overrides?.concept_details || {})
    };
    detailOverrides[`detail_${Object.keys(detailOverrides).length + 1}`] = '';
    variation.context_overrides = {
      ...(variation.context_overrides || {}),
      concept_details: detailOverrides
    };
  }

  if (action === 'add-replay-context') {
    const contextOverrides = {
      ...(variation.context_overrides?.reflection_context || {})
    };
    contextOverrides[`context_${Object.keys(contextOverrides).length + 1}`] = '';
    variation.context_overrides = {
      ...(variation.context_overrides || {}),
      reflection_context: contextOverrides
    };
  }

  if (action === 'add-replay-rule') {
    variation.response_rule_overrides = [
      ...(variation.response_rule_overrides || []),
      { keywords: [], response: '' }
    ];
  }

  adminState.scenarioData.replay_variation = replayVariation;
  populateFormFromState();
}

function handleEvaluationSectionRemove(button) {
  syncStateFromForm();
  const sectionCard = button.closest('.evaluation-section-card');
  const sectionIndex = Number(sectionCard.dataset.sectionIndex);
  adminState.evaluationData.sections.splice(sectionIndex, 1);
  if (!adminState.evaluationData.sections.length) {
    adminState.evaluationData.sections = createDefaultEvaluation().sections;
    adminState.activeEvaluationSectionIndex = 0;
  } else {
    adminState.activeEvaluationSectionIndex = Math.max(0, sectionIndex - 1);
  }
  populateFormFromState();
}

function configureAdminNavigation() {
  const clientViewLink = document.getElementById('openClientViewLink');
  if (!clientViewLink) {
    return;
  }

  clientViewLink.href = CLIENT_APP_URL;
}

function buildClientPreviewUrl(scenarioId, previewToken = '') {
  const clientUrl = new URL(CLIENT_APP_URL, window.location.href);

  if (scenarioId) {
    clientUrl.searchParams.set('scenario_id', scenarioId);
  }
  if (previewToken) {
    clientUrl.searchParams.set('preview_token', previewToken);
  }

  return clientUrl.toString();
}

async function previewScenario() {
  syncStateFromForm();

  if (!adminState.scenarioData.scenario_id) {
    setSaveStatus('Add a scenario_id before previewing.', true);
    return;
  }

  const previewSession = await fetchJson(
    `${API_BASE}/admin/preview-bundle`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        scenarioData: adminState.scenarioData,
        evaluationData: adminState.evaluationData
      })
    },
    'Could not create the admin preview session.'
  );

  window.open(
    buildClientPreviewUrl(adminState.scenarioData.scenario_id, previewSession.preview_token),
    '_blank'
  );
  setSaveStatus('Admin draft preview opened in a new tab.');
}

async function runIntegrityReview() {
  syncStateFromForm();

  if (!adminState.loadedScenarioId) {
    setSaveStatus('Save the scenario first, then run the integrity review.', true);
    return;
  }

  const reviewedScenario = await fetchJson(
    `${API_BASE}/admin/scenarios/${encodeURIComponent(adminState.loadedScenarioId)}/content-review`,
    {
      method: 'POST'
    },
    'Could not run the Content Review integrity review.'
  );

  adminState.scenarioData = normalizeScenarioData(reviewedScenario);
  populateFormFromState();
  setSaveStatus('Content Review integrity review refreshed for the saved scenario.');
}

async function generateEvidenceLinks() {
  syncStateFromForm();

  if (!adminState.loadedScenarioId) {
    setSaveStatus('Save the scenario first, then generate source notes.', true);
    return;
  }

  const updatedScenario = await fetchJson(
    `${API_BASE}/admin/scenarios/${encodeURIComponent(adminState.loadedScenarioId)}/generate-source-notes`,
    {
      method: 'POST'
    },
    'Could not generate AI source notes.'
  );

  adminState.scenarioData = normalizeScenarioData(updatedScenario);
  populateFormFromState();
  const aiEntries = normalizeContentReview(updatedScenario.content_review).evidence_ledger.filter(
    (entry) => entry.source_origin === 'ai_search'
  );
  const acceptedCount = aiEntries.filter((entry) => entry.validation_state === EVIDENCE_VALIDATION_ACCEPTED).length;
  const reviewCount = aiEntries.filter((entry) => entry.validation_state === EVIDENCE_VALIDATION_NEEDS_REVIEW).length;
  const rejectedCount = aiEntries.filter((entry) => entry.validation_state === EVIDENCE_VALIDATION_REJECTED).length;
  const approvalReadyCount = aiEntries.filter((entry) => entry.approval_eligible).length;
  setSaveStatus(
    `AI source notes generated. ${aiEntries.length} suggestion(s) added, ${approvalReadyCount} usable links, ${reviewCount} need review, ${rejectedCount} rejected, ${acceptedCount} accepted.`
  );
}

function addManualEvidenceLink() {
  syncStateFromForm();
  const integrity = normalizeContentReview(adminState.scenarioData.content_review);

  integrity.evidence_ledger = [
    ...integrity.evidence_ledger,
    createDefaultEvidenceEntry({
      material_id: `manual_${Date.now()}`,
      source_origin: 'admin_manual',
      review_state: 'confirmed',
      review_notes: 'Administrator-added source link.'
    })
  ];
  adminState.scenarioData.content_review = integrity;
  populateFormFromState();
  setSaveStatus('Manual source link added. Save the scenario to persist it.');
}

function mutateEvidenceEntry(actionButton, action) {
  syncStateFromForm();
  const entryCard = actionButton.closest('[data-evidence-index]');
  if (!entryCard) {
    return;
  }

  const entryIndex = Number(entryCard.dataset.evidenceIndex);
  const integrity = normalizeContentReview(adminState.scenarioData.content_review);
  const entry = integrity.evidence_ledger[entryIndex];
  if (!entry) {
    return;
  }

  if (action === 'remove-evidence-entry') {
    integrity.evidence_ledger.splice(entryIndex, 1);
    adminState.scenarioData.content_review = integrity;
    populateFormFromState();
    setSaveStatus('Source link removed from the editor. Save the scenario to persist this change.');
    return;
  }

  if (action === 'confirm-evidence-entry') {
    if (!entry.approval_eligible) {
      setSaveStatus(
        entry.validation_reason || 'This source link still needs repair before it can be confirmed.',
        true
      );
      return;
    }

    integrity.evidence_ledger[entryIndex] = {
      ...entry,
      review_state: 'confirmed'
    };
    adminState.scenarioData.content_review = integrity;
    populateFormFromState();
    setSaveStatus('Source link marked confirmed. Save the scenario to persist this change.');
  }
}

async function approveScenarioForClients() {
  syncStateFromForm();

  if (!adminState.loadedScenarioId) {
    setSaveStatus('Save the scenario first, then approve it for clients.', true);
    return;
  }

  const approvalResponse = await fetchJson(
    `${API_BASE}/admin/scenarios/${encodeURIComponent(adminState.loadedScenarioId)}/approve`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(adminState.scenarioData.content_review.content_attestation)
    },
    'Could not approve the scenario for clients.'
  );

  adminState.scenarioData = normalizeScenarioData(approvalResponse);
  populateFormFromState();
  setSaveStatus('Scenario approved for client-facing Content Review access.');
}

async function revokeScenarioApproval() {
  if (!adminState.loadedScenarioId) {
    setSaveStatus('Load or save a scenario first, then revoke approval.', true);
    return;
  }

  const revokedScenario = await fetchJson(
    `${API_BASE}/admin/scenarios/${encodeURIComponent(adminState.loadedScenarioId)}/revoke-approval`,
    {
      method: 'POST'
    },
    'Could not revoke client approval.'
  );

  adminState.scenarioData = normalizeScenarioData(revokedScenario);
  populateFormFromState();
  setSaveStatus('Client approval revoked. The scenario is back in review.');
}

function returnToIntakeView() {
  if (!adminState.loadedScenarioId) {
    syncStateFromForm();
    persistDraftBundle();
  }

  setCurrentView('intake');
  setIntakeStatus('Draft kept in this session. Update the intake and generate again to replace it.');
}

function bindEvents() {
  document.getElementById('createNewBundleButton').addEventListener('click', createNewBundle);
  document.getElementById('generateEvidenceLinksButton').addEventListener('click', function () {
    generateEvidenceLinks().catch((error) => {
      setSaveStatus(error.message, true);
    });
  });
  document.getElementById('addManualEvidenceLinkButton').addEventListener('click', addManualEvidenceLink);
  document.getElementById('runIntegrityReviewButton').addEventListener('click', function () {
    runIntegrityReview().catch((error) => {
      setSaveStatus(error.message, true);
    });
  });
  document.getElementById('approveScenarioButton').addEventListener('click', function () {
    approveScenarioForClients().catch((error) => {
      setSaveStatus(error.message, true);
    });
  });
  document.getElementById('revokeApprovalButton').addEventListener('click', function () {
    revokeScenarioApproval().catch((error) => {
      setSaveStatus(error.message, true);
    });
  });
  document.getElementById('scenarioPickerButton').addEventListener('click', function () {
    setScenarioPickerOpen(!adminState.isScenarioPickerOpen);
  });
  document.getElementById('addSupportingMaterialsButton').addEventListener('click', function () {
    document.getElementById('supportingMaterialsInput').click();
  });
  document.getElementById('clearSupportingMaterialsButton').addEventListener('click', function () {
    clearSupportingFiles();
    setIntakeStatus('Supporting materials cleared from this draft session.');
  });
  document.getElementById('supportingMaterialsInput').addEventListener('change', function (event) {
    addSupportingFiles(event.target.files);
    event.target.value = '';
    setIntakeStatus('Supporting materials added. Generate when you are ready.');
  });
  const supportingDropzone = document.getElementById('supportingMaterialsDropzone');
  supportingDropzone.addEventListener('click', function () {
    document.getElementById('supportingMaterialsInput').click();
  });
  supportingDropzone.addEventListener('keydown', function (event) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      document.getElementById('supportingMaterialsInput').click();
    }
  });
  supportingDropzone.addEventListener('dragenter', function (event) {
    event.preventDefault();
    supportingDropzone.classList.add('is-dragging');
  });
  supportingDropzone.addEventListener('dragover', function (event) {
    event.preventDefault();
    supportingDropzone.classList.add('is-dragging');
  });
  supportingDropzone.addEventListener('dragleave', function (event) {
    if (!supportingDropzone.contains(event.relatedTarget)) {
      supportingDropzone.classList.remove('is-dragging');
    }
  });
  supportingDropzone.addEventListener('drop', function (event) {
    event.preventDefault();
    supportingDropzone.classList.remove('is-dragging');
    addSupportingFiles(event.dataTransfer.files);
    setIntakeStatus('Supporting materials added. Generate when you are ready.');
  });
  document.getElementById('backToIntakeButton').addEventListener('click', returnToIntakeView);
  document.getElementById('saveScenarioAndEvaluationButton').addEventListener('click', async function () {
    try {
      await saveScenarioAndEvaluation();
    } catch (error) {
      setSaveStatus(error.message, true);
    }
  });
  document.getElementById('previewScenarioButton').addEventListener('click', function () {
    previewScenario().catch((error) => {
      setSaveStatus(error.message, true);
    });
  });
  document.getElementById('generateCoachAvatarButton').addEventListener('click', function () {
    generateCoachAvatar().catch((error) => {
      setCoachAvatarStatus(error.message, true);
      setSaveStatus(error.message, true);
      setCoachAvatarLoading(false);
    });
  });
  document.getElementById('uploadCoachAvatarButton').addEventListener('click', function () {
    document.getElementById('coachAvatarUploadInput').click();
  });
  document.getElementById('coachAvatarUploadInput').addEventListener('change', function (event) {
    const file = event.target.files?.[0] || null;
    handleCoachAvatarUpload(file).catch((error) => {
      setCoachAvatarStatus(error.message, true);
      setSaveStatus(error.message, true);
      setCoachAvatarLoading(false);
    });
    event.target.value = '';
  });
  document.getElementById('removeCoachAvatarButton').addEventListener('click', removeCoachAvatar);
  document.getElementById('intakeForm').addEventListener('submit', async function (event) {
    event.preventDefault();

    try {
      await generateScenarioBundle();
    } catch (error) {
      setIntakeStatus(error.message, true);
    }
  });
  document.getElementById('intakeForm').addEventListener('input', function () {
    syncIntakeStateFromForm();
    setIntakeStatus('Fill out the intake form, then generate an editable scenario-and-evaluation draft.');
  });
  document.getElementById('generateScenarioVariantsInput').addEventListener('change', function (event) {
    updateScenarioVariantCountVisibility({ defaultToTwo: event.target.checked });
    syncIntakeStateFromForm();
    setIntakeStatus('Fill out the intake form, then generate an editable scenario-and-evaluation draft.');
  });

  document.getElementById('addDialogueInstructionButton').addEventListener('click', function () {
    addStringListRow('dialogueInstructionsList');
  });
  document.getElementById('addPriorReflectionButton').addEventListener('click', function () {
    addStringListRow('priorReflectionList');
  });
  document.getElementById('addMedicationButton').addEventListener('click', function () {
    addStringListRow('current_practicesList');
  });
  document.getElementById('addAllergyButton').addEventListener('click', function () {
    addStringListRow('avoidancesList');
  });
  document.getElementById('addSupportContextButton').addEventListener('click', function () {
    addStringListRow('supportContextList');
  });
  document.getElementById('addClientReflectionGoalButton').addEventListener('click', function () {
    addStringListRow('clientReflectionGoalsList');
  });
  document.getElementById('addConceptDetailButton').addEventListener('click', function () {
    addObjectEntry('concept');
  });
  document.getElementById('addReflectionContextButton').addEventListener('click', function () {
    addObjectEntry('reflection');
  });
  document.getElementById('addPracticePromptButton').addEventListener('click', function () {
    addObjectEntry('practice');
  });
  document.getElementById('addResponseRuleButton').addEventListener('click', addResponseRule);
  document.getElementById('addReplayVariationButton').addEventListener('click', addReplayVariation);

  document.getElementById('adminForm').addEventListener('input', function (event) {
    updateAutoIds(event.target);
    updatePreview();
  });

  document.addEventListener('click', async function (event) {
    const scenarioPickerContainer = document.getElementById('scenarioPickerContainer');
    if (
      adminState.isScenarioPickerOpen &&
      scenarioPickerContainer &&
      !event.target.closest('#scenarioPickerContainer')
    ) {
      setScenarioPickerOpen(false);
    }

    const exportMenuContainer = document.getElementById('contentReviewExportMenuContainer');
    if (
      adminState.isContentReviewExportMenuOpen &&
      exportMenuContainer &&
      !event.target.closest('#contentReviewExportMenuContainer')
    ) {
      setContentReviewExportMenuOpen(false);
    }

    const listButton = event.target.closest('.admin-list-item');
    if (listButton) {
      const itemId = listButton.dataset.id;

      try {
        await loadScenario(itemId);
      } catch (error) {
        setSaveStatus(error.message, true);
      }
      return;
    }

    const actionButton = event.target.closest('button[data-action]');
    if (!actionButton) {
      return;
    }

    const action = actionButton.dataset.action;

    if (action === 'toggle-content-review-export-menu') {
      setContentReviewExportMenuOpen(!adminState.isContentReviewExportMenuOpen);
      return;
    }

    if (action === 'download-current-content-review') {
      try {
        await downloadCurrentContentReview();
      } catch (error) {
        setSaveStatus(error.message, true);
      }
      return;
    }

    if (action === 'download-saved-content-review') {
      try {
        await downloadSavedContentReview();
      } catch (error) {
        setSaveStatus(error.message, true);
      }
      return;
    }

    if (action === 'delete-scenario-bundle') {
      try {
        await deleteScenarioBundle(actionButton.dataset.id);
      } catch (error) {
        setSaveStatus(error.message, true);
      }
      return;
    }

    if (action === 'remove-evidence-entry' || action === 'confirm-evidence-entry') {
      mutateEvidenceEntry(actionButton, action);
      return;
    }

    if (action === 'add-evaluation-section') {
      addEvaluationSection();
      return;
    }

    if (action === 'select-evaluation-section') {
      handleEvaluationSectionTabSelect(actionButton);
      return;
    }

    if (action === 'remove-row') {
      handleRemoveRow(actionButton);
      return;
    }

    if (action === 'remove-supporting-file') {
      const itemCard = actionButton.closest('[data-supporting-file-id]');
      if (!itemCard) {
        return;
      }

      adminState.supportingFiles = adminState.supportingFiles.filter(
        (entry) => entry.id !== itemCard.dataset.supportingFileId
      );
      renderSupportingMaterialsList();
      setIntakeStatus('Supporting material removed from this draft session.');
      return;
    }

    if (action === 'add-evaluation-item' || action === 'remove-evaluation-item') {
      handleEvaluationItemMutation(actionButton, action);
      return;
    }

    if (
      action === 'add-replay-detail' ||
      action === 'add-replay-context' ||
      action === 'add-replay-rule' ||
      action === 'remove-replay-variation'
    ) {
      handleReplayVariationMutation(actionButton, action);
      return;
    }

    if (action === 'remove-evaluation-section') {
      handleEvaluationSectionRemove(actionButton);
    }
  });

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && adminState.isScenarioPickerOpen) {
      setScenarioPickerOpen(false);
    }

    if (event.key === 'Escape' && adminState.isContentReviewExportMenuOpen) {
      setContentReviewExportMenuOpen(false);
    }
  });
}

async function initializeAdminBuilder() {
  await loadClientConfig(API_BASE);
  applySupportingMaterialConfig();
  applyEvidenceReviewConfig();

  configureAdminNavigation();
  const storedIntake = loadStoredJson(ADMIN_INTAKE_STORAGE_KEY);
  if (storedIntake) {
    adminState.intakeData = normalizeIntakeData(storedIntake);
  }

  populateIntakeForm();
  renderSupportingMaterialsList();
  renderSourceMaterialsSummary();
  resetEditorToDefaultBundle();
  if (!adminAppInitialized) {
    adminAppInitialized = true;
    bindEvents();
  }

  if (!restorePersistedDraft()) {
    setCurrentView('intake');
  }

  await loadSidebarData();
}

async function handleAdminLogout() {
  adminState.scenarios = [];
  adminState.evaluations = [];
  adminState.supportingFiles = [];
  adminState.sourceMaterials = [];
  setScenarioPickerOpen(false);
  renderSidebarList([]);
  renderSupportingMaterialsList();
  renderSourceMaterialsSummary();
  updateScenarioPickerLabel();
}

AttunementInsightAuth.initialize({
  onAuthenticated: initializeAdminBuilder,
  onLoggedOut: handleAdminLogout
});
