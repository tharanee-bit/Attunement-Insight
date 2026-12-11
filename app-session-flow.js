export const CONVERSATION_DURATION_SECONDS = 300;

export function createDefaultFlowState(durationSeconds = CONVERSATION_DURATION_SECONDS) {
  return {
    has_started_scenario: false,
    active_view: 'prebrief',
    timer_seconds_remaining: durationSeconds,
    timer_started: false,
    conversation_ended: false,
    ending_reason: null
  };
}

export function normalizeFlowState(
  flowState,
  session,
  { durationSeconds = CONVERSATION_DURATION_SECONDS } = {}
) {
  const defaults = createDefaultFlowState(durationSeconds);
  const storedFlowState =
    flowState && typeof flowState === 'object' ? flowState : defaults;
  const hasMessages = Array.isArray(session?.messages) && session.messages.length > 0;
  const hasFinalScore =
    session?.final_score !== null && session?.final_score !== undefined;
  const conversationEnded = Boolean(storedFlowState.conversation_ended || hasFinalScore);
  const hasStartedScenario = Boolean(
    storedFlowState.has_started_scenario ||
      hasMessages ||
      storedFlowState.active_view === 'conversation' ||
      conversationEnded
  );
  let activeView = 'prebrief';

  if (conversationEnded) {
    activeView = 'summary';
  } else if (hasStartedScenario) {
    activeView = 'conversation';
  }

  const parsedTimer = Number.parseInt(storedFlowState.timer_seconds_remaining, 10);
  const timerSecondsRemaining = Number.isFinite(parsedTimer)
    ? Math.max(0, parsedTimer)
    : defaults.timer_seconds_remaining;

  return {
    has_started_scenario: hasStartedScenario,
    active_view: activeView,
    timer_seconds_remaining: timerSecondsRemaining,
    timer_started: Boolean(storedFlowState.timer_started) && !conversationEnded,
    conversation_ended: conversationEnded,
    ending_reason: storedFlowState.ending_reason || null
  };
}

export function createSessionStorageKey({
  previewToken = null,
  scenarioId = null,
  selectedScenarioId = null,
  loadedScenarioId = null
} = {}) {
  if (previewToken) {
    return `attunementInsightCoachPreviewSession:${previewToken}`;
  }

  const resolvedScenarioId =
    scenarioId || selectedScenarioId || loadedScenarioId || 'default_scenario';
  return `attunementInsightCoachSession:${resolvedScenarioId}`;
}

export function syncSessionFlowState(session, appFlowState, {
  selectedScenarioId = null,
  scenarioData = null
} = {}) {
  if (!session) {
    return null;
  }

  session.scenario_id =
    selectedScenarioId || scenarioData?.scenario_id || session.scenario_id || 'unknown_scenario';
  session.evaluation_id = scenarioData?.evaluation_id || session.evaluation_id || null;
  session.flow_state = {
    has_started_scenario: appFlowState.hasStartedScenario,
    active_view: appFlowState.activeView,
    timer_seconds_remaining: appFlowState.timerSecondsRemaining,
    timer_started: appFlowState.timerStarted,
    conversation_ended: appFlowState.conversationEnded,
    ending_reason: appFlowState.endingReason
  };

  return session;
}

export function applyFlowStateToAppState(appFlowState, flowState) {
  const normalizedFlowState = flowState || createDefaultFlowState();

  appFlowState.activeView = normalizedFlowState.active_view;
  appFlowState.hasStartedScenario = normalizedFlowState.has_started_scenario;
  appFlowState.timerSecondsRemaining = normalizedFlowState.timer_seconds_remaining;
  appFlowState.timerStarted = normalizedFlowState.timer_started;
  appFlowState.conversationEnded = normalizedFlowState.conversation_ended;
  appFlowState.endingReason = normalizedFlowState.ending_reason;
  appFlowState.isEndingConversation = false;

  return appFlowState;
}

export function resetAppFlowState(
  appFlowState,
  { durationSeconds = CONVERSATION_DURATION_SECONDS } = {}
) {
  appFlowState.activeView = 'prebrief';
  appFlowState.hasStartedScenario = false;
  appFlowState.timerSecondsRemaining = durationSeconds;
  appFlowState.timerStarted = false;
  appFlowState.conversationEnded = false;
  appFlowState.endingReason = null;
  appFlowState.isEndingConversation = false;

  return appFlowState;
}

export function readStoredSession(storage, storageKey) {
  return storage.getItem(storageKey);
}

export function writeStoredSession(storage, storageKey, session) {
  storage.setItem(storageKey, JSON.stringify(session));
}

export function clearStoredSession(storage, storageKey) {
  storage.removeItem(storageKey);
}

export function formatTimerValue(totalSeconds) {
  const safeSeconds = Math.max(0, totalSeconds);
  const minutes = Math.floor(safeSeconds / 60);
  const seconds = safeSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
