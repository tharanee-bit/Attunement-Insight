const DEFAULT_CLIENT_CONFIG = Object.freeze({
  version: 1,
  supportingMaterials: Object.freeze({
    maxFiles: 10,
    maxFileSizeBytes: 20 * 1024 * 1024,
    maxTotalBytes: 50 * 1024 * 1024,
    extensionGroups: Object.freeze({
      text: Object.freeze(['txt', 'md', 'csv', 'json']),
      docx: Object.freeze(['docx']),
      slides: Object.freeze(['pptx']),
      spreadsheet: Object.freeze(['xlsx', 'xlsm']),
      pdf: Object.freeze(['pdf']),
      image: Object.freeze(['png', 'jpg', 'jpeg', 'webp', 'gif']),
      audio: Object.freeze(['mp3', 'm4a', 'wav', 'mpga']),
      video: Object.freeze(['mp4', 'mpeg', 'webm'])
    }),
    contentKinds: Object.freeze([
      Object.freeze({ kind: 'text', status: 'Ready' }),
      Object.freeze({ kind: 'docx', status: 'Will be summarized' }),
      Object.freeze({ kind: 'slides', status: 'Will be summarized' }),
      Object.freeze({ kind: 'spreadsheet', status: 'Will be summarized' }),
      Object.freeze({ kind: 'pdf', status: 'Will be summarized' }),
      Object.freeze({ kind: 'image', status: 'Will be summarized' }),
      Object.freeze({ kind: 'audio', status: 'Will be transcribed' }),
      Object.freeze({ kind: 'video', status: 'Will be transcribed' })
    ])
  }),
  evidenceReview: Object.freeze({
    sourceTypeOptions: Object.freeze([
      'guideline',
      'systematic_review',
      'review_article',
      'research_study',
      'reference_material',
      'conference_abstract',
      'press_release',
      'grant_or_promotional_material'
    ]),
    tierOptions: Object.freeze(['high', 'moderate', 'low', 'unknown']),
    commercialRiskOptions: Object.freeze(['low', 'moderate', 'high']),
    reviewStateOptions: Object.freeze(['suggested', 'confirmed']),
    sourceOriginOptions: Object.freeze(['ai_search', 'admin_manual']),
    validationStates: Object.freeze({
      accepted: 'accepted',
      needsReview: 'needs_review',
      rejected: 'rejected'
    }),
    reputableSourceTypes: Object.freeze(['guideline', 'systematic_review', 'review_article', 'research_study']),
    promotionalSourceTypes: Object.freeze(['press_release', 'grant_or_promotional_material']),
    lowQualityDomains: Object.freeze([
      'facebook.com',
      'instagram.com',
      'linkedin.com',
      'x.com',
      'twitter.com',
      'youtube.com'
    ]),
    promotionalDomainKeywords: Object.freeze([
      'sponsor',
      'sponsored',
      'pharma',
      'biotech',
      'investor',
      'newsroom',
      'press',
      'marketing',
      'brand'
    ])
  }),
  reflectionGuide: Object.freeze({
    statuses: Object.freeze([
      Object.freeze({
        key: 'met',
        statusLabel: 'Met',
        statusClass: 'status-met',
        clientLabel: 'Covered',
        rank: 2
      }),
      Object.freeze({
        key: 'partial',
        statusLabel: 'Partial',
        statusClass: 'status-partial',
        clientLabel: 'In progress',
        rank: 1
      }),
      Object.freeze({
        key: 'notYet',
        statusLabel: 'Not yet demonstrated',
        statusClass: 'status-notyet',
        clientLabel: 'Still to explore',
        rank: 0
      })
    ])
  })
});

let activeClientConfig = cloneClientConfig(DEFAULT_CLIENT_CONFIG);
let clientConfigPromise = null;

function cloneClientConfig(config) {
  return JSON.parse(JSON.stringify(config || DEFAULT_CLIENT_CONFIG));
}

function nonEmptyStringList(value, fallback) {
  if (!Array.isArray(value)) {
    return [...fallback];
  }

  const normalizedValues = value.map((item) => String(item || '').trim()).filter(Boolean);
  return normalizedValues.length ? normalizedValues : [...fallback];
}

function positiveInteger(value, fallback) {
  const normalizedValue = Number(value);
  return Number.isInteger(normalizedValue) && normalizedValue > 0 ? normalizedValue : fallback;
}

function mergeExtensionGroups(remoteGroups = {}, fallbackGroups = DEFAULT_CLIENT_CONFIG.supportingMaterials.extensionGroups) {
  return Object.fromEntries(
    Object.entries(fallbackGroups).map(([kind, fallbackExtensions]) => [
      kind,
      nonEmptyStringList(remoteGroups[kind], fallbackExtensions)
    ])
  );
}

function mergeContentKinds(remoteKinds, fallbackKinds = DEFAULT_CLIENT_CONFIG.supportingMaterials.contentKinds) {
  if (!Array.isArray(remoteKinds)) {
    return cloneClientConfig(fallbackKinds);
  }

  const normalizedKinds = remoteKinds
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      kind: String(item.kind || '').trim(),
      status: String(item.status || '').trim()
    }))
    .filter((item) => item.kind && item.status);

  return normalizedKinds.length ? normalizedKinds : cloneClientConfig(fallbackKinds);
}

function mergeStatusList(remoteStatuses, fallbackStatuses = DEFAULT_CLIENT_CONFIG.reflectionGuide.statuses) {
  if (!Array.isArray(remoteStatuses)) {
    return cloneClientConfig(fallbackStatuses);
  }

  const normalizedStatuses = remoteStatuses
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      key: String(item.key || '').trim(),
      statusLabel: String(item.statusLabel || '').trim(),
      statusClass: String(item.statusClass || '').trim(),
      clientLabel: String(item.clientLabel || '').trim(),
      rank: Number.isFinite(Number(item.rank)) ? Number(item.rank) : 0
    }))
    .filter((item) => item.key && item.statusLabel && item.statusClass && item.clientLabel);

  return normalizedStatuses.length ? normalizedStatuses : cloneClientConfig(fallbackStatuses);
}

function normalizeClientConfig(remoteConfig) {
  const source = remoteConfig && typeof remoteConfig === 'object' ? remoteConfig : {};
  const fallback = DEFAULT_CLIENT_CONFIG;
  const supportingSource = source.supportingMaterials || {};
  const evidenceSource = source.evidenceReview || {};
  const reflectionSource = source.reflectionGuide || {};
  const validationSource = evidenceSource.validationStates || {};

  return {
    version: positiveInteger(source.version, fallback.version),
    supportingMaterials: {
      maxFiles: positiveInteger(supportingSource.maxFiles, fallback.supportingMaterials.maxFiles),
      maxFileSizeBytes: positiveInteger(
        supportingSource.maxFileSizeBytes,
        fallback.supportingMaterials.maxFileSizeBytes
      ),
      maxTotalBytes: positiveInteger(
        supportingSource.maxTotalBytes,
        fallback.supportingMaterials.maxTotalBytes
      ),
      extensionGroups: mergeExtensionGroups(supportingSource.extensionGroups),
      contentKinds: mergeContentKinds(supportingSource.contentKinds)
    },
    evidenceReview: {
      sourceTypeOptions: nonEmptyStringList(evidenceSource.sourceTypeOptions, fallback.evidenceReview.sourceTypeOptions),
      tierOptions: nonEmptyStringList(evidenceSource.tierOptions, fallback.evidenceReview.tierOptions),
      commercialRiskOptions: nonEmptyStringList(
        evidenceSource.commercialRiskOptions,
        fallback.evidenceReview.commercialRiskOptions
      ),
      reviewStateOptions: nonEmptyStringList(
        evidenceSource.reviewStateOptions,
        fallback.evidenceReview.reviewStateOptions
      ),
      sourceOriginOptions: nonEmptyStringList(
        evidenceSource.sourceOriginOptions,
        fallback.evidenceReview.sourceOriginOptions
      ),
      validationStates: {
        accepted: String(validationSource.accepted || fallback.evidenceReview.validationStates.accepted),
        needsReview: String(validationSource.needsReview || fallback.evidenceReview.validationStates.needsReview),
        rejected: String(validationSource.rejected || fallback.evidenceReview.validationStates.rejected)
      },
      reputableSourceTypes: nonEmptyStringList(
        evidenceSource.reputableSourceTypes,
        fallback.evidenceReview.reputableSourceTypes
      ),
      promotionalSourceTypes: nonEmptyStringList(
        evidenceSource.promotionalSourceTypes,
        fallback.evidenceReview.promotionalSourceTypes
      ),
      lowQualityDomains: nonEmptyStringList(evidenceSource.lowQualityDomains, fallback.evidenceReview.lowQualityDomains),
      promotionalDomainKeywords: nonEmptyStringList(
        evidenceSource.promotionalDomainKeywords,
        fallback.evidenceReview.promotionalDomainKeywords
      )
    },
    reflectionGuide: {
      statuses: mergeStatusList(reflectionSource.statuses)
    }
  };
}

function getClientConfig() {
  return activeClientConfig;
}

function getSupportingMaterialConfig() {
  return activeClientConfig.supportingMaterials;
}

function getEvidenceReviewConfig() {
  return activeClientConfig.evidenceReview;
}

function getReflectionGuideConfig() {
  return activeClientConfig.reflectionGuide;
}

async function loadClientConfig(apiBase = '') {
  if (clientConfigPromise) {
    return clientConfigPromise;
  }

  const baseUrl = String(apiBase || '').replace(/\/+$/, '');
  const configUrl = `${baseUrl}/client-config`;

  clientConfigPromise = fetch(configUrl, { credentials: 'include' })
    .then((response) => {
      if (!response.ok) {
        throw new Error(`Client config request failed with HTTP ${response.status}.`);
      }
      return response.json();
    })
    .then((remoteConfig) => {
      activeClientConfig = normalizeClientConfig(remoteConfig);
      return activeClientConfig;
    })
    .catch(() => activeClientConfig);

  return clientConfigPromise;
}

export {
  DEFAULT_CLIENT_CONFIG,
  getClientConfig,
  getEvidenceReviewConfig,
  getReflectionGuideConfig,
  getSupportingMaterialConfig,
  loadClientConfig,
  normalizeClientConfig
};
