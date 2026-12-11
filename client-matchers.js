const KEYWORD_CONCEPT_KEY_MAP = {
  present: 'present_moment_awareness',
  awareness: 'present_moment_awareness',
  mindful: 'present_moment_awareness',
  mindfulness: 'present_moment_awareness',
  thought: 'stress_thought_signal',
  worry: 'stress_thought_signal',
  worried: 'stress_thought_signal',
  stress: 'stress_thought_signal',
  stressful: 'stress_thought_signal',
  afraid: 'stress_thought_signal',
  situation: 'stress_thought_signal',
  evidence: 'balanced_evidence_signal',
  supports: 'balanced_evidence_signal',
  support: 'balanced_evidence_signal',
  feedback: 'balanced_evidence_signal',
  secure: 'balanced_evidence_signal',
  because: 'balanced_evidence_signal',
  but: 'balanced_evidence_signal',
  both: 'balanced_evidence_signal',
  later: 'next_steps_signal',
  jot: 'next_steps_signal',
  reread: 'next_steps_signal',
  notice: 'noticing_signal',
  noticed: 'noticing_signal',
  body: 'embodied_detail',
  breath: 'embodied_detail',
  feeling: 'emotion_detail',
  emotion: 'emotion_detail',
  barrier: 'barrier_awareness',
  hard: 'barrier_awareness',
  practice: 'practice_intention',
  try: 'practice_intention',
  pause: 'practice_intention',
  value: 'values_clarity',
  values: 'values_clarity',
  curiosity: 'values_clarity',
  learning: 'values_clarity',
  growth: 'values_clarity',
  creativity: 'values_clarity',
  connection: 'values_clarity',
  honesty: 'values_clarity',
  courage: 'values_clarity',
  kindness: 'values_clarity',
  important: 'values_clarity',
  goal: 'value_goal_distinction',
  outcome: 'value_goal_distinction',
  quality: 'value_goal_distinction',
  decision: 'values_tradeoff',
  choice: 'values_tradeoff',
  commitment: 'values_tradeoff',
  tradeoff: 'values_tradeoff',
  pressure: 'values_tradeoff',
  build: 'values_aligned_action',
  building: 'values_aligned_action',
  draft: 'values_aligned_action',
  read: 'values_aligned_action',
  wiki: 'values_aligned_action',
  reframe: 'balanced_reframe',
  balanced: 'balanced_reframe',
  affirmation: 'self_supportive_language',
  affirmations: 'self_supportive_language',
  kind: 'self_supportive_language',
  habit: 'tiny_action_plan',
  cue: 'tiny_action_plan',
  routine: 'tiny_action_plan',
  reward: 'tiny_action_plan',
  listen: 'listening_cue',
  listening: 'listening_cue',
  reflect: 'reflective_response',
  understand: 'reflective_response',
  repair: 'repair_step',
  apologize: 'repair_step',
  accountability: 'repair_accountability',
  summary: 'summary_signal',
  'next step': 'next_steps_signal',
  'next steps': 'next_steps_signal'
};

const MATCHER_CONCEPT_LIBRARY = {
  present_moment_awareness: {
    label: 'present-moment awareness',
    rules: ['present', 'mindful', 'mindfulness', 'right now', ['pay', 'attention'], ['in', 'the', 'moment']]
  },
  noticing_signal: {
    label: 'noticing cue',
    rules: ['notice', 'noticed', 'noticing', ['pay', 'attention'], ['become', 'aware']]
  },
  embodied_detail: {
    label: 'body or breath detail',
    rules: ['body', 'breath', 'breathing', 'tension', 'shoulders', 'chest', ['felt', 'in', 'my', 'body']]
  },
  emotion_detail: {
    label: 'emotion named plainly',
    rules: ['feeling', 'emotion', 'anxious', 'sad', 'angry', 'calm', 'frustrated', 'overwhelmed']
  },
  barrier_awareness: {
    label: 'barrier awareness',
    rules: ['barrier', 'hard', 'difficult', 'stuck', 'avoid', 'pattern', ['gets', 'in', 'the', 'way']]
  },
  practice_intention: {
    label: 'practice intention',
    rules: ['practice', 'try', 'pause', 'repeat', 'today', ['next', 'time'], ['small', 'step']]
  },
  values_clarity: {
    label: 'value clarity',
    rules: [
      'value',
      'values',
      'important',
      'matters',
      'care',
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
      ['intellectual', 'curiosity'],
      ['want', 'to', 'stand', 'for']
    ]
  },
  value_goal_distinction: {
    label: 'value-goal distinction',
    rules: [
      'goal',
      'outcome',
      'result',
      'quality',
      'project',
      'topic',
      ['how', 'i', 'want'],
      ['learn', 'more'],
      ['building', 'something'],
      ['llm', 'wiki'],
      ['artificial', 'intelligence']
    ]
  },
  values_tradeoff: {
    label: 'value applied to a tradeoff',
    rules: [
      'decision',
      'choice',
      'commitment',
      'tradeoff',
      'pressure',
      'unsure',
      ['not', 'sure'],
      ['even', 'if'],
      ['want', 'to', 'learn'],
      ['i', 'think', 'building'],
      ['probably', 'building']
    ]
  },
  values_aligned_action: {
    label: 'values-aligned action',
    rules: [
      'build',
      'building',
      'draft',
      'read',
      'wiki',
      'prototype',
      ['learn', 'more'],
      ['llm', 'wiki'],
      ['building', 'something'],
      ['this', 'week'],
      ['one', 'question'],
      ['first', 'entry']
    ]
  },
  balanced_reframe: {
    label: 'balanced reframe',
    rules: ['reframe', 'balanced', 'another way', ['more', 'fair'], ['not', 'the', 'whole', 'story']]
  },
  self_supportive_language: {
    label: 'self-supportive language',
    rules: ['kind', 'supportive', 'affirmation', 'affirmations', ['talk', 'to', 'myself'], ['i', 'can']]
  },
  tiny_action_plan: {
    label: 'tiny action plan',
    rules: ['habit', 'cue', 'routine', 'reward', ['tiny', 'step'], ['after', 'i'], ['i', 'will']]
  },
  listening_cue: {
    label: 'listening cue',
    rules: ['listen', 'listening', 'pause', ['slow', 'down'], ['hear', 'them'], ['before', 'responding']]
  },
  reflective_response: {
    label: 'reflective response',
    rules: ['reflect', 'understand', 'heard', ['what', 'i', 'hear'], ['sounds', 'like'], ['am', 'i', 'getting']]
  },
  repair_accountability: {
    label: 'balanced accountability',
    rules: ['accountability', 'my part', 'own', 'responsible', ['i', 'did'], ['i', 'can', 'name']]
  },
  repair_step: {
    label: 'repair step',
    rules: ['repair', 'apologize', 'apology', 'reconnect', ['next', 'conversation'], ['make', 'it', 'right']]
  },
  summary_signal: {
    label: 'organized summary',
    rules: ['summarize', 'recap', ['what', 'i', 'am', 'taking'], ['what', 'i', 'learned']]
  },
  next_steps_signal: {
    label: 'clear next step',
    rules: ['next step', 'next steps', 'later', 'jot', 'reread', ['moving', 'forward'], ['i', 'will'], ['i', 'can', 'try'], ['next', 'time']]
  },
  stress_thought_signal: {
    label: 'stressful thought or situation',
    rules: [
      'thought',
      'worry',
      'worried',
      'stress',
      'stressful',
      'afraid',
      'anxious',
      'situation',
      'job',
      'market',
      'secure',
      'security',
      'what if',
      ['might', 'lose'],
      ['lose', 'my', 'job'],
      ['felt', 'true']
    ]
  },
  balanced_evidence_signal: {
    label: 'balanced evidence or support',
    rules: [
      'evidence',
      'support',
      'supports',
      'feedback',
      'boss',
      'secure',
      'because',
      'but',
      'both',
      'also',
      ['good', 'things'],
      ['market', 'is', 'tough'],
      ['fairly', 'secure'],
      ['also', 'true']
    ]
  }
};

function normalizeMatcherText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\bwhat's\b/g, 'what is')
    .replace(/\bi'm\b/g, 'i am')
    .replace(/\bcan't\b/g, 'cannot')
    .replace(/\bdon't\b/g, 'do not')
    .replace(/\bwon't\b/g, 'will not')
    .replace(/\bshouldn't\b/g, 'should not')
    .replace(/\bdoesn't\b/g, 'does not')
    .replace(/\baren't\b/g, 'are not')
    .replace(/\bisn't\b/g, 'is not')
    .replace(/\bthere's\b/g, 'there is')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function singularizeMatcherToken(token) {
  const normalized = String(token || '').trim().toLowerCase();

  if (!normalized) {
    return '';
  }

  if (normalized.endsWith('ies') && normalized.length > 3) {
    return normalized.slice(0, -3) + 'y';
  }

  if (normalized.endsWith('s') && !normalized.endsWith('ss') && normalized.length > 3) {
    return normalized.slice(0, -1);
  }

  return normalized;
}

function createMatcherContext(text) {
  const normalizedText = normalizeMatcherText(text);
  const tokens = normalizedText ? normalizedText.split(' ') : [];
  const singularTokens = tokens.map((token) => singularizeMatcherToken(token));

  return {
    raw_text: String(text || ''),
    normalized_text: normalizedText,
    bounded_text: ` ${normalizedText} `,
    token_set: new Set(tokens),
    singular_token_set: new Set(singularTokens)
  };
}

function createClientCorpus(input) {
  if (input?.__matcher_corpus) {
    return input;
  }

  const messages = Array.isArray(input)
    ? input.map((entry) => {
        if (typeof entry === 'string') {
          return { text: entry };
        }

        return {
          text: entry?.text || ''
        };
      })
    : [{ text: String(input || '') }];

  return {
    __matcher_corpus: true,
    messages: messages.map((message) => ({
      text: message.text,
      context: createMatcherContext(message.text)
    }))
  };
}

function contextHasPhrase(context, phrase) {
  const normalizedPhrase = normalizeMatcherText(phrase);

  if (!normalizedPhrase) {
    return false;
  }

  return context.bounded_text.includes(` ${normalizedPhrase} `);
}

function contextHasAnyPhrase(context, phrases) {
  return phrases.some((phrase) => contextHasPhrase(context, phrase));
}

function contextHasToken(context, token) {
  const normalizedToken = singularizeMatcherToken(token);

  if (!normalizedToken) {
    return false;
  }

  return (
    context.token_set.has(normalizedToken) ||
    context.singular_token_set.has(normalizedToken)
  );
}

function contextHasAnyToken(context, tokens) {
  return tokens.some((token) => contextHasToken(context, token));
}

function contextHasAllTokens(context, tokens) {
  return tokens.every((token) => contextHasToken(context, token));
}

function matchesConceptRule(context, rule) {
  if (!rule) {
    return false;
  }

  if (typeof rule === 'function') {
    return Boolean(rule(context));
  }

  if (typeof rule === 'string') {
    return contextHasPhrase(context, rule) || contextHasToken(context, rule);
  }

  if (Array.isArray(rule)) {
    return contextHasAllTokens(context, rule);
  }

  return false;
}

function matchesConcept(context, concept) {
  return (concept.rules || []).some((rule) => matchesConceptRule(context, rule));
}

function prettifyConceptLabel(value) {
  return String(value || '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\w/, (character) => character.toUpperCase());
}

function createFallbackConcept(keyword) {
  const normalizedKeyword = normalizeMatcherText(keyword);

  return {
    id: `literal_${normalizedKeyword.replace(/\s+/g, '_')}`,
    label: prettifyConceptLabel(keyword),
    rules: [normalizedKeyword]
  };
}

function getSectionDomain(section) {
  const sectionId = normalizeMatcherText(section?.section_id);
  const sectionTitle = normalizeMatcherText(section?.title || section?.section_title);

  if (!sectionId && !sectionTitle) {
    return null;
  }

  if (
    /(^| )concept understanding( |$)/.test(sectionId) ||
    /(^| )concept understanding( |$)/.test(sectionTitle)
  ) {
    return 'reflective';
  }

  return 'communication';
}

function getItemDomain(item, section = null) {
  const itemId = normalizeMatcherText(item?.item_id);
  const title = normalizeMatcherText(item?.title);
  const sectionDomain = getSectionDomain(
    section ||
      (item?.section_id || item?.section_title
        ? { section_id: item.section_id, section_title: item.section_title }
        : null)
  );

  if (sectionDomain) {
    return sectionDomain;
  }

  if (
    /(coach communication|organization|professionalism)/.test(title) ||
    /(client_communication|organization|communication|professionalism)/.test(itemId)
  ) {
    return 'communication';
  }

  return 'reflective';
}

function getItemConcepts(item) {
  const concepts = [];
  const seenConceptIds = new Set();

  function addConceptByKey(conceptKey) {
    const conceptDefinition = MATCHER_CONCEPT_LIBRARY[conceptKey];
    if (!conceptDefinition || seenConceptIds.has(conceptKey)) {
      return;
    }

    concepts.push({
      id: conceptKey,
      label: conceptDefinition.label,
      rules: conceptDefinition.rules || []
    });
    seenConceptIds.add(conceptKey);
  }

  for (const keyword of item.scoring_keywords || []) {
    const normalizedKeyword = normalizeMatcherText(keyword);
    const conceptKey = KEYWORD_CONCEPT_KEY_MAP[normalizedKeyword];

    if (conceptKey) {
      addConceptByKey(conceptKey);
      continue;
    }

    const fallbackConcept = createFallbackConcept(keyword);
    if (!seenConceptIds.has(fallbackConcept.id)) {
      concepts.push(fallbackConcept);
      seenConceptIds.add(fallbackConcept.id);
    }
  }

  if (item.item_id === 'organization') {
    addConceptByKey('summary_signal');
    addConceptByKey('next_steps_signal');
  }

  const itemSignature = normalizeMatcherText(
    `${item.item_id || ''} ${item.title || ''} ${(item.scoring_keywords || []).join(' ')}`
  );

  if (/stress|thought|situation|worry|afraid|job|market/.test(itemSignature)) {
    addConceptByKey('stress_thought_signal');
  }

  if (/evidence|balanced|reframe|support|feedback|secure/.test(itemSignature)) {
    addConceptByKey('balanced_evidence_signal');
    addConceptByKey('balanced_reframe');
  }

  if (/next|action|step|practice|try|write|ask/.test(itemSignature)) {
    addConceptByKey('next_steps_signal');
    addConceptByKey('practice_intention');
  }

  if (/value|values|quality|personal value|chosen value|curiosity|learning|growth|creativity|connection/.test(itemSignature)) {
    addConceptByKey('values_clarity');
  }

  if (/value_vs_goal|distinguish|separate|goal|outcome|quality|how i want/.test(itemSignature)) {
    addConceptByKey('values_clarity');
    addConceptByKey('value_goal_distinction');
  }

  if (/decision|choice|commitment|tradeoff|pressure|applies?/.test(itemSignature)) {
    addConceptByKey('values_tradeoff');
  }

  if (/values?[-_ ]?aligned|tiny action|action/.test(itemSignature) && /value|aligned|tiny/.test(itemSignature)) {
    addConceptByKey('values_aligned_action');
  }

  return concepts;
}

function evaluateItemConceptMatch(item, learnerInput, section = null) {
  const learnerCorpus = createClientCorpus(learnerInput);
  const concepts = getItemConcepts(item);
  const matchedConcepts = [];
  const missingConcepts = [];

  for (const concept of concepts) {
    const matchedInMessages = learnerCorpus.messages.filter((message) =>
      matchesConcept(message.context, concept)
    );

    if (matchedInMessages.length) {
      matchedConcepts.push({
        id: concept.id,
        label: concept.label,
        message_count: matchedInMessages.length
      });
    } else {
      missingConcepts.push({
        id: concept.id,
        label: concept.label
      });
    }
  }

  const minimumMatches = item.minimum_matches || 1;
  const matchCount = matchedConcepts.length;
  const completionRatio = minimumMatches ? Math.min(matchCount / minimumMatches, 1) : 0;

  return {
    concepts,
    matchedConcepts,
    missingConcepts,
    minimumMatches,
    matchCount,
    completionRatio,
    domain: getItemDomain(item, section)
  };
}

export {
  KEYWORD_CONCEPT_KEY_MAP,
  MATCHER_CONCEPT_LIBRARY,
  contextHasPhrase,
  contextHasToken,
  createClientCorpus,
  evaluateItemConceptMatch,
  getItemDomain,
  matchesConcept,
  normalizeMatcherText
};
