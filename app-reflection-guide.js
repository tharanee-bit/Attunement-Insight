export function createReflectionGuideRenderer({
  buildGuideData,
  escapeHtml,
  getDisplayDomainSummaries,
  getReflectionGuideElement,
  hasGuideSourceData,
  maybeCelebrateGuideItemProgress,
  renderLiveNudgePanel,
  resetMilestoneRewardsForEmptyGuide
}) {
  let lastItemStates = {};

  function resetItemStates() {
    lastItemStates = {};
  }

  function renderEmptyGuide(reflectionGuideBox, previousScrollTop) {
    reflectionGuideBox.innerHTML = `
      <div class="client-guide-inner">
        <div class="client-guide-title">Reflection Guide</div>
        <div class="client-guide-help">
          Keep these broad goals in mind as you continue the session.
        </div>
      </div>
    `;
    reflectionGuideBox.scrollTop = previousScrollTop;
    resetItemStates();
    renderLiveNudgePanel([]);
    resetMilestoneRewardsForEmptyGuide();
  }

  function renderGuide() {
    const reflectionGuideBox = getReflectionGuideElement();

    if (!reflectionGuideBox) {
      return;
    }

    const previousScrollTop = reflectionGuideBox.scrollTop;

    if (!hasGuideSourceData()) {
      renderEmptyGuide(reflectionGuideBox, previousScrollTop);
      return;
    }

    const guideData = buildGuideData();
    const domainSummaryHtml = getDisplayDomainSummaries(guideData.domainBreakdown)
      .map(
        (domain) => `
          <div class="guide-domain-pill">
            <span class="guide-domain-label">${escapeHtml(domain.label)}</span>
            <span class="guide-domain-value">${domain.awarded_points} / ${domain.max_points}</span>
          </div>
        `
      )
      .join('');
    const nextItemStates = {};
    let rewardTriggeredThisRender = false;
    const sectionsHtml = guideData.sections
      .map((section) => {
        const itemsHtml = section.items
          .map((item) => {
            nextItemStates[item.item_id] = item.status_signature;
            const previousStatusSignature = lastItemStates[item.item_id];
            const wasUpdated =
              previousStatusSignature && previousStatusSignature !== item.status_signature;

            if (!rewardTriggeredThisRender) {
              rewardTriggeredThisRender = maybeCelebrateGuideItemProgress(
                item,
                previousStatusSignature
              );
            }

            return `
              <div class="client-guide-item${wasUpdated ? ' client-guide-item-updated' : ''}">
                <div class="client-guide-item-header">
                  <div class="client-guide-badge ${item.status_class}">${escapeHtml(item.reflection_status_label)}</div>
                  <div class="client-guide-item-title">${escapeHtml(item.reflection_label)}</div>
                </div>
                ${
                  item.feedback_text
                    ? `<div class="client-guide-feedback"><strong>${item.status_signature === 'Met' ? 'Covered' : 'Taking shape'}:</strong> ${escapeHtml(item.feedback_text)}</div>`
                    : ''
                }
              </div>
            `;
          })
          .join('');

        return `
          <section class="client-guide-section">
            <div class="client-guide-section-title">${escapeHtml(section.title)}</div>
            ${itemsHtml}
          </section>
        `;
      })
      .join('');

    reflectionGuideBox.innerHTML = `
      <div class="client-guide-inner">
        <div class="client-guide-title">Reflection Guide</div>
        <div class="client-guide-help">
          Keep these broad goals in mind as you continue the session.
        </div>
        <div class="guide-domain-summary" aria-label="Reflective and communication progress">
          ${domainSummaryHtml}
        </div>
        ${sectionsHtml}
      </div>
    `;

    reflectionGuideBox.scrollTop = previousScrollTop;
    renderLiveNudgePanel(guideData.scoredSections || []);
    lastItemStates = nextItemStates;
  }

  return {
    renderGuide,
    resetItemStates
  };
}

export function createReflectionGuideScoreRefresher({
  applyLocalScore,
  applyScoreResponse,
  buildTranscriptSignature,
  fetchScore,
  getSessionData,
  hasClientMessages,
  hasFreshLlmScore,
  isBackendAvailable,
  logRefreshError = console.warn
}) {
  let refreshRequestId = 0;
  let refreshInFlight = false;
  let refreshQueued = false;

  async function refresh({ force = false, markFinal = false } = {}) {
    if (!isBackendAvailable() || !getSessionData() || !hasClientMessages()) {
      return false;
    }

    const requestedSignature = buildTranscriptSignature();
    if (!force && hasFreshLlmScore()) {
      return true;
    }

    const requestId = ++refreshRequestId;

    try {
      const scoreData = await fetchScore(requestedSignature);
      if (requestId !== refreshRequestId && !force) {
        return false;
      }

      return applyScoreResponse(scoreData, requestedSignature, { markFinal });
    } catch (error) {
      if (error?.isAuthError) {
        throw error;
      }
      logRefreshError('Reflection guide score refresh failed', error);
      return false;
    }
  }

  async function runQueuedRefresh() {
    if (refreshInFlight) {
      refreshQueued = true;
      return false;
    }

    refreshInFlight = true;
    let applied = false;

    try {
      do {
        refreshQueued = false;
        const startingSignature = buildTranscriptSignature();
        const refreshed = await refresh({ force: true });
        applied = refreshed || applied;

        if (buildTranscriptSignature() !== startingSignature) {
          refreshQueued = true;
        }
      } while (refreshQueued && getSessionData() && hasClientMessages());
    } finally {
      refreshInFlight = false;
    }

    return applied;
  }

  function queueRefresh() {
    applyLocalScore();
    void runQueuedRefresh().catch((error) => {
      logRefreshError('Reflection guide score refresh failed', error);
    });
  }

  return {
    queueRefresh,
    refresh,
    runQueuedRefresh
  };
}
