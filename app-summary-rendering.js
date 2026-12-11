export function calculateScorePercent(score, maxScore) {
  if (!maxScore) {
    return 0;
  }

  return score / maxScore;
}

export function formatScorePercent(score, maxScore) {
  return `${Math.round(calculateScorePercent(score, maxScore) * 100)}%`;
}

export function getMasteryTier(percent) {
  if (percent >= 1) {
    return {
      label: 'Complete Reflection',
      context: '100% of available points captured this run.',
      threshold_key: 'complete_reflection'
    };
  }

  if (percent >= 0.9) {
    return {
      label: 'Honors',
      context: '90% to 99% of available points captured.',
      threshold_key: 'honors'
    };
  }

  if (percent >= 0.75) {
    return {
      label: 'Strong Progress',
      context: '75% to 89% of available points captured.',
      threshold_key: 'strong_pass'
    };
  }

  if (percent >= 0.6) {
    return {
      label: 'Growing Foundation',
      context: '60% to 74% of available points captured.',
      threshold_key: 'pass'
    };
  }

  return {
    label: 'Still building',
    context: 'A steady foundation starts around 60% of available reflection points.',
    threshold_key: 'not_yet_passing'
  };
}

export function normalizeTakeawayArtifact(takeaway) {
  if (!takeaway || typeof takeaway !== 'object') {
    return null;
  }

  const insight = String(takeaway.insight || '').trim();
  const tinyAction = String(takeaway.tiny_action || takeaway.tinyAction || '').trim();
  const tryIt = String(takeaway.try_it || takeaway.tryIt || '').trim();

  if (!insight && !tinyAction && !tryIt) {
    return null;
  }

  return {
    insight,
    tiny_action: tinyAction,
    try_it: tryIt
  };
}

export function createSummaryRenderer({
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
  getScenarioData,
  getScoreBoxElement,
  getSessionData,
  getSummaryHeroElement,
  getVariantProgressSummaryForCurrentScenario,
  itemDomainLabels,
  renderReflectionSummary,
  renderSummaryProgressPanel,
  renderSummaryVariantProgressCard,
  resetConversationFlow
}) {
  function buildOverallContentSummary() {
    const sessionData = getSessionData();
    const sections = sessionData?.section_scores || [];
    const allItems = sections.flatMap((section) => section.items || []);
    const metItems = allItems.filter((item) => item.status_label === 'Met');
    const partialItems = allItems.filter((item) => item.status_label === 'Partial');
    const notYetItems = allItems.filter((item) => item.status_label === 'Not yet demonstrated');
    const scorePercent = sessionData?.max_score ? sessionData.final_score / sessionData.max_score : 0;

    const sectionRatios = sections.map((section) => ({
      title: section.title,
      ratio: section.max_points ? section.awarded_points / section.max_points : 0
    }));

    const strongestSection = [...sectionRatios].sort((a, b) => b.ratio - a.ratio)[0];
    const weakestSection = [...sectionRatios].sort((a, b) => a.ratio - b.ratio)[0];

    let overallImpression = 'Limited evidence was available to support scoring.';

    if (scorePercent >= 0.8) {
      overallImpression =
        'This reflection showed strong skill practice: the concept, real example, and next step were well connected.';
    } else if (scorePercent >= 0.5) {
      overallImpression =
        'This reflection captured several useful insights, with room to make the thought, balanced view, or next action clearer.';
    } else {
      overallImpression =
        'This reflection is still early: the next pass can focus on naming the thought, checking it fairly, and choosing one small action.';
    }

    if (strongestSection && weakestSection) {
      overallImpression +=
        ' Strongest area: ' +
        strongestSection.title +
        '. Weakest area: ' +
        weakestSection.title +
        '.';
    }

    const strengths = metItems.length
      ? metItems.slice(0, 3).map((item) => item.title)
      : partialItems.slice(0, 3).map((item) => item.title + ' (partial)');

    const gaps = notYetItems.length
      ? notYetItems.slice(0, 3).map((item) => item.title)
      : partialItems.slice(0, 3).map((item) => item.title);

    let nextStep =
      'Continue the reflection by naming the situation, thought, feeling or body signal, balanced view, and one tiny next action.';

    if (notYetItems.length) {
      const firstGap = notYetItems[0];
      const targets = (firstGap.missing_keywords || []).slice(0, 3);

      if (targets.length) {
        nextStep =
          'Next time, practice ' +
          firstGap.title.toLowerCase() +
          ' by naming: ' +
          targets.join(', ') +
          '.';
      } else {
        nextStep =
          'Next time, bring in ' + firstGap.title.toLowerCase() + ' earlier in the session.';
      }
    }

    return {
      overallImpression,
      strengths: strengths.length ? strengths : ['The reflection has a starting point to build from.'],
      gaps: gaps.length ? gaps : ['No major next-focus areas identified.'],
      nextStep
    };
  }

  function getPersonalBestSummary(progressSummary, currentScore, currentPercent) {
    const record = progressSummary?.personalBest;

    if (!record) {
      return {
        message: 'Finish one reflection to set a starting point for this scenario.',
        tone: 'starting-point',
        comparisonLabel: 'Growth marker',
        comparisonValue: 'First reflection pending',
        replayTitle: 'Build on this reflection next time.'
      };
    }

    const bestScore = Number.isFinite(record.score) ? record.score : currentScore;
    const bestPercent = Number.isFinite(record.percent) ? record.percent : currentPercent;
    const pointsAway = Math.max(0, bestScore - currentScore);

    if (progressSummary?.lastResultType === 'benchmark') {
      return {
        message: 'Starting point saved. Your next reflection has a clear place to begin.',
        tone: 'starting-point',
        comparisonLabel: 'Strongest reflection',
        comparisonValue: `${bestScore} / ${record.max_score} (${Math.round(bestPercent * 100)}%)`,
        replayTitle: 'Build on this reflection next time.'
      };
    }

    if (progressSummary?.lastResultType === 'new_best') {
      return {
        message: 'Clear growth recorded. This reflection captured more of the practice.',
        tone: 'celebration',
        comparisonLabel: 'Strongest reflection',
        comparisonValue: `${bestScore} / ${record.max_score} (${Math.round(bestPercent * 100)}%)`,
        replayTitle: 'Keep building while the scenario is still fresh.'
      };
    }

    if (progressSummary?.lastResultType === 'matched_best') {
      return {
        message: 'You are holding steady. One small adjustment can deepen the next reflection.',
        tone: 'matched',
        comparisonLabel: 'Strongest reflection',
        comparisonValue: `${bestScore} / ${record.max_score} (${Math.round(bestPercent * 100)}%)`,
        replayTitle: 'Try one focused replay to deepen the practice.'
      };
    }

    return {
      message: `There is room to deepen this reflection by ${pointsAway} point${pointsAway === 1 ? '' : 's'}.`,
      tone: 'growth',
      comparisonLabel: 'Strongest reflection',
      comparisonValue: `${bestScore} / ${record.max_score} (${Math.round(bestPercent * 100)}%)`,
      replayTitle: 'Try one focused replay to deepen the practice.'
    };
  }

  function buildNearMissPriorities(sectionScores = []) {
    const rankedItems = sectionScores
      .flatMap((section) => section.items || [])
      .map((item) => {
        const recoverablePoints = Math.max(0, (item.max_points || 0) - (item.awarded_points || 0));
        const missingKeywords = Array.isArray(item.missing_keywords) ? item.missing_keywords : [];

        return {
          ...item,
          recoverablePoints,
          missingKeywords,
          partialPriority: item.status_label === 'Partial' ? 1 : 0,
          keywordPriority: missingKeywords.length ? 1 : 0
        };
      })
      .filter((item) => item.recoverablePoints > 0)
      .sort((left, right) => {
        if (right.recoverablePoints !== left.recoverablePoints) {
          return right.recoverablePoints - left.recoverablePoints;
        }

        if (right.partialPriority !== left.partialPriority) {
          return right.partialPriority - left.partialPriority;
        }

        if (right.keywordPriority !== left.keywordPriority) {
          return right.keywordPriority - left.keywordPriority;
        }

        return (right.max_points || 0) - (left.max_points || 0);
      })
      .slice(0, 3);

    return rankedItems.map((item) => {
      const guidance = getFocusGuidanceForItem(item);

      return {
        item_id: item.item_id,
        title: guidance.title,
        sectionTitle: item.section_title || '',
        recoverablePoints: item.recoverablePoints,
        statusLabel: item.status_label,
        focusText: guidance.summaryFocus
      };
    });
  }

  function getPracticePlanFromSummary(overallSummary) {
    const sessionData = getSessionData();
    const scenarioData = getScenarioData();
    const nearMisses = buildNearMissPriorities(sessionData?.section_scores || []);
    const firstFocus = nearMisses[0]?.focusText || overallSummary.nextStep;
    const currentConcept =
      getResolvedSessionScenarioContext().coaching_concept ||
      scenarioData?.coaching_concept ||
      'this concept';

    return {
      tinyAction:
        firstFocus ||
        `Try one two-minute reflection on ${currentConcept} before the end of the day.`,
      likelyBarrier:
        'The most likely barrier is staying abstract. Anchor the practice in one real situation, thought, body signal, or cue.',
      reminderPhrase: `Pause, notice the thought, check what else is true, choose one tiny step.`
    };
  }

  function getMostUsefulClientReflection() {
    const clientMessages = getClientMessages()
      .map((message) => String(message.text || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean);

    if (!clientMessages.length) {
      return '';
    }

    const scoredMessages = clientMessages.map((text) => {
      let score = Math.min(text.length, 180);
      if (/\b(i noticed|i realize|i realised|i think|i feel|i want|i need|i can|next time|try|pause|value|habit|breath)\b/i.test(text)) {
        score += 80;
      }
      if (/\b(because|when|before|after|instead|but|so)\b/i.test(text)) {
        score += 30;
      }
      return { text, score };
    });

    return scoredMessages.sort((left, right) => right.score - left.score)[0].text;
  }

  function buildTakeawayArtifact(overallSummary) {
    const scenarioData = getScenarioData();
    const context = getResolvedSessionScenarioContext();
    const concept = context.coaching_concept || scenarioData?.coaching_concept || 'this practice';
    const practicePlan = getPracticePlanFromSummary(overallSummary);
    const reflection = getMostUsefulClientReflection();
    const shortenedReflection =
      reflection.length > 150
        ? `${reflection.slice(0, 147).replace(/\s+\S*$/, '').trim()}...`
        : reflection;

    return normalizeTakeawayArtifact({
      insight:
        shortenedReflection ||
        `I understand ${concept} better when I connect it to one real moment.`,
      tiny_action: practicePlan.tinyAction,
      try_it: 'Try it once today or tomorrow in one ordinary moment.'
    });
  }

  function ensureSessionTakeaway(overallSummary) {
    const sessionData = getSessionData();
    const existingTakeaway = normalizeTakeawayArtifact(sessionData?.takeaway);
    if (existingTakeaway) {
      sessionData.takeaway = existingTakeaway;
      return existingTakeaway;
    }

    const takeaway = buildTakeawayArtifact(overallSummary || buildOverallContentSummary());
    sessionData.takeaway = takeaway;
    return takeaway;
  }

  function renderTakeawayCard(takeaway) {
    const normalizedTakeaway = normalizeTakeawayArtifact(takeaway);
    if (!normalizedTakeaway) {
      return '';
    }

    return `
      <section class="takeaway-card" aria-label="Session takeaway">
        <div class="takeaway-card-header">
          <div>
            <div class="takeaway-kicker">Takeaway</div>
            <div class="takeaway-title">One insight, one practice, one tiny next step.</div>
          </div>
        </div>
        <div class="takeaway-grid">
          <div class="takeaway-item">
            <div class="takeaway-label">Insight</div>
            <div>${escapeHtml(normalizedTakeaway.insight)}</div>
          </div>
          <div class="takeaway-item">
            <div class="takeaway-label">Practice</div>
            <div>${escapeHtml(normalizedTakeaway.tiny_action)}</div>
          </div>
          <div class="takeaway-item">
            <div class="takeaway-label">Next step</div>
            <div>${escapeHtml(normalizedTakeaway.try_it)}</div>
          </div>
        </div>
      </section>
    `;
  }

  function renderPracticePlanCard(overallSummary) {
    const practicePlan = getPracticePlanFromSummary(overallSummary);

    return `
      <section class="practice-plan-card" aria-label="Practice plan">
        <div class="practice-plan-header">
          <div>
            <div class="practice-plan-kicker">Practice plan</div>
            <div class="practice-plan-title">Carry one balanced insight into the next real moment.</div>
          </div>
          <div class="practice-plan-export-actions">
            <button class="secondary-button" type="button" data-action="export-journal">Download</button>
            <button class="secondary-button" type="button" data-action="copy-journal">Copy</button>
          </div>
        </div>
        <div class="practice-plan-grid">
          <div class="practice-plan-item">
            <div class="practice-plan-label">Tiny next action</div>
            <div>${escapeHtml(practicePlan.tinyAction)}</div>
          </div>
          <div class="practice-plan-item">
            <div class="practice-plan-label">Likely barrier</div>
            <div>${escapeHtml(practicePlan.likelyBarrier)}</div>
          </div>
          <div class="practice-plan-item">
            <div class="practice-plan-label">Reminder phrase</div>
            <div>${escapeHtml(practicePlan.reminderPhrase)}</div>
          </div>
        </div>
      </section>
    `;
  }

  function buildJournalExportText() {
    const sessionData = getSessionData();
    const scenarioData = getScenarioData();
    const context = getResolvedSessionScenarioContext();
    const overallSummary =
      sessionData?.final_score === null || sessionData?.final_score === undefined
        ? null
        : buildOverallContentSummary();
    const practicePlan = overallSummary ? getPracticePlanFromSummary(overallSummary) : null;
    const takeaway = overallSummary ? ensureSessionTakeaway(overallSummary) : null;
    const transcriptLines = (sessionData?.messages || [])
      .filter((message) => message.role === 'client' || message.role === 'coach')
      .map((message) => {
        const speaker =
          message.role === 'client'
            ? 'Client'
            : context.coach_name || scenarioData?.coach_profile?.name || 'Coach';
        return `${speaker}: ${message.text}`;
      });

    return [
      'A.ttunement I.nsight Reflection Journal',
      `Scenario: ${context.title || scenarioData?.title || 'Untitled scenario'}`,
      `Concept: ${context.coaching_concept || scenarioData?.coaching_concept || 'Not specified'}`,
      `Completed: ${new Date().toLocaleString()}`,
      '',
      'Summary',
      overallSummary?.overallImpression || 'Summary is available after scoring.',
      '',
      'Takeaway',
      takeaway ? `Insight: ${takeaway.insight}` : 'Insight: Finish the session to generate a takeaway.',
      takeaway ? `Tiny action: ${takeaway.tiny_action}` : '',
      takeaway ? `Try it: ${takeaway.try_it}` : '',
      '',
      'Practice Plan',
      practicePlan ? `Tiny next action: ${practicePlan.tinyAction}` : 'Tiny next action: Finish the session to generate a practice plan.',
      practicePlan ? `Likely barrier: ${practicePlan.likelyBarrier}` : '',
      practicePlan ? `Reminder phrase: ${practicePlan.reminderPhrase}` : '',
      '',
      'Transcript',
      transcriptLines.length ? transcriptLines.join('\n\n') : 'No transcript messages yet.'
    ]
      .filter((line, index, lines) => line || lines[index - 1] !== '')
      .join('\n');
  }

  async function copyJournalToClipboard(buttonEl) {
    const journalText = buildJournalExportText();
    try {
      await navigator.clipboard.writeText(journalText);
      if (buttonEl instanceof HTMLElement) {
        const original = buttonEl.textContent;
        buttonEl.textContent = 'Copied!';
        setTimeout(() => {
          buttonEl.textContent = original;
        }, 2000);
      }
    } catch {
      window.prompt('Copy the text below:', journalText);
    }
  }

  function exportJournalFromCurrentSession() {
    const journalText = buildJournalExportText();
    const blob = new Blob([journalText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const scenarioId = getResolvedSummaryScenarioId().replace(/[^a-z0-9_-]+/gi, '_');
    link.href = url;
    link.download = `${scenarioId || 'reflection'}_journal.txt`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function renderReplayHero() {
    const sessionData = getSessionData();
    const summaryHero = getSummaryHeroElement();

    if (!summaryHero) {
      return;
    }

    if (sessionData?.final_score === null || sessionData?.final_score === undefined) {
      summaryHero.innerHTML = `
        <div class="summary-hero-card summary-hero-placeholder">
            <div class="summary-hero-kicker">Reflection summary</div>
            <div class="summary-hero-title">Your insight and next practice will appear when the session is scored.</div>
        </div>
      `;
      return;
    }

    const currentScore = sessionData.final_score;
    const maxScore = sessionData.max_score;
    const currentPercent = calculateScorePercent(currentScore, maxScore);
    const masteryTier = getMasteryTier(currentPercent);
    const domainMastery = buildDomainMasteryFromBreakdown(
      sessionData?.domain_breakdown ||
        buildDomainBreakdownFromSectionScores(sessionData?.section_scores || [])
    );
    const progressSummary = getProgressSummaryForCurrentScenario();
    const personalBestSummary = getPersonalBestSummary(progressSummary, currentScore, currentPercent);
    const variantSummary = getVariantProgressSummaryForCurrentScenario();
    const nearMisses = buildNearMissPriorities(sessionData.section_scores || []);

    summaryHero.innerHTML = `
      <div class="summary-hero-card">
        <div class="summary-hero-topline">
          <div>
            <div class="summary-hero-kicker">Reflection summary</div>
            <div class="summary-hero-title">${escapeHtml(personalBestSummary.replayTitle)}</div>
          </div>
          <div class="summary-tier-badge">${escapeHtml(masteryTier.label)}</div>
        </div>

        <div class="summary-domain-pill-group" aria-label="Concept and reflection mastery">
          ${['reflective', 'communication']
            .map((domainKey) => {
              const domain = domainMastery[domainKey] || createUnavailableDomainMastery(domainKey);
              const detail = domain.unavailable
                ? domain.tier_label
                : `${formatDomainMasteryPercent(domain)} · ${domain.tier_label}`;

              return `
                <div class="summary-domain-pill${domain.unavailable ? ' is-unavailable' : ''}">
                  <div class="summary-domain-pill-label">${escapeHtml(domain.label)}</div>
                  <div class="summary-domain-pill-value">${escapeHtml(detail)}</div>
                </div>
              `;
            })
            .join('')}
        </div>

        <div class="summary-hero-score-grid">
          <div class="summary-hero-score-block">
            <div class="summary-hero-label">This reflection</div>
            <div class="summary-hero-score">${currentScore} / ${maxScore}</div>
            <div class="summary-hero-subtext">${formatScorePercent(currentScore, maxScore)} this reflection</div>
          </div>
          <div class="summary-hero-score-block">
            <div class="summary-hero-label">${escapeHtml(personalBestSummary.comparisonLabel)}</div>
            <div class="summary-hero-score">${escapeHtml(personalBestSummary.comparisonValue)}</div>
            <div class="summary-hero-subtext">${escapeHtml(masteryTier.context)}</div>
          </div>
        </div>

        <div class="summary-message-pill summary-message-pill-${escapeHtml(personalBestSummary.tone)}">
          ${escapeHtml(personalBestSummary.message)}
        </div>

        ${renderSummaryVariantProgressCard(variantSummary)}

        <div class="summary-near-miss-section">
          <div class="summary-near-miss-header">
            <div class="summary-near-miss-title">Highest-value next focus</div>
            <div class="summary-near-miss-subtitle">These broad prompts show where the next reflection or real-world practice may feel stronger. The fuller breakdown below keeps the detailed scoring evidence.</div>
          </div>
          ${
            nearMisses.length
              ? `
                <div class="summary-near-miss-grid">
                  ${nearMisses
                    .map(
                      (item) => `
                        <article class="summary-near-miss-card">
                          <div class="summary-near-miss-card-top">
                            <div>
                              <div class="summary-near-miss-item">${escapeHtml(item.title)}</div>
                              <div class="summary-near-miss-meta">${escapeHtml(item.sectionTitle)} · ${escapeHtml(item.statusLabel)}</div>
                            </div>
                            <div class="summary-near-miss-points">Practice focus</div>
                          </div>
                          <div class="summary-near-miss-focus">${escapeHtml(item.focusText)}</div>
                        </article>
                      `
                    )
                    .join('')}
                </div>
              `
              : `
                <div class="summary-near-miss-empty">
                  No clear next-focus prompts remain because this run already covered the major areas.
                </div>
              `
          }
        </div>

        <div class="summary-restart-area">
          <div class="summary-restart-copy">
            The next reflection can turn this insight into steadier practice. Restart when you want another guided practice with the same concept.
          </div>
          <button class="primary-button" id="restartScenarioButton" type="button">Restart Scenario</button>
        </div>
      </div>
    `;

    const restartButton = document.getElementById('restartScenarioButton');
    if (restartButton) {
      restartButton.addEventListener('click', resetConversationFlow);
    }
  }

  function renderDiscoverySummarySection() {
    const sessionData = getSessionData();
    const surfacedDiscoveries = Array.isArray(sessionData?.surfaced_discoveries)
      ? sessionData.surfaced_discoveries.filter(Boolean)
      : [];

    if (!surfacedDiscoveries.length) {
      return '';
    }

    return `
      <section class="discovery-summary-section" aria-label="Discoveries surfaced this run">
        <div class="discovery-summary-header">
          <div class="discovery-summary-kicker">Discoveries surfaced this run</div>
          <div class="discovery-summary-copy">
            These details emerged during the client reflection in this session.
          </div>
        </div>
        <div class="discovery-summary-list">
          ${surfacedDiscoveries
            .map(
              (discovery) => `
                <article class="discovery-summary-card">
                  <div class="discovery-summary-label">${escapeHtml(discovery.summary_label)}</div>
                  <div class="discovery-summary-text">${escapeHtml(discovery.summary_text)}</div>
                </article>
              `
            )
            .join('')}
        </div>
      </section>
    `;
  }

  function renderScoreSummary() {
    const sessionData = getSessionData();
    const scoreBox = getScoreBoxElement();
    renderReflectionSummary();

    if (sessionData?.final_score === null || sessionData?.final_score === undefined) {
      renderReplayHero();
      scoreBox.innerHTML =
        'Scoring summary will appear after the conversation ends.';
      return;
    }

    let metCount = 0;
    let partialCount = 0;
    let notYetCount = 0;

    for (const section of sessionData.section_scores || []) {
      for (const item of section.items || []) {
        if (item.status_label === 'Met') {
          metCount += 1;
        } else if (item.status_label === 'Partial') {
          partialCount += 1;
        } else {
          notYetCount += 1;
        }
      }
    }

    const overallSummary = buildOverallContentSummary();
    const takeaway = ensureSessionTakeaway(overallSummary);
    const domainBreakdown =
      sessionData?.domain_breakdown || buildDomainBreakdownFromSectionScores(sessionData.section_scores || []);
    const progressSummary = getProgressSummaryForCurrentScenario();
    renderReplayHero();

    let html = `
      ${renderSummaryProgressPanel(progressSummary)}
      ${renderDiscoverySummarySection()}
      ${renderTakeawayCard(takeaway)}
      ${renderPracticePlanCard(overallSummary)}
        <div class="score-total">Reflection coverage: ${sessionData.final_score} / ${sessionData.max_score}</div>
      <div class="score-summary-grid">
        <div class="summary-stat">
          <div class="summary-stat-label">Items Met</div>
          <div class="summary-stat-value">${metCount}</div>
        </div>
        <div class="summary-stat">
          <div class="summary-stat-label">Items Partial</div>
          <div class="summary-stat-value">${partialCount}</div>
        </div>
        <div class="summary-stat">
          <div class="summary-stat-label">Items Not Yet</div>
          <div class="summary-stat-value">${notYetCount}</div>
        </div>
        <div class="summary-stat">
          <div class="summary-stat-label">Client Turns</div>
          <div class="summary-stat-value">${getClientMessages().length}</div>
        </div>
      </div>

      <div class="domain-summary-grid" aria-label="Reflective and communication score breakdown">
        ${getDisplayDomainSummaries(domainBreakdown)
          .map(
            (domain) => `
              <div class="domain-summary-card">
                <div class="domain-summary-title">${escapeHtml(domain.label)}</div>
                <div class="domain-summary-score">${domain.awarded_points} / ${domain.max_points}</div>
                <div class="domain-summary-meta">
                  Met ${domain.met_count} · In progress ${domain.close_count} · Not yet ${domain.not_yet_count}
                </div>
              </div>
            `
          )
          .join('')}
      </div>

      <div class="content-summary">
        <div class="content-summary-title">Overall Reflection Summary</div>
        <div class="content-summary-impression">${escapeHtml(overallSummary.overallImpression)}</div>
        <div class="content-summary-grid">
          <div class="content-summary-card">
            <div class="content-summary-card-title">Strengths</div>
            <ul class="content-summary-list">
              ${overallSummary.strengths.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}
            </ul>
          </div>
          <div class="content-summary-card">
            <div class="content-summary-card-title">Still Building</div>
            <ul class="content-summary-list">
              ${overallSummary.gaps.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}
            </ul>
          </div>
          <div class="content-summary-card content-next-step">
            <div class="content-summary-card-title">Recommended Next Step</div>
            <div>${escapeHtml(overallSummary.nextStep)}</div>
          </div>
        </div>
      </div>
    `;

    for (const section of sessionData.section_scores || []) {
      html += `
        <div class="score-section">
          <div class="score-section-title">${escapeHtml(section.title)}: ${section.awarded_points} / ${section.max_points}</div>
      `;

      for (const item of section.items || []) {
        const matchedText = item.matched_keywords.length
          ? item.matched_keywords.join(', ')
          : 'No clear supporting evidence yet.';
        const missingText = item.missing_keywords.length
          ? item.missing_keywords.slice(0, 5).join(', ')
          : 'No major gaps identified.';
        const evidenceText = item.evidence_quotes.length
          ? item.evidence_quotes.map((quote) => '"' + escapeHtml(quote.text) + '"').join('<br>')
          : 'No client quote clearly supported this item yet.';

        html += `
          <div class="score-item">
            <div class="score-item-header">
              <div class="score-item-title">${escapeHtml(item.title)}</div>
              <div class="status-badge ${escapeHtml(item.status_class)}">${escapeHtml(item.status_label)}</div>
            </div>
            <div class="score-item-meta">Score: ${item.awarded_points} / ${item.max_points}</div>
            <div class="score-item-meta">${escapeHtml(itemDomainLabels[getItemDomain(item, section)])}</div>
            <div class="score-item-line"><strong>Content note:</strong> ${escapeHtml(item.content_note)}</div>
            <div class="score-item-line"><strong>Observed evidence:</strong> ${escapeHtml(matchedText)}</div>
            <div class="score-item-line"><strong>Still to demonstrate:</strong> ${escapeHtml(missingText)}</div>
            <div class="score-item-line"><strong>Client transcript evidence:</strong><br>${evidenceText}</div>
          </div>
        `;
      }

      html += '</div>';
    }

    scoreBox.innerHTML = html;
  }

  return {
    buildJournalExportText,
    buildNearMissPriorities,
    buildOverallContentSummary,
    copyJournalToClipboard,
    ensureSessionTakeaway,
    exportJournalFromCurrentSession,
    getPracticePlanFromSummary,
    renderDiscoverySummarySection,
    renderPracticePlanCard,
    renderReplayHero,
    renderScoreSummary,
    renderTakeawayCard
  };
}
