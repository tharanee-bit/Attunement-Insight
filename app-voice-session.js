import {
  REALTIME_TRANSCRIPT_SOURCE_PRIORITY,
  VOICE_CONNECTION_STATE,
  VOICE_RECONNECTABLE_STATES,
  VOICE_STATUS_BY_STATE,
  buildRealtimeEvent,
  createRealtimeResponseTracker,
  createRealtimeTurnBusyError,
  createVoiceConnectionState,
  extractRealtimeClientTranscriptText,
  extractTextFromContent,
  isRealtimeClientItemEvent,
  normalizeRealtimeTranscriptText,
  resolveRealtimeResponseMaxOutputTokens,
  shouldUseRealtimeTranscriptCandidate
} from './app-realtime.js';

export const VOICE_READY_HELP_TEXT =
  'Clients can keep typing, or optionally use live voice mode. Browser microphone support is best in Chrome or Edge. If coach replies cut off, try headphones or lower speaker volume.';
const VOICE_FEEDBACK_WARNING_TEXT =
  'Coach audio may be feeding back into the mic. If replies cut off, try headphones or lower speaker volume.';

export function createVoiceSessionController({
  apiBase,
  appFlowState,
  extractErrorMessage,
  getBackendAvailable,
  getCoachAvatarCard,
  getConversationHistory,
  getRequestedPreviewToken,
  getScenarioData,
  getSelectedScenarioId,
  getSessionData,
  inferDiscoveryEventsFromCoachText,
  realtimeCallUrl,
  realtimeSupported,
  startConversationTimer,
  upsertMessage,
  applyDiscoveryEvents,
  writeSession
}) {
  const voiceConnection = createVoiceConnectionState();
  const realtimeResponseTracker = createRealtimeResponseTracker({ voiceConnection });
  let voiceModeEnabled = false;

  function getRemoteAudioElement() {
    return document.getElementById('remoteAudio');
  }

  function setCoachVoiceLevel(level, isActive = voiceConnection.isCoachSpeaking) {
    const avatarCard = getCoachAvatarCard();
    if (!avatarCard) {
      return;
    }

    const numericLevel = Number.isFinite(level) ? level : 0;
    const clampedLevel = Math.max(0, Math.min(1, numericLevel));
    avatarCard.style.setProperty('--coach-voice-level', clampedLevel.toFixed(3));
    avatarCard.style.setProperty('--coach-voice-glow', `${(clampedLevel * 18).toFixed(1)}px`);
    avatarCard.style.setProperty('--coach-voice-scale', (1 + clampedLevel * 0.22).toFixed(3));
    avatarCard.classList.toggle('is-coach-speaking', Boolean(isActive));
  }

  function resetCoachVoiceLevel() {
    setCoachVoiceLevel(0, false);
  }

  function stopCoachVoiceVisualizer({ closeAudioContext = false } = {}) {
    if (voiceConnection.audioAnimationFrame) {
      window.cancelAnimationFrame(voiceConnection.audioAnimationFrame);
      voiceConnection.audioAnimationFrame = null;
    }

    if (voiceConnection.audioSource) {
      try {
        voiceConnection.audioSource.disconnect();
      } catch (error) {
        console.error('Could not disconnect coach voice visualizer', error);
      }
    }

    voiceConnection.remoteStream = null;
    voiceConnection.audioAnalyser = null;
    voiceConnection.audioSource = null;
    voiceConnection.audioData = null;
    voiceConnection.lastCoachAudioAt = 0;
    voiceConnection.audioFallbackPulseUntil = 0;

    if (closeAudioContext && voiceConnection.audioContext) {
      voiceConnection.audioContext.close().catch(function () {
        return null;
      });
      voiceConnection.audioContext = null;
    }

    resetCoachVoiceLevel();
  }

  function setupCoachVoiceAnalyser(stream) {
    const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
    if (!stream || !AudioContextConstructor) {
      return false;
    }

    if (
      voiceConnection.remoteStream === stream &&
      voiceConnection.audioAnalyser &&
      voiceConnection.audioData
    ) {
      return true;
    }

    stopCoachVoiceVisualizer();

    try {
      if (!voiceConnection.audioContext) {
        voiceConnection.audioContext = new AudioContextConstructor();
      }

      voiceConnection.remoteStream = stream;
      voiceConnection.audioAnalyser = voiceConnection.audioContext.createAnalyser();
      voiceConnection.audioAnalyser.fftSize = 256;
      voiceConnection.audioAnalyser.smoothingTimeConstant = 0.72;
      voiceConnection.audioData = new Uint8Array(voiceConnection.audioAnalyser.fftSize);
      voiceConnection.audioSource = voiceConnection.audioContext.createMediaStreamSource(stream);
      voiceConnection.audioSource.connect(voiceConnection.audioAnalyser);
      return true;
    } catch (error) {
      console.error('Could not initialize coach voice visualizer', error);
      stopCoachVoiceVisualizer({ closeAudioContext: true });
      return false;
    }
  }

  function setCoachSpeakingState(isSpeaking) {
    if (voiceConnection.isCoachSpeaking === isSpeaking) {
      return;
    }

    voiceConnection.isCoachSpeaking = isSpeaking;
    if (isSpeaking) {
      setVoiceConnectionState(VOICE_CONNECTION_STATE.COACH_SPEAKING);
    } else if (voiceConnection.isConnected && voiceModeEnabled && !isRealtimeTurnBusy()) {
      setVoiceConnectionState(VOICE_CONNECTION_STATE.LISTENING);
    }
  }

  function startCoachVoiceVisualizer(stream = voiceConnection.remoteAudio?.srcObject || voiceConnection.remoteStream) {
    const hasAnalyser = setupCoachVoiceAnalyser(stream);
    if (!hasAnalyser) {
      voiceConnection.audioFallbackPulseUntil = Date.now() + 900;
    }

    if (voiceConnection.audioContext?.state === 'suspended') {
      voiceConnection.audioContext.resume().catch(function () {
        return null;
      });
    }

    if (voiceConnection.audioAnimationFrame) {
      return;
    }

    function updateCoachVoiceLevel() {
      const now = Date.now();
      const fallbackActive = now < voiceConnection.audioFallbackPulseUntil;

      const canMonitorAudio = (voiceConnection.isConnected || voiceConnection.isConnecting) && voiceModeEnabled;
      if (!canMonitorAudio || (!voiceConnection.audioAnalyser && !fallbackActive)) {
        setCoachSpeakingState(false);
        resetCoachVoiceLevel();
        voiceConnection.audioAnimationFrame = null;
        return;
      }

      let analyserLevel = 0;
      if (voiceConnection.audioAnalyser && voiceConnection.audioData) {
        voiceConnection.audioAnalyser.getByteTimeDomainData(voiceConnection.audioData);

        let sumSquares = 0;
        for (const sample of voiceConnection.audioData) {
          const centeredSample = (sample - 128) / 128;
          sumSquares += centeredSample * centeredSample;
        }

        const rms = Math.sqrt(sumSquares / voiceConnection.audioData.length);
        analyserLevel = Math.min(1, Math.max(0, (rms - 0.012) * 12));
        if (analyserLevel > 0.055) {
          voiceConnection.lastCoachAudioAt = now;
        }
      }

      const graceActive = now - voiceConnection.lastCoachAudioAt < 700;
      const shouldAnimate = analyserLevel > 0.035 || graceActive || fallbackActive;

      if (shouldAnimate) {
        const fallbackLevel = fallbackActive ? 0.24 + Math.sin(now / 95) * 0.08 : 0;
        const graceLevel = graceActive ? 0.12 : 0;
        setCoachSpeakingState(true);
        setCoachVoiceLevel(Math.max(analyserLevel, fallbackLevel, graceLevel), true);
      } else {
        setCoachSpeakingState(false);
        resetCoachVoiceLevel();
      }

      voiceConnection.audioAnimationFrame = window.requestAnimationFrame(updateCoachVoiceLevel);
    }

    updateCoachVoiceLevel();
  }

  function startCoachSpeakingVisuals() {
    voiceConnection.audioFallbackPulseUntil = Date.now() + 900;
    startCoachVoiceVisualizer();
  }

  function stopCoachSpeakingVisuals() {
    voiceConnection.audioFallbackPulseUntil = 0;
    setCoachSpeakingState(false);
    resetCoachVoiceLevel();
  }

  function setVoiceStatus(message, state = 'idle') {
    const status = document.getElementById('voiceStatus');
    status.textContent = message;
    status.className = 'voice-status';

    if (state === 'listening') {
      status.classList.add('listening');
    } else if (state === 'coach-speaking') {
      status.classList.add('coach-speaking');
    } else if (state === 'disconnected') {
      status.classList.add('disconnected');
    } else if (state === 'error') {
      status.classList.add('error-state');
    } else {
      status.classList.add('idle');
    }
  }

  function setVoiceHelpText(message) {
    const helpText = document.getElementById('voiceHelpText');
    if (!helpText) {
      return;
    }

    helpText.textContent = message;
  }

  function getVoiceStatusForState(state) {
    return VOICE_STATUS_BY_STATE[state] || VOICE_STATUS_BY_STATE[VOICE_CONNECTION_STATE.OFF];
  }

  function hasActiveVoiceConnection() {
    return voiceConnection.isConnected || voiceConnection.isConnecting;
  }

  function isVoiceReconnectable() {
    return voiceModeEnabled && VOICE_RECONNECTABLE_STATES.has(voiceConnection.state);
  }

  function logVoiceControlEvent(eventName, details = {}) {
    const sessionData = getSessionData();
    const scenarioData = getScenarioData();
    console.info('voice_control_event', {
      event: eventName,
      state: voiceConnection.state,
      session_id: sessionData?.session_id || null,
      scenario_id: getSelectedScenarioId() || scenarioData?.scenario_id || null,
      connection_attempt_id: voiceConnection.connectionAttemptId,
      ...details
    });
  }

  function recordVoiceSessionEvent(eventName, details = {}) {
    const sessionData = getSessionData();
    if (!sessionData) {
      return;
    }

    const voiceSessions = Array.isArray(sessionData.voice_sessions)
      ? sessionData.voice_sessions
      : [];
    voiceSessions.push({
      event: eventName,
      state: voiceConnection.state,
      connection_attempt_id: voiceConnection.connectionAttemptId,
      at: new Date().toISOString(),
      ...details
    });
    sessionData.voice_sessions = voiceSessions.slice(-24);
    writeSession({ refreshUi: false });
  }

  function setVoiceConnectionState(state, options = {}) {
    const previousState = voiceConnection.state;
    voiceConnection.state = state;

    if (Object.prototype.hasOwnProperty.call(options, 'sessionInfo')) {
      voiceConnection.sessionInfo = options.sessionInfo;
    }

    if (options.error) {
      voiceConnection.lastError = String(options.error?.message || options.error);
    } else if (
      state !== VOICE_CONNECTION_STATE.RECONNECTABLE_ERROR &&
      state !== VOICE_CONNECTION_STATE.ENDED
    ) {
      voiceConnection.lastError = null;
    }

    voiceConnection.isConnecting = [
      VOICE_CONNECTION_STATE.REQUESTING_MICROPHONE,
      VOICE_CONNECTION_STATE.CREATING_REALTIME_SESSION,
      VOICE_CONNECTION_STATE.CONNECTING
    ].includes(state);
    voiceConnection.isConnected = [
      VOICE_CONNECTION_STATE.LISTENING,
      VOICE_CONNECTION_STATE.COACH_SPEAKING
    ].includes(state);

    if (state === VOICE_CONNECTION_STATE.COACH_SPEAKING) {
      voiceConnection.isCoachSpeaking = true;
    } else if (state !== previousState && state !== VOICE_CONNECTION_STATE.COACH_SPEAKING) {
      voiceConnection.isCoachSpeaking = false;
    }

    if (state === VOICE_CONNECTION_STATE.CONNECTING && !voiceConnection.startedAt) {
      voiceConnection.startedAt = new Date().toISOString();
    }
    if (state === VOICE_CONNECTION_STATE.LISTENING && !voiceConnection.connectedAt) {
      voiceConnection.connectedAt = new Date().toISOString();
    }
    if (
      state === VOICE_CONNECTION_STATE.RECONNECTABLE_ERROR ||
      state === VOICE_CONNECTION_STATE.ENDED ||
      state === VOICE_CONNECTION_STATE.OFF
    ) {
      voiceConnection.disconnectedAt = new Date().toISOString();
    }

    const [defaultMessage, defaultStatusState] = getVoiceStatusForState(state);
    setVoiceStatus(
      options.statusMessage || defaultMessage,
      options.statusState || defaultStatusState
    );

    if (state !== previousState) {
      logVoiceControlEvent('state_changed', { previous_state: previousState });
      recordVoiceSessionEvent('state_changed', { previous_state: previousState });
    }

    updateVoiceButtons();
  }

  const getRealtimeResponseState = realtimeResponseTracker.getState;
  const markRealtimeTurnActive = realtimeResponseTracker.markTurnActive;
  const markRealtimeResponseCreateRequested = realtimeResponseTracker.markResponseCreateRequested;
  const clearRealtimeResponseCreateRequest = realtimeResponseTracker.clearResponseCreateRequest;
  const clearRealtimeTurnLock = realtimeResponseTracker.clearTurnLock;
  const isRealtimeTurnBusy = realtimeResponseTracker.isTurnBusy;
  const finalizeRealtimeResponseState = realtimeResponseTracker.finalizeState;

  function showRealtimeTurnBusyStatus() {
    setVoiceStatus('Wait for the coach to finish speaking.', 'coach-speaking');
  }

  function getRealtimeResponseErrorMessage(state) {
    if (state?.finalReason === 'max_output_tokens') {
      return 'Voice reply hit the output limit. Reconnect or try again.';
    }

    return 'Voice reply ended early. Reconnect or try again.';
  }

  function hasRealtimeResponseFinalError(state) {
    return Boolean(state?.finalStatus && state.finalStatus !== 'completed');
  }

  function maybeResumeListeningFromRealtimeState(state) {
    if (!state?.responseDone || !state.audioDone) {
      return;
    }

    clearRealtimeTurnLock();

    if (hasRealtimeResponseFinalError(state)) {
      setVoiceStatus(getRealtimeResponseErrorMessage(state), 'error');
      return;
    }

    if (voiceConnection.isConnected && voiceModeEnabled && !voiceConnection.isCoachSpeaking) {
      setVoiceConnectionState(VOICE_CONNECTION_STATE.LISTENING);
    }
  }

  function updateVoiceButtons() {
    const btn = document.getElementById('voiceUnifiedButton');
    const controlsLocked = appFlowState.conversationEnded || appFlowState.isEndingConversation;

    if (!btn) {
      return;
    }

    if (!realtimeSupported || controlsLocked) {
      btn.disabled = true;
      btn.textContent = 'Voice Unavailable';
      btn.dataset.voiceState = 'unavailable';
      return;
    }

    if (voiceConnection.isConnecting || [
      VOICE_CONNECTION_STATE.REQUESTING_MICROPHONE,
      VOICE_CONNECTION_STATE.CREATING_REALTIME_SESSION,
      VOICE_CONNECTION_STATE.CONNECTING
    ].includes(voiceConnection.state)) {
      btn.disabled = true;
      btn.textContent = voiceConnection.state === VOICE_CONNECTION_STATE.REQUESTING_MICROPHONE
        ? 'Allow Microphone'
        : 'Connecting...';
      btn.dataset.voiceState = 'connecting';
    } else if (isVoiceReconnectable()) {
      btn.disabled = false;
      btn.textContent = 'Reconnect Voice';
      btn.dataset.voiceState = 'reconnect';
    } else if (voiceConnection.isConnected && voiceModeEnabled) {
      btn.disabled = false;
      btn.textContent = 'Voice Active — End';
      btn.dataset.voiceState = 'active';
    } else {
      btn.disabled = false;
      btn.textContent = 'Enable Voice';
      btn.dataset.voiceState = 'off';
    }
  }

  function initializeVoiceUi() {
    voiceConnection.remoteAudio = getRemoteAudioElement();

    function handleRemoteAudioEnded() {
      if (realtimeResponseTracker.hasWaitingForAudioDone()) {
        return;
      }

      stopCoachSpeakingVisuals();

      if (voiceConnection.isConnected && voiceModeEnabled && !isRealtimeTurnBusy()) {
        setVoiceConnectionState(VOICE_CONNECTION_STATE.LISTENING);
      }
    }

    voiceConnection.remoteAudio.addEventListener('pause', handleRemoteAudioEnded);
    voiceConnection.remoteAudio.addEventListener('ended', handleRemoteAudioEnded);

    if (!realtimeSupported) {
      setVoiceHelpText('Live voice mode requires WebRTC microphone support. Text chat still works.');
      setVoiceConnectionState(VOICE_CONNECTION_STATE.RECONNECTABLE_ERROR, {
        statusMessage: 'Voice mode is not supported in this browser. Use Chrome or Edge.',
        statusState: 'error'
      });
    } else {
      setVoiceConnectionState(VOICE_CONNECTION_STATE.OFF);
    }

    updateVoiceButtons();
  }

  function getRealtimeResponseMaxOutputTokens() {
    return resolveRealtimeResponseMaxOutputTokens(voiceConnection.sessionInfo);
  }

  function sendRealtimeEvent(type, payload = {}) {
    if (!voiceConnection.dataChannel || voiceConnection.dataChannel.readyState !== 'open') {
      throw new Error('Voice data channel is not ready.');
    }

    voiceConnection.dataChannel.send(JSON.stringify(buildRealtimeEvent(type, payload)));
  }

  function requestRealtimeCoachResponse() {
    if (isRealtimeTurnBusy()) {
      showRealtimeTurnBusyStatus();
      return false;
    }

    markRealtimeResponseCreateRequested();

    try {
      sendRealtimeEvent('response.create', {
        response: {
          max_output_tokens: getRealtimeResponseMaxOutputTokens()
        }
      });
      return true;
    } catch (error) {
      clearRealtimeResponseCreateRequest();
      clearRealtimeTurnLock();
      throw error;
    }
  }

  function getRealtimeErrorMessage(error) {
    return String(error?.message || error || '');
  }

  function isRealtimeActiveResponseError(error) {
    const message = getRealtimeErrorMessage(error).toLowerCase();
    return (
      message.includes('active response') ||
      message.includes('response is still active') ||
      message.includes('response in progress')
    );
  }

  function extractRealtimeActiveResponseId(error) {
    return getRealtimeErrorMessage(error).match(/\bresp_[A-Za-z0-9_-]+\b/)?.[0] || null;
  }

  function handleRealtimeClientTranscriptEvent(event = {}) {
    const transcriptText = extractRealtimeClientTranscriptText(event);

    if (!transcriptText) {
      return false;
    }

    startConversationTimer();
    upsertMessage('client', transcriptText, {
      realtimeItemId: event.item_id || event.item?.id || null,
      transport: 'realtime'
    });
    return true;
  }

  function handleCompletedRealtimeUserTurn(event = {}) {
    const hasTranscript = handleRealtimeClientTranscriptEvent(event);

    if (!hasTranscript || !voiceConnection.isConnected || !voiceModeEnabled) {
      return;
    }

    if (requestRealtimeCoachResponse() && voiceModeEnabled) {
      setVoiceStatus('Waiting for coach reply...', 'idle');
    }
  }

  function commitRealtimeCoachTranscript(responseId, itemId, text, source) {
    const normalizedText = normalizeRealtimeTranscriptText(text);
    const state = getRealtimeResponseState(responseId || null, itemId || null);

    if (!shouldUseRealtimeTranscriptCandidate(state, normalizedText, source)) {
      return state;
    }

    state.transcriptText = normalizedText;
    state.transcriptSource = source;
    state.transcriptSourcePriority = REALTIME_TRANSCRIPT_SOURCE_PRIORITY[source] || 0;

    upsertMessage('coach', normalizedText, {
      realtimeItemId: itemId || null,
      responseId: responseId || null,
      transport: 'realtime'
    });
    applyDiscoveryEvents(inferDiscoveryEventsFromCoachText(normalizedText));

    return state;
  }

  function handleResponseDone(response) {
    if (!response) {
      return;
    }

    const responseStatus = response.status || null;
    const statusDetails = response.status_details || response.incomplete_details || null;
    const statusReason = statusDetails?.reason || null;
    const outputItems = Array.isArray(response.output) ? response.output : [];
    const assistantItems = outputItems.filter(
      (item) => item?.type === 'message' && item.role === 'assistant'
    );
    const isIncompleteResponse = Boolean(responseStatus && responseStatus !== 'completed');

    clearRealtimeResponseCreateRequest();
    markRealtimeTurnActive(response.id || null);

    console.info('Realtime response.done', {
      responseId: response.id || null,
      status: responseStatus,
      reason: statusReason
    });

    if (isIncompleteResponse) {
      const state = getRealtimeResponseState(response.id || null);
      state.finalStatus = responseStatus;
      state.finalReason = statusReason;
      console.warn('Realtime response did not complete cleanly', {
        responseId: response.id || null,
        status: responseStatus,
        reason: statusReason
      });
      setVoiceStatus(getRealtimeResponseErrorMessage(state), 'error');
    }

    if (!assistantItems.length) {
      stopCoachSpeakingVisuals();
      clearRealtimeTurnLock();
      if (isIncompleteResponse) {
        const state = getRealtimeResponseState(response.id || null);
        setVoiceStatus(getRealtimeResponseErrorMessage(state), 'error');
        finalizeRealtimeResponseState(state);
      }
      return;
    }

    const processedStates = [];

    for (const item of assistantItems) {
      const state = getRealtimeResponseState(response.id || null, item.id || null);
      processedStates.push(state);
      markRealtimeTurnActive(response.id || null, item.id || null);
      state.responseDone = true;
      state.finalStatus = responseStatus;
      state.finalReason = statusReason;

      const text = extractTextFromContent(item.content || []);
      if (!text) {
        maybeResumeListeningFromRealtimeState(state);
        continue;
      }

      commitRealtimeCoachTranscript(response.id || null, item.id || null, text, 'response_done');

      if (state.transcriptDone && !state.audioDone) {
        console.warn('Realtime transcript finished before output audio completion', {
          responseId: state.responseId,
          itemId: state.itemId,
          status: state.finalStatus,
          reason: state.finalReason
        });
      }

      maybeResumeListeningFromRealtimeState(state);
    }

    if (isIncompleteResponse) {
      stopCoachSpeakingVisuals();
      clearRealtimeTurnLock();
      for (const state of processedStates) {
        state.audioDone = true;
      }
      setVoiceStatus(
        getRealtimeResponseErrorMessage(processedStates[0] || getRealtimeResponseState(response.id || null)),
        'error'
      );
    }
  }

  function handleRealtimeServerEvent(event) {
    if (appFlowState.conversationEnded) {
      return;
    }

    switch (event.type) {
      case 'session.created':
      case 'session.updated':
        if (voiceConnection.isConnected && voiceModeEnabled && !isRealtimeTurnBusy()) {
          setVoiceConnectionState(VOICE_CONNECTION_STATE.LISTENING);
        }
        break;
      case 'input_audio_buffer.speech_started':
        if (isRealtimeTurnBusy()) {
          console.warn(
            'Realtime speech_started fired while coach audio was playing. Speaker feedback may be reaching the microphone.'
          );
          setVoiceHelpText(VOICE_FEEDBACK_WARNING_TEXT);
          break;
        }

        if (voiceConnection.isConnected && voiceModeEnabled && !isRealtimeTurnBusy()) {
          setVoiceConnectionState(VOICE_CONNECTION_STATE.LISTENING);
        }
        break;
      case 'conversation.item.input_audio_transcription.completed':
      case 'conversation.item.input_audio_transcription.done':
        handleCompletedRealtimeUserTurn(event);
        break;
      case 'conversation.item.created':
      case 'conversation.item.done':
        if (isRealtimeClientItemEvent(event)) {
          handleCompletedRealtimeUserTurn(event);
        }
        break;
      case 'response.output_audio_transcript.done':
      case 'response.audio_transcript.done': {
        markRealtimeTurnActive(event.response_id || null, event.item_id || null);
        const state = commitRealtimeCoachTranscript(
          event.response_id || null,
          event.item_id || null,
          event.transcript,
          'audio_done'
        );
        state.transcriptDone = true;
        break;
      }
      case 'response.output_audio_transcript.delta':
      case 'response.audio_transcript.delta': {
        const state = getRealtimeResponseState(event.response_id || null, event.item_id || null);
        markRealtimeTurnActive(event.response_id || null, event.item_id || null);
        const deltaText = typeof event.delta === 'string' ? event.delta : event.transcript || '';
        if (deltaText) {
          state.transcriptDeltaText = `${state.transcriptDeltaText || ''}${deltaText}`;
          commitRealtimeCoachTranscript(
            event.response_id || null,
            event.item_id || null,
            state.transcriptDeltaText,
            'delta'
          );
        }
        break;
      }
      case 'response.output_audio.delta':
        markRealtimeTurnActive(event.response_id || null, event.item_id || null);
        startCoachSpeakingVisuals();
        break;
      case 'response.output_audio.done': {
        const state = getRealtimeResponseState(event.response_id || null, event.item_id || null);
        markRealtimeTurnActive(event.response_id || null, event.item_id || null);
        state.audioDone = true;
        voiceConnection.audioFallbackPulseUntil = 0;
        maybeResumeListeningFromRealtimeState(state);
        break;
      }
      case 'response.output_item.done': {
        const responseItem = event.item || {};
        const state = getRealtimeResponseState(event.response_id || null, responseItem.id || null);
        markRealtimeTurnActive(event.response_id || null, responseItem.id || null);
        state.outputItemDone = true;
        if (responseItem.status && !state.finalStatus) {
          state.finalStatus = responseItem.status;
        }
        const itemText = extractTextFromContent(responseItem.content || []);
        if (itemText) {
          commitRealtimeCoachTranscript(
            event.response_id || null,
            responseItem.id || null,
            itemText,
            'output_item_done'
          );
        }
        break;
      }
      case 'response.output_text.done':
        commitRealtimeCoachTranscript(
          event.response_id || null,
          event.item_id || null,
          event.text,
          'text_done'
        );
        break;
      case 'response.done':
        handleResponseDone(event.response);
        break;
      case 'error':
        if (isRealtimeActiveResponseError(event.error)) {
          clearRealtimeResponseCreateRequest();
          markRealtimeTurnActive(extractRealtimeActiveResponseId(event.error));
          showRealtimeTurnBusyStatus();
          break;
        }
        clearRealtimeTurnLock();
        stopCoachSpeakingVisuals();
        cleanupVoiceConnection(
          'Voice error: ' + (event.error?.message || 'Unknown voice error.'),
          'error'
        );
        break;
      default:
        break;
    }
  }

  function bindDataChannel(dataChannel) {
    dataChannel.addEventListener('message', function (messageEvent) {
      try {
        const event = JSON.parse(messageEvent.data);
        handleRealtimeServerEvent(event);
      } catch (error) {
        console.error('Could not parse Realtime event', error);
      }
    });

    dataChannel.addEventListener('open', function () {
      if (voiceModeEnabled) {
        setVoiceConnectionState(VOICE_CONNECTION_STATE.LISTENING);
      }
    });

    dataChannel.addEventListener('close', function () {
      if (voiceConnection.isConnected || voiceConnection.isConnecting) {
        cleanupVoiceConnection('Voice disconnected. Reconnect when ready.', 'disconnected');
      }
    });

    dataChannel.addEventListener('error', function () {
      clearRealtimeTurnLock();
      stopCoachSpeakingVisuals();
      cleanupVoiceConnection('Voice data channel error. Try reconnecting.', 'error');
    });
  }

  function bindPeerConnection(peerConnection) {
    peerConnection.addEventListener('track', function (event) {
      const remoteStream =
        event.streams && event.streams[0] ? event.streams[0] : new MediaStream([event.track]);
      voiceConnection.remoteStream = remoteStream;
      voiceConnection.remoteAudio.srcObject = remoteStream;
      startCoachVoiceVisualizer(remoteStream);
      event.track.addEventListener('ended', function () {
        stopCoachVoiceVisualizer();
      });

      voiceConnection.remoteAudio.play().catch(function () {
        return null;
      });
    });

    peerConnection.addEventListener('connectionstatechange', function () {
      if (peerConnection.connectionState === 'connected') {
        if (voiceModeEnabled && !isRealtimeTurnBusy()) {
          setVoiceConnectionState(VOICE_CONNECTION_STATE.LISTENING);
        }
        return;
      }

      if (
        peerConnection.connectionState === 'failed' ||
        peerConnection.connectionState === 'disconnected' ||
        peerConnection.connectionState === 'closed'
      ) {
        if (voiceConnection.isConnected || voiceConnection.isConnecting) {
          cleanupVoiceConnection('Voice disconnected. Reconnect when ready.', 'disconnected');
        }
      }
    });
  }

  function cleanupVoiceConnection(statusMessage, statusState = 'disconnected') {
    const peerConnection = voiceConnection.pc;
    const dataChannel = voiceConnection.dataChannel;
    const localStream = voiceConnection.localStream;
    const finalState = statusState === 'idle'
      ? VOICE_CONNECTION_STATE.OFF
      : statusState === 'error'
        ? VOICE_CONNECTION_STATE.RECONNECTABLE_ERROR
        : VOICE_CONNECTION_STATE.ENDED;

    realtimeResponseTracker.clearStates();
    clearRealtimeTurnLock();
    stopCoachVoiceVisualizer({ closeAudioContext: true });
    voiceConnection.isCoachSpeaking = false;
    voiceConnection.pc = null;
    voiceConnection.dataChannel = null;
    voiceConnection.localStream = null;
    voiceConnection.sessionInfo = null;
    voiceConnection.realtimeResponseCreateRequested = false;

    if (dataChannel) {
      try {
        dataChannel.close();
      } catch (error) {
        console.error('Could not close voice data channel', error);
      }
    }

    if (peerConnection) {
      try {
        peerConnection.close();
      } catch (error) {
        console.error('Could not close voice connection', error);
      }
    }

    if (localStream) {
      for (const track of localStream.getTracks()) {
        track.stop();
      }
    }

    if (voiceConnection.remoteAudio) {
      try {
        voiceConnection.remoteAudio.pause();
      } catch (error) {
        console.error('Could not pause remote audio', error);
      }
      voiceConnection.remoteAudio.srcObject = null;
    }

    setVoiceConnectionState(voiceModeEnabled ? finalState : VOICE_CONNECTION_STATE.OFF, {
      statusMessage: voiceModeEnabled ? statusMessage : 'Voice is off.',
      statusState: voiceModeEnabled ? statusState : 'idle',
      error: statusState === 'error' ? statusMessage : null
    });
  }

  function waitForDataChannelOpen(dataChannel, peerConnection) {
    return new Promise(function (resolve, reject) {
      const timeoutId = window.setTimeout(function () {
        cleanup();
        reject(new Error('Voice connection timed out.'));
      }, 15000);

      function cleanup() {
        window.clearTimeout(timeoutId);
        dataChannel.removeEventListener('open', handleOpen);
        peerConnection.removeEventListener('connectionstatechange', handleStateChange);
      }

      function handleOpen() {
        cleanup();
        resolve();
      }

      function handleStateChange() {
        if (
          peerConnection.connectionState === 'failed' ||
          peerConnection.connectionState === 'closed'
        ) {
          cleanup();
          reject(new Error('Voice connection failed.'));
        }
      }

      if (dataChannel.readyState === 'open') {
        cleanup();
        resolve();
        return;
      }

      dataChannel.addEventListener('open', handleOpen);
      peerConnection.addEventListener('connectionstatechange', handleStateChange);
    });
  }

  async function createRealtimeSessionConfig() {
    const sessionData = getSessionData();
    const scenarioData = getScenarioData();
    const response = await fetch(`${apiBase}/realtime/coach-session`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        session_id: sessionData.session_id,
        scenario_id: getSelectedScenarioId() || scenarioData?.scenario_id || null,
        preview_token: getRequestedPreviewToken(),
        history: getConversationHistory(),
        client_transport: 'webrtc',
        connection_attempt_id: voiceConnection.connectionAttemptId
      })
    });

    if (response.status === 401) {
      await window.AttunementInsightAuth.handleUnauthorized();
      throw new Error('Login required.');
    }

    if (!response.ok) {
      throw new Error(
        await extractErrorMessage(response, 'Could not create a voice session.')
      );
    }

    return response.json();
  }

  function isRealtimeClientSecretExpired(sessionInfo) {
    const expiresAt = Number(sessionInfo?.expires_at);
    return Number.isFinite(expiresAt) && expiresAt > 0 && Date.now() >= expiresAt * 1000;
  }

  async function connectVoiceSession() {
    if (appFlowState.conversationEnded) {
      return;
    }

    if (!realtimeSupported) {
      setVoiceConnectionState(VOICE_CONNECTION_STATE.RECONNECTABLE_ERROR, {
        statusMessage: 'Voice mode is not supported in this browser. Use Chrome or Edge.',
        statusState: 'error'
      });
      return;
    }

    if (!getBackendAvailable()) {
      setVoiceConnectionState(VOICE_CONNECTION_STATE.RECONNECTABLE_ERROR, {
        statusMessage: 'Start the FastAPI backend to use voice mode.',
        statusState: 'error'
      });
      return;
    }

    if (hasActiveVoiceConnection()) {
      return;
    }

    voiceConnection.connectionAttemptId = `voice_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    voiceConnection.startedAt = new Date().toISOString();
    voiceConnection.connectedAt = null;
    voiceConnection.disconnectedAt = null;
    voiceConnection.lastError = null;
    setVoiceHelpText(VOICE_READY_HELP_TEXT);
    setVoiceConnectionState(VOICE_CONNECTION_STATE.REQUESTING_MICROPHONE);
    recordVoiceSessionEvent('connect_started', {
      transport: 'webrtc'
    });

    try {
      const localStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1
        }
      });

      setVoiceConnectionState(VOICE_CONNECTION_STATE.CREATING_REALTIME_SESSION);
      const sessionInfo = await createRealtimeSessionConfig();
      if (isRealtimeClientSecretExpired(sessionInfo)) {
        throw new Error('Voice session token expired before the WebRTC call could start.');
      }

      const peerConnection = new RTCPeerConnection();
      const dataChannel = peerConnection.createDataChannel('oai-events');

      voiceConnection.localStream = localStream;
      voiceConnection.pc = peerConnection;
      voiceConnection.dataChannel = dataChannel;
      setVoiceConnectionState(VOICE_CONNECTION_STATE.CONNECTING, { sessionInfo });

      for (const track of localStream.getTracks()) {
        peerConnection.addTrack(track, localStream);
      }

      bindPeerConnection(peerConnection);
      bindDataChannel(dataChannel);

      const offer = await peerConnection.createOffer();
      await peerConnection.setLocalDescription(offer);

      const sdpResponse = await fetch(
        `${realtimeCallUrl}?model=${encodeURIComponent(sessionInfo.model || 'gpt-realtime-2')}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${sessionInfo.client_secret}`,
            'Content-Type': 'application/sdp'
          },
          body: offer.sdp
        }
      );

      if (!sdpResponse.ok) {
        throw new Error(
          await extractErrorMessage(sdpResponse, 'Could not establish the voice call.')
        );
      }

      const answerSdp = await sdpResponse.text();
      await peerConnection.setRemoteDescription({
        type: 'answer',
        sdp: answerSdp
      });

      await waitForDataChannelOpen(dataChannel, peerConnection);
      startConversationTimer();

      if (voiceModeEnabled) {
        setVoiceConnectionState(VOICE_CONNECTION_STATE.LISTENING);
        recordVoiceSessionEvent('connect_succeeded', {
          model: sessionInfo.model || null,
          voice: sessionInfo.voice || null,
          expires_at: sessionInfo.expires_at || null
        });
      }
    } catch (error) {
      const permissionDenied =
        error?.name === 'NotAllowedError' || error?.name === 'PermissionDeniedError';
      recordVoiceSessionEvent('connect_failed', {
        error_type: error?.name || 'Error',
        message: permissionDenied ? 'Microphone permission was blocked.' : error.message
      });

      cleanupVoiceConnection(
        permissionDenied ? 'Microphone permission was blocked.' : 'Voice error: ' + error.message,
        'error'
      );
    }
  }

  function disconnectVoiceSession(message = 'Voice disconnected.', state = 'disconnected') {
    cleanupVoiceConnection(message, state);
  }

  async function handleVoiceButtonClick() {
    if (appFlowState.conversationEnded) {
      return;
    }

    if (!realtimeSupported) {
      setVoiceConnectionState(VOICE_CONNECTION_STATE.RECONNECTABLE_ERROR, {
        statusMessage: 'Voice mode is not supported in this browser. Use Chrome or Edge.',
        statusState: 'error'
      });
      return;
    }

    if (hasActiveVoiceConnection()) {
      voiceModeEnabled = false;
      disconnectVoiceSession('Voice is off.', 'idle');
    } else {
      voiceModeEnabled = true;
      await connectVoiceSession();
    }

    updateVoiceButtons();
  }

  async function sendRealtimeTextMessage(text) {
    if (!voiceConnection.isConnected) {
      throw new Error('Voice session is not connected.');
    }

    if (isRealtimeTurnBusy()) {
      throw createRealtimeTurnBusyError();
    }

    startConversationTimer();

    const realtimeItemId = `local_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    upsertMessage('client', text, {
      realtimeItemId,
      transport: 'realtime'
    });

    sendRealtimeEvent('conversation.item.create', {
      item: {
        id: realtimeItemId,
        type: 'message',
        role: 'user',
        content: [
          {
            type: 'input_text',
            text
          }
        ]
      }
    });

    requestRealtimeCoachResponse();

    if (voiceModeEnabled) {
      setVoiceStatus('Waiting for coach reply...', 'idle');
    }
  }

  function applyRealtimeTestState(options = {}) {
    if ('isConnected' in options) {
      voiceConnection.isConnected = Boolean(options.isConnected);
    }
    if ('isCoachSpeaking' in options) {
      voiceConnection.isCoachSpeaking = Boolean(options.isCoachSpeaking);
    }
    if ('voiceModeEnabled' in options) {
      voiceModeEnabled = Boolean(options.voiceModeEnabled);
    }
    if (options.sessionInfo) {
      voiceConnection.sessionInfo = options.sessionInfo;
    }
    if (options.dataChannel) {
      voiceConnection.dataChannel = options.dataChannel;
    }
    if (options.state) {
      voiceConnection.state = options.state;
    } else if (voiceConnection.isConnected && voiceModeEnabled) {
      voiceConnection.state = VOICE_CONNECTION_STATE.LISTENING;
    }
    updateVoiceButtons();
  }

  return {
    applyRealtimeTestState,
    disconnectVoiceSession,
    getRealtimeResponseMaxOutputTokens,
    getVoiceConnectionState: () => voiceConnection.state,
    handleRealtimeServerEvent,
    handleVoiceButtonClick,
    hasActiveVoiceConnection,
    initializeVoiceUi,
    isRealtimeTurnBusy,
    isVoiceConnected: () => voiceConnection.isConnected,
    isVoiceModeEnabled: () => voiceModeEnabled,
    sendRealtimeTextMessage,
    setVoiceConnectionState,
    setVoiceHelpText,
    showRealtimeTurnBusyStatus,
    updateVoiceButtons
  };
}
