export const VOICE_CONNECTION_STATE = {
  OFF: 'off',
  REQUESTING_MICROPHONE: 'requesting_microphone',
  CREATING_REALTIME_SESSION: 'creating_realtime_session',
  CONNECTING: 'connecting',
  LISTENING: 'listening',
  COACH_SPEAKING: 'coach_speaking',
  RECONNECTABLE_ERROR: 'reconnectable_error',
  ENDED: 'ended'
};

export const VOICE_RECONNECTABLE_STATES = new Set([
  VOICE_CONNECTION_STATE.RECONNECTABLE_ERROR,
  VOICE_CONNECTION_STATE.ENDED
]);

export const VOICE_STATUS_BY_STATE = {
  [VOICE_CONNECTION_STATE.OFF]: ['Voice is off.', 'idle'],
  [VOICE_CONNECTION_STATE.REQUESTING_MICROPHONE]: ['Requesting microphone...', 'idle'],
  [VOICE_CONNECTION_STATE.CREATING_REALTIME_SESSION]: [
    'Creating secure voice session...',
    'idle'
  ],
  [VOICE_CONNECTION_STATE.CONNECTING]: ['Connecting to voice...', 'idle'],
  [VOICE_CONNECTION_STATE.LISTENING]: ['Listening...', 'listening'],
  [VOICE_CONNECTION_STATE.COACH_SPEAKING]: ['Coach speaking...', 'coach-speaking'],
  [VOICE_CONNECTION_STATE.RECONNECTABLE_ERROR]: [
    'Voice disconnected. Reconnect when ready.',
    'error'
  ],
  [VOICE_CONNECTION_STATE.ENDED]: ['Voice disconnected.', 'disconnected']
};

export function createVoiceConnectionState() {
  return {
    state: VOICE_CONNECTION_STATE.OFF,
    isConnecting: false,
    isConnected: false,
    isCoachSpeaking: false,
    pc: null,
    dataChannel: null,
    localStream: null,
    remoteAudio: null,
    remoteStream: null,
    audioContext: null,
    audioAnalyser: null,
    audioSource: null,
    audioData: null,
    audioAnimationFrame: null,
    lastCoachAudioAt: 0,
    audioFallbackPulseUntil: 0,
    realtimeResponseActive: false,
    realtimeResponseCreateRequested: false,
    activeRealtimeResponseId: null,
    activeRealtimeItemId: null,
    sessionInfo: null,
    connectionAttemptId: null,
    lastError: null,
    startedAt: null,
    connectedAt: null,
    disconnectedAt: null
  };
}

export const REALTIME_TRANSCRIPT_SOURCE_PRIORITY = {
  delta: 1,
  audio_done: 2,
  text_done: 2,
  output_item_done: 2,
  response_done: 3
};

export function buildRealtimeEvent(type, payload = {}) {
  return {
    event_id: `event_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    type,
    ...payload
  };
}

export function resolveRealtimeResponseMaxOutputTokens(sessionInfo) {
  const maxOutputTokens = sessionInfo?.max_output_tokens;
  if (maxOutputTokens === 'inf') {
    return 'inf';
  }

  const numericLimit = Number(maxOutputTokens);
  return Number.isFinite(numericLimit) && numericLimit > 0 ? numericLimit : 'inf';
}

export function extractTextFromContent(content = []) {
  const segments = [];

  for (const part of content) {
    if (!part) {
      continue;
    }

    if (typeof part.transcript === 'string' && part.transcript.trim()) {
      segments.push(part.transcript.trim());
      continue;
    }

    if (typeof part.text === 'string' && part.text.trim()) {
      segments.push(part.text.trim());
    }
  }

  return segments.join(' ').trim();
}

export function extractRealtimeClientTranscriptText(event = {}) {
  const directText = [event.transcript, event.text].find(
    (value) => typeof value === 'string' && value.trim()
  );

  if (directText) {
    return directText.trim();
  }

  const item = event.item || {};
  const itemText = [item.transcript, item.text].find(
    (value) => typeof value === 'string' && value.trim()
  );

  if (itemText) {
    return itemText.trim();
  }

  if (Array.isArray(item.content)) {
    const contentText = extractTextFromContent(item.content);
    if (contentText) {
      return contentText;
    }
  }

  if (Array.isArray(event.content)) {
    const contentText = extractTextFromContent(event.content);
    if (contentText) {
      return contentText;
    }
  }

  return '';
}

export function isRealtimeClientItemEvent(event = {}) {
  const item = event.item || {};
  const role = String(item.role || event.role || '').toLowerCase();
  return role === 'user' || role === 'client';
}

export function normalizeRealtimeTranscriptText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

export function isLikelyCompleteRealtimeTranscript(text) {
  return /[.!?][)"'\]]*$/.test(String(text || '').trim());
}

export function shouldUseRealtimeTranscriptCandidate(state, text, source) {
  const normalizedText = normalizeRealtimeTranscriptText(text);
  if (!normalizedText) {
    return false;
  }

  const existingText = state.transcriptText || '';
  if (!existingText || normalizedText === existingText) {
    return !existingText;
  }

  const incomingPriority = REALTIME_TRANSCRIPT_SOURCE_PRIORITY[source] || 0;
  const existingPriority = state.transcriptSourcePriority || 0;

  if (incomingPriority === REALTIME_TRANSCRIPT_SOURCE_PRIORITY.response_done) {
    return true;
  }

  if (existingPriority === REALTIME_TRANSCRIPT_SOURCE_PRIORITY.response_done) {
    return false;
  }

  const incomingComplete = isLikelyCompleteRealtimeTranscript(normalizedText);
  const existingComplete = isLikelyCompleteRealtimeTranscript(existingText);
  const incomingLonger = normalizedText.length > existingText.length;

  if (incomingLonger && incomingComplete) {
    return true;
  }

  if (incomingLonger && !existingComplete) {
    return true;
  }

  return incomingPriority > existingPriority && normalizedText.length >= existingText.length;
}

export function createRealtimeTurnBusyError() {
  const error = new Error('Realtime response is still active.');
  error.isRealtimeTurnBusy = true;
  return error;
}

function createRealtimeResponseState(responseId, itemId = null) {
  return {
    responseId,
    itemId,
    transcriptDone: false,
    audioDone: false,
    outputItemDone: false,
    responseDone: false,
    finalStatus: null,
    finalReason: null,
    transcriptText: '',
    transcriptSource: '',
    transcriptSourcePriority: 0,
    transcriptDeltaText: ''
  };
}

function getRealtimeResponseStateKey(responseId, itemId = null) {
  if (responseId) {
    return `response:${responseId}`;
  }

  if (itemId) {
    return `item:${itemId}`;
  }

  return null;
}

export function createRealtimeResponseTracker({ voiceConnection }) {
  const responseState = new Map();

  function getState(responseId, itemId = null) {
    const responseKey = getRealtimeResponseStateKey(responseId, null);
    if (responseKey && responseState.has(responseKey)) {
      const existingState = responseState.get(responseKey);
      if (itemId && !existingState.itemId) {
        existingState.itemId = itemId;
        responseState.set(getRealtimeResponseStateKey(null, itemId), existingState);
      }
      return existingState;
    }

    const itemKey = getRealtimeResponseStateKey(null, itemId);
    if (itemKey && responseState.has(itemKey)) {
      const existingState = responseState.get(itemKey);
      if (responseId && !existingState.responseId) {
        existingState.responseId = responseId;
        responseState.set(getRealtimeResponseStateKey(responseId, null), existingState);
      }
      return existingState;
    }

    const state = createRealtimeResponseState(responseId || null, itemId || null);
    if (responseKey) {
      responseState.set(responseKey, state);
    }
    if (itemKey) {
      responseState.set(itemKey, state);
    }
    return state;
  }

  function markTurnActive(responseId = null, itemId = null) {
    voiceConnection.realtimeResponseActive = true;
    if (responseId) {
      voiceConnection.activeRealtimeResponseId = responseId;
    }
    if (itemId) {
      voiceConnection.activeRealtimeItemId = itemId;
    }
  }

  function markResponseCreateRequested() {
    voiceConnection.realtimeResponseCreateRequested = true;
    voiceConnection.realtimeResponseActive = true;
  }

  function clearResponseCreateRequest() {
    voiceConnection.realtimeResponseCreateRequested = false;
  }

  function clearTurnLock() {
    voiceConnection.realtimeResponseCreateRequested = false;
    voiceConnection.realtimeResponseActive = false;
    voiceConnection.activeRealtimeResponseId = null;
    voiceConnection.activeRealtimeItemId = null;
  }

  function hasPendingResponseState() {
    return Array.from(new Set(responseState.values())).some(
      (state) => state && (!state.responseDone || !state.audioDone)
    );
  }

  function hasWaitingForAudioDone() {
    return Array.from(new Set(responseState.values())).some(
      (state) => state && state.responseDone && !state.audioDone
    );
  }

  function isTurnBusy() {
    return (
      voiceConnection.realtimeResponseActive ||
      voiceConnection.realtimeResponseCreateRequested ||
      voiceConnection.isCoachSpeaking ||
      hasPendingResponseState()
    );
  }

  function finalizeState(state) {
    if (!state) {
      return;
    }

    if (state.responseId) {
      responseState.delete(getRealtimeResponseStateKey(state.responseId, null));
    }
    if (state.itemId) {
      responseState.delete(getRealtimeResponseStateKey(null, state.itemId));
    }
  }

  function clearStates() {
    responseState.clear();
  }

  return {
    clearStates,
    clearResponseCreateRequest,
    clearTurnLock,
    finalizeState,
    getState,
    hasPendingResponseState,
    hasWaitingForAudioDone,
    isTurnBusy,
    markResponseCreateRequested,
    markTurnActive
  };
}
