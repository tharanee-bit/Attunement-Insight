export function formatAttemptDateTime(dateLike) {
  const date = new Date(dateLike);
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  }).format(date);
}

export function formatAttemptDate(dateLike) {
  const date = new Date(dateLike);
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric'
  }).format(date);
}

export function formatAttemptResult(attempt) {
  return `${attempt.score} / ${attempt.max_score} (${Math.round(attempt.percent * 100)}%)`;
}

export function formatDomainMasteryPercent(domainMastery) {
  if (domainMastery?.percent === null || domainMastery?.percent === undefined) {
    return '';
  }

  return `${Math.round(domainMastery.percent * 100)}%`;
}

export function formatSessionHistoryDate(isoString) {
  const date = new Date(isoString);
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  const isToday =
    date.getDate() === today.getDate() &&
    date.getMonth() === today.getMonth() &&
    date.getFullYear() === today.getFullYear();
  const isYesterday =
    date.getDate() === yesterday.getDate() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getFullYear() === yesterday.getFullYear();

  if (isToday) {
    return 'Today';
  }

  if (isYesterday) {
    return 'Yesterday';
  }

  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function createProgressRenderer({
  createUnavailableDomainMastery,
  escapeHtml,
  getIntentForScenarioId,
  normalizeDomainMastery
}) {
  function renderAttemptDomainMasteryPills(attempt) {
    const domainMastery = normalizeDomainMastery(
      attempt?.domain_mastery,
      attempt?.domain_breakdown
    );

    return `
      <div class="progress-domain-pill-group" aria-label="Concept and reflection mastery">
        ${['reflective', 'communication']
          .map((domainKey) => {
            const domain = domainMastery[domainKey] || createUnavailableDomainMastery(domainKey);
            const detail = domain.unavailable ? domain.tier_label : formatDomainMasteryPercent(domain);

            return `
              <div class="progress-domain-pill${domain.unavailable ? ' is-unavailable' : ''}">
                <span class="progress-domain-pill-label">${escapeHtml(domain.label)}</span>
                <span class="progress-domain-pill-value">${escapeHtml(detail)}</span>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  }

  function renderCompactAttemptList(attempts, emptyMessage, options = {}) {
    const showScenarioTitle = Boolean(options.showScenarioTitle);

    if (!attempts.length) {
      return `<div class="progress-empty-state">${escapeHtml(emptyMessage)}</div>`;
    }

    return `
      <div class="progress-attempt-list">
        ${attempts
          .map(
            (attempt) => `
              <article class="progress-attempt-row">
                <div class="progress-attempt-main">
                  <div class="progress-attempt-score">${escapeHtml(formatAttemptResult(attempt))}</div>
                  <div class="progress-attempt-meta">
                    ${
                      showScenarioTitle
                        ? `${escapeHtml(attempt.scenario_title || attempt.scenario_id)} · `
                        : ''
                    }${escapeHtml(formatAttemptDateTime(attempt.completed_at))}
                  </div>
                  ${renderAttemptDomainMasteryPills(attempt)}
                </div>
                <div class="progress-tier-pill">${escapeHtml(
                  attempt.mastery_tier?.label || 'Unrated'
                )}</div>
              </article>
            `
          )
          .join('')}
      </div>
    `;
  }

  function renderClearScenarioHistoryButton(isDisabled) {
    return `
      <button
        class="secondary-button progress-clear-history-button danger-button"
        type="button"
        data-action="clear-scenario-history"
        ${isDisabled ? 'disabled' : ''}
      >
        Clear scenario history
      </button>
    `;
  }

  function renderVariantProgressRows(variantSummary) {
    return `
      <div class="variant-progress-list" aria-label="Session variation progress">
        ${variantSummary.variants
          .map(
            (variation) => `
              <div class="variant-progress-row">
                <div class="variant-progress-row-main">
                  <div class="variant-progress-row-label">${escapeHtml(variation.label)}</div>
                  ${
                    variation.isCurrentRun
                      ? '<div class="variant-progress-row-meta">This reflection</div>'
                      : ''
                  }
                </div>
                <div class="variant-progress-row-status${
                  variation.cleared ? ' is-cleared' : ''
                }">
                  ${variation.cleared ? 'Cleared' : 'Not yet cleared'}
                </div>
              </div>
            `
          )
          .join('')}
      </div>
    `;
  }

  function renderPrebriefVariantProgress(variantSummary) {
    if (!variantSummary.isVisible) {
      return '';
    }

    const clearedNames = variantSummary.clearedVariants
      .map((variation) => variation.label)
      .join(', ');

    return `
      <div class="progress-mini-column progress-variant-card progress-variant-card-prebrief">
        <div class="progress-mini-title">Session variations</div>
        <div class="progress-variant-summary">
          ${variantSummary.clearedCount} of ${variantSummary.totalVariants} session variation${
            variantSummary.totalVariants === 1 ? '' : 's'
          } cleared
        </div>
        ${
          variantSummary.currentVariationLabel
            ? `
              <div class="progress-variant-current">
                This reflection: <strong>${escapeHtml(variantSummary.currentVariationLabel)}</strong>
              </div>
            `
            : ''
        }
        ${
          clearedNames
            ? `
              <div class="progress-variant-cleared">
                Cleared so far: ${escapeHtml(clearedNames)}
              </div>
            `
            : '<div class="progress-empty-state">No session variations cleared yet in this browser.</div>'
        }
        ${
          variantSummary.remainingCount > 0
            ? '<div class="progress-variant-hint">More reflection contexts remain.</div>'
            : ''
        }
      </div>
    `;
  }

  function renderPrebriefLastTakeaway(latestAttempt) {
    const takeaway = latestAttempt?.takeaway;
    if (!takeaway || typeof takeaway !== 'object') {
      return '';
    }

    const insight = String(takeaway.insight || '').trim();
    const tinyAction = String(takeaway.tiny_action || '').trim();
    const tryIt = String(takeaway.try_it || '').trim();

    if (!insight && !tinyAction && !tryIt) {
      return '';
    }

    return `
      <div class="prebrief-section prebrief-last-takeaway">
        <div class="prebrief-section-title">Last time you left with</div>
        <div class="takeaway-mini-grid">
          ${
            insight
              ? `
                <div class="takeaway-mini-item">
                  <div class="takeaway-mini-label">Insight</div>
                  <div>${escapeHtml(insight)}</div>
                </div>
              `
              : ''
          }
          ${
            tinyAction
              ? `
                <div class="takeaway-mini-item">
                  <div class="takeaway-mini-label">Tiny action</div>
                  <div>${escapeHtml(tinyAction)}</div>
                </div>
              `
              : ''
          }
          ${
            tryIt
              ? `
                <div class="takeaway-mini-item">
                  <div class="takeaway-mini-label">Try it</div>
                  <div>${escapeHtml(tryIt)}</div>
                </div>
              `
              : ''
          }
        </div>
      </div>
    `;
  }

  function renderPrebriefProgressModule({
    allScenarioSummary,
    practiceCheckinHtml = '',
    scenarioSummary,
    variantSummary
  }) {
    const bestAttempt = scenarioSummary.personalBest;
    const latestAttempt = scenarioSummary.latestAttempt;
    const trend = scenarioSummary.trend;
    const canClearScenarioHistory = Boolean(
      scenarioSummary.attemptsCompleted || variantSummary.clearedCount
    );

    return `
      <div class="prebrief-section">
        <div class="prebrief-section-title">Your progress in this browser</div>
        <div class="progress-panel progress-panel-prebrief">
          <div class="progress-panel-topline">
            <div class="progress-panel-label">Local personal history only</div>
            <div class="progress-panel-actions">
              <div class="progress-panel-subtle">This browser only. No account sync.</div>
              ${renderClearScenarioHistoryButton(!canClearScenarioHistory)}
            </div>
          </div>

          <div class="progress-stat-grid">
            <div class="progress-stat-card">
              <div class="progress-stat-label">Strongest reflection</div>
              <div class="progress-stat-value">
                ${escapeHtml(bestAttempt ? formatAttemptResult(bestAttempt) : 'No completed reflection yet')}
              </div>
            </div>
            <div class="progress-stat-card">
              <div class="progress-stat-label">This week</div>
              <div class="progress-stat-value">${scenarioSummary.thisWeekCount} attempt${scenarioSummary.thisWeekCount === 1 ? '' : 's'}</div>
            </div>
            <div class="progress-stat-card">
              <div class="progress-stat-label">Trend</div>
              <div class="progress-stat-value">${escapeHtml(trend.label)}</div>
            </div>
          </div>

          <div class="progress-mini-columns">
            <div class="progress-mini-column">
              <div class="progress-mini-title">This scenario</div>
              ${renderCompactAttemptList(
                scenarioSummary.recentAttempts.slice(0, 3),
                'Complete your first reflection run to start this scenario history.'
              )}
            </div>
            <div class="progress-mini-column">
              <div class="progress-mini-title">Across all scenarios</div>
              ${renderCompactAttemptList(
                allScenarioSummary.recentAttempts,
                'Your recent reflection runs across scenarios will appear here.',
                { showScenarioTitle: true }
              )}
            </div>
            ${renderPrebriefVariantProgress(variantSummary)}
          </div>
        </div>
      </div>
      ${renderPrebriefLastTakeaway(latestAttempt)}
      ${practiceCheckinHtml}
    `;
  }

  function renderMasteryTierHistory(history) {
    if (!history.length) {
      return '<div class="progress-empty-state">Mastery tiers will appear after completed scored reflections.</div>';
    }

    return `
      <div class="mastery-tier-history">
        ${history
          .map(
            (entry) => `
              <div class="mastery-tier-row">
                <div class="mastery-tier-row-main">
                  <div class="progress-attempt-meta">${escapeHtml(formatAttemptDate(entry.completed_at))} · ${Math.round(entry.percent * 100)}%</div>
                  ${renderAttemptDomainMasteryPills(entry)}
                </div>
                <div class="progress-tier-pill">${escapeHtml(entry.label)}</div>
              </div>
            `
          )
          .join('')}
      </div>
    `;
  }

  function renderSummaryProgressPanel({
    progressSummary,
    variantClearCount = 0
  }) {
    const bestAttempt = progressSummary.personalBest;
    const latestAttempt = progressSummary.latestAttempt;
    const trend = progressSummary.trend;
    const attemptsLabel = `${progressSummary.thisWeekCount} this week`;
    const canClearScenarioHistory = Boolean(
      progressSummary.attemptsCompleted || variantClearCount
    );

    return `
      <section class="progress-panel progress-panel-summary" aria-label="Personal progress in this browser">
        <div class="progress-panel-topline">
          <div>
            <div class="progress-panel-label">Your progress in this browser</div>
            <div class="progress-panel-copy">
              Personal history stored locally in this browser only. No shared leaderboard or account sync yet.
            </div>
          </div>
          <div class="progress-panel-actions">
            <div class="progress-panel-subtle">${progressSummary.attemptsCompleted} completed reflection${progressSummary.attemptsCompleted === 1 ? '' : 's'}</div>
            ${renderClearScenarioHistoryButton(!canClearScenarioHistory)}
          </div>
        </div>

        <div class="progress-stat-grid">
          <div class="progress-stat-card">
            <div class="progress-stat-label">Strongest reflection</div>
            <div class="progress-stat-value">
              ${escapeHtml(bestAttempt ? formatAttemptResult(bestAttempt) : 'No completed reflection yet')}
            </div>
            <div class="progress-stat-meta">
              ${escapeHtml(bestAttempt ? bestAttempt.mastery_tier?.label || 'Unrated' : 'First reflection pending')}
            </div>
          </div>
          <div class="progress-stat-card">
            <div class="progress-stat-label">Latest reflection</div>
            <div class="progress-stat-value">
              ${escapeHtml(latestAttempt ? formatAttemptResult(latestAttempt) : 'No completed reflection yet')}
            </div>
            <div class="progress-stat-meta">
              ${escapeHtml(latestAttempt ? formatAttemptDateTime(latestAttempt.completed_at) : 'Finish a reflection to populate history')}
            </div>
          </div>
          <div class="progress-stat-card">
            <div class="progress-stat-label">This week</div>
            <div class="progress-stat-value">${escapeHtml(attemptsLabel)}</div>
            <div class="progress-stat-meta">${escapeHtml(trend.detail)}</div>
          </div>
          <div class="progress-stat-card progress-stat-card-trend">
            <div class="progress-stat-label">Improvement trend</div>
            <div class="progress-stat-value">${escapeHtml(trend.label)}</div>
            <div class="progress-stat-meta">${escapeHtml(trend.detail)}</div>
          </div>
        </div>

        <div class="progress-detail-grid">
          <div class="progress-detail-card">
            <div class="progress-detail-title">Recent reflections</div>
            ${renderCompactAttemptList(
              progressSummary.recentAttempts,
              'Recent reflections will appear here after this browser records completed reflections.'
            )}
          </div>
          <div class="progress-detail-card">
            <div class="progress-detail-title">Mastery tier history</div>
            ${renderMasteryTierHistory(progressSummary.masteryTierHistory)}
          </div>
        </div>
      </section>
    `;
  }

  function renderSummaryVariantProgressCard(variantSummary) {
    if (!variantSummary.isVisible) {
      return '';
    }

    return `
      <section class="summary-variant-card" aria-label="Session variation progress">
        <div class="summary-variant-card-header">
          <div>
            <div class="summary-variant-kicker">Session variations</div>
            <div class="summary-variant-title">
              ${variantSummary.clearedCount} of ${variantSummary.totalVariants} session variation${
                variantSummary.totalVariants === 1 ? '' : 's'
              } cleared
            </div>
          </div>
          ${
            variantSummary.newlyCleared
              ? '<div class="summary-variant-callout">New variant cleared</div>'
              : ''
          }
        </div>
        ${
          variantSummary.currentVariationLabel
            ? `
              <div class="summary-variant-current">
                This reflection: <strong>${escapeHtml(variantSummary.currentVariationLabel)}</strong>
              </div>
            `
            : ''
        }
        ${renderVariantProgressRows(variantSummary)}
        ${
          variantSummary.remainingCount > 0
            ? `
              <div class="summary-variant-hint">
                More reflection contexts remain. A replay can help you compare how the same core scenario unfolds in another context.
              </div>
            `
            : ''
        }
      </section>
    `;
  }

  function renderSessionHistory(attempts) {
    if (!attempts.length) {
      return '<div class="session-history-empty">No completed sessions yet. Finish your first session to see history here.</div>';
    }

    const grouped = new Map();
    for (const attempt of attempts) {
      const dateKey = formatSessionHistoryDate(attempt.completed_at);
      if (!grouped.has(dateKey)) {
        grouped.set(dateKey, []);
      }
      grouped.get(dateKey).push(attempt);
    }

    return [...grouped.entries()].map(([dateLabel, dayAttempts]) => `
      <div class="session-history-day">
        <div class="session-history-day-label">${escapeHtml(dateLabel)}</div>
        <div class="session-history-day-items">
          ${dayAttempts.map((attempt) => {
            const intent = getIntentForScenarioId(attempt.scenario_id);
            const insight = attempt.takeaway?.insight;
            const tier = attempt.mastery_tier?.label || '';
            const pct = attempt.percent != null ? Math.round(attempt.percent * 100) : null;
            return `
              <article class="session-history-card">
                <div class="session-history-card-top">
                  <div class="session-history-card-title">${escapeHtml(attempt.scenario_title || attempt.scenario_id || 'Session')}</div>
                  ${tier ? `<div class="session-history-card-tier">${escapeHtml(tier)}${pct != null ? ` · ${pct}%` : ''}</div>` : ''}
                </div>
                ${intent ? `<div class="session-history-card-intent">${intent.icon || ''} ${escapeHtml(intent.label)}</div>` : ''}
                ${insight ? `<div class="session-history-card-insight">"${escapeHtml(insight)}"</div>` : ''}
              </article>
            `;
          }).join('')}
        </div>
      </div>
    `).join('');
  }

  return {
    renderAttemptDomainMasteryPills,
    renderClearScenarioHistoryButton,
    renderCompactAttemptList,
    renderPrebriefProgressModule,
    renderPrebriefVariantProgress,
    renderSessionHistory,
    renderSummaryProgressPanel,
    renderSummaryVariantProgressCard,
    renderVariantProgressRows
  };
}
