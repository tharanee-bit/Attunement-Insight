import {
  contextHasPhrase,
  contextHasToken,
  createClientCorpus,
  evaluateItemConceptMatch,
  getItemDomain,
  matchesConcept,
  normalizeMatcherText
} from './client-matchers.js';

export const ITEM_DOMAIN_LABELS = {
  reflective: 'Concept Understanding',
  communication: 'Reflection Quality'
};

export function createEmptyDomainSummary(domainKey) {
  return {
    key: domainKey,
    label: ITEM_DOMAIN_LABELS[domainKey],
    awarded_points: 0,
    max_points: 0,
    met_count: 0,
    close_count: 0,
    not_yet_count: 0
  };
}

export function buildDomainBreakdownFromSectionScores(sectionScores = []) {
  const domainBreakdown = {
    reflective: createEmptyDomainSummary('reflective'),
    communication: createEmptyDomainSummary('communication')
  };

  for (const section of sectionScores) {
    for (const item of section.items || []) {
      const domainKey = getItemDomain(item, section);
      const domainSummary = domainBreakdown[domainKey] || domainBreakdown.reflective;

      domainSummary.awarded_points += item.awarded_points || 0;
      domainSummary.max_points += item.max_points || 0;

      if (item.status_label === 'Met') {
        domainSummary.met_count += 1;
      } else if (item.status_label === 'Partial') {
        domainSummary.close_count += 1;
      } else {
        domainSummary.not_yet_count += 1;
      }
    }
  }

  return domainBreakdown;
}

export function createReflectionGuideScoring({
  getClientMessages,
  getEvaluationData,
  getReflectionGuideStatusConfig
}) {
  function getStatusClass(awardedPoints, maxPoints) {
    if (awardedPoints >= maxPoints && maxPoints > 0) {
      return getReflectionGuideStatusConfig('met').statusClass;
    }

    if (awardedPoints > 0) {
      return getReflectionGuideStatusConfig('partial').statusClass;
    }

    return getReflectionGuideStatusConfig('notYet').statusClass;
  }

  function getStatusLabel(awardedPoints, maxPoints) {
    if (awardedPoints >= maxPoints && maxPoints > 0) {
      return getReflectionGuideStatusConfig('met').statusLabel;
    }

    if (awardedPoints > 0) {
      return getReflectionGuideStatusConfig('partial').statusLabel;
    }

    return getReflectionGuideStatusConfig('notYet').statusLabel;
  }

  function getLearnerInput(learnerInput) {
    return learnerInput || getClientMessages();
  }

  function findEvidenceQuotes(itemConceptMatch, learnerInput) {
    const learnerCorpus = createClientCorpus(getLearnerInput(learnerInput));
    const evidenceQuotes = learnerCorpus.messages
      .map((message) => {
        const matchedInThisMessage = itemConceptMatch.matchedConcepts
          .filter((concept) =>
            matchesConcept(message.context, {
              rules:
                itemConceptMatch.concepts.find((itemConcept) => itemConcept.id === concept.id)
                  ?.rules || []
            })
          )
          .map((concept) => concept.label);

        if (!matchedInThisMessage.length) {
          return null;
        }

        return {
          text: message.text,
          keywords: matchedInThisMessage,
          score: matchedInThisMessage.length
        };
      })
      .filter(Boolean)
      .sort((left, right) => right.score - left.score)
      .slice(0, 2)
      .map(({ text, keywords }) => ({
        text,
        keywords
      }));

    return evidenceQuotes;
  }

  function semanticTextMatches(context, patterns) {
    return patterns.some((pattern) => {
      if (pattern instanceof RegExp) {
        return pattern.test(context.normalized_text);
      }

      return contextHasPhrase(context, pattern) || contextHasToken(context, pattern);
    });
  }

  function findSemanticEvidenceMessage(learnerCorpus, patterns) {
    return learnerCorpus.messages.find((message) => semanticTextMatches(message.context, patterns));
  }

  function createSemanticScoreResult(
    item,
    section,
    statusLabel,
    evidenceMessage,
    matchedLabel,
    contentNote
  ) {
    const maxPoints = item.max_points || 0;
    const awardedPoints =
      statusLabel === 'Met' ? maxPoints : statusLabel === 'Partial' ? Math.ceil(maxPoints / 2) : 0;

    return {
      domain: getItemDomain(item, section),
      awarded_points: awardedPoints,
      matched_keywords: awardedPoints > 0 ? [matchedLabel] : [],
      missing_keywords: awardedPoints > 0 ? [] : [matchedLabel],
      evidence_quotes:
        awardedPoints > 0 && evidenceMessage
          ? [{ text: evidenceMessage.text, keywords: [matchedLabel] }]
          : [],
      status_label: statusLabel,
      status_class:
        statusLabel === 'Met'
          ? 'status-met'
          : statusLabel === 'Partial'
            ? 'status-partial'
            : 'status-notyet',
      content_note: contentNote
    };
  }

  function scoreSemanticReflectionItem(item, learnerInput, section = null) {
    const learnerCorpus = createClientCorpus(getLearnerInput(learnerInput));
    const itemSignature = normalizeMatcherText(
      `${item.item_id || ''} ${item.title || ''} ${(item.scoring_keywords || []).join(' ')}`
    );
    const isPatternItem = /pattern|body|signal|feeling|feel|emotion|catastrophe|overthinking/.test(
      itemSignature
    );
    const isActionItem = /next|action|step|practice|try|write|ask|grounded/.test(itemSignature);
    const isBalancedItem = /evidence|balanced|reframe|another way|also true/.test(itemSignature);
    const isValuesNameItem = /names?_?value|personal value|chosen value/.test(itemSignature);
    const isValueGoalItem = /value_vs_goal|distinguish|separate|goal|outcome|quality|how i want/.test(
      itemSignature
    );
    const isValuesTradeoffItem = /decision|choice|commitment|tradeoff|pressure|applies?/.test(
      itemSignature
    );
    const isValuesActionItem =
      /values?[-_ ]?aligned|tiny action|action/.test(itemSignature) &&
      /value|aligned|tiny/.test(itemSignature);
    const isStressThoughtItem =
      !isPatternItem &&
      !isActionItem &&
      !isBalancedItem &&
      /stress|thought|situation|worry|afraid|job|market/.test(itemSignature);

    const stressThoughtPatterns = [
      'worry',
      'worried',
      'stress',
      'stressful',
      'afraid',
      'anxious',
      'thought',
      'situation',
      'job',
      'market',
      'secure',
      'security',
      'what if',
      /\bmight lose\b/,
      /\blose (my )?job\b/,
      /\bfelt true\b/
    ];
    const evidenceSupportPatterns = [
      'evidence',
      'support',
      'supports',
      'feedback',
      'boss',
      'leader',
      'because',
      'secure',
      'security',
      /\bgood things?\b/,
      /\bpeople like me\b/,
      /\bmarket is tough\b/,
      /\bfairly secure\b/
    ];
    const balancedViewPatterns = [
      'balanced',
      'reframe',
      'another way',
      'also true',
      'both',
      'but',
      'also',
      /\bmarket is tough\b.*\bsecure\b/,
      /\btough\b.*\bbut\b/,
      /\bbut\b.*\bsecure\b/,
      /\bnot ignoring\b/
    ];
    const patternSignalPatterns = [
      'catastrophe',
      'catastrophizing',
      'worst case',
      'always',
      'never',
      'assume',
      'overthinking',
      'feel',
      'feeling',
      'felt',
      'body',
      'worried',
      'anxious',
      /\bscale\b/,
      /\b(one|two|three|four|five|six|seven|eight|nine|ten)\b/,
      /\b[1-9]\s*(out of|\/)\s*10\b/
    ];
    const groundedActionPatterns = [
      'next',
      'step',
      'ask',
      'write',
      'jot',
      'reread',
      'pause',
      'try',
      'practice',
      'today',
      'later',
      'optional tool',
      'next time',
      /\bi can\b.*\b(ask|write|jot|try|practice|reread)\b/,
      /\bi will\b.*\b(ask|write|jot|try|practice|reread)\b/
    ];
    const valueNamePatterns = [
      'value',
      'values',
      'curiosity',
      'learning',
      'growth',
      'creativity',
      'connection',
      'honesty',
      'courage',
      'kindness',
      'integrity',
      'autonomy',
      'clarity',
      'exploration',
      /\bintellectual curiosity\b/
    ];
    const valueGoalPatterns = [
      'goal',
      'outcome',
      'result',
      'quality',
      'project',
      'topic',
      'mastery',
      /\blearn more\b/,
      /\bartificial intelligence\b/,
      /\bai\b/,
      /\bbuild(?:ing)?\b/,
      /\bwiki\b/,
      /\bprototype\b/,
      /\bparticular result\b/,
      /\bhow i want\b/
    ];
    const valuesTradeoffPatterns = [
      'decision',
      'choice',
      'commitment',
      'tradeoff',
      'pressure',
      'unsure',
      /\bnot sure\b/,
      /\beven if\b/,
      /\bunder pressure\b/,
      /\bwant to learn\b/,
      /\bi think\b.*\bbuild(?:ing)?\b/,
      /\bprobably\b.*\bbuild(?:ing)?\b/
    ];
    const broadValuesActionPatterns = [
      'action',
      'step',
      'do',
      'try',
      'practice',
      'today',
      'later',
      /\blearn more\b/,
      /\bbuild(?:ing)?\b/,
      /\bread\b/,
      /\bdraft\b/,
      /\bwrite\b/,
      /\bquestion\b/,
      /\bthis week\b/,
      /\bnext time\b/
    ];
    const specificValuesActionPatterns = [
      'wiki',
      'prototype',
      'draft',
      'write',
      'read',
      'question',
      /\bllm wiki\b/,
      /\bfirst entry\b/,
      /\bshort article\b/,
      /\bbuilding an?\b/,
      /\bi (?:will|can|want to|think probably|think)\b.*\b(build|draft|write|read|try|practice|ask)\b/
    ];

    if (isValuesNameItem) {
      const evidenceMessage = findSemanticEvidenceMessage(learnerCorpus, valueNamePatterns);
      if (evidenceMessage) {
        return createSemanticScoreResult(
          item,
          section,
          'Met',
          evidenceMessage,
          'personal value',
          'You named a personal value clearly enough to guide the reflection.'
        );
      }
    }

    if (isValueGoalItem) {
      const valueMessage = findSemanticEvidenceMessage(learnerCorpus, valueNamePatterns);
      const goalMessage = findSemanticEvidenceMessage(learnerCorpus, valueGoalPatterns);
      const evidenceMessage = goalMessage || valueMessage;
      if (evidenceMessage) {
        return createSemanticScoreResult(
          item,
          section,
          valueMessage && goalMessage ? 'Met' : 'Partial',
          evidenceMessage,
          'value and goal distinction',
          valueMessage && goalMessage
            ? 'You started separating the value from the outcome or project.'
            : 'You named part of the value-goal distinction.'
        );
      }
    }

    if (isValuesTradeoffItem) {
      const valueMessage = findSemanticEvidenceMessage(learnerCorpus, valueNamePatterns);
      const tradeoffMessage = findSemanticEvidenceMessage(learnerCorpus, valuesTradeoffPatterns);
      const actionMessage = findSemanticEvidenceMessage(learnerCorpus, broadValuesActionPatterns);
      const evidenceMessage = tradeoffMessage || actionMessage || valueMessage;
      if (evidenceMessage) {
        return createSemanticScoreResult(
          item,
          section,
          valueMessage && (tradeoffMessage || actionMessage) ? 'Met' : 'Partial',
          evidenceMessage,
          'value applied to a tradeoff',
          valueMessage && (tradeoffMessage || actionMessage)
            ? 'You connected the value to the choice in front of you.'
            : 'You started applying the reflection to the decision or pressure.'
        );
      }
    }

    if (isValuesActionItem) {
      const specificMessage = findSemanticEvidenceMessage(learnerCorpus, specificValuesActionPatterns);
      if (specificMessage) {
        return createSemanticScoreResult(
          item,
          section,
          'Met',
          specificMessage,
          'values-aligned action',
          'You chose a concrete action that can express the value.'
        );
      }

      const actionMessage = findSemanticEvidenceMessage(learnerCorpus, broadValuesActionPatterns);
      if (actionMessage) {
        return createSemanticScoreResult(
          item,
          section,
          'Partial',
          actionMessage,
          'values-aligned action',
          'You named a direction that can become a values-aligned next step.'
        );
      }
    }

    if (isStressThoughtItem) {
      const evidenceMessage = findSemanticEvidenceMessage(learnerCorpus, stressThoughtPatterns);
      if (evidenceMessage) {
        return createSemanticScoreResult(
          item,
          section,
          'Met',
          evidenceMessage,
          'stressful thought or situation',
          'You named the thought or situation clearly enough to work with it.'
        );
      }
    }

    if (isBalancedItem) {
      const balancedMessage = findSemanticEvidenceMessage(learnerCorpus, balancedViewPatterns);
      if (balancedMessage) {
        return createSemanticScoreResult(
          item,
          section,
          'Met',
          balancedMessage,
          'balanced evidence or support',
          'You brought both the hard part and the stabilizing evidence into view.'
        );
      }

      const evidenceMessage = findSemanticEvidenceMessage(learnerCorpus, evidenceSupportPatterns);
      if (evidenceMessage) {
        return createSemanticScoreResult(
          item,
          section,
          'Partial',
          evidenceMessage,
          'supporting evidence',
          'You named real evidence that can help balance the thought.'
        );
      }
    }

    if (isPatternItem) {
      const evidenceMessage = findSemanticEvidenceMessage(learnerCorpus, patternSignalPatterns);
      if (evidenceMessage) {
        const isExplicitPattern = semanticTextMatches(evidenceMessage.context, [
          'catastrophe',
          'catastrophizing',
          'worst case',
          'body',
          'feeling',
          'feel',
          'overthinking'
        ]);
        return createSemanticScoreResult(
          item,
          section,
          isExplicitPattern ? 'Met' : 'Partial',
          evidenceMessage,
          'thought pattern or body signal',
          isExplicitPattern
            ? 'You named the pattern, feeling, or body signal directly.'
            : 'You tracked the intensity of the thought as it shifted.'
        );
      }
    }

    if (isActionItem) {
      const evidenceMessage = findSemanticEvidenceMessage(learnerCorpus, groundedActionPatterns);
      if (evidenceMessage) {
        const isSpecificAction = semanticTextMatches(evidenceMessage.context, [
          'ask',
          'write',
          'jot',
          'reread',
          'try',
          'practice',
          'today',
          'next time',
          /\bi can\b.*\b(ask|write|jot|try|practice|reread)\b/,
          /\bi will\b.*\b(ask|write|jot|try|practice|reread)\b/
        ]);
        return createSemanticScoreResult(
          item,
          section,
          isSpecificAction ? 'Met' : 'Partial',
          evidenceMessage,
          'grounded next action',
          isSpecificAction
            ? 'You chose a grounded next action.'
            : 'You started turning the reflection into an optional tool.'
        );
      }
    }

    return null;
  }

  function buildContentNote(item, awardedPoints, maxPoints, matchedKeywords, missingKeywords, section = null) {
    const domain = getItemDomain(item, section);

    if (awardedPoints >= maxPoints && maxPoints > 0) {
      return domain === 'communication'
        ? 'Client reflected on this clearly and supportively.'
        : 'Client adequately demonstrated this concept target.';
    }

    if (awardedPoints > 0) {
      return domain === 'communication'
        ? 'Client showed some helpful reflection, but the explanation or structure was incomplete.'
        : 'Client showed the right reflective intent, but coverage of this target was still incomplete.';
    }

    if (missingKeywords.length) {
      return (
        'Client did not yet clearly demonstrate this item. Consider exploring: ' +
        missingKeywords.slice(0, 3).join(', ') +
        '.'
      );
    }

    return 'Client did not yet demonstrate this item.';
  }

  function scoreKeywordItem(item, learnerInput, section = null) {
    const semanticScore = scoreSemanticReflectionItem(item, learnerInput, section);
    if (semanticScore) {
      return semanticScore;
    }

    const itemConceptMatch = evaluateItemConceptMatch(item, learnerInput, section);
    const concepts = itemConceptMatch.concepts;
    const minimumMatches = itemConceptMatch.minimumMatches || 1;

    if (!concepts.length) {
      return {
        domain: getItemDomain(item, section),
        awarded_points: 0,
        matched_keywords: [],
        missing_keywords: [],
        evidence_quotes: [],
        status_label: 'Not yet demonstrated',
        status_class: 'status-notyet',
        content_note: 'No scoring keywords were configured for this item.'
      };
    }

    const matchedKeywords = itemConceptMatch.matchedConcepts.map((concept) => concept.label);
    const missingKeywords = itemConceptMatch.missingConcepts.map((concept) => concept.label);
    const ratio = Math.min(itemConceptMatch.matchCount / minimumMatches, 1);
    const awardedPoints = Math.round(ratio * item.max_points);
    const evidenceQuotes = findEvidenceQuotes(itemConceptMatch, learnerInput);
    const statusLabel = getStatusLabel(awardedPoints, item.max_points);
    const statusClass = getStatusClass(awardedPoints, item.max_points);
    const contentNote = buildContentNote(
      item,
      awardedPoints,
      item.max_points,
      matchedKeywords,
      missingKeywords,
      section
    );

    return {
      domain: itemConceptMatch.domain,
      awarded_points: awardedPoints,
      matched_keywords: matchedKeywords,
      missing_keywords: missingKeywords,
      evidence_quotes: evidenceQuotes,
      status_label: statusLabel,
      status_class: statusClass,
      content_note: contentNote
    };
  }

  function buildSessionScoreData() {
    const evaluationData = getEvaluationData();

    if (!evaluationData) {
      return {
        totalScore: 0,
        maxScore: 0,
        sectionScores: [],
        domainBreakdown: {
          reflective: createEmptyDomainSummary('reflective'),
          communication: createEmptyDomainSummary('communication')
        },
        metCount: 0,
        closeCount: 0,
        notYetCount: 0
      };
    }

    const learnerCorpus = createClientCorpus(getClientMessages());
    const maxScore = evaluationData.max_points || 0;
    const sectionScores = [];
    const domainBreakdown = {
      reflective: createEmptyDomainSummary('reflective'),
      communication: createEmptyDomainSummary('communication')
    };
    let totalScore = 0;
    let metCount = 0;
    let closeCount = 0;
    let notYetCount = 0;

    for (const section of evaluationData.sections || []) {
      let sectionAwarded = 0;
      const scoredItems = [];

      for (const item of section.items || []) {
        const itemResult = scoreKeywordItem(item, learnerCorpus, section);
        const domainSummary = domainBreakdown[itemResult.domain];
        sectionAwarded += itemResult.awarded_points;
        domainSummary.awarded_points += itemResult.awarded_points;
        domainSummary.max_points += item.max_points || 0;

        if (itemResult.status_label === 'Met') {
          metCount += 1;
          domainSummary.met_count += 1;
        } else if (itemResult.status_label === 'Partial') {
          closeCount += 1;
          domainSummary.close_count += 1;
        } else {
          notYetCount += 1;
          domainSummary.not_yet_count += 1;
        }

        scoredItems.push({
          item_id: item.item_id,
          title: item.title,
          section_id: section.section_id,
          section_title: section.title,
          domain: itemResult.domain,
          max_points: item.max_points,
          awarded_points: itemResult.awarded_points,
          matched_keywords: itemResult.matched_keywords,
          missing_keywords: itemResult.missing_keywords,
          evidence_quotes: itemResult.evidence_quotes,
          status_label: itemResult.status_label,
          status_class: itemResult.status_class,
          content_note: itemResult.content_note
        });
      }

      totalScore += sectionAwarded;

      sectionScores.push({
        section_id: section.section_id,
        title: section.title,
        max_points: section.max_points,
        awarded_points: sectionAwarded,
        items: scoredItems
      });
    }

    return {
      totalScore,
      maxScore,
      sectionScores,
      domainBreakdown,
      metCount,
      closeCount,
      notYetCount
    };
  }

  return {
    buildSessionScoreData,
    getStatusClass,
    getStatusLabel,
    scoreKeywordItem
  };
}
