import { AttunementInsightConfig } from './config.js';
import { AttunementInsightAuth } from './auth.js';
import { extractRequestErrorMessage as extractErrorMessage } from './api-client.js';
import { fetchJson } from './app-api.js';
import {
  getReflectionGuideConfig,
  loadClientConfig
} from './client-config.js';
import {
  createLocalProgressStore,
  createProgressService
} from './app-progress.js';
import {
  createProgressRenderer,
  formatDomainMasteryPercent
} from './app-progress-rendering.js';
import {
  calculateScorePercent,
  createSummaryRenderer,
  getMasteryTier,
  normalizeTakeawayArtifact
} from './app-summary-rendering.js';
import {
  THEME_STORAGE_KEY,
  applyStoredThemeBeforePaint,
  handleThemeToggle,
  initTheme
} from './app-theme.js';
import {
  CONVERSATION_DURATION_SECONDS,
  applyFlowStateToAppState,
  clearStoredSession,
  createDefaultFlowState,
  createSessionStorageKey,
  normalizeFlowState,
  readStoredSession,
  resetAppFlowState,
  syncSessionFlowState,
  writeStoredSession
} from './app-session-flow.js';
import { createSessionViewController } from './app-session-view.js';
import {
  createReflectionGuideRenderer,
  createReflectionGuideScoreRefresher
} from './app-reflection-guide.js';
import {
  VOICE_CONNECTION_STATE
} from './app-realtime.js';
import {
  VOICE_READY_HELP_TEXT,
  createVoiceSessionController
} from './app-voice-session.js';

const ATTUNEMENT_INSIGHT_CONFIG = window.AttunementInsightConfig || {};
const API_BASE = ATTUNEMENT_INSIGHT_CONFIG.apiBase || '';
const REALTIME_CALL_URL = 'https://api.openai.com/v1/realtime/calls';
const realtimeSupported = Boolean(
  window.RTCPeerConnection &&
    window.navigator.mediaDevices &&
    window.navigator.mediaDevices.getUserMedia
);

let backendAvailable = false;
let scenarioData = null;
let evaluationData = null;
let sessionData = null;
let availableScenarios = [];
let selectedScenarioId = null;
let selectedIntentId = localStorage.getItem('attunementInsightSelectedIntent:v1') || '';
let previewBundle = null;
let awaitingCoachReply = false;
let lastLiveTallySignature = '';
let liveTallyAnimationTimeout = null;
let activeMilestoneReward = null;
let milestoneDismissTimeout = null;
let celebratedGuideItems = {};
let milestoneRewardQueue = [];
let clientAppInitialized = false;

const appFlowState = {
  activeView: 'prebrief',
  hasStartedScenario: false,
  timerSecondsRemaining: CONVERSATION_DURATION_SECONDS,
  timerStarted: false,
  conversationEnded: false,
  endingReason: null,
  isEndingConversation: false
};

let progressService = null;

import {
  WELLBEING_INTENTS,
  WELLBEING_INTENT_BY_ID,
  WELLBEING_INTENT_BY_SCENARIO_ID,
  LEARNER_GUIDE_LABELS,
  ITEM_FOCUS_GUIDANCE
} from './client-content.js';
const DISCOVERY_TOKEN_STOPWORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'can',
  'could',
  'did',
  'do',
  'for',
  'get',
  'has',
  'have',
  'how',
  'i',
  'is',
  'it',
  'just',
  'me',
  'please',
  'tell',
  'the',
  'this',
  'to',
  'what',
  'when',
  'where',
  'which',
  'you',
  'your'
]);
const DISCOVERY_TYPE_META = {
  distractor_concern: {
    bannerMessage: 'New concern uncovered',
    summaryLabel: 'Additional concern surfaced'
  },
  hidden_red_flag: {
    bannerMessage: 'Safety-relevant detail uncovered',
    summaryLabel: 'Safety-relevant detail'
  },
  hidden_context: {
    bannerMessage: 'Important context surfaced',
    summaryLabel: 'Important context'
  }
};
const DEFAULT_REFLECTION_MOMENTUM = {
  label: 'Reflection holding steady',
  note: 'The client is engaged, with room for more specific reflection.',
  tone: 'neutral',
  changed: false
};
const DEFAULT_PATIENT_REFLECTION = {
  title: 'Reflection shaped the session',
  summary:
    'The session stayed workable overall. The reflection did not show a strong shift toward greater specificity or greater guardedness during this run.'
};
const FALLBACK_REFLECTION_GUIDE_STATUSES = [
  {
    key: 'met',
    statusLabel: 'Met',
    statusClass: 'status-met',
    clientLabel: 'Covered',
    rank: 2
  },
  {
    key: 'partial',
    statusLabel: 'Partial',
    statusClass: 'status-partial',
    clientLabel: 'In progress',
    rank: 1
  },
  {
    key: 'notYet',
    statusLabel: 'Not yet demonstrated',
    statusClass: 'status-notyet',
    clientLabel: 'Still to explore',
    rank: 0
  }
];
let voiceSessionController = null;

function getMessageInput() {
  return document.getElementById('messageInput');
}

function getCoachAvatarCard() {
  return document.getElementById('coachAvatarContextCard');
}

function getCoachingConceptElement() {
  return document.getElementById('coachingConcept');
}

function getConversationView() {
  return document.getElementById('conversationView');
}

function getPrebriefView() {
  return document.getElementById('prebriefView');
}

function getSummaryView() {
  return document.getElementById('summaryView');
}

function getSummaryHeroElement() {
  return document.getElementById('summaryHero');
}

function getPrebriefHeading() {
  return document.getElementById('prebriefHeading');
}

function getPrebriefCard() {
  return document.getElementById('prebriefCard');
}

function getConversationTimerElement() {
  return document.getElementById('conversationTimer');
}

function getSummaryHeading() {
  return document.getElementById('summaryHeading');
}

function getReflectionMomentumPanel() {
  return document.getElementById('reflectionMomentumPanel');
}

function getLiveNudgePanel() {
  return document.getElementById('liveNudgePanel');
}

function getReflectionSummaryCard() {
  return document.getElementById('reflectionSummaryCard');
}

function getScenarioSelectElement() {
  return document.getElementById('scenarioSelect');
}

function getScenarioStatusElement() {
  return document.getElementById('scenarioSelectStatus');
}

function getIntentChipGridElement() {
  return document.getElementById('intentChipGrid');
}

function getIntentPromiseElement() {
  return document.getElementById('intentPromise');
}

function getIntentPickerStatusElement() {
  return document.getElementById('intentPickerStatus');
}

function getMilestoneBannerRegion() {
  return document.getElementById('milestoneBannerRegion');
}

function getRequestedScenarioId() {
  const params = new URLSearchParams(window.location.search);
  const value = params.get('scenario_id');
  return value ? value.trim() : null;
}

function getRequestedPreviewToken() {
  const params = new URLSearchParams(window.location.search);
  const value = params.get('preview_token');
  return value ? value.trim() : null;
}

function updateScenarioQueryParam(scenarioId) {
  const url = new URL(window.location.href);

  if (scenarioId) {
    url.searchParams.set('scenario_id', scenarioId);
  } else {
    url.searchParams.delete('scenario_id');
  }

  window.history.replaceState({}, '', url);
}

function getSessionStorageKey(scenarioId = null) {
  const previewToken = getRequestedPreviewToken();
  return createSessionStorageKey({
    previewToken,
    scenarioId,
    selectedScenarioId,
    loadedScenarioId: scenarioData?.scenario_id
  });
}

function isConversationActive() {
  return !appFlowState.conversationEnded;
}

function updateInteractionLockState() {
  const messageInput = getMessageInput();
  const sendButton = document.getElementById('sendButton');
  const endConversationButton = document.getElementById('endConversationButton');
  const interactionLocked = appFlowState.conversationEnded || !scenarioData;

  if (messageInput) {
    messageInput.disabled = interactionLocked;
  }

  if (sendButton) {
    sendButton.disabled = interactionLocked;
  }

  if (endConversationButton) {
    endConversationButton.disabled = interactionLocked || appFlowState.isEndingConversation;
  }

  updateVoiceButtons();
}

function persistSessionFlowState() {
  syncSessionFlowState(sessionData, appFlowState, {
    selectedScenarioId,
    scenarioData
  });
}

function writeSessionToBrowser({ refreshUi = true } = {}) {
  persistSessionFlowState();
  writeStoredSession(localStorage, getSessionStorageKey(), sessionData);

  if (!refreshUi) {
    return;
  }

  updateSessionInfo();
  renderReflectionMomentum();
  renderReflectionSummary();
  renderScoreSummary();
  renderReflectionGuide();
}

const sessionViewController = createSessionViewController({
  appFlowState,
  getConversationTimerElement,
  getConversationView,
  getPrebriefHeading,
  getPrebriefView,
  getSummaryHeading,
  getSummaryView,
  writeSession: (options) => writeSessionToBrowser(options),
  endConversation: (reason) => endConversation(reason)
});

const updateTimerDisplay = sessionViewController.updateTimerDisplay;
const stopConversationTimer = sessionViewController.stopConversationTimer;
const startConversationTimer = sessionViewController.startConversationTimer;
const resumeConversationTimerIfNeeded =
  sessionViewController.resumeConversationTimerIfNeeded;

function showPrebriefView() {
  sessionViewController.showPrebriefView({ hasSession: Boolean(sessionData) });
}

function showConversationView() {
  sessionViewController.showConversationView({ hasSession: Boolean(sessionData) });
}

function showSummaryView({ animate = false } = {}) {
  sessionViewController.showSummaryView({
    animate,
    hasSession: Boolean(sessionData)
  });
}

const reflectionGuideRenderer = createReflectionGuideRenderer({
  buildGuideData: () => buildReflectionGuideData(),
  escapeHtml,
  getDisplayDomainSummaries,
  getReflectionGuideElement: () => document.getElementById('reflectionGuideBox'),
  hasGuideSourceData: () => Boolean(evaluationData || (sessionData?.section_scores || []).length),
  maybeCelebrateGuideItemProgress,
  renderLiveNudgePanel,
  resetMilestoneRewardsForEmptyGuide: () => {
    clearMilestoneRewardTimer();
    activeMilestoneReward = null;
    milestoneRewardQueue = [];
    renderMilestoneReward();
  }
});

const reflectionGuideScoreRefresher = createReflectionGuideScoreRefresher({
  applyLocalScore: (options) => applyLocalReflectionGuideScore(options),
  applyScoreResponse: (scoreData, requestedSignature, options) =>
    applyReflectionGuideScoreResponse(scoreData, requestedSignature, options),
  buildTranscriptSignature: () => buildReflectionGuideTranscriptSignature(),
  fetchScore: (requestedSignature) => fetchReflectionGuideScore(requestedSignature),
  getSessionData: () => sessionData,
  hasClientMessages: () => hasClientMessages(),
  hasFreshLlmScore: () => hasFreshLlmReflectionGuideScore(),
  isBackendAvailable: () => backendAvailable,
  logRefreshError: (...args) => console.warn(...args)
});

voiceSessionController = createVoiceSessionController({
  apiBase: API_BASE,
  appFlowState,
  applyDiscoveryEvents,
  extractErrorMessage,
  getBackendAvailable: () => backendAvailable,
  getCoachAvatarCard,
  getConversationHistory,
  getRequestedPreviewToken,
  getScenarioData: () => scenarioData,
  getSelectedScenarioId: () => selectedScenarioId,
  getSessionData: () => sessionData,
  inferDiscoveryEventsFromCoachText,
  realtimeCallUrl: REALTIME_CALL_URL,
  realtimeSupported,
  startConversationTimer,
  upsertMessage,
  writeSession: (options) => writeSessionToBrowser(options)
});

function setVoiceHelpText(message) {
  voiceSessionController.setVoiceHelpText(message);
}

function hasActiveVoiceConnection() {
  return voiceSessionController.hasActiveVoiceConnection();
}

function setVoiceConnectionState(state, options = {}) {
  voiceSessionController.setVoiceConnectionState(state, options);
}

function isRealtimeTurnBusy() {
  return voiceSessionController.isRealtimeTurnBusy();
}

function showRealtimeTurnBusyStatus() {
  voiceSessionController.showRealtimeTurnBusyStatus();
}

function disconnectVoiceSession(message = 'Voice disconnected.', state = 'disconnected') {
  voiceSessionController.disconnectVoiceSession(message, state);
}

function updateVoiceButtons() {
  voiceSessionController.updateVoiceButtons();
}

function initializeVoiceUi() {
  voiceSessionController.initializeVoiceUi();
}

function normalizeReflectionMomentum(value) {
  if (!value || typeof value !== 'object') {
    return { ...DEFAULT_REFLECTION_MOMENTUM };
  }

  return {
    label: String(value.label || DEFAULT_REFLECTION_MOMENTUM.label).trim(),
    note: String(value.note || DEFAULT_REFLECTION_MOMENTUM.note).trim(),
    tone: String(value.tone || DEFAULT_REFLECTION_MOMENTUM.tone).trim(),
    changed: Boolean(value.changed)
  };
}

function normalizeReflectionSummary(value) {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const title = String(value.title || DEFAULT_PATIENT_REFLECTION.title).trim();
  const summary = String(value.summary || '').trim();
  if (!summary) {
    return null;
  }

  return {
    title,
    summary
  };
}

function normalizeVariantClearResult(value) {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const scenarioId = String(value.scenario_id || '').trim();
  const variationId = String(value.variation_id || '').trim();
  if (!scenarioId || !variationId) {
    return null;
  }

  return {
    scenario_id: scenarioId,
    variation_id: variationId,
    variation_label: String(value.variation_label || '').trim() || null,
    cleared_at: String(value.cleared_at || '').trim() || null,
    newly_cleared: Boolean(value.newly_cleared)
  };
}

function applySessionDataShape(session) {
  session.messages = Array.isArray(session.messages) ? session.messages : [];
  session.notes = Array.isArray(session.notes) ? session.notes : [];
  session.section_scores = Array.isArray(session.section_scores)
    ? session.section_scores
    : [];
  session.guide_score_source = String(session.guide_score_source || '').trim() || null;
  session.guide_score_signature = String(session.guide_score_signature || '').trim() || null;
  session.guide_live_score =
    typeof session.guide_live_score === 'number' ? session.guide_live_score : null;
  session.guide_max_score =
    typeof session.guide_max_score === 'number' ? session.guide_max_score : null;
  session.surfaced_discovery_ids = Array.isArray(session.surfaced_discovery_ids)
    ? session.surfaced_discovery_ids
        .map((discoveryId) => String(discoveryId || '').trim())
        .filter(Boolean)
    : [];
  session.surfaced_discoveries = Array.isArray(session.surfaced_discoveries)
    ? session.surfaced_discoveries
        .map((discovery) => normalizeDiscoveryRecord(discovery))
        .filter(Boolean)
    : [];
  session.prebrief_context =
    session.prebrief_context && typeof session.prebrief_context === 'object'
      ? session.prebrief_context
      : null;
  session.reflection_momentum = normalizeReflectionMomentum(session.reflection_momentum);
  session.reflection_momentum_history = Array.isArray(session.reflection_momentum_history)
    ? session.reflection_momentum_history
        .map((entry) => normalizeReflectionMomentum(entry))
        .filter(Boolean)
    : [];
  session.reflection_summary = normalizeReflectionSummary(session.reflection_summary);
  session.scenario_id = session.scenario_id || scenarioData?.scenario_id || selectedScenarioId || 'unknown_scenario';
  session.evaluation_id = session.evaluation_id || scenarioData?.evaluation_id || null;
  session.completed_attempt_id = session.completed_attempt_id || null;
  session.takeaway = normalizeTakeawayArtifact(session.takeaway);
  session.flow_state = normalizeFlowState(session.flow_state, session);
  session.variant_clear_result = normalizeVariantClearResult(session.variant_clear_result);
  session.voice_sessions = Array.isArray(session.voice_sessions)
    ? session.voice_sessions.slice(-24)
    : [];
  return session;
}

function applyFlowStateFromSession() {
  applyFlowStateToAppState(appFlowState, sessionData?.flow_state || createDefaultFlowState());
}

function resetFlowStateForLoadedScenario() {
  stopConversationTimer();
  resetAppFlowState(appFlowState);
  awaitingCoachReply = false;
  lastLiveTallySignature = '';
  reflectionGuideRenderer.resetItemStates();
  resetMilestoneRewardState();

  if (liveTallyAnimationTimeout) {
    window.clearTimeout(liveTallyAnimationTimeout);
    liveTallyAnimationTimeout = null;
  }

  if (hasActiveVoiceConnection()) {
    disconnectVoiceSession('Voice disconnected while switching scenarios.', 'disconnected');
  }

  const input = getMessageInput();
  if (input) {
    input.value = '';
  }
}

function renderScenarioSelector() {
  const scenarioSelect = getScenarioSelectElement();
  const scenarioStatus = getScenarioStatusElement();
  const previewToken = getRequestedPreviewToken();

  if (!scenarioSelect || !scenarioStatus) {
    return;
  }

  if (previewToken) {
    scenarioSelect.innerHTML = `<option value="${escapeHtml(selectedScenarioId || scenarioData?.scenario_id || '')}">${escapeHtml(
      scenarioData?.title || selectedScenarioId || 'Admin draft preview'
    )}</option>`;
    scenarioSelect.disabled = true;
    scenarioStatus.textContent =
      'Admin draft preview is active for this bundle. Standard client access remains limited to approved scenarios.';
    return;
  }

  if (!backendAvailable) {
    scenarioSelect.innerHTML = '<option value="">Backend unavailable</option>';
    scenarioSelect.disabled = true;
    scenarioStatus.textContent = 'Scenario selection requires the deployed backend. Check the VPS service.';
    return;
  }

  const needsScenarioSelection = !scenarioData && availableScenarios.length > 0;
  const options = availableScenarios
    .map((summary) => {
      const selected = summary.scenario_id === selectedScenarioId ? ' selected' : '';
      return `<option value="${escapeHtml(summary.scenario_id)}"${selected}>${escapeHtml(
        summary.title || summary.scenario_id
      )}</option>`;
    })
    .join('');

  scenarioSelect.innerHTML = availableScenarios.length
    ? `${needsScenarioSelection ? '<option value="" selected>Select an approved scenario</option>' : ''}${options}`
    : '<option value="">No approved scenarios found</option>';
  scenarioSelect.disabled =
    availableScenarios.length === 0 || (!needsScenarioSelection && availableScenarios.length <= 1);
  scenarioStatus.textContent = needsScenarioSelection
    ? 'Choose an approved scenario to continue.'
    : availableScenarios.length
      ? 'Choose a scenario to switch the coaching session.'
      : 'No approved scenarios are available yet.';
}

function getSelectedIntent() {
  return WELLBEING_INTENT_BY_ID.get(selectedIntentId) || null;
}

function getIntentForCurrentScenario() {
  const currentScenarioId = selectedScenarioId || scenarioData?.scenario_id || '';
  const selectedIntent = getSelectedIntent();

  if (selectedIntent && (!currentScenarioId || selectedIntent.scenario_id === currentScenarioId)) {
    return selectedIntent;
  }

  return WELLBEING_INTENT_BY_SCENARIO_ID.get(currentScenarioId) || null;
}

function canSelectIntentScenario(intent) {
  if (!intent?.scenario_id) {
    return false;
  }

  if (!backendAvailable) {
    return false;
  }

  return availableScenarios.some((summary) => summary.scenario_id === intent.scenario_id);
}

function renderStreakDisplay() {
  const el = document.getElementById('streakDisplay');
  if (!el) {
    return;
  }

  const { currentStreak, thisWeekTotal } = progressService.getStreakSummary();

  if (!currentStreak && !thisWeekTotal) {
    el.innerHTML = '';
    return;
  }

  const streakHtml = currentStreak >= 2
    ? `<span class="streak-badge" title="${currentStreak}-day streak">${currentStreak} day streak</span>`
    : '';
  const weekHtml = thisWeekTotal
    ? `<span class="streak-week-count">${thisWeekTotal} session${thisWeekTotal === 1 ? '' : 's'} this week</span>`
    : '';

  el.innerHTML = [streakHtml, weekHtml].filter(Boolean).join('');
}

function renderIntentPicker() {
  const chipGrid = getIntentChipGridElement();
  const promiseElement = getIntentPromiseElement();
  const statusElement = getIntentPickerStatusElement();

  if (!chipGrid || !promiseElement || !statusElement) {
    return;
  }

  renderStreakDisplay();

  const activeIntent = getIntentForCurrentScenario();
  const availableScenarioIds = new Set(availableScenarios.map((summary) => summary.scenario_id));
  chipGrid.innerHTML = WELLBEING_INTENTS.map((intent) => {
    const isActive =
      intent.intent_id === activeIntent?.intent_id ||
      intent.scenario_id === (selectedScenarioId || scenarioData?.scenario_id);
    const isAvailable =
      backendAvailable &&
      (availableScenarioIds.size === 0 || availableScenarioIds.has(intent.scenario_id));

    return `
      <button
        class="intent-chip${isActive ? ' is-selected' : ''}"
        type="button"
        data-intent-id="${escapeHtml(intent.intent_id)}"
        ${isAvailable ? '' : 'disabled'}
      >
        <span class="intent-chip-icon" aria-hidden="true">${intent.icon || ''}</span>
        <span class="intent-chip-label">${escapeHtml(intent.label)}</span>
        <span class="intent-chip-desc">${escapeHtml(intent.description || '')}</span>
      </button>
    `;
  }).join('');

  if (activeIntent) {
    promiseElement.textContent = activeIntent.promise;
    statusElement.textContent = `Recommended: ${activeIntent.label}`;
    return;
  }

  promiseElement.textContent =
    'Choose a focus and leave with one insight plus one tiny next action.';
  statusElement.textContent = backendAvailable
    ? 'Pick a focus to get a recommended 5-minute session.'
    : 'Focus recommendations require the deployed backend.';
}

async function handleIntentSelection(intentId) {
  const intent = WELLBEING_INTENT_BY_ID.get(intentId);
  if (!intent) {
    return;
  }

  selectedIntentId = intent.intent_id;
  localStorage.setItem('attunementInsightSelectedIntent:v1', selectedIntentId);

  if (!canSelectIntentScenario(intent)) {
    renderIntentPicker();
    const statusElement = getIntentPickerStatusElement();
    if (statusElement) {
      statusElement.textContent = 'That recommended scenario is not available in this session yet.';
    }
    return;
  }

  if (intent.scenario_id && intent.scenario_id !== selectedScenarioId) {
    selectedScenarioId = intent.scenario_id;
    updateScenarioQueryParam(intent.scenario_id);
    await loadData();
    return;
  }

  renderIntentPicker();
  renderPrebrief();
}

async function loadScenarioSummaries() {
  if (!backendAvailable) {
    return [];
  }

  try {
    const summaries = await fetchJson(
      `${API_BASE}/scenarios`,
      'Could not load scenario list from backend'
    );
    backendAvailable = true;
    return summaries;
  } catch (error) {
    if (error?.isAuthError) {
      throw error;
    }

    if (error?.isNetworkError) {
      backendAvailable = false;
      return [];
    }

    backendAvailable = true;
    throw error;
  }
}

async function loadPreviewBundle(previewToken) {
  if (!previewToken) {
    return null;
  }

  return fetchJson(
    `${API_BASE}/admin/preview-bundle?preview_token=${encodeURIComponent(previewToken)}`,
    'Could not load the admin preview bundle.'
  );
}

async function loadEvaluationData(linkedEvaluationId) {
  const previewToken = getRequestedPreviewToken();
  if (previewToken && previewBundle?.evaluationData) {
    return previewBundle.evaluationData;
  }

  if (backendAvailable && linkedEvaluationId) {
    return fetchJson(
      `${API_BASE}/evaluations/${encodeURIComponent(linkedEvaluationId)}`,
      'Could not load evaluation data from backend'
    );
  }

  throw new Error('Evaluation data requires the deployed backend.');
}

async function loadScenarioData(requestedScenarioId = null) {
  const previewToken = getRequestedPreviewToken();
  if (previewToken) {
    previewBundle = await loadPreviewBundle(previewToken);
    backendAvailable = true;
    return previewBundle.scenarioData;
  }

  previewBundle = null;

  try {
    const scenarioUrl = requestedScenarioId
      ? `${API_BASE}/scenarios/${encodeURIComponent(requestedScenarioId)}`
      : `${API_BASE}/scenario`;
    const backendScenario = await fetchJson(scenarioUrl, 'Could not load scenario data from backend');
    backendAvailable = true;
    return backendScenario;
  } catch (error) {
    if (error?.isAuthError) {
      throw error;
    }

    if (!error?.isNetworkError) {
      backendAvailable = true;
      throw error;
    }

    backendAvailable = false;
    throw new Error('Could not reach the deployed backend.');
  }
}

function createNewSession() {
  return {
    session_id: 'session_' + Date.now(),
    scenario_id: selectedScenarioId || scenarioData?.scenario_id || 'unknown_scenario',
    evaluation_id: scenarioData?.evaluation_id || null,
    client_name: 'Client',
    started_at: new Date().toISOString(),
    messages: [],
    notes: [],
    final_score: null,
    max_score: null,
    section_scores: [],
    guide_score_source: null,
    guide_score_signature: null,
    guide_live_score: null,
    guide_max_score: null,
    completed_attempt_id: null,
    flow_state: createDefaultFlowState(),
    prebrief_context: null,
    surfaced_discovery_ids: [],
    surfaced_discoveries: [],
    reflection_momentum: { ...DEFAULT_REFLECTION_MOMENTUM },
    reflection_momentum_history: [],
    reflection_summary: null,
    takeaway: null,
    variant_clear_result: null,
    mood_checkin: null,
    voice_sessions: []
  };
}

async function endConversation(reason = 'manual') {
  if (appFlowState.conversationEnded || appFlowState.isEndingConversation) {
    return;
  }

  appFlowState.isEndingConversation = true;
  appFlowState.endingReason = reason;
  stopConversationTimer();
  appFlowState.timerStarted = false;
  appFlowState.conversationEnded = true;
  appFlowState.hasStartedScenario = true;
  updateInteractionLockState();

  if (hasActiveVoiceConnection()) {
    disconnectVoiceSession('Voice disconnected. Conversation ended.', 'disconnected');
  }

  awaitingCoachReply = false;
  await scoreSession();
  renderScoreSummary();
  showSummaryView({ animate: true });

  appFlowState.isEndingConversation = false;
  updateInteractionLockState();
}

function handleStartScenario() {
  if (!sessionData) {
    return;
  }

  appFlowState.hasStartedScenario = true;
  appFlowState.conversationEnded = false;
  appFlowState.endingReason = null;
  saveSessionToBrowser({ refreshUi: false });
  showConversationView();
  updateInteractionLockState();

  const input = getMessageInput();
  if (input) {
    window.requestAnimationFrame(() => {
      input.focus();
    });
  }

  if (voiceSessionController.isVoiceModeEnabled()) {
    setVoiceConnectionState(VOICE_CONNECTION_STATE.OFF, {
      statusMessage: 'Voice mode is ready. Connect when you are ready.',
      statusState: 'idle'
    });
  }
}

async function resetConversationFlow() {
  resetFlowStateForLoadedScenario();
  clearStoredSession(localStorage, getSessionStorageKey());
  sessionData = createNewSession();
  writeSessionToBrowser();
  await syncSessionScenarioContext();
  renderPrebrief();
  renderTranscriptFromSession();
  renderReflectionGuide();
  updateTimerDisplay();
  showPrebriefView();
  updateInteractionLockState();

  if (voiceSessionController.isVoiceModeEnabled()) {
    setVoiceConnectionState(VOICE_CONNECTION_STATE.OFF, {
      statusMessage: 'Voice mode is ready. Connect when you are ready.',
      statusState: 'idle'
    });
  } else {
    setVoiceConnectionState(VOICE_CONNECTION_STATE.OFF);
  }

  const input = getMessageInput();
  if (input) {
    input.value = '';
  }
}

function saveSessionToBrowser(options = {}) {
  writeSessionToBrowser(options);
}

function loadSessionFromBrowser() {
  const saved = readStoredSession(localStorage, getSessionStorageKey());

  if (saved) {
    sessionData = applySessionDataShape(JSON.parse(saved));
  } else {
    sessionData = createNewSession();
    saveSessionToBrowser();
  }

  applyFlowStateFromSession();
}

function buildFallbackSessionScenarioContext() {
  return {
    session_id: sessionData?.session_id || null,
    scenario_id: selectedScenarioId || scenarioData?.scenario_id || null,
    evaluation_id: scenarioData?.evaluation_id || null,
    title: scenarioData?.title || 'Untitled scenario',
    coach_name: scenarioData?.coach_profile?.name || 'Coach',
    coach_avatar: normalizeCoachAvatar(scenarioData?.coach_profile?.avatar),
    coaching_concept: scenarioData?.coaching_concept || 'No coaching concept found',
    opening_statement: scenarioData?.opening_statement || 'No opening prompt found',
    prebrief_note: '',
    variation_id: null,
    variation_label: null
  };
}

function getResolvedSessionScenarioContext() {
  if (sessionData?.prebrief_context && typeof sessionData.prebrief_context === 'object') {
    return sessionData.prebrief_context;
  }

  return buildFallbackSessionScenarioContext();
}

function applySessionScenarioContextToUi() {
  const context = getResolvedSessionScenarioContext();
  const avatar = normalizeCoachAvatar(
    context.coach_avatar || scenarioData?.coach_profile?.avatar
  );
  const avatarCard = document.getElementById('coachAvatarContextCard');
  const avatarImage = document.getElementById('coachAvatarImage');

  document.getElementById('coachName').textContent =
    context.coach_name || scenarioData?.coach_profile?.name || 'No coach name found';
  const coachingConceptElement = getCoachingConceptElement();
  if (coachingConceptElement) {
    coachingConceptElement.textContent =
      context.coaching_concept || scenarioData?.coaching_concept || 'No coaching concept found';
  }
  document.getElementById('openingStatement').textContent =
    context.opening_statement || scenarioData?.opening_statement || 'No opening prompt found';

  if (avatarCard && avatarImage) {
    if (avatar) {
      avatarImage.src = avatar.data_url;
      avatarImage.alt = avatar.alt_text || `Avatar for ${context.coach_name || 'coach'}`;
      avatarCard.classList.remove('is-hidden');
    } else {
      avatarImage.removeAttribute('src');
      avatarImage.alt = '';
      avatarCard.classList.add('is-hidden');
    }
  }
}

async function fetchSessionScenarioContext() {
  const response = await fetch(`${API_BASE}/session/scenario-context`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      session_id: sessionData.session_id,
      scenario_id: selectedScenarioId || scenarioData?.scenario_id || null,
      preview_token: getRequestedPreviewToken()
    })
  });

  if (response.status === 401) {
    await window.AttunementInsightAuth.handleUnauthorized();
    const authError = new Error('Login required.');
    authError.isAuthError = true;
    throw authError;
  }

  if (!response.ok) {
    throw new Error(
      await extractErrorMessage(response, 'Could not load the session scenario context.')
    );
  }

  return response.json();
}

async function syncSessionScenarioContext() {
  if (!sessionData) {
    return buildFallbackSessionScenarioContext();
  }

  if (!backendAvailable) {
    sessionData.prebrief_context = buildFallbackSessionScenarioContext();
    writeSessionToBrowser({ refreshUi: false });
    applySessionScenarioContextToUi();
    return sessionData.prebrief_context;
  }

  try {
    const context = await fetchSessionScenarioContext();
    sessionData.prebrief_context = context;
    sessionData.scenario_id = context.scenario_id || sessionData.scenario_id;
    sessionData.evaluation_id = context.evaluation_id || sessionData.evaluation_id;
    writeSessionToBrowser({ refreshUi: false });
    applySessionScenarioContextToUi();
    return context;
  } catch (error) {
    console.error('Could not sync session scenario context', error);
    sessionData.prebrief_context = buildFallbackSessionScenarioContext();
    writeSessionToBrowser({ refreshUi: false });
    applySessionScenarioContextToUi();
    return sessionData.prebrief_context;
  }
}

function normalizeDiscoveryText(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function extractDiscoveryTokens(value) {
  return normalizeDiscoveryText(value)
    .split(' ')
    .filter((token) => token.length > 2 && !DISCOVERY_TOKEN_STOPWORDS.has(token));
}

function buildDiscoveryId(variationId, discoveryType, summary) {
  const discoverySlug = normalizeDiscoveryText(summary).replace(/\s+/g, '_') || 'discovery';
  return `${variationId || 'base'}:${discoveryType}:${discoverySlug}`;
}

function normalizeDiscoveryRecord(discovery) {
  if (!discovery || typeof discovery !== 'object') {
    return null;
  }

  const discoveryType = String(discovery.discovery_type || '').trim();
  const summaryText = String(discovery.summary_text || discovery.summary || '').trim();
  const variationId = String(discovery.variation_id || '').trim();
  const discoveryId =
    String(discovery.discovery_id || '').trim() ||
    (discoveryType && summaryText
      ? buildDiscoveryId(variationId || null, discoveryType, summaryText)
      : '');

  if (!discoveryId || !discoveryType || !summaryText) {
    return null;
  }

  const metadata = DISCOVERY_TYPE_META[discoveryType] || {};

  return {
    discovery_id: discoveryId,
    discovery_type: discoveryType,
    banner_message: String(discovery.banner_message || metadata.bannerMessage || '').trim(),
    summary_label: String(discovery.summary_label || metadata.summaryLabel || '').trim(),
    summary_text: summaryText,
    variation_id: variationId
  };
}

function getActiveVariationId() {
  return sessionData?.prebrief_context?.variation_id || null;
}

function getActiveReplayVariation() {
  const variationId = getActiveVariationId();
  const variants = scenarioData?.replay_variation?.variants;

  if (!variationId || !Array.isArray(variants)) {
    return null;
  }

  return variants.find((variation) => variation?.variation_id === variationId) || null;
}

function getReplayVariantCatalog() {
  const replayVariation = scenarioData?.replay_variation;
  const variants = Array.isArray(replayVariation?.variants) ? replayVariation.variants : [];

  if (!replayVariation?.enabled || !variants.length) {
    return [];
  }

  return variants.map((variation, index) => ({
    variation_id: String(variation?.variation_id || '').trim(),
    label:
      String(variation?.label || '').trim() || `Session variation ${index + 1}`,
    index
  }));
}

function formatPrebriefIntakeNote(note) {
  const trimmedNote = String(note || '').trim();
  if (!trimmedNote) {
    return '';
  }

  return trimmedNote.replace(/^Triage note:\s*/i, 'Intake note: ');
}

function getCurrentReplayVariationLabel(variantCatalog = getReplayVariantCatalog()) {
  const activeVariation = getActiveReplayVariation();
  if (activeVariation?.label) {
    return String(activeVariation.label).trim();
  }

  const activeVariationId = getActiveVariationId();
  if (!activeVariationId) {
    return null;
  }

  return (
    variantCatalog.find((variation) => variation.variation_id === activeVariationId)?.label || null
  );
}

function getVariantProgressSummaryForCurrentScenario() {
  const variantCatalog = getReplayVariantCatalog();
  if (!variantCatalog.length) {
    return {
      isVisible: false,
      variants: [],
      clearedVariants: [],
      clearedCount: 0,
      totalVariants: 0,
      remainingCount: 0,
      currentVariationId: null,
      currentVariationLabel: null,
      newlyCleared: false
    };
  }

  const currentScenarioId = getResolvedSummaryScenarioId();
  const clearedVariantRecords = progressService.loadVariantClears(currentScenarioId);
  const clearedByVariationId = new Map(
    clearedVariantRecords.map((variantClear) => [variantClear.variation_id, variantClear])
  );
  const currentVariationId = getActiveVariationId();
  const currentVariationLabel = getCurrentReplayVariationLabel(variantCatalog);
  const variants = variantCatalog.map((variation) => ({
    ...variation,
    cleared: clearedByVariationId.has(variation.variation_id),
    isCurrentRun: Boolean(currentVariationId && variation.variation_id === currentVariationId),
    cleared_at: clearedByVariationId.get(variation.variation_id)?.cleared_at || null
  }));
  const clearedVariants = variants.filter((variation) => variation.cleared);
  const variantClearResult = normalizeVariantClearResult(sessionData?.variant_clear_result);

  return {
    isVisible: true,
    variants,
    clearedVariants,
    clearedCount: clearedVariants.length,
    totalVariants: variants.length,
    remainingCount: Math.max(0, variants.length - clearedVariants.length),
    currentVariationId,
    currentVariationLabel,
    newlyCleared: Boolean(variantClearResult?.newly_cleared),
    latestClear: variantClearResult
  };
}

function buildActiveDiscoveryCatalog() {
  const activeVariation = getActiveReplayVariation();
  if (!activeVariation) {
    return [];
  }

  return Object.entries(DISCOVERY_TYPE_META)
    .map(([discoveryType, metadata]) => {
      const discoveryPayload = activeVariation?.[discoveryType];
      const summary = String(discoveryPayload?.summary || '').trim();
      if (!summary) {
        return null;
      }

      return normalizeDiscoveryRecord({
        discovery_id: buildDiscoveryId(activeVariation.variation_id, discoveryType, summary),
        discovery_type: discoveryType,
        banner_message: metadata.bannerMessage,
        summary_label: metadata.summaryLabel,
        summary_text: summary,
        variation_id: activeVariation.variation_id
      });
    })
    .filter(Boolean);
}

function coachTextMatchesDiscoverySummary(coachText, summary) {
  const normalizedCoachText = normalizeDiscoveryText(coachText);
  const normalizedSummary = normalizeDiscoveryText(summary);

  if (!normalizedCoachText || !normalizedSummary) {
    return false;
  }

  if (normalizedCoachText.includes(normalizedSummary)) {
    return true;
  }

  const summaryTokens = extractDiscoveryTokens(summary);
  const coachTokens = new Set(extractDiscoveryTokens(coachText));

  if (!summaryTokens.length || !coachTokens.size) {
    return false;
  }

  const overlapCount = summaryTokens.filter((token) => coachTokens.has(token)).length;
  if (summaryTokens.length <= 2) {
    return overlapCount === summaryTokens.length;
  }

  const requiredOverlap = Math.max(2, Math.ceil(summaryTokens.length * 0.6));
  return overlapCount >= Math.min(summaryTokens.length, requiredOverlap);
}

function inferDiscoveryEventsFromCoachText(coachText) {
  if (!sessionData) {
    return [];
  }

  const surfacedIds = new Set(sessionData.surfaced_discovery_ids || []);
  return buildActiveDiscoveryCatalog().filter((discovery) => {
    if (surfacedIds.has(discovery.discovery_id)) {
      return false;
    }

    return coachTextMatchesDiscoverySummary(coachText, discovery.summary_text);
  });
}

function applyDiscoveryEvents(discoveryEvents, { showBanner = true } = {}) {
  if (!sessionData || !Array.isArray(discoveryEvents) || !discoveryEvents.length) {
    return [];
  }

  const surfacedIds = new Set(sessionData.surfaced_discovery_ids || []);
  const surfacedDiscoveries = Array.isArray(sessionData.surfaced_discoveries)
    ? [...sessionData.surfaced_discoveries]
    : [];
  const newlyAppliedEvents = [];

  for (const rawDiscovery of discoveryEvents) {
    const discovery = normalizeDiscoveryRecord(rawDiscovery);
    if (!discovery || surfacedIds.has(discovery.discovery_id)) {
      continue;
    }

    surfacedIds.add(discovery.discovery_id);
    surfacedDiscoveries.push(discovery);
    newlyAppliedEvents.push(discovery);
  }

  if (!newlyAppliedEvents.length) {
    return [];
  }

  sessionData.surfaced_discovery_ids = Array.from(surfacedIds);
  sessionData.surfaced_discoveries = surfacedDiscoveries;
  writeSessionToBrowser({ refreshUi: false });

  if (showBanner) {
    for (const discovery of newlyAppliedEvents) {
      showDiscoveryBanner(discovery);
    }
  }

  return newlyAppliedEvents;
}

function updateSessionInfo() {
  document.getElementById('sessionId').textContent =
    sessionData?.session_id || 'No session';
  document.getElementById('messageCount').textContent =
    sessionData?.messages?.length || 0;
}

function getLatestClientMessageIndex() {
  if (!sessionData?.messages?.length) {
    return -1;
  }

  for (let index = sessionData.messages.length - 1; index >= 0; index -= 1) {
    if (sessionData.messages[index].role === 'client') {
      return index;
    }
  }

  return -1;
}

function hasClientMessages() {
  return getLatestClientMessageIndex() >= 0;
}

const DOMAIN_MASTERY_LABELS = {
  reflective: 'Concept Mastery',
  communication: 'Reflection Mastery'
};
const DOMAIN_MASTERY_TIER_LABELS = {
  reflective: {
    mastery: 'Concept Mastery',
    honors: 'Concept Honors',
    strong_pass: 'Concept Strong Progress',
    pass: 'Concept Foundation',
    not_yet_passing: 'Concept Still Building'
  },
  communication: {
    mastery: 'Reflection Mastery',
    honors: 'Reflection Honors',
    strong_pass: 'Reflection Strong Progress',
    pass: 'Reflection Foundation',
    not_yet_passing: 'Reflection Still Building'
  }
};

import {
  createClientCorpus,
  evaluateItemConceptMatch,
  getItemDomain,
  normalizeMatcherText
} from './client-matchers.js';
import {
  ITEM_DOMAIN_LABELS,
  buildDomainBreakdownFromSectionScores,
  createEmptyDomainSummary,
  createReflectionGuideScoring
} from './app-reflection-guide-scoring.js';

const reflectionGuideScoring = createReflectionGuideScoring({
  getClientMessages,
  getEvaluationData: () => evaluationData,
  getReflectionGuideStatusConfig
});

function getDisplayDomainSummaries(domainBreakdown = {}) {
  return Object.values(domainBreakdown || {}).filter(
    (domain) => (domain?.max_points || 0) > 0 || (domain?.awarded_points || 0) > 0
  );
}

function getEvaluationItems() {
  return (evaluationData?.sections || []).flatMap((section) =>
    (section.items || []).map((item) => ({
      ...item,
      section_id: section.section_id,
      section_title: section.title
    }))
  );
}

function evaluateClientMessage(text) {
  const normalized = normalizeMatcherText(text);

  if (!normalized || !evaluationData) {
    return {
      color: 'red',
      label: 'Off base',
      matchedKeywords: [],
      matchedItems: [],
      reason: 'No evaluation match found.'
    };
  }

  const learnerCorpus = createClientCorpus(text);
  const matches = getEvaluationItems()
    .map((item) => ({
      item,
      match: evaluateItemConceptMatch(item, learnerCorpus)
    }))
    .filter((entry) => entry.match.matchCount > 0);

  const greenMatches = matches.filter(
    (entry) => entry.match.matchCount >= entry.match.minimumMatches
  );

  if (greenMatches.length) {
    return {
      color: 'green',
      label: 'Strong match',
      matchedKeywords: [
        ...new Set(
          greenMatches.flatMap((entry) =>
            entry.match.matchedConcepts.map((concept) => concept.label)
          )
        )
      ],
      matchedItems: greenMatches.map((entry) => entry.item.title),
      reason: 'This response clearly hit an important evaluation target.'
    };
  }

  if (matches.length) {
    return {
      color: 'yellow',
      label: 'Getting close',
      matchedKeywords: [
        ...new Set(
          matches.flatMap((entry) => entry.match.matchedConcepts.map((concept) => concept.label))
        )
      ],
      matchedItems: matches.map((entry) => entry.item.title),
      reason: 'This response touched the evaluation but did not fully satisfy an item.'
    };
  }

  return {
    color: 'red',
    label: 'Off base',
    matchedKeywords: [],
    matchedItems: [],
    reason: 'This response did not match the evaluation.'
  };
}

function createTrafficLightIndicator(evaluation) {
  const indicator = document.createElement('div');
  indicator.className = `traffic-light ${evaluation.color}`;

  const tooltipBits = [evaluation.label, evaluation.reason];
  if (evaluation.matchedItems.length) {
    tooltipBits.push(`Related evaluation area: ${evaluation.matchedItems.join(', ')}`);
  }

  indicator.title = tooltipBits.join(' — ');
  indicator.setAttribute('aria-label', tooltipBits.join('. '));

  const redBulb = document.createElement('span');
  redBulb.className = 'traffic-light-bulb red';
  indicator.appendChild(redBulb);

  const yellowBulb = document.createElement('span');
  yellowBulb.className = 'traffic-light-bulb yellow';
  indicator.appendChild(yellowBulb);

  const greenBulb = document.createElement('span');
  greenBulb.className = 'traffic-light-bulb green';
  indicator.appendChild(greenBulb);

  return indicator;
}

function buildSessionScoreData() {
  return reflectionGuideScoring.buildSessionScoreData();
}

function createUnavailableDomainMastery(domainKey) {
  return {
    key: domainKey,
    label: DOMAIN_MASTERY_LABELS[domainKey] || 'Domain Mastery',
    percent: null,
    threshold_key: 'not_applicable',
    tier_label: 'Not applicable',
    context: 'No applicable points were available for this domain in this run.',
    unavailable: true
  };
}

function getDomainMasteryTier(domainKey, percent, maxPoints) {
  if (!maxPoints) {
    return createUnavailableDomainMastery(domainKey);
  }

  const overallTier = getMasteryTier(percent);
  const tierLabels = DOMAIN_MASTERY_TIER_LABELS[domainKey] || DOMAIN_MASTERY_TIER_LABELS.reflective;

  return {
    key: domainKey,
    label: DOMAIN_MASTERY_LABELS[domainKey] || 'Domain Mastery',
    percent,
    threshold_key: overallTier.threshold_key,
    tier_label: tierLabels[overallTier.threshold_key] || overallTier.label,
    context: overallTier.context,
    unavailable: false
  };
}

function buildDomainMasteryFromBreakdown(domainBreakdown = null) {
  const safeBreakdown = normalizeDomainBreakdown(domainBreakdown);

  return {
    reflective: getDomainMasteryTier(
      'reflective',
      calculateScorePercent(safeBreakdown.reflective.awarded_points, safeBreakdown.reflective.max_points),
      safeBreakdown.reflective.max_points
    ),
    communication: getDomainMasteryTier(
      'communication',
      calculateScorePercent(
        safeBreakdown.communication.awarded_points,
        safeBreakdown.communication.max_points
      ),
      safeBreakdown.communication.max_points
    )
  };
}

function normalizeDomainBreakdown(domainBreakdown) {
  const normalized = {
    reflective: createEmptyDomainSummary('reflective'),
    communication: createEmptyDomainSummary('communication')
  };

  if (!domainBreakdown || typeof domainBreakdown !== 'object') {
    return normalized;
  }

  for (const domainKey of Object.keys(normalized)) {
    const source = domainBreakdown[domainKey];
    if (!source || typeof source !== 'object') {
      continue;
    }

    normalized[domainKey] = {
      ...normalized[domainKey],
      awarded_points: Number(source.awarded_points) || 0,
      max_points: Number(source.max_points) || 0,
      met_count: Number(source.met_count) || 0,
      close_count: Number(source.close_count) || 0,
      not_yet_count: Number(source.not_yet_count) || 0
    };
  }

  return normalized;
}

function normalizeDomainMastery(domainMastery, domainBreakdown) {
  const derivedDomainMastery = buildDomainMasteryFromBreakdown(domainBreakdown);
  const normalized = {};

  for (const domainKey of Object.keys(derivedDomainMastery)) {
    const source = domainMastery?.[domainKey];

    if (!source || typeof source !== 'object') {
      normalized[domainKey] = derivedDomainMastery[domainKey];
      continue;
    }

    normalized[domainKey] = {
      ...derivedDomainMastery[domainKey],
      threshold_key: String(source.threshold_key || derivedDomainMastery[domainKey].threshold_key),
      tier_label: String(source.tier_label || source.label || derivedDomainMastery[domainKey].tier_label),
      context: String(source.context || derivedDomainMastery[domainKey].context),
      percent:
        typeof source.percent === 'number'
          ? source.percent
          : derivedDomainMastery[domainKey].percent,
      unavailable:
        typeof source.unavailable === 'boolean'
          ? source.unavailable
          : derivedDomainMastery[domainKey].unavailable
    };
  }

  return normalized;
}

function normalizeStoredAttempt(attempt) {
  const domainBreakdown = normalizeDomainBreakdown(attempt?.domain_breakdown);
  // Older saved attempts may predate domain tracking, so we only keep a stored breakdown
  // when it contains real domain data and otherwise fall back to unavailable domain mastery.
  const hasDomainBreakdown = Object.values(domainBreakdown).some(
    (domain) =>
      domain.max_points > 0 ||
      domain.awarded_points > 0 ||
      domain.met_count > 0 ||
      domain.close_count > 0 ||
      domain.not_yet_count > 0
  );

  return {
    ...attempt,
    percent:
      typeof attempt?.percent === 'number'
        ? attempt.percent
        : calculateScorePercent(attempt?.score, attempt?.max_score),
    domain_breakdown: hasDomainBreakdown ? domainBreakdown : null,
    domain_mastery: normalizeDomainMastery(
      attempt?.domain_mastery,
      hasDomainBreakdown ? domainBreakdown : null
    )
  };
}

function normalizeStoredVariantClear(variantClear) {
  if (!variantClear || typeof variantClear !== 'object') {
    return null;
  }

  const scenarioId = String(variantClear.scenario_id || '').trim();
  const variationId = String(variantClear.variation_id || '').trim();
  if (!scenarioId || !variationId) {
    return null;
  }

  const parsedClearedAt = Date.parse(variantClear.cleared_at);

  return {
    scenario_id: scenarioId,
    variation_id: variationId,
    variation_label: String(variantClear.variation_label || '').trim() || null,
    cleared_at: Number.isNaN(parsedClearedAt)
      ? new Date().toISOString()
      : new Date(parsedClearedAt).toISOString()
  };
}

function buildCurrentReflectionGuideScoreData() {
  if (hasFreshReflectionGuideScore()) {
    return {
      totalScore:
        typeof sessionData.guide_live_score === 'number'
          ? sessionData.guide_live_score
          : (sessionData.section_scores || []).reduce(
              (total, section) => total + (section.awarded_points || 0),
              0
            ),
      maxScore:
        typeof sessionData.guide_max_score === 'number'
          ? sessionData.guide_max_score
          : evaluationData?.max_points || sessionData?.max_score || 0,
      sectionScores: sessionData.section_scores || [],
      domainBreakdown:
        sessionData.domain_breakdown ||
        buildDomainBreakdownFromSectionScores(sessionData.section_scores || []),
      metCount: (sessionData.section_scores || []).reduce(
        (total, section) =>
          total + (section.items || []).filter((item) => item.status_label === 'Met').length,
        0
      ),
      closeCount: (sessionData.section_scores || []).reduce(
        (total, section) =>
          total + (section.items || []).filter((item) => item.status_label === 'Partial').length,
        0
      ),
      notYetCount: (sessionData.section_scores || []).reduce(
        (total, section) =>
          total +
          (section.items || []).filter((item) => item.status_label === 'Not yet demonstrated')
            .length,
        0
      )
    };
  }

  return evaluationData
    ? buildSessionScoreData()
    : {
        totalScore: sessionData?.final_score || 0,
        maxScore: sessionData?.max_score || 0,
        sectionScores: sessionData?.section_scores || [],
        domainBreakdown: buildDomainBreakdownFromSectionScores(sessionData?.section_scores || []),
        metCount: 0,
        closeCount: 0,
        notYetCount: 0
      };
}

function getLiveScoreSummary() {
  const scoreData = buildCurrentReflectionGuideScoreData();
  const percentComplete = scoreData.maxScore
    ? Math.round((scoreData.totalScore / scoreData.maxScore) * 100)
    : 0;

  return {
    liveScore: scoreData.totalScore,
    maxScore: scoreData.maxScore,
    domainBreakdown: scoreData.domainBreakdown,
    metCount: scoreData.metCount,
    closeCount: scoreData.closeCount,
    notYetCount: scoreData.notYetCount,
    percentComplete
  };
}

function getReflectionGuideStatusLabel(statusLabel) {
  return getReflectionGuideStatusConfig(statusLabel).clientLabel;
}

function getGuideStatusRank(statusSignature) {
  return getReflectionGuideStatusConfig(statusSignature).rank;
}

function normalizeMilestoneLabel(label) {
  return String(label || '')
    .replace(/^clarify\s+/i, '')
    .replace(/^explore\s+/i, '')
    .replace(/^screen\s+for\s+/i, '')
    .replace(/^share\s+your\s+/i, '')
    .replace(/^consider\s+/i, '')
    .replace(/^discuss\s+/i, '')
    .replace(/^use\s+/i, '')
    .replace(/^wrap\s+up\s+with\s+/i, '')
    .replace(/^keep\s+/i, '')
    .trim();
}

function capitalizeFirstLetter(value) {
  const text = String(value || '').trim();

  if (!text) {
    return '';
  }

  return text.charAt(0).toUpperCase() + text.slice(1);
}

function buildMilestoneRewardMessage(item) {
  if (item?.item_id === 'identifies_barrier') {
    return item.status_signature === 'Met'
      ? 'You named the hard boundary.'
      : 'The boundary is starting to come into focus.';
  }

  if (item?.item_id === 'current_insight') {
    return item.status_signature === 'Met'
      ? 'That insight has shape now.'
      : 'The insight is starting to take shape.';
  }

  if (item?.item_id === 'client_communication') {
    return item.status_signature === 'Met'
      ? 'You used grounded self-support.'
      : 'Your self-support is building.';
  }

  if (item?.item_id === 'organization') {
    return item.status_signature === 'Met'
      ? 'You gave the reflection a clean shape.'
      : 'The reflection is getting easier to follow.';
  }

  if (item?.item_id === 'initial_plan') {
    return item.status_signature === 'Met'
      ? 'You turned reflection into a next step.'
      : 'The next step is starting to emerge.';
  }

  if (item?.item_id === 'coaching_concept_explored') {
    return item.status_signature === 'Met'
      ? 'You made the concept your own.'
      : 'The concept is becoming clearer.';
  }

  if (item?.item_id === 'personalizes_concept') {
    return item.status_signature === 'Met'
      ? 'You made it concrete.'
      : 'The real-life pattern is coming together.';
  }

  if (item?.item_id === 'differential_awareness') {
    return item.status_signature === 'Met'
      ? 'You opened up another perspective.'
      : 'Your perspective is widening.';
  }

  if (item?.status_signature === 'Met') {
    return 'You covered an important part of the reflection.';
  }

  return 'An important part of the reflection is taking shape.';
}

function buildMilestoneReward(item) {
  return {
    itemId: item.item_id,
    statusSignature: item.status_signature,
    kicker: 'Reflection momentum',
    message: buildMilestoneRewardMessage(item)
  };
}

function clearMilestoneRewardTimer() {
  if (milestoneDismissTimeout) {
    window.clearTimeout(milestoneDismissTimeout);
    milestoneDismissTimeout = null;
  }
}

function renderMilestoneReward() {
  const region = getMilestoneBannerRegion();

  if (!region) {
    return;
  }

  if (!activeMilestoneReward) {
    region.innerHTML = '';
    return;
  }

  region.innerHTML = `
    <section class="milestone-banner ${escapeHtml(activeMilestoneReward.bannerClass || '')}" aria-label="${escapeHtml(
      activeMilestoneReward.kicker || 'Progress update'
    )}">
      <div class="milestone-banner-kicker">${escapeHtml(
        activeMilestoneReward.kicker || 'Progress update'
      )}</div>
      <div class="milestone-banner-message">${escapeHtml(activeMilestoneReward.message)}</div>
    </section>
  `;
}

function showNextMilestoneReward() {
  if (activeMilestoneReward || !milestoneRewardQueue.length) {
    return;
  }

  activeMilestoneReward = milestoneRewardQueue.shift();
  renderMilestoneReward();
  clearMilestoneRewardTimer();

  milestoneDismissTimeout = window.setTimeout(() => {
    activeMilestoneReward = null;
    renderMilestoneReward();
    milestoneDismissTimeout = null;
    showNextMilestoneReward();
  }, 2600);
}

function enqueueMilestoneReward(reward) {
  if (!reward) {
    return;
  }

  milestoneRewardQueue.push(reward);
  showNextMilestoneReward();
}

function showMilestoneReward(reward) {
  enqueueMilestoneReward({
    kicker: reward.kicker || 'Progress update',
    message: reward.message,
    bannerClass: reward.bannerClass || ''
  });
}

function showDiscoveryBanner(discovery) {
  if (!discovery?.banner_message) {
    return;
  }

  enqueueMilestoneReward({
    kicker: 'Discovery',
    message: discovery.banner_message,
    bannerClass: 'milestone-banner-discovery'
  });
}

function resetMilestoneRewardState() {
  activeMilestoneReward = null;
  celebratedGuideItems = {};
  milestoneRewardQueue = [];
  clearMilestoneRewardTimer();
  renderMilestoneReward();
}

function maybeCelebrateGuideItemProgress(item, previousStatusSignature) {
  const previousRank = getGuideStatusRank(previousStatusSignature);
  const nextRank = getGuideStatusRank(item.status_signature);

  if (!previousStatusSignature || nextRank <= previousRank) {
    return false;
  }

  const celebratedRank = celebratedGuideItems[item.item_id] || 0;
  if (nextRank <= celebratedRank) {
    return false;
  }

  celebratedGuideItems[item.item_id] = nextRank;
  showMilestoneReward(buildMilestoneReward(item));
  return true;
}

function toReflectionGuideLabel(item) {
  if (LEARNER_GUIDE_LABELS[item.item_id]) {
    return LEARNER_GUIDE_LABELS[item.item_id];
  }

  const synthesizedLabel = synthesizeReflectionGuideLabel(item);
  return synthesizedLabel || 'Explore this topic further';
}

function trimGuideEvidenceText(text, maxLength = 120) {
  const normalized = (text || '').replace(/\s+/g, ' ').trim();

  if (!normalized || normalized.length <= maxLength) {
    return normalized;
  }

  const truncated = normalized.slice(0, maxLength);
  const lastSpace = truncated.lastIndexOf(' ');

  if (lastSpace > 0) {
    return truncated.slice(0, lastSpace).trim() + '...';
  }

  return truncated.trim() + '...';
}

function getPositiveEvidenceText(item) {
  const statusLabel = item?.status_label || getStatusLabel(item?.awarded_points || 0, item?.max_points || 0);

  if (!item || (statusLabel !== 'Met' && statusLabel !== 'Partial')) {
    return '';
  }

  const firstQuote = item.evidence_quotes?.[0]?.text || '';
  return trimGuideEvidenceText(firstQuote);
}

function buildGuidePositiveFeedbackText(item) {
  const evidenceText = getPositiveEvidenceText(item);
  if (!evidenceText) {
    return '';
  }

  const itemSignature = normalizeMatcherText(`${item?.item_id || ''} ${item?.title || ''}`);

  if (/stress|thought|situation|worry/.test(itemSignature)) {
    return `You named a real thought or situation: "${evidenceText}"`;
  }

  if (/evidence|balanced|reframe|support/.test(itemSignature)) {
    return `You brought in evidence that can balance the thought: "${evidenceText}"`;
  }

  if (/pattern|body|signal|feeling|feel|emotion/.test(itemSignature)) {
    return `You noticed a signal or shift in the thought: "${evidenceText}"`;
  }

  if (/names?_?value|personal value|chosen value/.test(itemSignature)) {
    return `You named a personal value: "${evidenceText}"`;
  }

  if (/value_vs_goal|distinguish|separate|goal|outcome|quality|how i want/.test(itemSignature)) {
    return `You started separating the value from the goal: "${evidenceText}"`;
  }

  if (/decision|choice|commitment|tradeoff|pressure|applies?/.test(itemSignature)) {
    return `You connected the value to the choice in front of you: "${evidenceText}"`;
  }

  if (/values?[-_ ]?aligned|tiny action/.test(itemSignature)) {
    return `You started turning the value into a concrete next step: "${evidenceText}"`;
  }

  if (/next|action|step|practice|try|write|ask/.test(itemSignature)) {
    return `You started turning the reflection into a next step: "${evidenceText}"`;
  }

  return `You already touched this: "${evidenceText}"`;
}

function buildReflectionGuideData() {
  const scoreData = buildCurrentReflectionGuideScoreData();
  const scoreSections = scoreData.sectionScores;

  return {
    scoredSections: scoreSections,
    domainBreakdown: scoreData.domainBreakdown,
    sections: scoreSections.map((section) => ({
      title: section.title,
      items: (section.items || []).map((item) => ({
        item_id: item.item_id,
        title: item.title,
        section_id: item.section_id || section.section_id,
        section_title: section.title,
        domain: getItemDomain(item, section),
        reflection_label: toReflectionGuideLabel(item),
        reflection_status_label: getReflectionGuideStatusLabel(
          item.status_label || getStatusLabel(item.awarded_points || 0, item.max_points || 0)
        ),
        status_class:
          item.status_class || getStatusClass(item.awarded_points || 0, item.max_points || 0),
        status_signature:
          item.status_label || getStatusLabel(item.awarded_points || 0, item.max_points || 0),
        evidence_text: getPositiveEvidenceText(item),
        feedback_text: buildGuidePositiveFeedbackText(item)
      }))
    }))
  };
}

function cleanupReflectionGuideTopic(topic) {
  let normalized = String(topic || '').trim();

  if (!normalized) {
    return '';
  }

  normalized = normalized
    .replace(/\bclearly and uses\b/gi, 'uses')
    .replace(/\bclearly and in\b/gi, 'in')
    .replace(/\bclearly and\b/gi, '')
    .replace(/\bclearly\b/gi, '')
    .replace(/\bempathetically\b/gi, '')
    .replace(/\bappropriately\b/gi, '')
    .replace(/\brelevant to whether\b/gi, 'related to whether')
    .replace(/\brelevant\b/gi, '')
    .replace(/\bthe standard\b/gi, '')
    .replace(/\bif provided\b/gi, '')
    .replace(/\bwhen available\b/gi, '')
    .replace(/\s+rather than\s+.*$/i, '')
    .replace(/\s+to this coach$/i, '')
    .replace(/^(uses?|using)\s+/i, '')
    .replace(/^in\s+/i, '')
    .replace(/^on\s+/i, '')
    .replace(/\s+,/g, ',')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.;:])/g, '$1')
    .trim()
    .replace(/[.,;:]+$/g, '')
    .trim();

  return normalized;
}

function shouldUseScreenForTopic(topic) {
  return /(^| )(safety|concerns?|risks?|boundaries|barriers?|support needs?|warning signs?)( |$)/i.test(
    topic
  );
}

function shouldUseReviewForTopic(topic) {
  return /(practice|plan|strategy|fit|role|goals?|patterns?|contributors?)/i.test(
    topic
  );
}

function formatScreeningTopic(topic) {
  const normalized = cleanupReflectionGuideTopic(topic).replace(/^for\s+/i, '');
  return normalized;
}

function createLabelWithPrefix(prefix, topic) {
  const normalizedTopic = cleanupReflectionGuideTopic(topic);

  if (!normalizedTopic) {
    return '';
  }

  return `${prefix} ${normalizedTopic}`.replace(/\s{2,}/g, ' ').trim();
}

function synthesizeReflectionGuideLabel(item) {
  const title = String(item?.title || '').trim();

  if (!title) {
    return '';
  }

  const verbPatterns = [
    {
      pattern: /^Clarifies?\s+/i,
      buildLabel: (topic) => createLabelWithPrefix('Clarify', topic)
    },
    {
      pattern: /^Elicits?\s+/i,
      buildLabel: (topic) => createLabelWithPrefix('Ask about', topic)
    },
    {
      pattern: /^Explores?\s+/i,
      buildLabel: (topic) => createLabelWithPrefix('Explore', topic)
    },
    {
      pattern: /^Identifies?\s+/i,
      buildLabel: (topic) => {
        if (shouldUseScreenForTopic(topic)) {
          return createLabelWithPrefix('Screen for', formatScreeningTopic(topic));
        }

        if (shouldUseReviewForTopic(topic)) {
          return createLabelWithPrefix('Review', topic);
        }

        return createLabelWithPrefix('Look for', topic);
      }
    },
    {
      pattern: /^Assesses?\s+(?:for\s+)?/i,
      buildLabel: (topic) => {
        if (shouldUseScreenForTopic(topic)) {
          return createLabelWithPrefix('Screen for', formatScreeningTopic(topic));
        }

        if (shouldUseReviewForTopic(topic)) {
          return createLabelWithPrefix('Review', topic);
        }

        return createLabelWithPrefix('Look for', topic);
      }
    },
    {
      pattern: /^Screens?\s+(?:for\s+)?/i,
      buildLabel: (topic) => createLabelWithPrefix('Screen for', formatScreeningTopic(topic))
    },
    {
      pattern: /^Reaches?\s+/i,
      buildLabel: (topic) => createLabelWithPrefix('Share', topic)
    },
    {
      pattern: /^Demonstrates awareness of\s+/i,
      buildLabel: (topic) => createLabelWithPrefix('Consider', topic)
    },
    {
      pattern: /^Discusses?\s+/i,
      buildLabel: (topic) => createLabelWithPrefix('Discuss', topic)
    },
    {
      pattern: /^Explains?\s+/i,
      buildLabel: (topic) => createLabelWithPrefix('Discuss', topic)
    },
    {
      pattern: /^Communicates?\s+/i,
      buildLabel: (topic) => createLabelWithPrefix('Use', topic)
    },
    {
      pattern: /^Maintains?\s+/i,
      buildLabel: (topic) => createLabelWithPrefix('Keep', topic)
    },
    {
      pattern: /^Recognizes?\s+/i,
      buildLabel: (topic) => createLabelWithPrefix('Consider', topic)
    },
    {
      pattern: /^Acknowledges?\s+/i,
      buildLabel: (topic) => createLabelWithPrefix('Consider', topic)
    },
    {
      pattern: /^Considers?\s+/i,
      buildLabel: (topic) => createLabelWithPrefix('Consider', topic)
    },
    {
      pattern: /^Builds?\s+/i,
      buildLabel: (topic) => createLabelWithPrefix('Build', topic)
    },
    {
      pattern: /^Reassesses?\s+/i,
      buildLabel: (topic) => createLabelWithPrefix('Reassess', topic)
    },
    {
      pattern: /^Counsels?\s+/i,
      buildLabel: (topic) => createLabelWithPrefix('Review', topic)
    },
    {
      pattern: /^Places?\s+/i,
      buildLabel: (topic) => {
        const normalizedTopic = cleanupReflectionGuideTopic(topic);
        const withinMatch = normalizedTopic.match(/^(.+?)\s+within\s+(.+)$/i);

        if (withinMatch) {
          return `Discuss where ${withinMatch[1].trim()} fits within ${withinMatch[2].trim()}`;
        }

        return createLabelWithPrefix('Discuss where', `${normalizedTopic} fits`);
      }
    },
    {
      pattern: /^Uses?\s+/i,
      buildLabel: (topic) => createLabelWithPrefix('Use', topic)
    },
    {
      pattern: /^Responds?\s+empathetically\s+to\s+/i,
      buildLabel: (topic) => createLabelWithPrefix('Respond with empathy to', topic)
    },
    {
      pattern: /^Responds?\s+/i,
      buildLabel: (topic) => createLabelWithPrefix('Respond to', topic)
    },
    {
      pattern: /^Aligns?\s+/i,
      buildLabel: (topic) => createLabelWithPrefix('Align', topic)
    },
    {
      pattern: /^Links?\s+/i,
      buildLabel: (topic) => createLabelWithPrefix('Link', topic)
    },
    {
      pattern: /^Integrates?\s+/i,
      buildLabel: (topic) => createLabelWithPrefix('Use', topic)
    },
    {
      pattern: /^Names?\s+/i,
      buildLabel: (topic) => createLabelWithPrefix('Name', topic)
    }
  ];

  for (const { pattern, buildLabel } of verbPatterns) {
    if (!pattern.test(title)) {
      continue;
    }

    const topic = cleanupReflectionGuideTopic(title.replace(pattern, ''));
    const label = buildLabel(topic);

    if (label) {
      return label;
    }
  }

  return cleanupReflectionGuideTopic(title);
}

function buildGuideFollowUpAction(label) {
  const normalizedLabel = String(label || '').trim().replace(/[.?!]+$/g, '').trim();

  if (!normalizedLabel) {
    return '';
  }

  return normalizedLabel.charAt(0).toLowerCase() + normalizedLabel.slice(1);
}

function getFallbackFocusGuidance(item) {
  const clientLabel = item?.reflection_label || synthesizeReflectionGuideLabel(item);
  const followUpAction = buildGuideFollowUpAction(clientLabel);

  if (followUpAction) {
    return {
      title: clientLabel,
      liveNudge: `You may still want to ${followUpAction}.`,
      summaryFocus: `In the next reflection, ${followUpAction} a bit more explicitly.`
    };
  }

  return {
    title: 'Reflective focus',
    liveNudge: 'There may still be room to explore this area further.',
    summaryFocus:
      'This area could use a little more attention in the next reflection.'
  };
}

function getFocusGuidanceForItem(item) {
  return ITEM_FOCUS_GUIDANCE[item?.item_id] || getFallbackFocusGuidance(item);
}

function getLiveNudgeLimit() {
  const clientTurns = getClientMessages().length;

  if (clientTurns < 3) {
    return 0;
  }

  if (clientTurns < 5) {
    return 1;
  }

  if (clientTurns < 8) {
    return 2;
  }

  return 3;
}

function buildLiveNudges(sectionScores = []) {
  const nudgeLimit = getLiveNudgeLimit();
  if (!nudgeLimit) {
    return [];
  }

  const seenTexts = new Set();

  return buildNearMissPriorities(sectionScores)
    .map((item) => ({
      itemId: item.item_id,
      text: getFocusGuidanceForItem(item).liveNudge
    }))
    .filter((nudge) => {
      if (!nudge.text || seenTexts.has(nudge.text)) {
        return false;
      }

      seenTexts.add(nudge.text);
      return true;
    })
    .slice(0, nudgeLimit);
}

function renderLiveNudgePanel(sectionScores = []) {
  const panel = getLiveNudgePanel();
  if (!panel) {
    return;
  }

  const nudges = buildLiveNudges(sectionScores);
  if (!nudges.length) {
    panel.innerHTML = '';
    panel.classList.add('is-hidden');
    return;
  }

  panel.classList.remove('is-hidden');
  panel.innerHTML = `
    <div class="live-nudge-kicker">Next best focus</div>
    <div class="live-nudge-copy">Small prompts to help you stay curious without giving the answer away.</div>
    <div class="live-nudge-list">
      ${nudges
        .map(
          (nudge) => `
            <div class="live-nudge-item">${escapeHtml(nudge.text)}</div>
          `
        )
        .join('')}
    </div>
  `;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeCoachAvatar(avatar) {
  if (!avatar || typeof avatar !== 'object') {
    return null;
  }

  const mimeType = String(avatar.mime_type || '').trim();
  const dataUrl = String(avatar.data_url || '').trim();
  if (
    !['image/png', 'image/jpeg', 'image/webp'].includes(mimeType) ||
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

function dedupeStrings(values) {
  return [...new Set(values.filter(Boolean))];
}

function buildPrebriefObjectiveCopy() {
  const objectives = Array.isArray(scenarioData?.client_reflection_goals)
    ? scenarioData.client_reflection_goals
    : [];
  const goals = [];
  const successLooksLike = [];
  const bonusChallenges = [];

  for (const objective of objectives) {
    const normalized = String(objective).toLowerCase();

    if (/focused|clarify|specific|example|real moment|daily life|reflection/.test(normalized)) {
      goals.push(
        'Bring one specific real-life moment into focus so the coach can help you reflect on it clearly.'
      );
      successLooksLike.push(
        'Your reflection stays organized and helps the coach understand your real example.'
      );
      bonusChallenges.push(
        'Name one detail that changes how you understand the moment, then stay with it for one more question.'
      );
    }

    if (/pattern|identify|notice|body|thought|feeling|emotion|signal|story|assumption/.test(normalized)) {
      goals.push(
        'Name the situation, thought or story, and any feeling or body signal without rushing to fix it.'
      );
      successLooksLike.push(
        'You can separate what happened from the meaning your mind is making of it.'
      );
      bonusChallenges.push(
        'Summarize the pattern you are noticing in plain language before you move to next steps.'
      );
    }

    if (/evidence|balanced|reframe|perspective|complicates|contradicts|also true|tradeoff/.test(normalized)) {
      goals.push(
        'Check what supports the thought and what else may also be true.'
      );
      successLooksLike.push(
        'Your reflection becomes more balanced without pretending the hard part is not real.'
      );
      bonusChallenges.push(
        'Put the original concern and the more balanced view into one honest sentence.'
      );
    }

    if (/safety|boundary|urgent|warning|support/.test(normalized)) {
      goals.push(
        'Notice whether the reflection is still appropriate for coaching or needs outside support.'
      );
      successLooksLike.push(
        'You stay grounded while naming any practical boundary, support need, or safety concern.'
      );
      bonusChallenges.push(
        'Use one concise sentence to explain what you are noticing while staying grounded.'
      );
    }

    if (/plan|next step|practice|try|habit|follow-up|commit|experiment|action|cue/.test(normalized)) {
      goals.push(
        'End with one tiny next action or experiment you can understand and remember.'
      );
      successLooksLike.push(
        'Your wrap-up turns the insight into a small, voluntary practice.'
      );
      bonusChallenges.push(
        'Close by giving a brief summary and naming one next reflection, cue, or experiment.'
      );
    }

    if (/communicat|plain language|coach-friendly|client-friendly|empath/.test(normalized)) {
      goals.push(
        'Keep your language calm, clear, and supportive so the reflection stays grounded.'
      );
      successLooksLike.push(
        'The reflection feels grounded, and your explanation stays free of unnecessary jargon.'
      );
      bonusChallenges.push(
        'Offer one empathetic reflection before you pivot into explanation or planning.'
      );
    }
  }

  return {
    goals: dedupeStrings(goals).slice(0, 3),
    successLooksLike: dedupeStrings(successLooksLike).slice(0, 3),
    bonusChallenges: dedupeStrings(bonusChallenges).slice(0, 2)
  };
}

function buildPrebriefContent() {
  const fallback = {
    goals: [
      'Choose one real moment and use the coach’s questions to understand the situation, thought, feeling, and next step more clearly.'
    ],
    successLooksLike: [
      'The conversation is specific, self-supportive, balanced, and grounded, ending with one realistic next step.'
    ],
    bonusChallenges: [
      'Summarize what you are noticing in plain language and name one tiny experiment to try.'
    ]
  };
  const derivedCopy = buildPrebriefObjectiveCopy();

  return {
    goals: derivedCopy.goals.length ? derivedCopy.goals : fallback.goals,
    successLooksLike: derivedCopy.successLooksLike.length
      ? derivedCopy.successLooksLike
      : fallback.successLooksLike,
    bonusChallenges: derivedCopy.bonusChallenges.length
      ? derivedCopy.bonusChallenges
      : fallback.bonusChallenges
  };
}

function renderPrebriefSkillsLoop() {
  const loopItems = [
    'Situation',
    'Thought or story',
    'Feeling or body signal',
    'Evidence check',
    'Balanced view',
    'Tiny next action'
  ];

  return `
    <div class="prebrief-section">
      <div class="prebrief-section-title">Reflection path</div>
      <ul class="prebrief-list">
        ${loopItems.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}
      </ul>
    </div>
  `;
}

function renderPrebriefIntentPromise(intent) {
  if (!intent) {
    return '';
  }

  return `
    <div class="prebrief-section prebrief-intent-section">
      <div class="prebrief-section-title">What you’ll leave with</div>
      <div class="prebrief-note-card prebrief-intent-card">
        <strong>${escapeHtml(intent.label)}:</strong> ${escapeHtml(intent.promise)}
      </div>
    </div>
  `;
}

function renderPrebriefProgressModule() {
  const scenarioSummary = getProgressSummaryForCurrentScenario();
  const allScenarioSummary = progressService.getAllScenarioProgressSummary(4);
  const latestAttempt = scenarioSummary.latestAttempt;
  const variantSummary = getVariantProgressSummaryForCurrentScenario();

  return progressRenderer.renderPrebriefProgressModule({
    allScenarioSummary,
    practiceCheckinHtml: renderPrebriefPracticeCheckin(latestAttempt),
    scenarioSummary,
    variantSummary
  });
}

const PRACTICE_CHECKIN_STORE_KEY = 'attunementInsightPracticeCheckins:v1';

function getPracticeCheckins() {
  try {
    return JSON.parse(localStorage.getItem(PRACTICE_CHECKIN_STORE_KEY) || '{}');
  } catch {
    return {};
  }
}

function savePracticeCheckin(attemptId, response) {
  const checkins = getPracticeCheckins();
  checkins[attemptId] = response;
  localStorage.setItem(PRACTICE_CHECKIN_STORE_KEY, JSON.stringify(checkins));
}

function renderPrebriefPracticeCheckin(latestAttempt) {
  if (!latestAttempt?.attempt_id || !latestAttempt?.takeaway?.tiny_action) {
    return '';
  }

  const checkins = getPracticeCheckins();
  const existingResponse = checkins[latestAttempt.attempt_id];

  if (existingResponse) {
    const responseLabels = { yes: 'Yes, you tried it', partial: 'Partially', no: 'Not yet' };
    const label = responseLabels[existingResponse] || existingResponse;
    return `
      <div class="prebrief-section prebrief-practice-checkin prebrief-practice-checkin-done">
        <div class="prebrief-section-title">Last session's practice</div>
        <div class="prebrief-checkin-action">"${escapeHtml(latestAttempt.takeaway.tiny_action)}"</div>
        <div class="prebrief-checkin-response">${escapeHtml(label)}</div>
      </div>
    `;
  }

  return `
    <div class="prebrief-section prebrief-practice-checkin" id="practiceCheckinCard" data-attempt-id="${escapeHtml(latestAttempt.attempt_id)}">
      <div class="prebrief-section-title">Before you begin — how did the last practice go?</div>
      <div class="prebrief-checkin-action">"${escapeHtml(latestAttempt.takeaway.tiny_action)}"</div>
      <div class="prebrief-checkin-buttons">
        <button class="prebrief-checkin-button" type="button" data-action="practice-checkin" data-checkin-response="yes">Yes, I tried it</button>
        <button class="prebrief-checkin-button" type="button" data-action="practice-checkin" data-checkin-response="partial">Partially</button>
        <button class="prebrief-checkin-button" type="button" data-action="practice-checkin" data-checkin-response="no">Not yet</button>
      </div>
    </div>
  `;
}

function handlePracticeCheckin(response, attemptId) {
  savePracticeCheckin(attemptId, response);
  renderPrebrief();
}

function renderPrebrief() {
  const prebriefCard = getPrebriefCard();

  if (!prebriefCard) {
    return;
  }

  if (!scenarioData) {
    prebriefCard.innerHTML = 'Mission details will appear here.';
    return;
  }

  const copy = buildPrebriefContent();
  const sessionContext = getResolvedSessionScenarioContext();
  const detailItems = [
    { label: 'Theme', value: scenarioData.specialty || 'Core wellbeing' },
    { label: 'Setting', value: scenarioData.setting || 'Reflective session' },
    { label: 'Difficulty', value: scenarioData.difficulty || 'Not specified' },
    {
      label: 'Reflection focus',
      value: sessionContext.coaching_concept || scenarioData.coaching_concept || 'Not specified'
    },
    { label: 'Time limit', value: '5 minutes' }
  ];
  const triageNote = sessionContext.prebrief_note || '';
  const openingStatement = sessionContext.opening_statement || scenarioData.opening_statement || '';
  const coachAvatar = normalizeCoachAvatar(
    sessionContext.coach_avatar || scenarioData?.coach_profile?.avatar
  );
  const progressModuleHtml = renderPrebriefProgressModule();
  const intent = getIntentForCurrentScenario();

  prebriefCard.innerHTML = `
    <div class="prebrief-card-header">
      <div class="prebrief-card-heading">
        ${
          coachAvatar
            ? `<img class="prebrief-avatar-image" src="${escapeHtml(coachAvatar.data_url)}" alt="${escapeHtml(
                coachAvatar.alt_text || `Avatar for ${sessionContext.coach_name || 'coach'}`
              )}" />`
            : ''
        }
        <div>
          <div class="label">Mission</div>
          <h3 class="prebrief-card-title">${escapeHtml(
            sessionContext.title || scenarioData.title || 'Untitled scenario'
          )}</h3>
        </div>
      </div>
      <div class="prebrief-time-badge">5-minute scenario</div>
    </div>

    <div class="prebrief-meta-grid">
      ${detailItems
        .map(
          (item) => `
            <div class="prebrief-meta-item">
              <div class="prebrief-meta-label">${escapeHtml(item.label)}</div>
              <div class="prebrief-meta-value">${escapeHtml(item.value)}</div>
            </div>
          `
        )
        .join('')}
    </div>

    ${
      triageNote
        ? `
          <div class="prebrief-section">
            <div class="prebrief-section-title">Intake note</div>
            <div class="prebrief-note-card">${escapeHtml(formatPrebriefIntakeNote(triageNote))}</div>
          </div>
        `
        : ''
    }

    ${
      openingStatement
        ? `
          <div class="prebrief-section">
            <div class="prebrief-section-title">Likely opening line</div>
            <div class="prebrief-note-card prebrief-note-card-subtle">${escapeHtml(openingStatement)}</div>
          </div>
        `
        : ''
    }

    ${renderPrebriefIntentPromise(intent)}
    ${renderPrebriefSkillsLoop()}

    <div class="prebrief-section">
      <div class="prebrief-section-title">Your goal</div>
      <ul class="prebrief-list">
        ${copy.goals.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}
      </ul>
    </div>

    <div class="prebrief-section">
      <div class="prebrief-section-title">What success looks like</div>
      <ul class="prebrief-list">
        ${copy.successLooksLike.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}
      </ul>
    </div>

    <div class="prebrief-section">
      <div class="prebrief-section-title">Bonus challenge</div>
      <ul class="prebrief-list">
        ${copy.bonusChallenges.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}
      </ul>
    </div>

    <div class="prebrief-section">
      <div class="prebrief-section-title">Coach contract</div>
      <ul class="prebrief-list">
        <li>The coach can help you reflect, practice wellbeing and relationship skills, and choose a small next action.</li>
        <li>The coach will stay educational and reflective. It will not provide therapy, clinical labels, prescriptive advice, crisis counseling, or certainty beyond this scenario.</li>
        <li>If you describe imminent danger or crisis, pause the session and contact local emergency or crisis support.</li>
      </ul>
    </div>

    ${progressModuleHtml}

    <div class="prebrief-support-line">
      You do not need a perfect first try. Focus on a clear, thoughtful approach and build from there.
    </div>

    <div class="prebrief-mood-checkin" id="prebriefMoodCheckin">
      <div class="prebrief-mood-label">How are you feeling right now?</div>
      <div class="prebrief-mood-options" role="group" aria-label="Energy level">
        ${[
          { value: 1, label: 'Depleted' },
          { value: 2, label: 'Low' },
          { value: 3, label: 'Steady' },
          { value: 4, label: 'Energized' },
          { value: 5, label: 'Flowing' }
        ].map(({ value, label }) => `
          <button
            class="prebrief-mood-option${sessionData?.mood_checkin === value ? ' is-selected' : ''}"
            type="button"
            data-action="mood-select"
            data-mood-value="${value}"
            aria-pressed="${sessionData?.mood_checkin === value ? 'true' : 'false'}"
          >
            <span class="prebrief-mood-value">${value}</span>
            <span class="prebrief-mood-option-label">${escapeHtml(label)}</span>
          </button>
        `).join('')}
      </div>
    </div>

    <div class="prebrief-actions">
      <button class="primary-button" id="startScenarioButton" type="button">Start Scenario</button>
    </div>
  `;
}

function getResolvedReflectionMomentum() {
  return normalizeReflectionMomentum(sessionData?.reflection_momentum);
}

function getResolvedReflectionSummary() {
  return (
    normalizeReflectionSummary(sessionData?.reflection_summary) || {
      ...DEFAULT_PATIENT_REFLECTION
    }
  );
}

function renderReflectionMomentum() {
  const reflectionMomentumPanel = getReflectionMomentumPanel();
  if (!reflectionMomentumPanel) {
    return;
  }

  const climate = getResolvedReflectionMomentum();
  reflectionMomentumPanel.setAttribute('data-climate-tone', climate.tone || 'neutral');
  reflectionMomentumPanel.innerHTML = `
    <div class="coach-climate-kicker">Reflection momentum</div>
    <div class="coach-climate-title">${escapeHtml(climate.label)}</div>
    <div class="coach-climate-note">${escapeHtml(climate.note)}</div>
  `;
}

function renderReflectionSummary() {
  const reflectionSummaryCard = getReflectionSummaryCard();
  if (!reflectionSummaryCard) {
    return;
  }

  if (sessionData?.final_score === null || sessionData?.final_score === undefined) {
    reflectionSummaryCard.innerHTML = '';
    reflectionSummaryCard.classList.add('is-hidden');
    return;
  }

  const reflection = getResolvedReflectionSummary();
  reflectionSummaryCard.classList.remove('is-hidden');
  reflectionSummaryCard.innerHTML = `
    <section class="coach-reflection-card" aria-label="Communication reflection">
      <div class="coach-reflection-kicker">Communication reflection</div>
      <div class="coach-reflection-title">${escapeHtml(reflection.title)}</div>
      <div class="coach-reflection-copy">${escapeHtml(reflection.summary)}</div>
    </section>
  `;
}

function applyCoachExperienceFromResponse(responseData) {
  if (responseData?.reflection_momentum) {
    const reflectionMomentum = normalizeReflectionMomentum(responseData.reflection_momentum);
    sessionData.reflection_momentum = reflectionMomentum;

    if (reflectionMomentum.changed) {
      sessionData.reflection_momentum_history = Array.isArray(sessionData.reflection_momentum_history)
        ? sessionData.reflection_momentum_history
        : [];
      sessionData.reflection_momentum_history.push({ ...reflectionMomentum });
    }
  }

  const coachingReflection = normalizeReflectionSummary(responseData?.reflection_summary);
  if (coachingReflection) {
    sessionData.reflection_summary = coachingReflection;
  }
}

function renderReflectionGuide() {
  reflectionGuideRenderer.renderGuide();
}

function animateProgressBar(tally, summary) {
  const progressBar = tally.querySelector('.live-progress-bar');
  const progressFill = tally.querySelector('.live-progress-fill');
  if (!progressBar || !progressFill) {
    return;
  }

  progressBar.setAttribute('aria-valuemin', '0');
  progressBar.setAttribute('aria-valuemax', String(summary.maxScore));
  progressBar.setAttribute('aria-valuenow', String(summary.liveScore));
  progressBar.setAttribute(
    'aria-label',
    `Reflection arc ${summary.liveScore} out of ${summary.maxScore}, ${summary.percentComplete} percent complete`
  );
  progressFill.style.width = `${summary.percentComplete}%`;

  tally.classList.remove('live-tally-updated', 'transcript-live-tally-updated');
  void tally.offsetWidth;
  tally.classList.add('live-tally-updated', 'transcript-live-tally-updated');

  if (liveTallyAnimationTimeout) {
    window.clearTimeout(liveTallyAnimationTimeout);
  }

  liveTallyAnimationTimeout = window.setTimeout(() => {
    tally.classList.remove('live-tally-updated', 'transcript-live-tally-updated');
  }, 420);
}

function createLiveTallyCard(summary) {
  const tally = document.createElement('section');
  tally.className = 'live-tally transcript-live-tally';
  tally.setAttribute('aria-live', 'polite');
  tally.setAttribute('aria-label', 'Reflection arc progress');

  tally.innerHTML = `
    <div class="live-tally-header">
      <div class="live-tally-title">Reflection Arc</div>
      <div class="live-tally-score" aria-label="Live score ${summary.liveScore} out of ${summary.maxScore}">
        ${summary.liveScore} / ${summary.maxScore}
      </div>
    </div>
    <div class="live-tally-stats">
      <div class="live-tally-stat is-met">
        <div class="live-tally-stat-label">Covered</div>
        <div class="live-tally-stat-value">${summary.metCount}</div>
      </div>
      <div class="live-tally-stat is-close">
        <div class="live-tally-stat-label">Taking shape</div>
        <div class="live-tally-stat-value">${summary.closeCount}</div>
      </div>
      <div class="live-tally-stat is-not-yet">
        <div class="live-tally-stat-label">Still open</div>
        <div class="live-tally-stat-value">${summary.notYetCount}</div>
      </div>
    </div>
    <div class="live-progress">
      <div class="live-progress-bar" role="progressbar">
        <div class="live-progress-fill">
          <span class="live-progress-wave live-progress-wave-back" aria-hidden="true"></span>
          <span class="live-progress-wave live-progress-wave-mid" aria-hidden="true"></span>
          <span class="live-progress-wave live-progress-wave-front" aria-hidden="true"></span>
          <span class="live-progress-front-zone" aria-hidden="true"></span>
          <span class="live-progress-pressure-head" aria-hidden="true"></span>
          <span class="live-progress-crest" aria-hidden="true"></span>
        </div>
      </div>
      <div class="live-progress-text">${summary.percentComplete}% of the reflection arc is covered</div>
    </div>
    <div class="live-domain-summary" aria-label="Reflective and communication progress">
      ${getDisplayDomainSummaries(summary.domainBreakdown)
        .map(
          (domain) => `
            <div class="live-domain-pill">
              <span class="live-domain-label">${domain.label}</span>
              <span class="live-domain-value">${domain.awarded_points} / ${domain.max_points}</span>
            </div>
          `
        )
        .join('')}
    </div>
    <div class="live-tally-helper">Name the moment, notice the pattern, find the barrier, choose the next step.</div>
  `;

  const progressBar = tally.querySelector('.live-progress-bar');
  const progressFill = tally.querySelector('.live-progress-fill');
  if (progressBar && progressFill) {
    progressBar.setAttribute('aria-valuemin', '0');
    progressBar.setAttribute('aria-valuemax', String(summary.maxScore));
    progressBar.setAttribute('aria-valuenow', String(summary.liveScore));
    progressBar.setAttribute(
      'aria-label',
      `Reflection arc ${summary.liveScore} out of ${summary.maxScore}, ${summary.percentComplete} percent complete`
    );
    progressFill.style.width = `${summary.percentComplete}%`;
  }

  return tally;
}

function triggerLiveTallyUpdateAnimation(element, summary) {
  if (!element) {
    return;
  }

  animateProgressBar(element, summary);
}

function getTranscriptElement() {
  return document.getElementById('transcript');
}

function getTranscriptMessageKey(message, index = null) {
  const stableId =
    message?.realtime_item_id ||
    message?.response_id ||
    message?.timestamp ||
    (index === null ? '' : `index_${index}`);
  return `${message?.role || 'message'}:${stableId}`;
}

function createTranscriptMessageElement(message, index = null) {
  const messageDiv = document.createElement('div');
  messageDiv.className = 'message ' + message.role;
  messageDiv.dataset.messageKey = getTranscriptMessageKey(message, index);
  messageDiv.dataset.messageRole = message.role;

  const labelDiv = document.createElement('div');
  labelDiv.className = 'message-label';

  if (message.role === 'client') {
    labelDiv.textContent = 'Client';
  } else if (message.role === 'coach') {
    labelDiv.textContent = scenarioData?.coach_profile?.name || 'Coach';
  } else {
    labelDiv.textContent = 'System';
  }

  const textDiv = document.createElement('div');
  textDiv.className = 'transcript-message-text';
  textDiv.textContent = message.text;

  if (message.role === 'client') {
    const messageContent = document.createElement('div');
    messageContent.className = 'message-content';
    messageContent.appendChild(labelDiv);
    messageContent.appendChild(textDiv);

    const rowDiv = document.createElement('div');
    rowDiv.className = 'message-row';

    const evaluation = evaluateClientMessage(message.text);
    const trafficLight = createTrafficLightIndicator(evaluation);

    rowDiv.appendChild(trafficLight);
    rowDiv.appendChild(messageContent);
    messageDiv.appendChild(rowDiv);
  } else {
    messageDiv.appendChild(labelDiv);
    messageDiv.appendChild(textDiv);
  }

  return messageDiv;
}

function findTranscriptMessageElement(transcript, message, index = null) {
  const messageKey = getTranscriptMessageKey(message, index);
  return Array.from(transcript.querySelectorAll('.message[data-message-key]')).find(
    (element) => element.dataset.messageKey === messageKey
  ) || null;
}

function updateTranscriptMessageElement(messageElement, message, index = null) {
  if (!messageElement || messageElement.dataset.messageRole !== message.role) {
    return createTranscriptMessageElement(message, index);
  }

  messageElement.className = 'message ' + message.role;
  messageElement.dataset.messageKey = getTranscriptMessageKey(message, index);

  const textDiv = messageElement.querySelector('.transcript-message-text');
  if (textDiv && textDiv.textContent !== message.text) {
    textDiv.textContent = message.text;
  }

  const labelDiv = messageElement.querySelector('.message-label');
  if (labelDiv && message.role === 'coach') {
    labelDiv.textContent = scenarioData?.coach_profile?.name || 'Coach';
  }

  if (message.role === 'client') {
    const existingTrafficLight = messageElement.querySelector('.traffic-light');
    const trafficLight = createTrafficLightIndicator(evaluateClientMessage(message.text));
    if (existingTrafficLight) {
      existingTrafficLight.replaceWith(trafficLight);
    }
  }

  return messageElement;
}

function insertTranscriptMessageElement(transcript, messageElement) {
  const tallyWrap = transcript.querySelector('.transcript-live-tally-wrap');
  transcript.insertBefore(messageElement, tallyWrap || null);
}

function renderTranscriptEmptyState(transcript) {
  lastLiveTallySignature = '';
  transcript.classList.add('is-empty');
  transcript.innerHTML = `
    <div class="message system">
      <div class="message-label">System</div>
      Transcript will appear here.
    </div>
  `;
}

function renderTranscriptLiveTally({ animate = true } = {}) {
  const transcript = getTranscriptElement();
  if (!transcript) {
    return;
  }

  const existingTallyWrap = transcript.querySelector('.transcript-live-tally-wrap');
  if (existingTallyWrap) {
    existingTallyWrap.remove();
  }

  const learnerMessagesPresent = hasClientMessages();
  const liveSummary = learnerMessagesPresent ? getLiveScoreSummary() : null;
  const liveSignature = liveSummary ? JSON.stringify(liveSummary) : '';
  const shouldAnimateLiveTally =
    animate && learnerMessagesPresent && liveSignature !== lastLiveTallySignature;

  if (!liveSummary) {
    lastLiveTallySignature = '';
    return;
  }

  const tallyWrap = document.createElement('div');
  tallyWrap.className = 'transcript-live-tally-wrap';

  const tallyCard = createLiveTallyCard(liveSummary);
  tallyWrap.appendChild(tallyCard);
  transcript.appendChild(tallyWrap);

  if (shouldAnimateLiveTally) {
    triggerLiveTallyUpdateAnimation(tallyCard, liveSummary);
  }

  lastLiveTallySignature = liveSignature;
}

function renderIncrementalTranscriptMessage(message, index = null) {
  const transcript = getTranscriptElement();
  if (!transcript) {
    return false;
  }

  if (!sessionData.messages.length) {
    renderTranscriptEmptyState(transcript);
    return true;
  }

  transcript.classList.remove('is-empty');
  if (transcript.querySelector('.message.system') && transcript.textContent.includes('Transcript will appear here.')) {
    transcript.innerHTML = '';
  }

  const existingMessageElement = findTranscriptMessageElement(transcript, message, index);
  if (existingMessageElement) {
    const updatedMessageElement = updateTranscriptMessageElement(existingMessageElement, message, index);
    if (updatedMessageElement !== existingMessageElement) {
      existingMessageElement.replaceWith(updatedMessageElement);
    }
  } else {
    insertTranscriptMessageElement(transcript, createTranscriptMessageElement(message, index));
  }

  if (message.role === 'client') {
    renderTranscriptLiveTally();
  }
  return true;
}

function renderTranscriptFromSession() {
  const transcript = getTranscriptElement();
  if (!transcript) {
    return;
  }

  transcript.innerHTML = '';

  if (!sessionData.messages.length) {
    renderTranscriptEmptyState(transcript);
    return;
  }

  transcript.classList.remove('is-empty');

  for (let index = 0; index < sessionData.messages.length; index += 1) {
    const message = sessionData.messages[index];
    transcript.appendChild(createTranscriptMessageElement(message, index));
  }

  renderTranscriptLiveTally();
}

function upsertMessage(role, text, options = {}) {
  const normalizedText = (text || '').trim();

  if (!normalizedText) {
    return null;
  }

  if (role === 'client' && appFlowState.conversationEnded) {
    return null;
  }

  const timestamp = options.timestamp || new Date().toISOString();
  const realtimeItemId = options.realtimeItemId || null;
  const responseId = options.responseId || null;
  const transport = options.transport || null;

  let existingMessage = null;
  let previousText = null;

  if (realtimeItemId) {
    existingMessage = sessionData.messages.find(
      (message) => message.role === role && message.realtime_item_id === realtimeItemId
    );
  }

  if (!existingMessage && responseId) {
    existingMessage = sessionData.messages.find(
      (message) => message.role === role && message.response_id === responseId
    );
  }

  if (existingMessage) {
    previousText = existingMessage.text || '';
  }

  if (existingMessage) {
    existingMessage.text = normalizedText;
    existingMessage.timestamp = timestamp;
    if (realtimeItemId) {
      existingMessage.realtime_item_id = realtimeItemId;
    }
    if (responseId) {
      existingMessage.response_id = responseId;
    }
    if (transport) {
      existingMessage.transport = transport;
    }
  } else {
    existingMessage = {
      role,
      text: normalizedText,
      timestamp
    };

    if (realtimeItemId) {
      existingMessage.realtime_item_id = realtimeItemId;
    }
    if (responseId) {
      existingMessage.response_id = responseId;
    }
    if (transport) {
      existingMessage.transport = transport;
    }

    sessionData.messages.push(existingMessage);
  }

  saveSessionToBrowser();
  if (transport === 'realtime') {
    renderIncrementalTranscriptMessage(
      existingMessage,
      sessionData.messages.indexOf(existingMessage)
    );
  } else {
    renderTranscriptFromSession();
  }

  if (role === 'client' && options.refreshGuide !== false && previousText !== normalizedText) {
    queueReflectionGuideScoreRefresh();
  }

  return existingMessage;
}

function getConversationHistory() {
  return sessionData.messages
    .filter((message) => message.role === 'client' || message.role === 'coach')
    .map((message) => ({
      role: message.role,
      text: message.text
    }));
}

function buildReflectionGuideTranscriptSignature() {
  const clientTexts = (sessionData?.messages || [])
    .filter((message) => message.role === 'client')
    .map((message) => String(message.text || '').trim())
    .filter(Boolean);

  return JSON.stringify(clientTexts);
}

function hasFreshLlmReflectionGuideScore() {
  return (
    sessionData?.guide_score_source === 'llm' &&
    sessionData?.guide_score_signature === buildReflectionGuideTranscriptSignature() &&
    Array.isArray(sessionData?.section_scores) &&
    sessionData.section_scores.length > 0
  );
}

function hasFreshReflectionGuideScore() {
  return (
    ['llm', 'heuristic_fallback', 'local_semantic'].includes(sessionData?.guide_score_source) &&
    sessionData?.guide_score_signature === buildReflectionGuideTranscriptSignature() &&
    Array.isArray(sessionData?.section_scores) &&
    sessionData.section_scores.length > 0
  );
}

function getConversationHistoryBeforeLatestClient(latestClientText) {
  const history = getConversationHistory();

  if (
    history.length &&
    history[history.length - 1].role === 'client' &&
    history[history.length - 1].text.trim() === latestClientText.trim()
  ) {
    return history.slice(0, -1);
  }

  return history;
}

function mergeGuideScoreDataPreservingProgress(scoreData, requestedSignature) {
  if (
    !hasFreshReflectionGuideScore() ||
    sessionData.guide_score_signature !== requestedSignature ||
    !Array.isArray(scoreData?.section_scores)
  ) {
    return scoreData;
  }

  const existingItems = new Map();
  for (const section of sessionData.section_scores || []) {
    for (const item of section.items || []) {
      if (item.item_id) {
        existingItems.set(item.item_id, item);
      }
    }
  }

  const mergedSections = scoreData.section_scores.map((section) => {
    let sectionAwarded = 0;
    const mergedItems = (section.items || []).map((incomingItem) => {
      const existingItem = existingItems.get(incomingItem.item_id);
      let mergedItem = incomingItem;

      if (existingItem) {
        const existingRank = getGuideStatusRank(existingItem.status_label);
        const incomingRank = getGuideStatusRank(incomingItem.status_label);
        if (existingRank > incomingRank) {
          mergedItem = {
            ...incomingItem,
            ...existingItem,
            max_points: incomingItem.max_points || existingItem.max_points,
            section_id: incomingItem.section_id || existingItem.section_id,
            section_title: incomingItem.section_title || existingItem.section_title,
            domain: incomingItem.domain || existingItem.domain
          };
        } else if (
          existingRank === incomingRank &&
          !(incomingItem.evidence_quotes || []).length &&
          (existingItem.evidence_quotes || []).length
        ) {
          mergedItem = {
            ...incomingItem,
            evidence_quotes: existingItem.evidence_quotes,
            content_note: incomingItem.content_note || existingItem.content_note
          };
        }
      }

      sectionAwarded += mergedItem.awarded_points || 0;
      return mergedItem;
    });

    return {
      ...section,
      awarded_points: sectionAwarded,
      items: mergedItems
    };
  });

  const totalScore = mergedSections.reduce(
    (total, section) => total + (section.awarded_points || 0),
    0
  );

  return {
    ...scoreData,
    final_score: totalScore,
    section_scores: mergedSections,
    domain_breakdown: buildDomainBreakdownFromSectionScores(mergedSections)
  };
}

function applyLocalReflectionGuideScore({ markFinal = false } = {}) {
  if (!evaluationData || !sessionData || !hasClientMessages()) {
    return false;
  }

  const scoreData = buildSessionScoreData();
  const requestedSignature = buildReflectionGuideTranscriptSignature();
  sessionData.section_scores = scoreData.sectionScores;
  sessionData.domain_breakdown = scoreData.domainBreakdown;
  sessionData.guide_score_source = 'local_semantic';
  sessionData.guide_score_signature = requestedSignature;
  sessionData.guide_live_score = scoreData.totalScore;
  sessionData.guide_max_score = scoreData.maxScore;

  if (markFinal) {
    sessionData.final_score = scoreData.totalScore;
    sessionData.max_score = scoreData.maxScore;
  }

  saveSessionToBrowser();
  renderTranscriptLiveTally();
  return true;
}

function applyReflectionGuideScoreResponse(scoreData, requestedSignature, { markFinal = false } = {}) {
  if (!scoreData || typeof scoreData !== 'object' || !sessionData) {
    return false;
  }

  const currentSignature = buildReflectionGuideTranscriptSignature();
  const responseSignature = String(scoreData.transcript_signature || requestedSignature || '').trim();
  if (!requestedSignature || currentSignature !== requestedSignature || responseSignature !== requestedSignature) {
    return false;
  }

  const mergedScoreData = mergeGuideScoreDataPreservingProgress(scoreData, requestedSignature);

  sessionData.section_scores = Array.isArray(mergedScoreData.section_scores)
    ? mergedScoreData.section_scores
    : [];
  sessionData.domain_breakdown =
    mergedScoreData.domain_breakdown && typeof mergedScoreData.domain_breakdown === 'object'
      ? mergedScoreData.domain_breakdown
      : buildDomainBreakdownFromSectionScores(sessionData.section_scores);
  sessionData.guide_score_source = mergedScoreData.source || 'llm';
  sessionData.guide_score_signature = requestedSignature;
  sessionData.guide_live_score =
    typeof mergedScoreData.final_score === 'number' ? mergedScoreData.final_score : null;
  sessionData.guide_max_score =
    typeof mergedScoreData.max_score === 'number' ? mergedScoreData.max_score : null;

  if (markFinal) {
    sessionData.final_score = sessionData.guide_live_score;
    sessionData.max_score = sessionData.guide_max_score;
  }

  saveSessionToBrowser();
  renderTranscriptLiveTally();
  return true;
}

async function fetchReflectionGuideScore(requestedSignature) {
  const response = await fetch(`${API_BASE}/reflection-guide/evaluate`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      session_id: sessionData.session_id,
      scenario_id: selectedScenarioId || scenarioData?.scenario_id || null,
      preview_token: getRequestedPreviewToken(),
      transcript_signature: requestedSignature,
      history: getConversationHistory()
    })
  });

  if (response.status === 401) {
    await window.AttunementInsightAuth.handleUnauthorized();
    const authError = new Error('Login required.');
    authError.isAuthError = true;
    throw authError;
  }

  if (!response.ok) {
    throw new Error(
      await extractErrorMessage(response, 'Could not update reflection guide')
    );
  }

  return response.json();
}

async function refreshReflectionGuideScore({ force = false, markFinal = false } = {}) {
  return reflectionGuideScoreRefresher.refresh({ force, markFinal });
}

async function runQueuedReflectionGuideRefresh() {
  return reflectionGuideScoreRefresher.runQueuedRefresh();
}

function queueReflectionGuideScoreRefresh() {
  reflectionGuideScoreRefresher.queueRefresh();
}

async function fetchCoachReply(message) {
  const response = await fetch(`${API_BASE}/coach-chat`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      session_id: sessionData.session_id,
      scenario_id: selectedScenarioId || scenarioData?.scenario_id || null,
      preview_token: getRequestedPreviewToken(),
      message,
      history: getConversationHistoryBeforeLatestClient(message)
    })
  });

  if (response.status === 401) {
    await window.AttunementInsightAuth.handleUnauthorized();
    const authError = new Error('Login required.');
    authError.isAuthError = true;
    throw authError;
  }

  if (!response.ok) {
    throw new Error(
      await extractErrorMessage(response, 'Could not get coach reply from backend')
    );
  }

  const data = await response.json();
  return data;
}

function getRealtimeResponseMaxOutputTokens() {
  return voiceSessionController.getRealtimeResponseMaxOutputTokens();
}

function handleRealtimeServerEvent(event) {
  voiceSessionController.handleRealtimeServerEvent(event);
}

function openGuidanceDrawer() {
  const sidebar = document.getElementById('conversationSidebar');
  const backdrop = document.getElementById('guidanceDrawerBackdrop');
  const toggle = document.getElementById('guidanceDrawerToggle');

  sidebar?.classList.add('is-drawer-open');
  backdrop?.classList.add('is-active');
  toggle?.setAttribute('aria-expanded', 'true');
  if (toggle) toggle.textContent = 'Close guidance';
}

function closeGuidanceDrawer() {
  const sidebar = document.getElementById('conversationSidebar');
  const backdrop = document.getElementById('guidanceDrawerBackdrop');
  const toggle = document.getElementById('guidanceDrawerToggle');

  sidebar?.classList.remove('is-drawer-open');
  backdrop?.classList.remove('is-active');
  toggle?.setAttribute('aria-expanded', 'false');
  if (toggle) toggle.textContent = 'See guidance';
}

function toggleGuidanceDrawer() {
  const sidebar = document.getElementById('conversationSidebar');
  if (sidebar?.classList.contains('is-drawer-open')) {
    closeGuidanceDrawer();
  } else {
    openGuidanceDrawer();
  }
}

async function handleVoiceButtonClick() {
  await voiceSessionController.handleVoiceButtonClick();
}

async function sendRealtimeTextMessage(text) {
  await voiceSessionController.sendRealtimeTextMessage(text);
}

function showThinkingIndicator() {
  const transcript = document.getElementById('transcript');
  if (!transcript) {
    return;
  }
  const coachName = scenarioData?.coach_profile?.name || 'Coach';
  const el = document.createElement('div');
  el.id = 'coachThinkingIndicator';
  el.className = 'message coach is-thinking';
  const labelEl = document.createElement('div');
  labelEl.className = 'message-label';
  labelEl.textContent = coachName;
  const dotsEl = document.createElement('div');
  dotsEl.className = 'thinking-dots';
  for (let i = 0; i < 3; i += 1) {
    const dot = document.createElement('span');
    dot.className = 'thinking-dot';
    dotsEl.appendChild(dot);
  }
  el.append(labelEl, dotsEl);
  transcript.appendChild(el);
  el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function removeThinkingIndicator() {
  document.getElementById('coachThinkingIndicator')?.remove();
}

async function sendTextModeMessage(text) {
  if (appFlowState.conversationEnded) {
    return;
  }

  if (awaitingCoachReply) {
    return;
  }

  startConversationTimer();
  awaitingCoachReply = true;
  upsertMessage('client', text, {
    transport: 'text'
  });
  showThinkingIndicator();

  if (!backendAvailable) {
    upsertMessage(
      'system',
      'Coach chat needs the deployed backend. Check the VPS service and try again.'
    );
    removeThinkingIndicator();
    awaitingCoachReply = false;
    return;
  }

  try {
    const coachResponse = await fetchCoachReply(text);
    if (appFlowState.conversationEnded) {
      removeThinkingIndicator();
      return;
    }
    upsertMessage('coach', coachResponse.reply, {
      transport: 'text'
    });
    applyDiscoveryEvents(coachResponse.discovery_events || []);
    applyCoachExperienceFromResponse(coachResponse);
    saveSessionToBrowser();
  } catch (error) {
    if (appFlowState.conversationEnded) {
      return;
    }
    upsertMessage('system', 'Backend error: ' + error.message);
  } finally {
    removeThinkingIndicator();
    awaitingCoachReply = false;
  }
}

async function sendMessage(overrideText = null) {
  if (appFlowState.conversationEnded) {
    return;
  }

  const input = getMessageInput();
  const text = (overrideText ?? input.value).trim();

  if (!text) {
    return;
  }

  if (voiceSessionController.isVoiceModeEnabled() && voiceSessionController.isVoiceConnected()) {
    if (isRealtimeTurnBusy()) {
      showRealtimeTurnBusyStatus();
      input.focus();
      return;
    }

    input.value = '';
    input.focus();

    try {
      await sendRealtimeTextMessage(text);
    } catch (error) {
      if (error?.isRealtimeTurnBusy) {
        input.value = text;
        input.focus();
        showRealtimeTurnBusyStatus();
        return;
      }

      disconnectVoiceSession(
        'Voice disconnected after a send failure. Falling back to text chat.',
        'error'
      );
      await sendTextModeMessage(text);
    }
    return;
  }

  input.value = '';
  input.focus();

  await sendTextModeMessage(text);
}

function getClientMessages() {
  return sessionData.messages.filter((message) => message.role === 'client');
}

function getClientText() {
  return getClientMessages()
    .map((message) => message.text)
    .join(' ');
}

function getReflectionGuideStatusConfig(statusLabelOrKey) {
  const statuses = getReflectionGuideConfig().statuses || FALLBACK_REFLECTION_GUIDE_STATUSES;
  const normalizedValue = String(statusLabelOrKey || '').trim();
  return (
    statuses.find((status) => status.statusLabel === normalizedValue || status.key === normalizedValue) ||
    statuses.find((status) => status.key === 'notYet') ||
    FALLBACK_REFLECTION_GUIDE_STATUSES[2]
  );
}

function getStatusClass(awardedPoints, maxPoints) {
  return reflectionGuideScoring.getStatusClass(awardedPoints, maxPoints);
}

function getStatusLabel(awardedPoints, maxPoints) {
  return reflectionGuideScoring.getStatusLabel(awardedPoints, maxPoints);
}

async function scoreSession() {
  if (!evaluationData) {
    return;
  }

  const llmScoreApplied = await refreshReflectionGuideScore({ force: true, markFinal: true });

  if (!llmScoreApplied) {
    const scoreData = buildSessionScoreData();

    sessionData.final_score = scoreData.totalScore;
    sessionData.max_score = scoreData.maxScore;
    sessionData.section_scores = scoreData.sectionScores;
    sessionData.domain_breakdown = scoreData.domainBreakdown;
    sessionData.guide_score_source = 'deterministic';
    sessionData.guide_score_signature = buildReflectionGuideTranscriptSignature();
    sessionData.guide_live_score = scoreData.totalScore;
    sessionData.guide_max_score = scoreData.maxScore;
  }

  ensureSessionTakeaway(buildOverallContentSummary());
  ensureCompletedAttemptRecorded();
  ensureVariantClearRecorded();
  saveSessionToBrowser();
}

function buildOverallContentSummary() {
  return summaryRenderer.buildOverallContentSummary();
}

function getResolvedSummaryScenarioId() {
  return selectedScenarioId || sessionData?.scenario_id || scenarioData?.scenario_id || 'unknown_scenario';
}

function getActiveProgressScenarioId() {
  return selectedScenarioId || sessionData?.scenario_id || scenarioData?.scenario_id || null;
}


function buildCompletedAttemptFromCurrentSession() {
  const scenarioTitle =
    getResolvedSessionScenarioContext().title || scenarioData?.title || selectedScenarioId || 'Untitled scenario';
  const masteryTier = getMasteryTier(calculateScorePercent(sessionData.final_score, sessionData.max_score));
  const domainBreakdown = normalizeDomainBreakdown(
    sessionData?.domain_breakdown ||
      buildDomainBreakdownFromSectionScores(sessionData?.section_scores || [])
  );
  const domainMastery = buildDomainMasteryFromBreakdown(domainBreakdown);

  return {
    attempt_id: `attempt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    scenario_id: getResolvedSummaryScenarioId(),
    scenario_title: scenarioTitle,
    session_id: sessionData?.session_id || `session_${Date.now()}`,
    completed_at: new Date().toISOString(),
    score: sessionData.final_score ?? 0,
    max_score: sessionData.max_score ?? 0,
    percent: calculateScorePercent(sessionData.final_score, sessionData.max_score),
    mastery_tier: {
      label: masteryTier.label,
      threshold_key: masteryTier.threshold_key
    },
    domain_breakdown: domainBreakdown,
    domain_mastery: domainMastery,
    takeaway: normalizeTakeawayArtifact(sessionData?.takeaway),
    client_turn_count: getClientMessages().length,
    ending_reason: appFlowState.endingReason || sessionData?.flow_state?.ending_reason || 'manual',
    mood_checkin: sessionData?.mood_checkin ?? null
  };
}

function buildVariantClearFromCurrentSession() {
  const variantCatalog = getReplayVariantCatalog();
  const currentVariationId = getActiveVariationId();

  if (!variantCatalog.length || !currentVariationId) {
    return null;
  }

  return {
    scenario_id: getResolvedSummaryScenarioId(),
    variation_id: currentVariationId,
    variation_label: getCurrentReplayVariationLabel(variantCatalog),
    cleared_at: new Date().toISOString()
  };
}

function ensureCompletedAttemptRecorded() {
  if (!sessionData || sessionData.completed_attempt_id) {
    return null;
  }

  const attempt = buildCompletedAttemptFromCurrentSession();
  progressService.recordCompletedAttempt(attempt);
  sessionData.completed_attempt_id = attempt.attempt_id;
  return attempt;
}

function ensureVariantClearRecorded() {
  if (!sessionData || sessionData.variant_clear_result) {
    return sessionData?.variant_clear_result || null;
  }

  const variantClear = buildVariantClearFromCurrentSession();
  if (!variantClear) {
    sessionData.variant_clear_result = null;
    return null;
  }

  const recordResult = progressService.recordVariantClear(variantClear);
  const normalizedResult = normalizeVariantClearResult({
    ...recordResult.variantClear,
    newly_cleared: recordResult.isNew
  });

  sessionData.variant_clear_result = normalizedResult;
  return normalizedResult;
}

function getProgressSummaryForCurrentScenario() {
  return progressService.getScenarioProgressSummary(getResolvedSummaryScenarioId());
}

function renderSummaryProgressPanel(progressSummary) {
  return progressRenderer.renderSummaryProgressPanel({
    progressSummary,
    variantClearCount: progressService.loadVariantClears(progressSummary.scenario_id).length
  });
}

function renderSummaryVariantProgressCard(variantSummary) {
  return progressRenderer.renderSummaryVariantProgressCard(variantSummary);
}

function buildNearMissPriorities(sectionScores = []) {
  return summaryRenderer.buildNearMissPriorities(sectionScores);
}

function getPracticePlanFromSummary(overallSummary) {
  return summaryRenderer.getPracticePlanFromSummary(overallSummary);
}

function ensureSessionTakeaway(overallSummary) {
  return summaryRenderer.ensureSessionTakeaway(overallSummary);
}

function renderTakeawayCard(takeaway) {
  return summaryRenderer.renderTakeawayCard(takeaway);
}

function renderPracticePlanCard(overallSummary) {
  return summaryRenderer.renderPracticePlanCard(overallSummary);
}

function buildJournalExportText() {
  return summaryRenderer.buildJournalExportText();
}

function copyJournalToClipboard(buttonEl) {
  return summaryRenderer.copyJournalToClipboard(buttonEl);
}

function exportJournalFromCurrentSession() {
  return summaryRenderer.exportJournalFromCurrentSession();
}

function renderReplayHero() {
  summaryRenderer.renderReplayHero();
}

function renderDiscoverySummarySection() {
  return summaryRenderer.renderDiscoverySummarySection();
}

function renderScoreSummary() {
  summaryRenderer.renderScoreSummary();
}

function restoreActiveViewFromFlowState() {
  if (appFlowState.activeView === 'summary') {
    showSummaryView();
    return;
  }

  if (appFlowState.activeView === 'conversation') {
    showConversationView();
    resumeConversationTimerIfNeeded();
    return;
  }

  showPrebriefView();
}

async function loadData() {
  try {
    const requestedScenarioId = getRequestedScenarioId();
    const previewToken = getRequestedPreviewToken();
    let loadedScenarioData = null;
    let dataLoadError = null;

    try {
      loadedScenarioData = await loadScenarioData(requestedScenarioId);
    } catch (error) {
      if (error?.isAuthError) {
        throw error;
      }
      dataLoadError = error;
    }

    scenarioData = loadedScenarioData;
    selectedScenarioId = scenarioData?.scenario_id || requestedScenarioId || null;

    if (scenarioData?.scenario_id) {
      updateScenarioQueryParam(scenarioData.scenario_id);
    }

    if (previewToken && scenarioData) {
      availableScenarios = [
        {
          scenario_id: scenarioData.scenario_id,
          title: `${scenarioData.title || scenarioData.scenario_id} (Admin Preview)`
        }
      ];
    } else if (backendAvailable) {
      try {
        availableScenarios = await loadScenarioSummaries();
      } catch (error) {
        if (error?.isAuthError) {
          throw error;
        }
        dataLoadError = dataLoadError || error;
        availableScenarios = [];
      }
    } else {
      availableScenarios = [];
    }

    if (scenarioData) {
      const loadedEvaluationData = await loadEvaluationData(scenarioData.evaluation_id);
      evaluationData = loadedEvaluationData;
    } else {
      evaluationData = null;
    }

    resetFlowStateForLoadedScenario();
    renderScenarioSelector();
    renderIntentPicker();

    loadSessionFromBrowser();
    await syncSessionScenarioContext();
    renderPrebrief();
    renderTranscriptFromSession();
    updateSessionInfo();
    renderScoreSummary();
    renderReflectionGuide();
    restoreActiveViewFromFlowState();
    updateTimerDisplay();
    updateInteractionLockState();
    updateVoiceButtons();

    if (!backendAvailable) {
      renderScenarioSelector();
      setVoiceHelpText(
        'Coach chat and live voice mode require the deployed backend. Check the VPS service if this message persists.'
      );
      document.getElementById('errorBox').innerHTML =
        '<div class="error">The backend is unavailable. Check the VPS service before using coach chat or live voice mode.</div>';
    } else if (dataLoadError) {
      setVoiceHelpText(
        scenarioData
          ? VOICE_READY_HELP_TEXT
          : 'Select a client-approved scenario to continue with chat or live voice mode.'
      );
      document.getElementById('errorBox').innerHTML = `<div class="error">${escapeHtml(
        dataLoadError.message || 'Could not load client scenario data from the backend.'
      )}</div>`;
    } else {
      setVoiceHelpText(VOICE_READY_HELP_TEXT);
      document.getElementById('errorBox').innerHTML = '';
    }
  } catch (error) {
    if (error?.isAuthError) {
      return;
    }

    setVoiceHelpText(
      !backendAvailable
        ? 'Coach chat and live voice mode require the deployed backend. Check the VPS service if this message persists.'
        : 'Select a client-approved scenario to continue with chat or live voice mode.'
    );
    document.getElementById('errorBox').innerHTML = !backendAvailable
      ? `<div class="error">Error: ${escapeHtml(
          error.message
        )}. Check the deployed backend and VPS service status.</div>`
      : `<div class="error">${escapeHtml(
          error.message || 'Could not load client scenario data from the backend.'
        )}</div>`;

    document.getElementById('coachName').textContent = 'Not loaded';
    const coachingConceptElement = getCoachingConceptElement();
    if (coachingConceptElement) {
      coachingConceptElement.textContent = 'Not loaded';
    }
    document.getElementById('openingStatement').textContent = 'Not loaded';
  }
}

async function handleScenarioSelectionChange(event) {
  const nextScenarioId = event.target.value;
  if (!nextScenarioId || nextScenarioId === selectedScenarioId) {
    return;
  }

  selectedScenarioId = nextScenarioId;
  const matchingIntent = WELLBEING_INTENT_BY_SCENARIO_ID.get(nextScenarioId);
  selectedIntentId = matchingIntent?.intent_id || '';
  if (selectedIntentId) {
    localStorage.setItem('attunementInsightSelectedIntent:v1', selectedIntentId);
  } else {
    localStorage.removeItem('attunementInsightSelectedIntent:v1');
  }
  updateScenarioQueryParam(nextScenarioId);
  await loadData();
}

function refreshProgressHistoryViews() {
  renderPrebrief();
  renderScoreSummary();
}

function renderSessionHistory() {
  const list = document.getElementById('sessionHistoryList');
  if (!list) {
    return;
  }

  const attempts = progressService.loadAllScenarioRecentHistory(50);
  list.innerHTML = progressRenderer.renderSessionHistory(attempts);
}

function toggleSessionHistoryDrawer() {
  const toggle = document.getElementById('sessionHistoryToggle');
  const drawer = document.getElementById('sessionHistoryDrawer');
  if (!toggle || !drawer) {
    return;
  }

  const isOpen = toggle.getAttribute('aria-expanded') === 'true';
  toggle.setAttribute('aria-expanded', String(!isOpen));
  drawer.classList.toggle('is-hidden', isOpen);
  drawer.setAttribute('aria-hidden', String(isOpen));
  toggle.classList.toggle('is-open', !isOpen);

  if (!isOpen) {
    renderSessionHistory();
  }
}

function handleClearScenarioHistory() {
  const scenarioId = getActiveProgressScenarioId();
  if (!scenarioId) {
    return;
  }

  const progressSummary = progressService.getScenarioProgressSummary(scenarioId);
  const variantClears = progressService.loadVariantClears(scenarioId);
  const hasStoredHistory = Boolean(progressSummary.attemptsCompleted || variantClears.length);

  if (!hasStoredHistory) {
    return;
  }

  const confirmed = window.confirm(
    'Are you sure you want to delete your play history for this scenario from this browser?'
  );

  if (!confirmed) {
    return;
  }

  progressService.clearScenarioProgress(scenarioId);
  refreshProgressHistoryViews();
}

function bindClientEvents() {
  document.getElementById('sendButton').addEventListener('click', function () {
    sendMessage();
  });

  document.getElementById('messageInput').addEventListener('keydown', function (event) {
    if (event.key === 'Enter' && !appFlowState.conversationEnded) {
      sendMessage();
    }
  });

  document.getElementById('endConversationButton').addEventListener('click', function () {
    endConversation('manual');
  });
  document.getElementById('prebriefCard').addEventListener('click', function (event) {
    if (!(event.target instanceof HTMLElement)) {
      return;
    }

    if (event.target.id === 'startScenarioButton') {
      handleStartScenario();
      return;
    }

    const actionEl = event.target.closest('[data-action]');
    if (!(actionEl instanceof HTMLElement)) {
      return;
    }

    if (actionEl.dataset.action === 'clear-scenario-history') {
      handleClearScenarioHistory();
      return;
    }

    if (actionEl.dataset.action === 'practice-checkin') {
      const card = actionEl.closest('[data-attempt-id]');
      const attemptId = card instanceof HTMLElement ? card.dataset.attemptId : null;
      if (attemptId) {
        handlePracticeCheckin(actionEl.dataset.checkinResponse, attemptId);
      }
      return;
    }

    if (actionEl.dataset.action === 'mood-select') {
      const value = Number(actionEl.dataset.moodValue);
      if (value && sessionData) {
        sessionData.mood_checkin = value;
        saveSessionToBrowser({ refreshUi: false });
        document.querySelectorAll('[data-action="mood-select"]').forEach((btn) => {
          const isSelected = Number(btn.dataset.moodValue) === value;
          btn.classList.toggle('is-selected', isSelected);
          btn.setAttribute('aria-pressed', String(isSelected));
        });
      }
    }
  });
  document.getElementById('scoreBox').addEventListener('click', function (event) {
    if (!(event.target instanceof HTMLElement)) {
      return;
    }

    const actionEl = event.target.closest('[data-action]');
    if (!(actionEl instanceof HTMLElement)) {
      return;
    }

    if (actionEl.dataset.action === 'clear-scenario-history') {
      handleClearScenarioHistory();
      return;
    }

    if (actionEl.dataset.action === 'export-journal') {
      exportJournalFromCurrentSession();
      return;
    }

    if (actionEl.dataset.action === 'copy-journal') {
      copyJournalToClipboard(actionEl);
    }
  });
  document.getElementById('voiceUnifiedButton').addEventListener('click', handleVoiceButtonClick);
  const themeToggleButton = document.getElementById('themeToggleButton');
  if (themeToggleButton) {
    themeToggleButton.addEventListener('click', handleThemeToggle);
  }
  document.getElementById('guidanceDrawerToggle').addEventListener('click', toggleGuidanceDrawer);
  document.getElementById('guidanceDrawerBackdrop').addEventListener('click', closeGuidanceDrawer);
  const sessionHistoryToggle = document.getElementById('sessionHistoryToggle');
  if (sessionHistoryToggle) {
    sessionHistoryToggle.addEventListener('click', toggleSessionHistoryDrawer);
  }
  document
    .getElementById('scenarioSelect')
    .addEventListener('change', handleScenarioSelectionChange);
  const intentChipGrid = getIntentChipGridElement();
  if (intentChipGrid) {
    intentChipGrid.addEventListener('click', function (event) {
      if (!(event.target instanceof HTMLElement)) {
        return;
      }

      const button = event.target.closest('[data-intent-id]');
      if (!(button instanceof HTMLElement)) {
        return;
      }

      handleIntentSelection(button.dataset.intentId);
    });
  }
}

async function initializeClientApp() {
  await loadClientConfig(API_BASE);

  if (!clientAppInitialized) {
    clientAppInitialized = true;
    initTheme();
    bindClientEvents();
    initializeVoiceUi();
    updateTimerDisplay();
    showPrebriefView();
    updateInteractionLockState();
    renderScenarioSelector();
    renderIntentPicker();
    renderMilestoneReward();
  }

  await loadData();
}

async function handleClientLogout() {
  if (hasActiveVoiceConnection()) {
    disconnectVoiceSession('Voice disconnected.', 'disconnected');
  }

  document.getElementById('errorBox').innerHTML = '';
}

progressService = createProgressService(
  createLocalProgressStore({
    normalizeStoredAttempt,
    normalizeStoredVariantClear
  })
);

const progressRenderer = createProgressRenderer({
  createUnavailableDomainMastery,
  escapeHtml,
  getIntentForScenarioId: (scenarioId) => WELLBEING_INTENT_BY_SCENARIO_ID.get(scenarioId),
  normalizeDomainMastery
});

const summaryRenderer = createSummaryRenderer({
  buildDomainBreakdownFromSectionScores,
  buildDomainMasteryFromBreakdown,
  createUnavailableDomainMastery,
  escapeHtml,
  formatDomainMasteryPercent,
  getClientMessages,
  getDisplayDomainSummaries,
  getFocusGuidanceForItem,
  getItemDomain,
  getProgressSummaryForCurrentScenario,
  getResolvedSessionScenarioContext,
  getResolvedSummaryScenarioId,
  getScenarioData: () => scenarioData,
  getScoreBoxElement: () => document.getElementById('scoreBox'),
  getSessionData: () => sessionData,
  getSummaryHeroElement,
  getVariantProgressSummaryForCurrentScenario,
  itemDomainLabels: ITEM_DOMAIN_LABELS,
  renderReflectionSummary,
  renderSummaryProgressPanel,
  renderSummaryVariantProgressCard,
  resetConversationFlow
});

function installClientTestHooks() {
  if (!window.__ATTUNEMENT_INSIGHT_ENABLE_TEST_HOOKS__) {
    return;
  }

  window.__attunementInsightTestHooks = {
    handleRealtimeServerEvent,
    getRealtimeResponseMaxOutputTokens,
    getSessionMessages() {
      return sessionData?.messages || [];
    },
    getVoiceConnectionState() {
      return voiceSessionController.getVoiceConnectionState();
    },
    setRealtimeTestState(options = {}) {
      voiceSessionController.applyRealtimeTestState(options);
    }
  };
}

installClientTestHooks();

applyStoredThemeBeforePaint();

AttunementInsightAuth.initialize({
  onAuthenticated: initializeClientApp,
  onLoggedOut: handleClientLogout
});
