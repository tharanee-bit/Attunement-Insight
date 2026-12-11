import {
  CONVERSATION_DURATION_SECONDS,
  formatTimerValue
} from './app-session-flow.js';

const TIMER_RING_CIRCUMFERENCE = 238.76;

export function createSessionViewController({
  appFlowState,
  durationSeconds = CONVERSATION_DURATION_SECONDS,
  getConversationTimerElement,
  getConversationView,
  getPrebriefHeading,
  getPrebriefView,
  getSummaryHeading,
  getSummaryView,
  writeSession,
  endConversation
}) {
  let conversationTimerInterval = null;

  function updateTimerDisplay() {
    const timerElement = getConversationTimerElement();
    const timerContainer = timerElement?.closest('.timer-container');
    const timerArc = document.getElementById('timerRingArc');

    if (!timerElement || !timerContainer) {
      return;
    }

    const isUrgent = appFlowState.timerSecondsRemaining <= 60;
    const formattedTime = formatTimerValue(appFlowState.timerSecondsRemaining);
    const progress = appFlowState.timerSecondsRemaining / durationSeconds;
    const dashOffset = TIMER_RING_CIRCUMFERENCE * (1 - progress);

    timerElement.textContent = formattedTime;
    timerElement.classList.toggle('is-urgent', isUrgent);
    timerContainer.classList.toggle('is-urgent', isUrgent);
    timerElement.setAttribute('aria-label', `Time remaining ${formattedTime}`);

    if (timerArc) {
      timerArc.style.strokeDashoffset = dashOffset;
      timerArc.classList.toggle('is-urgent', isUrgent);
    }
  }

  function toggleAppViews(activeView) {
    const views = [
      { name: 'prebrief', element: getPrebriefView() },
      { name: 'conversation', element: getConversationView() },
      { name: 'summary', element: getSummaryView() }
    ];

    for (const view of views) {
      if (!view.element) {
        continue;
      }

      const isActive = view.name === activeView;

      if (isActive) {
        view.element.classList.remove('is-hidden');
        view.element.setAttribute('aria-hidden', 'false');
        requestAnimationFrame(() => {
          view.element.classList.add('is-entering');
          view.element.addEventListener(
            'animationend',
            () => {
              view.element.classList.remove('is-entering');
            },
            { once: true }
          );
        });
      } else {
        view.element.classList.remove('is-entering');
        view.element.classList.add('is-hidden');
        view.element.setAttribute('aria-hidden', 'true');
      }
    }

    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function showPrebriefView({ hasSession = false } = {}) {
    const prebriefHeading = getPrebriefHeading();

    appFlowState.activeView = 'prebrief';
    toggleAppViews('prebrief');

    if (hasSession) {
      writeSession({ refreshUi: false });
    }

    if (prebriefHeading) {
      window.requestAnimationFrame(() => {
        prebriefHeading.focus();
      });
    }
  }

  function showConversationView({ hasSession = false } = {}) {
    appFlowState.activeView = 'conversation';
    toggleAppViews('conversation');

    if (hasSession) {
      writeSession({ refreshUi: false });
    }
  }

  function showSummaryView({ animate = false, hasSession = false } = {}) {
    const summaryHeading = getSummaryHeading();

    appFlowState.activeView = 'summary';
    toggleAppViews('summary');

    if (hasSession) {
      writeSession({ refreshUi: false });
    }

    if (animate) {
      const summaryStage = document.querySelector('.summary-stage');
      if (summaryStage) {
        summaryStage.classList.add('is-revealing');
        setTimeout(() => summaryStage.classList.remove('is-revealing'), 700);
      }
    }

    if (summaryHeading) {
      window.requestAnimationFrame(() => {
        summaryHeading.focus();
      });
    }
  }

  function stopConversationTimer() {
    if (conversationTimerInterval) {
      window.clearInterval(conversationTimerInterval);
      conversationTimerInterval = null;
    }
  }

  function runConversationTimerInterval() {
    conversationTimerInterval = window.setInterval(() => {
      if (appFlowState.conversationEnded) {
        stopConversationTimer();
        return;
      }

      appFlowState.timerSecondsRemaining = Math.max(
        0,
        appFlowState.timerSecondsRemaining - 1
      );
      updateTimerDisplay();
      writeSession({ refreshUi: false });

      if (appFlowState.timerSecondsRemaining === 0) {
        stopConversationTimer();
        endConversation('timeout');
      }
    }, 1000);
  }

  function startConversationTimer() {
    if (appFlowState.timerStarted || appFlowState.conversationEnded) {
      return;
    }

    appFlowState.timerStarted = true;
    updateTimerDisplay();
    writeSession({ refreshUi: false });
    runConversationTimerInterval();
  }

  function resumeConversationTimerIfNeeded() {
    if (
      !appFlowState.timerStarted ||
      appFlowState.conversationEnded ||
      conversationTimerInterval
    ) {
      return;
    }

    updateTimerDisplay();
    runConversationTimerInterval();
  }

  return {
    resumeConversationTimerIfNeeded,
    showConversationView,
    showPrebriefView,
    showSummaryView,
    startConversationTimer,
    stopConversationTimer,
    toggleAppViews,
    updateTimerDisplay
  };
}
