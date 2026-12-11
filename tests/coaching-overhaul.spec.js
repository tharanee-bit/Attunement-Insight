const { test, expect } = require('@playwright/test');
const fs = require('fs');
const http = require('http');
const path = require('path');

const APP_ROOT = path.join(__dirname, '..');

function getContentType(filePath) {
  if (filePath.endsWith('.html')) return 'text/html; charset=utf-8';
  if (filePath.endsWith('.js')) return 'application/javascript; charset=utf-8';
  if (filePath.endsWith('.css')) return 'text/css; charset=utf-8';
  if (filePath.endsWith('.json')) return 'application/json; charset=utf-8';
  return 'text/plain; charset=utf-8';
}

async function startStaticServer(rootDir) {
  const server = http.createServer((request, response) => {
    const requestUrl = new URL(request.url, 'http://127.0.0.1');
    const relativePath = requestUrl.pathname === '/' ? '/index.html' : requestUrl.pathname;
    const resolvedPath = path.normalize(path.join(rootDir, relativePath));

    if (!resolvedPath.startsWith(rootDir)) {
      response.writeHead(403);
      response.end('Forbidden');
      return;
    }

    fs.readFile(resolvedPath, (error, fileBuffer) => {
      if (error) {
        response.writeHead(404);
        response.end('Not found');
        return;
      }
      response.writeHead(200, { 'Content-Type': getContentType(resolvedPath) });
      response.end(fileBuffer);
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    server,
    baseUrl: `http://127.0.0.1:${server.address().port}`
  };
}

async function expectNoPageHorizontalOverflow(page) {
  const overflow = await page.evaluate(() => {
    const documentElement = document.documentElement;
    return Math.max(
      documentElement.scrollWidth - documentElement.clientWidth,
      document.body.scrollWidth - window.innerWidth
    );
  });
  expect(overflow).toBeLessThanOrEqual(2);
}

async function expectNoCompetitiveProgressLanguage(page) {
  const removedPhrases = [
    'Beat your benchmark',
    'Pass standard',
    'Benchmark pending',
    'Personal best',
    'moved the bar',
    'Beat your best'
  ];

  for (const phrase of removedPhrases) {
    await expect(page.getByText(phrase, { exact: false })).toHaveCount(0);
  }
}

async function prepareDarkMode(page, mode) {
  if (mode === 'auto') {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.addInitScript(() => {
      window.localStorage.removeItem('attunementInsightTheme:v1');
    });
    return;
  }

  await page.addInitScript(() => {
    document.documentElement.setAttribute('data-theme', 'dark');
    window.localStorage.setItem('attunementInsightTheme:v1', 'dark');
  });
}

async function expectReadableTextContrast(page, rootSelector, minimumRatio = 4.5) {
  const failures = await page.locator(rootSelector).evaluateAll((roots, minRatio) => {
    function parseColor(value) {
      const match = String(value || '').match(/rgba?\(([^)]+)\)/);
      if (!match) {
        return null;
      }

      const parts = match[1].split(',').map((part) => Number.parseFloat(part.trim()));
      return {
        r: parts[0],
        g: parts[1],
        b: parts[2],
        a: parts.length > 3 ? parts[3] : 1
      };
    }

    function channelToLinear(channel) {
      const normalized = channel / 255;
      return normalized <= 0.03928
        ? normalized / 12.92
        : ((normalized + 0.055) / 1.055) ** 2.4;
    }

    function luminance(color) {
      return (
        0.2126 * channelToLinear(color.r) +
        0.7152 * channelToLinear(color.g) +
        0.0722 * channelToLinear(color.b)
      );
    }

    function contrastRatio(foreground, background) {
      const lighter = Math.max(luminance(foreground), luminance(background));
      const darker = Math.min(luminance(foreground), luminance(background));
      return (lighter + 0.05) / (darker + 0.05);
    }

    function visible(element) {
      const style = window.getComputedStyle(element);
      return (
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        Number.parseFloat(style.opacity || '1') > 0 &&
        element.getClientRects().length > 0
      );
    }

    function elementText(element) {
      const tagName = element.tagName.toLowerCase();
      if (tagName === 'input' || tagName === 'textarea') {
        return element.value || element.getAttribute('placeholder') || element.getAttribute('aria-label') || '';
      }
      if (tagName === 'select') {
        return element.options[element.selectedIndex]?.text || element.getAttribute('aria-label') || '';
      }
      if (tagName === 'button' || tagName === 'summary') {
        return element.innerText || '';
      }
      return Array.from(element.childNodes)
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent)
        .join(' ');
    }

    function nearestBackground(element) {
      let current = element;
      while (current) {
        const color = parseColor(window.getComputedStyle(current).backgroundColor);
        if (color && color.a > 0.01) {
          return color;
        }
        current = current.parentElement;
      }
      return { r: 255, g: 255, b: 255, a: 1 };
    }

    const textSelector = [
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'p',
      'li',
      'span',
      'strong',
      'small',
      'label',
      'button',
      'input',
      'textarea',
      'select',
      '.label',
      '.value',
      '.admin-inline-help',
      '.admin-empty-state'
    ].join(',');

    const checked = new Set();
    const failures = [];

    for (const root of roots) {
      for (const element of [root, ...root.querySelectorAll(textSelector)]) {
        if (checked.has(element) || !visible(element)) {
          continue;
        }
        checked.add(element);

        const text = elementText(element).replace(/\s+/g, ' ').trim();
        if (!text) {
          continue;
        }

        const style = window.getComputedStyle(element);
        const foreground =
          parseColor(style.webkitTextFillColor) || parseColor(style.color);
        const background = nearestBackground(element);
        if (!foreground || !background) {
          continue;
        }

        const ratio = contrastRatio(foreground, background);
        if (ratio + 0.01 < minRatio) {
          failures.push({
            selector: root.className || root.id || root.tagName.toLowerCase(),
            text: text.slice(0, 80),
            ratio: Number(ratio.toFixed(2)),
            foreground: style.webkitTextFillColor || style.color,
            background: `rgb(${background.r}, ${background.g}, ${background.b})`
          });
        }
      }
    }

    return failures;
  }, minimumRatio);

  expect(
    failures,
    failures.map((failure) => `${failure.ratio}: ${failure.text} on ${failure.selector}`).join('\n')
  ).toEqual([]);
}

let staticServer;

test.beforeAll(async () => {
  staticServer = await startStaticServer(APP_ROOT);
});

test.afterAll(async () => {
  if (staticServer?.server) {
    await new Promise((resolve, reject) => {
      staticServer.server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

test('reflection guide scoring module scores local client evidence', async ({ page }) => {
  await page.goto(`${staticServer.baseUrl}/runtime-config.js`);

  const result = await page.evaluate(async (moduleUrl) => {
    const {
      ITEM_DOMAIN_LABELS,
      buildDomainBreakdownFromSectionScores,
      createReflectionGuideScoring
    } = await import(moduleUrl);
    const statuses = [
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
    const evaluationData = {
      max_points: 4,
      sections: [
        {
          section_id: 'Concept Understanding',
          title: 'Concept Understanding',
          max_points: 4,
          items: [
            {
              item_id: 'names_stress_thought',
              title: 'Names the stressful thought',
              max_points: 2,
              minimum_matches: 1,
              scoring_keywords: ['stress', 'thought']
            },
            {
              item_id: 'balanced_reframe',
              title: 'Balances evidence',
              max_points: 2,
              minimum_matches: 1,
              scoring_keywords: ['evidence', 'balanced']
            }
          ]
        }
      ]
    };
    const scoring = createReflectionGuideScoring({
      getClientMessages: () => [
        {
          role: 'client',
          text: "I'm worried I might lose my job, but my boss gives good feedback."
        }
      ],
      getEvaluationData: () => evaluationData,
      getReflectionGuideStatusConfig: (statusLabelOrKey) =>
        statuses.find(
          (status) => status.statusLabel === statusLabelOrKey || status.key === statusLabelOrKey
        ) || statuses[2]
    });
    const scoreData = scoring.buildSessionScoreData();

    return {
      domainLabel: ITEM_DOMAIN_LABELS.reflective,
      totalScore: scoreData.totalScore,
      maxScore: scoreData.maxScore,
      itemStatuses: scoreData.sectionScores[0].items.map((item) => item.status_label),
      domainBreakdown: buildDomainBreakdownFromSectionScores(scoreData.sectionScores)
    };
  }, `${staticServer.baseUrl}/app-reflection-guide-scoring.js`);

  expect(result.domainLabel).toBe('Concept Understanding');
  expect(result.totalScore).toBe(4);
  expect(result.maxScore).toBe(4);
  expect(result.itemStatuses).toEqual(['Met', 'Met']);
  expect(result.domainBreakdown.reflective.awarded_points).toBe(4);
});

test('client app clears old coach progress and renders coaching language', async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('attunementInsightLegacyProgress:v1', '{"old":true}');
  });

  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());

    if (request.method() === 'GET' && url.pathname === '/auth/session') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ authenticated: true, username: 'client' })
      });
      return;
    }

    if (request.method() === 'GET' && url.pathname === '/scenarios') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            scenario_id: 'mindful_pause_001',
            title: 'Mindful Pause',
            specialty: 'Core Wellbeing',
            setting: 'Reflective journal session',
            difficulty: 'Beginner',
            coach_name: 'Reflection Coach',
            evaluation_id: 'evaluation_mindful_pause_001'
          },
          {
            scenario_id: 'listening_before_responding_001',
            title: 'Listening Before Responding',
            specialty: 'Relationship Wellbeing',
            setting: 'Reflective relationship practice',
            difficulty: 'Beginner',
            coach_name: 'Reflection Coach',
            evaluation_id: 'evaluation_listening_before_responding_001'
          },
          {
            scenario_id: 'repair_after_conflict_001',
            title: 'Repair After Conflict',
            specialty: 'Relationship Wellbeing',
            setting: 'Reflective relationship practice',
            difficulty: 'Intermediate',
            coach_name: 'Reflection Coach',
            evaluation_id: 'evaluation_repair_after_conflict_001'
          }
        ])
      });
      return;
    }

    if (request.method() === 'GET' && url.pathname === '/scenario') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          scenario_id: 'mindful_pause_001',
          title: 'Mindful Pause',
          specialty: 'Core Wellbeing',
          setting: 'Reflective journal session',
          difficulty: 'Beginner',
          coach_profile: { name: 'Reflection Coach', occupation: 'Reflective coaching guide' },
          coaching_concept: 'Mindfulness',
          opening_statement: 'What did you notice when you slowed down today?',
          dialogue_instructions: ['Ask one focused question at a time.'],
          concept_details: { concept_summary: 'Present-moment awareness.' },
          prior_experience_notes: [],
          current_practices: [],
          avoidances: [],
          support_context: [],
          reflection_context: {},
          coach_notes: {},
          target_concept: 'Mindfulness',
          client_reflection_goals: ['Explain mindfulness in their own words'],
          evaluation_id: 'evaluation_mindful_pause_001',
          response_rules: [],
          fallback_response: 'What is one specific moment you can reflect on?',
          replay_variation: { enabled: false, selection_mode: 'deterministic_by_session', variants: [] }
        })
      });
      return;
    }

    if (request.method() === 'GET' && url.pathname === '/evaluations/evaluation_mindful_pause_001') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          evaluation_id: 'evaluation_mindful_pause_001',
          title: 'Mindful Pause Evaluation',
          description: 'Concept understanding.',
          specialty: 'Core Wellbeing',
          max_points: 10,
          sections: [
            {
              section_id: 'concept_understanding',
              title: 'Concept Understanding',
              max_points: 4,
              items: [
                {
                  item_id: 'defines_mindfulness',
                  title: 'Explains mindfulness in their own words',
                  max_points: 4,
                  minimum_matches: 1,
                  scoring_keywords: ['present', 'notice']
                }
              ]
            },
            {
              section_id: 'reflection_quality',
              title: 'Reflection Quality',
              max_points: 6,
              items: [
                {
                  item_id: 'names_next_step',
                  title: 'Names a realistic next mindful pause',
                  max_points: 6,
                  minimum_matches: 1,
                  scoring_keywords: ['pause', 'breath']
                }
              ]
            }
          ]
        })
      });
      return;
    }

    if (request.method() === 'POST' && url.pathname === '/session/scenario-context') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          session_id: 'session_1',
          scenario_id: 'mindful_pause_001',
          evaluation_id: 'evaluation_mindful_pause_001',
          title: 'Mindful Pause',
          coach_name: 'Reflection Coach',
          coaching_concept: 'Mindfulness',
          opening_statement: 'What did you notice when you slowed down today?'
        })
      });
      return;
    }

    await route.continue();
  });

  await page.goto(`${staticServer.baseUrl}/index.html`);
  await expectNoPageHorizontalOverflow(page);

  await expect(page.getByText('Client Workspace')).toBeVisible();
  await expect(page.getByText('Scenario Selection', { exact: true })).toBeVisible();
  await expect(page.locator('.brand-banner-shell').getByText('relationship practice')).toBeVisible();
  await expect(page.getByRole('button', { name: /Listen before responding/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Repair a conflict/ })).toBeVisible();
  const prebriefCard = page.locator('#prebriefCard');
  await expect(prebriefCard.getByText('Reflection focus', { exact: true })).toBeVisible();
  await expect(prebriefCard.getByText('Reflection path', { exact: true })).toBeVisible();
  await expect(prebriefCard.getByText('Thought or story', { exact: true })).toBeVisible();
  await expect(prebriefCard.getByText('Tiny next action', { exact: true })).toBeVisible();
  await expect(prebriefCard.getByText('Coach contract', { exact: true })).toBeVisible();
  await expect(page.getByText(/chief complaint/i)).toHaveCount(0);
  await expect(page.getByText(/patient|diagnosis|symptom|rubric/i)).toHaveCount(0);
  await expect(page.getByText('Strongest reflection')).toBeVisible();
  await expect(page.getByText('No completed reflection yet')).toBeVisible();
  await expectNoCompetitiveProgressLanguage(page);

  await page.getByRole('button', { name: 'Start Scenario' }).click();
  const reflectionGuide = page.locator('#reflectionGuideBox');
  const domainSummary = reflectionGuide.locator('.guide-domain-summary');
  await expect(domainSummary.getByText('Concept Understanding')).toBeVisible();
  await expect(domainSummary.getByText('0 / 4')).toBeVisible();
  await expect(domainSummary.getByText('Reflection Quality')).toBeVisible();
  await expect(domainSummary.getByText('0 / 6')).toBeVisible();
  await expect(reflectionGuide.getByText('0 / 0')).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByText('Client Workspace')).toBeVisible();
  await expectNoPageHorizontalOverflow(page);
  await expectNoCompetitiveProgressLanguage(page);

  const legacyProgress = await page.evaluate(() =>
    window.localStorage.getItem('attunementInsightLegacyProgress:v1')
  );

  expect(legacyProgress).toBeNull();
});

function buildGuidePayload(signature, { concept = 0, reflection = 0 } = {}) {
  const namesStatus = concept >= 2 ? 'Met' : 'Not yet demonstrated';
  const actionStatus = reflection >= 3 ? 'Met' : 'Not yet demonstrated';

  return {
    final_score: concept + reflection,
    max_score: 10,
    source: 'llm',
    transcript_signature: signature,
    domain_breakdown: {
      reflective: {
        key: 'reflective',
        label: 'Concept Understanding',
        awarded_points: concept,
        max_points: 4,
        met_count: concept >= 2 ? 1 : 0,
        close_count: 0,
        not_yet_count: concept >= 2 ? 1 : 2
      },
      communication: {
        key: 'communication',
        label: 'Reflection Quality',
        awarded_points: reflection,
        max_points: 6,
        met_count: reflection >= 3 ? 1 : 0,
        close_count: 0,
        not_yet_count: reflection >= 3 ? 1 : 2
      }
    },
    section_scores: [
      {
        section_id: 'concept_understanding',
        title: 'Concept Understanding',
        max_points: 4,
        awarded_points: concept,
        items: [
          {
            item_id: 'names_stress_thought',
            title: 'Names a specific stressful thought and situation',
            section_id: 'concept_understanding',
            section_title: 'Concept Understanding',
            domain: 'reflective',
            max_points: 2,
            awarded_points: concept >= 2 ? 2 : 0,
            evidence_quotes: concept >= 2 ? [{ text: "I'm worried that I might lose my job." }] : [],
            status_label: namesStatus,
            status_class: concept >= 2 ? 'status-met' : 'status-notyet',
            matched_keywords: [],
            missing_keywords: [],
            content_note: 'LLM reflection guide evaluation.'
          },
          {
            item_id: 'balanced_reframe',
            title: 'Checks evidence and creates a balanced reframe',
            section_id: 'concept_understanding',
            section_title: 'Concept Understanding',
            domain: 'reflective',
            max_points: 2,
            awarded_points: Math.max(0, concept - 2),
            evidence_quotes: [],
            status_label: concept > 2 ? 'Partial' : 'Not yet demonstrated',
            status_class: concept > 2 ? 'status-partial' : 'status-notyet',
            matched_keywords: [],
            missing_keywords: [],
            content_note: 'LLM reflection guide evaluation.'
          }
        ]
      },
      {
        section_id: 'reflection_quality',
        title: 'Reflection Quality',
        max_points: 6,
        awarded_points: reflection,
        items: [
          {
            item_id: 'spots_pattern',
            title: 'Recognizes a feeling, body signal, or unhelpful thought pattern',
            section_id: 'reflection_quality',
            section_title: 'Reflection Quality',
            domain: 'communication',
            max_points: 3,
            awarded_points: 0,
            evidence_quotes: [],
            status_label: 'Not yet demonstrated',
            status_class: 'status-notyet',
            matched_keywords: [],
            missing_keywords: [],
            content_note: 'LLM reflection guide evaluation.'
          },
          {
            item_id: 'grounded_action',
            title: 'Names one grounded next action',
            section_id: 'reflection_quality',
            section_title: 'Reflection Quality',
            domain: 'communication',
            max_points: 3,
            awarded_points: reflection >= 3 ? 3 : 0,
            evidence_quotes:
              reflection >= 3 ? [{ text: 'I can ask my manager for feedback today.' }] : [],
            status_label: actionStatus,
            status_class: reflection >= 3 ? 'status-met' : 'status-notyet',
            matched_keywords: [],
            missing_keywords: [],
            content_note: 'LLM reflection guide evaluation.'
          }
        ]
      }
    ]
  };
}

function buildValuesGuidePayload(signature, { concept = 0, reflection = 0 } = {}) {
  const conceptStatus = concept >= 2 ? 'Met' : 'Not yet demonstrated';
  const reflectionStatus = reflection >= 3 ? 'Met' : 'Not yet demonstrated';

  return {
    final_score: concept + reflection,
    max_score: 10,
    source: 'llm',
    transcript_signature: signature,
    domain_breakdown: {
      reflective: {
        key: 'reflective',
        label: 'Concept Understanding',
        awarded_points: concept,
        max_points: 4,
        met_count: concept >= 2 ? 1 : 0,
        close_count: 0,
        not_yet_count: concept >= 2 ? 1 : 2
      },
      communication: {
        key: 'communication',
        label: 'Reflection Quality',
        awarded_points: reflection,
        max_points: 6,
        met_count: reflection >= 3 ? 1 : 0,
        close_count: 0,
        not_yet_count: reflection >= 3 ? 1 : 2
      }
    },
    section_scores: [
      {
        section_id: 'concept_understanding',
        title: 'Concept Understanding',
        max_points: 4,
        awarded_points: concept,
        items: [
          {
            item_id: 'value_vs_goal',
            title: 'Distinguishes values from goals',
            section_id: 'concept_understanding',
            section_title: 'Concept Understanding',
            domain: 'reflective',
            max_points: 2,
            awarded_points: concept >= 2 ? 2 : 0,
            evidence_quotes: concept >= 2 ? [{ text: 'Intellectual curiosity.' }] : [],
            status_label: conceptStatus,
            status_class: concept >= 2 ? 'status-met' : 'status-notyet',
            matched_keywords: [],
            missing_keywords: [],
            content_note: 'LLM reflection guide evaluation.'
          },
          {
            item_id: 'names_value',
            title: 'Names a personal value',
            section_id: 'concept_understanding',
            section_title: 'Concept Understanding',
            domain: 'reflective',
            max_points: 2,
            awarded_points: 0,
            evidence_quotes: [],
            status_label: 'Not yet demonstrated',
            status_class: 'status-notyet',
            matched_keywords: [],
            missing_keywords: [],
            content_note: 'LLM reflection guide evaluation.'
          }
        ]
      },
      {
        section_id: 'reflection_quality',
        title: 'Reflection Quality',
        max_points: 6,
        awarded_points: reflection,
        items: [
          {
            item_id: 'applies_to_decision',
            title: 'Applies the value to a current decision or tradeoff',
            section_id: 'reflection_quality',
            section_title: 'Reflection Quality',
            domain: 'communication',
            max_points: 3,
            awarded_points: 0,
            evidence_quotes: [],
            status_label: 'Not yet demonstrated',
            status_class: 'status-notyet',
            matched_keywords: [],
            missing_keywords: [],
            content_note: 'LLM reflection guide evaluation.'
          },
          {
            item_id: 'values_action',
            title: 'Chooses a values-aligned tiny action',
            section_id: 'reflection_quality',
            section_title: 'Reflection Quality',
            domain: 'communication',
            max_points: 3,
            awarded_points: reflection >= 3 ? 3 : 0,
            evidence_quotes: reflection >= 3 ? [{ text: 'I think probably building an LLM wiki.' }] : [],
            status_label: reflectionStatus,
            status_class: reflection >= 3 ? 'status-met' : 'status-notyet',
            matched_keywords: [],
            missing_keywords: [],
            content_note: 'LLM reflection guide evaluation.'
          }
        ]
      }
    ]
  };
}

async function routeStressReframingApp(page, guideHandler) {
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());

    if (request.method() === 'GET' && url.pathname === '/auth/session') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ authenticated: true, username: 'client' })
      });
      return;
    }

    if (request.method() === 'GET' && url.pathname === '/scenarios') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            scenario_id: 'stress_reframing_001',
            title: 'Stress Reframing',
            specialty: 'Core Wellbeing',
            setting: 'Reflective journal session',
            difficulty: 'Intermediate',
            coach_name: 'Reflection Coach',
            evaluation_id: 'evaluation_stress_reframing_001'
          }
        ])
      });
      return;
    }

    if (
      request.method() === 'GET' &&
      (url.pathname === '/scenario' || url.pathname === '/scenarios/stress_reframing_001')
    ) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          scenario_id: 'stress_reframing_001',
          title: 'Stress Reframing',
          specialty: 'Core Wellbeing',
          setting: 'Reflective journal session',
          difficulty: 'Intermediate',
          coach_profile: { name: 'Reflection Coach', occupation: 'Reflective coaching guide' },
          coaching_concept: 'Stress reframing',
          opening_statement:
            'Bring to mind one stressful thought. What is the thought, and what is a more balanced version?',
          dialogue_instructions: ['Ask one focused question at a time.'],
          concept_details: { concept_summary: 'A balanced interpretation that is useful and honest.' },
          client_reflection_goals: [
            'Identify the situation and stressful thought',
            'Check evidence and create a balanced reframe',
            'Name one grounded next action'
          ],
          evaluation_id: 'evaluation_stress_reframing_001',
          response_rules: [],
          fallback_response: 'What evidence supports that thought?'
        })
      });
      return;
    }

    if (request.method() === 'GET' && url.pathname === '/evaluations/evaluation_stress_reframing_001') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          evaluation_id: 'evaluation_stress_reframing_001',
          title: 'Stress Reframing Evaluation',
          specialty: 'Core Wellbeing',
          max_points: 10,
          sections: [
            {
              section_id: 'concept_understanding',
              title: 'Concept Understanding',
              max_points: 4,
              items: [
                {
                  item_id: 'names_stress_thought',
                  title: 'Names a specific stressful thought and situation',
                  max_points: 2,
                  minimum_matches: 1,
                  scoring_keywords: ['thought', 'worry']
                },
                {
                  item_id: 'balanced_reframe',
                  title: 'Checks evidence and creates a balanced reframe',
                  max_points: 2,
                  minimum_matches: 1,
                  scoring_keywords: ['balanced', 'evidence']
                }
              ]
            },
            {
              section_id: 'reflection_quality',
              title: 'Reflection Quality',
              max_points: 6,
              items: [
                {
                  item_id: 'spots_pattern',
                  title: 'Recognizes a feeling, body signal, or unhelpful thought pattern',
                  max_points: 3,
                  minimum_matches: 1,
                  scoring_keywords: ['feel', 'body']
                },
                {
                  item_id: 'grounded_action',
                  title: 'Names one grounded next action',
                  max_points: 3,
                  minimum_matches: 1,
                  scoring_keywords: ['next', 'today']
                }
              ]
            }
          ]
        })
      });
      return;
    }

    if (request.method() === 'POST' && url.pathname === '/session/scenario-context') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          session_id: 'session_1',
          scenario_id: 'stress_reframing_001',
          evaluation_id: 'evaluation_stress_reframing_001',
          title: 'Stress Reframing',
          coach_name: 'Reflection Coach',
          coaching_concept: 'Stress reframing',
          opening_statement: 'Bring to mind one stressful thought.'
        })
      });
      return;
    }

    if (request.method() === 'POST' && url.pathname === '/coach-chat') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          reply: 'Thanks for naming that. What is one piece of evidence to check?',
          discovery_events: [],
          coach_name: 'Reflection Coach',
          session_id: 'session_1',
          scenario_id: 'stress_reframing_001',
          evaluation_id: 'evaluation_stress_reframing_001',
          turn_count: 1,
          reflection_momentum: {
            label: 'Reflection holding steady',
            note: 'The client is engaged.',
            tone: 'neutral',
            changed: false
          }
        })
      });
      return;
    }

    if (request.method() === 'POST' && url.pathname === '/reflection-guide/evaluate') {
      await guideHandler(route, request);
      return;
    }

    await route.continue();
  });
}

async function routeValuesClarityApp(page, guideHandler) {
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());

    if (request.method() === 'GET' && url.pathname === '/auth/session') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ authenticated: true, username: 'client' })
      });
      return;
    }

    if (request.method() === 'GET' && url.pathname === '/scenarios') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            scenario_id: 'values_clarity_001',
            title: 'Values Clarity',
            specialty: 'Core Wellbeing',
            setting: 'Reflective journal session',
            difficulty: 'Intermediate',
            coach_name: 'Reflection Coach',
            evaluation_id: 'evaluation_values_clarity_001'
          }
        ])
      });
      return;
    }

    if (
      request.method() === 'GET' &&
      (url.pathname === '/scenario' || url.pathname === '/scenarios/values_clarity_001')
    ) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          scenario_id: 'values_clarity_001',
          title: 'Values Clarity',
          specialty: 'Core Wellbeing',
          setting: 'Reflective journal session',
          difficulty: 'Intermediate',
          coach_profile: { name: 'Reflection Coach', occupation: 'Reflective coaching guide' },
          coaching_concept: 'Values clarity',
          opening_statement:
            'Choose one decision or commitment on your mind. What value do you want your next step to honor?',
          dialogue_instructions: ['Ask one focused question at a time.'],
          concept_details: { concept_summary: 'Values are chosen qualities of action, while goals are outcomes.' },
          client_reflection_goals: [
            'Distinguish a value from a goal',
            'Name one personal value',
            'Apply it to the tradeoff',
            'Choose one values-aligned tiny action'
          ],
          evaluation_id: 'evaluation_values_clarity_001',
          response_rules: [],
          fallback_response: 'What quality do you want to bring into that situation?',
          replay_variation: {
            enabled: true,
            selection_mode: 'deterministic_by_session',
            variants: [
              {
                variation_id: 'people_pleasing_check',
                label: 'People-Pleasing Check',
                weight: 1
              },
              {
                variation_id: 'career_tradeoff',
                label: 'Career Tradeoff',
                weight: 1
              },
              {
                variation_id: 'creative_commitment',
                label: 'Creative Commitment',
                weight: 1
              }
            ]
          }
        })
      });
      return;
    }

    if (request.method() === 'GET' && url.pathname === '/evaluations/evaluation_values_clarity_001') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          evaluation_id: 'evaluation_values_clarity_001',
          title: 'Values Clarity Evaluation',
          specialty: 'Core Wellbeing',
          max_points: 10,
          sections: [
            {
              section_id: 'concept_understanding',
              title: 'Concept Understanding',
              max_points: 4,
              items: [
                {
                  item_id: 'value_vs_goal',
                  title: 'Distinguishes values from goals',
                  max_points: 2,
                  minimum_matches: 1,
                  scoring_keywords: ['value', 'goal', 'outcome', 'quality']
                },
                {
                  item_id: 'names_value',
                  title: 'Names a personal value',
                  max_points: 2,
                  minimum_matches: 1,
                  scoring_keywords: ['honesty', 'kindness', 'courage', 'growth', 'creativity', 'connection']
                }
              ]
            },
            {
              section_id: 'reflection_quality',
              title: 'Reflection Quality',
              max_points: 6,
              items: [
                {
                  item_id: 'applies_to_decision',
                  title: 'Applies the value to a current decision or tradeoff',
                  max_points: 3,
                  minimum_matches: 1,
                  scoring_keywords: ['decision', 'choice', 'commitment', 'tradeoff', 'pressure']
                },
                {
                  item_id: 'values_action',
                  title: 'Chooses a values-aligned tiny action',
                  max_points: 3,
                  minimum_matches: 1,
                  scoring_keywords: ['action', 'step', 'practice', 'today', 'this week', 'tiny']
                }
              ]
            }
          ]
        })
      });
      return;
    }

    if (request.method() === 'POST' && url.pathname === '/session/scenario-context') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          session_id: 'values_session_1',
          scenario_id: 'values_clarity_001',
          evaluation_id: 'evaluation_values_clarity_001',
          title: 'Values Clarity',
          coach_name: 'Reflection Coach',
          coaching_concept: 'Values clarity',
          opening_statement: 'What value do you want your next step to honor?',
          variation_id: 'people_pleasing_check',
          variation_label: 'People-Pleasing Check'
        })
      });
      return;
    }

    if (request.method() === 'POST' && url.pathname === '/coach-chat') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          reply: 'That gives us something to work with. What is one tiny next step?',
          discovery_events: [],
          coach_name: 'Reflection Coach',
          session_id: 'values_session_1',
          scenario_id: 'values_clarity_001',
          evaluation_id: 'evaluation_values_clarity_001',
          turn_count: 1,
          reflection_momentum: {
            label: 'Reflection holding steady',
            note: 'The client is engaged.',
            tone: 'neutral',
            changed: false
          }
        })
      });
      return;
    }

    if (request.method() === 'POST' && url.pathname === '/reflection-guide/evaluate') {
      await guideHandler(route, request);
      return;
    }

    await route.continue();
  });
}

async function setupRealtimeVoiceHarness(page) {
  await page.addInitScript(() => {
    window.__ATTUNEMENT_INSIGHT_ENABLE_TEST_HOOKS__ = true;
  });

  await routeStressReframingApp(page, async (route) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ detail: 'model unavailable' })
    });
  });

  await page.goto(`${staticServer.baseUrl}/index.html`);
  await page.getByRole('button', { name: 'Start Scenario' }).click();
  await page.waitForFunction(() => Boolean(window.__attunementInsightTestHooks));
  await page.evaluate(() => {
    window.__attunementInsightTestHooks.setRealtimeTestState({
      isConnected: true,
      voiceModeEnabled: true,
      sessionInfo: { max_output_tokens: 'inf' },
      dataChannel: {
        readyState: 'open',
        send() {}
      }
    });
  });
}

async function setupRealtimeValuesVoiceHarness(page) {
  await page.addInitScript(() => {
    window.__ATTUNEMENT_INSIGHT_ENABLE_TEST_HOOKS__ = true;
  });

  await routeValuesClarityApp(page, async (route) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ detail: 'model unavailable' })
    });
  });

  await page.goto(`${staticServer.baseUrl}/index.html`);
  await page.getByRole('button', { name: 'Start Scenario' }).click();
  await page.waitForFunction(() => Boolean(window.__attunementInsightTestHooks));
  await page.evaluate(() => {
    window.__attunementInsightTestHooks.setRealtimeTestState({
      isConnected: true,
      voiceModeEnabled: true,
      sessionInfo: { max_output_tokens: 'inf' },
      dataChannel: {
        readyState: 'open',
        send() {}
      }
    });
  });
}

async function dispatchRealtimeEvent(page, event) {
  await page.evaluate((serverEvent) => {
    window.__attunementInsightTestHooks.handleRealtimeServerEvent(serverEvent);
  }, event);
}

async function installRealtimeEventCapture(page) {
  await page.evaluate(() => {
    window.__sentRealtimeEvents = [];
    window.__attunementInsightTestHooks.setRealtimeTestState({
      dataChannel: {
        readyState: 'open',
        send(message) {
          window.__sentRealtimeEvents.push(JSON.parse(message));
        }
      }
    });
  });
}

async function getSentRealtimeEvents(page, type = null) {
  return page.evaluate((eventType) => {
    const events = window.__sentRealtimeEvents || [];
    return eventType ? events.filter((event) => event.type === eventType) : events;
  }, type);
}

async function getLastCoachMessageText(page) {
  return page.evaluate(() => {
    const messages = window.__attunementInsightTestHooks.getSessionMessages();
    const coachMessages = messages.filter((message) => message.role === 'coach');
    return coachMessages.length ? coachMessages[coachMessages.length - 1].text : '';
  });
}

test('realtime voice keeps fuller response transcript over shorter late audio transcript', async ({ page }) => {
  await setupRealtimeVoiceHarness(page);

  const fullTranscript =
    "You're noticing a pressured moment around changing jobs, and that makes sense. What value do you want to express, even if you don't know the answer yet?";

  await dispatchRealtimeEvent(page, {
    type: 'response.done',
    response: {
      id: 'resp_voice_full',
      status: 'completed',
      output: [
        {
          id: 'item_voice_full',
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_audio', transcript: fullTranscript }]
        }
      ]
    }
  });
  await dispatchRealtimeEvent(page, {
    type: 'response.output_audio.done',
    response_id: 'resp_voice_full',
    item_id: 'item_voice_full'
  });
  await dispatchRealtimeEvent(page, {
    type: 'response.output_audio_transcript.done',
    response_id: 'resp_voice_full',
    item_id: 'item_voice_full',
    transcript:
      "You're noticing a pressured moment around changing jobs, and that makes sense. What value do you want to express, even if you don't know the"
  });

  expect(await getLastCoachMessageText(page)).toBe(fullTranscript);
});

test('realtime voice typed messages create one coach response', async ({ page }) => {
  await setupRealtimeVoiceHarness(page);
  await installRealtimeEventCapture(page);

  await page.locator('#messageInput').fill("I'm noticing the anxious thought before reacting.");
  await page.locator('#sendButton').click();

  await expect.poll(async () => (await getSentRealtimeEvents(page, 'response.create')).length).toBe(1);

  const sentEvents = await getSentRealtimeEvents(page);
  expect(sentEvents.filter((event) => event.type === 'conversation.item.create')).toHaveLength(1);
  expect(sentEvents.filter((event) => event.type === 'response.create')).toHaveLength(1);
});

test('realtime voice does not create another response for a spoken turn while coach response is active', async ({
  page
}) => {
  await setupRealtimeVoiceHarness(page);
  await installRealtimeEventCapture(page);

  await dispatchRealtimeEvent(page, {
    type: 'response.output_audio.delta',
    response_id: 'resp_active_voice',
    item_id: 'item_active_voice'
  });
  await dispatchRealtimeEvent(page, {
    type: 'conversation.item.input_audio_transcription.completed',
    item_id: 'voice_client_feedback',
    transcript: "I'm accidentally talking over the coach audio."
  });

  expect(await getSentRealtimeEvents(page, 'response.create')).toHaveLength(0);
  await expect(page.locator('#voiceStatus')).toContainText('Wait for the coach to finish speaking.');
});

test('realtime voice treats active-response server errors as recoverable busy turns', async ({ page }) => {
  await setupRealtimeVoiceHarness(page);

  await dispatchRealtimeEvent(page, {
    type: 'error',
    error: {
      message:
        'Conversation already has an active response in progress: resp_duplicate_guard. Wait until the response is finished before creating a new one.'
    }
  });

  await expect(page.locator('#voiceStatus')).toContainText('Wait for the coach to finish speaking.');
  await expect(page.getByRole('button', { name: 'Voice Active — End' })).toBeVisible();
  const voiceState = await page.evaluate(() =>
    window.__attunementInsightTestHooks.getVoiceConnectionState()
  );
  expect(voiceState).toBe('listening');
});

test('realtime voice replaces an earlier partial transcript with a later fuller transcript', async ({ page }) => {
  await setupRealtimeVoiceHarness(page);

  await dispatchRealtimeEvent(page, {
    type: 'response.output_audio_transcript.delta',
    response_id: 'resp_voice_delta',
    item_id: 'item_voice_delta',
    delta: "You're noticing a pressured decision"
  });

  expect(await getLastCoachMessageText(page)).toBe("You're noticing a pressured decision");

  const fullTranscript =
    "You're noticing a pressured decision, and that makes sense. What is one value you want your next step to honor?";
  await dispatchRealtimeEvent(page, {
    type: 'response.output_audio_transcript.done',
    response_id: 'resp_voice_delta',
    item_id: 'item_voice_delta',
    transcript: fullTranscript
  });

  expect(await getLastCoachMessageText(page)).toBe(fullTranscript);
});

test('realtime voice client transcripts keep the composer stable', async ({ page }) => {
  await setupRealtimeVoiceHarness(page);

  await page.locator('#messageInput').focus();
  await page.evaluate(() => {
    window.__stableMessageInput = document.getElementById('messageInput');
  });

  await dispatchRealtimeEvent(page, {
    type: 'conversation.item.input_audio_transcription.completed',
    item_id: 'voice_client_stable',
    transcript: "I'm noticing the anxious thought and naming it as a thought."
  });

  await expect(page.locator('#messageInput')).toBeVisible();
  await expect(page.locator('#messageInput')).toBeEnabled();

  const composerState = await page.evaluate(() => {
    const input = document.getElementById('messageInput');
    const composer = document.querySelector('.composer');
    const composerBox = composer?.getBoundingClientRect();
    return {
      inputNodeStable: input === window.__stableMessageInput,
      inputFocused: document.activeElement === input,
      composerVisible: Boolean(
        composer &&
          window.getComputedStyle(composer).display !== 'none' &&
          composerBox &&
          composerBox.width > 0 &&
          composerBox.height > 0
      )
    };
  });

  expect(composerState).toEqual({
    inputNodeStable: true,
    inputFocused: true,
    composerVisible: true
  });
});

test('realtime voice coach transcript deltas update the existing message element', async ({ page }) => {
  await setupRealtimeVoiceHarness(page);

  await dispatchRealtimeEvent(page, {
    type: 'response.output_audio_transcript.delta',
    response_id: 'resp_voice_stable_delta',
    item_id: 'item_voice_stable_delta',
    delta: "You're noticing"
  });

  await expect(page.locator('.message.coach .transcript-message-text').last()).toContainText(
    "You're noticing"
  );
  await page.evaluate(() => {
    window.__stableCoachMessage = document.querySelector('.message.coach');
  });

  await dispatchRealtimeEvent(page, {
    type: 'response.output_audio_transcript.delta',
    response_id: 'resp_voice_stable_delta',
    item_id: 'item_voice_stable_delta',
    delta: ' a pressured decision'
  });

  const partialTranscript = "You're noticing a pressured decision";
  await expect(page.locator('.message.coach .transcript-message-text').last()).toHaveText(
    partialTranscript
  );
  expect(await getLastCoachMessageText(page)).toBe(partialTranscript);
  expect(
    await page.evaluate(() => document.querySelector('.message.coach') === window.__stableCoachMessage)
  ).toBe(true);

  const fullTranscript =
    "You're noticing a pressured decision, and that makes sense. What is one value you want your next step to honor?";
  await dispatchRealtimeEvent(page, {
    type: 'response.output_audio_transcript.done',
    response_id: 'resp_voice_stable_delta',
    item_id: 'item_voice_stable_delta',
    transcript: fullTranscript
  });

  await expect(page.locator('.message.coach .transcript-message-text').last()).toHaveText(
    fullTranscript
  );
  expect(await getLastCoachMessageText(page)).toBe(fullTranscript);
  expect(
    await page.evaluate(() => document.querySelector('.message.coach') === window.__stableCoachMessage)
  ).toBe(true);
});

test('realtime voice keeps max-token incomplete status visible after audio ends', async ({ page }) => {
  await setupRealtimeVoiceHarness(page);

  await dispatchRealtimeEvent(page, {
    type: 'response.done',
    response: {
      id: 'resp_voice_incomplete',
      status: 'incomplete',
      status_details: { reason: 'max_output_tokens' },
      output: [
        {
          id: 'item_voice_incomplete',
          type: 'message',
          role: 'assistant',
          content: [
            {
              type: 'output_audio',
              transcript: "What value do you want to express, even if you don't know the"
            }
          ]
        }
      ]
    }
  });
  await dispatchRealtimeEvent(page, {
    type: 'response.output_audio.done',
    response_id: 'resp_voice_incomplete',
    item_id: 'item_voice_incomplete'
  });

  await expect(page.locator('#voiceStatus')).toContainText('Voice reply hit the output limit.');
  await expect(page.locator('#voiceStatus')).not.toContainText('Listening...');
});

test('realtime voice exposes a reconnect path after data-channel errors', async ({ page }) => {
  await setupRealtimeVoiceHarness(page);

  await dispatchRealtimeEvent(page, {
    type: 'error',
    error: { message: 'Temporary realtime outage' }
  });

  await expect(page.locator('#voiceStatus')).toContainText('Voice error: Temporary realtime outage');
  await expect(page.getByRole('button', { name: 'Reconnect Voice' })).toBeVisible();
  const voiceState = await page.evaluate(() =>
    window.__attunementInsightTestHooks.getVoiceConnectionState()
  );
  expect(voiceState).toBe('reconnectable_error');
});

test('reflection guide updates from LLM concept matching during chat', async ({ page }) => {
  await routeStressReframingApp(page, async (route, request) => {
    const body = JSON.parse(request.postData() || '{}');
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(buildGuidePayload(body.transcript_signature, { concept: 2 }))
    });
  });

  await page.goto(`${staticServer.baseUrl}/index.html`);
  await page.getByRole('button', { name: 'Start Scenario' }).click();
  const reflectionGuide = page.locator('#reflectionGuideBox');
  await expect(reflectionGuide.getByText('0 / 4')).toBeVisible();

  await page.locator('#messageInput').fill("I'm worried that I might lose my job.");
  await page.locator('#sendButton').click();

  await expect(reflectionGuide.getByText('2 / 4')).toBeVisible();
  await expect(reflectionGuide.locator('.client-guide-badge.status-met').first()).toBeVisible();
  await expect(
    reflectionGuide.locator('.client-guide-feedback').filter({ hasText: "I'm worried that I might lose my job." }).first()
  ).toBeVisible();
});

test('reflection guide ignores stale LLM score responses', async ({ page }) => {
  let firstGuideRouteResolve;
  const firstGuideRouteReady = new Promise((resolve) => {
    firstGuideRouteResolve = resolve;
  });
  let releaseFirstGuideResponse;
  const firstGuideResponseReleased = new Promise((resolve) => {
    releaseFirstGuideResponse = resolve;
  });
  let guideRequestCount = 0;

  await routeStressReframingApp(page, async (route, request) => {
    guideRequestCount += 1;
    const body = JSON.parse(request.postData() || '{}');

    if (guideRequestCount === 1) {
      firstGuideRouteResolve();
      await firstGuideResponseReleased;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(buildGuidePayload(body.transcript_signature, { concept: 2 }))
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(buildGuidePayload(body.transcript_signature, { concept: 2, reflection: 3 }))
    });
  });

  await page.goto(`${staticServer.baseUrl}/index.html`);
  await page.getByRole('button', { name: 'Start Scenario' }).click();
  const reflectionGuide = page.locator('#reflectionGuideBox');

  await page.locator('#messageInput').fill("I'm worried that I might lose my job.");
  await page.locator('#sendButton').click();
  await firstGuideRouteReady;
  await expect(page.getByText('Thanks for naming that.')).toBeVisible();

  await page.locator('#messageInput').fill('I can ask my manager for feedback today.');
  await page.locator('#sendButton').click();
  await expect(reflectionGuide.getByText('5 / 6')).toBeVisible();

  releaseFirstGuideResponse();
  await page.waitForTimeout(100);
  await expect(reflectionGuide.getByText('5 / 6')).toBeVisible();
  await expect(reflectionGuide.getByText('0 / 6')).toHaveCount(0);
});

test('reflection guide updates immediately before LLM response returns', async ({ page }) => {
  let releaseGuideResponse;
  const guideResponseReleased = new Promise((resolve) => {
    releaseGuideResponse = resolve;
  });

  await routeStressReframingApp(page, async (route, request) => {
    const body = JSON.parse(request.postData() || '{}');
    await guideResponseReleased;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(buildGuidePayload(body.transcript_signature, { concept: 2 }))
    });
  });

  await page.goto(`${staticServer.baseUrl}/index.html`);
  await page.getByRole('button', { name: 'Start Scenario' }).click();
  const reflectionGuide = page.locator('#reflectionGuideBox');

  await page.locator('#messageInput').fill("I'm worried that I might lose my job.");
  await page.locator('#sendButton').click();
  await expect(reflectionGuide.getByText('2 / 4')).toBeVisible();
  await expect(
    reflectionGuide.locator('.client-guide-feedback').filter({ hasText: "I'm worried that I might lose my job." }).first()
  ).toBeVisible();

  releaseGuideResponse();
  await expect(reflectionGuide.getByText('2 / 4')).toBeVisible();
});

test('reflection guide keeps local progress when LLM guide call fails', async ({ page }) => {
  await routeStressReframingApp(page, async (route) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ detail: 'model unavailable' })
    });
  });

  await page.goto(`${staticServer.baseUrl}/index.html`);
  await page.getByRole('button', { name: 'Start Scenario' }).click();
  const reflectionGuide = page.locator('#reflectionGuideBox');

  await page.locator('#messageInput').fill("I'm worried that I might lose my job.");
  await page.locator('#sendButton').click();

  await expect(reflectionGuide.getByText('2 / 4')).toBeVisible();
  await expect(reflectionGuide.getByText('0 / 10')).toHaveCount(0);
});

test('reflection guide LLM refinement does not erase local positive progress', async ({ page }) => {
  await routeStressReframingApp(page, async (route, request) => {
    const body = JSON.parse(request.postData() || '{}');
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(buildGuidePayload(body.transcript_signature, { concept: 2, reflection: 0 }))
    });
  });

  await page.goto(`${staticServer.baseUrl}/index.html`);
  await page.getByRole('button', { name: 'Start Scenario' }).click();
  const reflectionGuide = page.locator('#reflectionGuideBox');

  await page.locator('#messageInput').fill('I can ask my manager for feedback today.');
  await page.locator('#sendButton').click();

  await expect(reflectionGuide.getByText('3 / 6')).toBeVisible();
  await expect(reflectionGuide.getByText('0 / 6')).toHaveCount(0);
});

test('reflection guide credits screenshot-like stress reframe transcript without LLM', async ({ page }) => {
  await routeStressReframingApp(page, async (route) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ detail: 'model unavailable' })
    });
  });

  await page.goto(`${staticServer.baseUrl}/index.html`);
  await page.getByRole('button', { name: 'Start Scenario' }).click();
  const reflectionGuide = page.locator('#reflectionGuideBox');

  const clientMessages = [
    "I'm worried that I might lose my job.",
    'Well, my boss says a lot of good things about me, and so does her boss.',
    'The market is tough.',
    'But I might be fairly secure in my job because people like me there.',
    'Probably more like a four right now.',
    "I'll leave it as an optional tool for later."
  ];

  for (const [index, message] of clientMessages.entries()) {
    await page.locator('#messageInput').fill(message);
    await page.locator('#sendButton').click();
    await expect(page.locator('.message.client')).toHaveCount(index + 1);
    await expect(page.locator('.message.coach').filter({ hasText: 'Thanks for naming that.' })).toHaveCount(index + 1);
  }

  await expect(reflectionGuide.getByText('4 / 4')).toBeVisible();
  await expect(reflectionGuide.getByText(/\/ 6/)).toBeVisible();
  await expect(reflectionGuide.getByText('0 / 10')).toHaveCount(0);
  await expect(reflectionGuide.getByText(/fairly secure/)).toBeVisible();
  await expect(reflectionGuide.locator('.client-guide-feedback').first()).toBeVisible();
});

test('values reflection guide updates immediately before LLM response returns', async ({ page }) => {
  let releaseGuideResponse;
  const guideResponseReleased = new Promise((resolve) => {
    releaseGuideResponse = resolve;
  });

  await routeValuesClarityApp(page, async (route, request) => {
    const body = JSON.parse(request.postData() || '{}');
    await guideResponseReleased;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(buildValuesGuidePayload(body.transcript_signature, { concept: 2 }))
    });
  });

  await page.goto(`${staticServer.baseUrl}/index.html`);
  await page.getByRole('button', { name: 'Start Scenario' }).click();
  const reflectionGuide = page.locator('#reflectionGuideBox');
  await expect(reflectionGuide.getByText('0 / 4')).toBeVisible();

  await page.locator('#messageInput').fill('Intellectual curiosity.');
  await page.locator('#sendButton').click();

  await expect(reflectionGuide.getByText('0 / 4')).toHaveCount(0);
  await expect(reflectionGuide.getByText(/Intellectual curiosity/).first()).toBeVisible();

  releaseGuideResponse();
  await expect(reflectionGuide.getByText('0 / 4')).toHaveCount(0);
});

test('values reflection guide updates from realtime voice client transcript events', async ({ page }) => {
  await setupRealtimeValuesVoiceHarness(page);
  const reflectionGuide = page.locator('#reflectionGuideBox');
  await expect(reflectionGuide.getByText('0 / 4')).toBeVisible();

  await dispatchRealtimeEvent(page, {
    type: 'conversation.item.input_audio_transcription.completed',
    item_id: 'voice_value_1',
    transcript: 'Intellectual curiosity.'
  });

  await expect(reflectionGuide.getByText('0 / 4')).toHaveCount(0);
  await expect(reflectionGuide.getByText(/Intellectual curiosity/).first()).toBeVisible();

  await dispatchRealtimeEvent(page, {
    type: 'conversation.item.done',
    item: {
      id: 'voice_value_2',
      role: 'user',
      content: [{ type: 'input_text', text: 'I think probably building an LLM wiki.' }]
    }
  });

  await expect(reflectionGuide.getByText('0 / 10')).toHaveCount(0);
  await expect(reflectionGuide.getByText(/LLM wiki/i).first()).toBeVisible();
});

test('values reflection guide keeps local progress when guide call fails', async ({ page }) => {
  await routeValuesClarityApp(page, async (route) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ detail: 'model unavailable' })
    });
  });

  await page.goto(`${staticServer.baseUrl}/index.html`);
  await page.getByRole('button', { name: 'Start Scenario' }).click();
  const reflectionGuide = page.locator('#reflectionGuideBox');

  const clientMessages = [
    'Intellectual curiosity.',
    'I want to learn more about artificial intelligence.',
    'I think building something.',
    'I think probably building an LLM wiki.'
  ];

  for (const [index, message] of clientMessages.entries()) {
    await page.locator('#messageInput').fill(message);
    await page.locator('#sendButton').click();
    await expect(page.locator('.message.client')).toHaveCount(index + 1);
  }

  await expect(reflectionGuide.getByText('0 / 10')).toHaveCount(0);
  await expect(reflectionGuide.getByText('0 / 4')).toHaveCount(0);
  await expect(reflectionGuide.getByText(/Intellectual curiosity/).first()).toBeVisible();
  await expect(reflectionGuide.getByText(/LLM wiki/i).first()).toBeVisible();
  await expect(reflectionGuide.locator('.client-guide-feedback').first()).toBeVisible();
});

test('values LLM refinement does not erase local positive progress', async ({ page }) => {
  await routeValuesClarityApp(page, async (route, request) => {
    const body = JSON.parse(request.postData() || '{}');
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(buildValuesGuidePayload(body.transcript_signature, { concept: 0, reflection: 0 }))
    });
  });

  await page.goto(`${staticServer.baseUrl}/index.html`);
  await page.getByRole('button', { name: 'Start Scenario' }).click();
  const reflectionGuide = page.locator('#reflectionGuideBox');

  await page.locator('#messageInput').fill('Intellectual curiosity.');
  await page.locator('#sendButton').click();

  await expect(reflectionGuide.getByText('0 / 4')).toHaveCount(0);
  await expect(reflectionGuide.getByText('0 / 10')).toHaveCount(0);
});

test('client progress source copy avoids competitive benchmark language', async () => {
  const appSource = fs.readFileSync(path.join(APP_ROOT, 'app.js'), 'utf8');

  expect(appSource).not.toMatch(
    /Beat your benchmark|Pass standard|Benchmark pending|Personal best|moved the bar|Beat your best/i
  );
});

async function routeAdminApp(page) {
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());

    if (request.method() === 'GET' && url.pathname === '/auth/session') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ authenticated: true, username: 'admin' })
      });
      return;
    }

    if (request.method() === 'GET' && url.pathname === '/admin/scenarios') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
      return;
    }

    if (request.method() === 'GET' && url.pathname === '/admin/evaluations') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
      return;
    }

    await route.continue();
  });
}

for (const mode of ['explicit', 'auto']) {
  test(`client ${mode} dark mode keeps prebrief and progress text readable`, async ({ page }) => {
    await prepareDarkMode(page, mode);
    await routeValuesClarityApp(page, async (route) => {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ detail: 'model unavailable' })
      });
    });

    await page.goto(`${staticServer.baseUrl}/index.html`);

    await expect(page.locator('#prebriefCard .prebrief-meta-item')).toHaveCount(5);
    await expect(page.getByText('This scenario', { exact: true })).toBeVisible();
    await expect(page.getByText('Across all scenarios', { exact: true })).toBeVisible();
    await expect(page.getByText('Session variations', { exact: true })).toBeVisible();

    await expectReadableTextContrast(
      page,
      [
        '#prebriefCard .prebrief-meta-item',
        '#prebriefCard .progress-stat-card',
        '#prebriefCard .progress-mini-column',
        '#prebriefCard .progress-variant-card'
      ].join(',')
    );
  });

  test(`admin ${mode} dark mode keeps panels, fields, menus, and repeated cards readable`, async ({ page }) => {
    await prepareDarkMode(page, mode);
    await routeAdminApp(page);

    await page.goto(`${staticServer.baseUrl}/admin.html`);
    await page.getByRole('button', { name: /Scenarios & Evaluations/ }).click();
    await expect(page.locator('.admin-scenario-picker-panel')).toBeVisible();

    await page.evaluate(() => {
      const target = document.querySelector('.admin-panel');
      if (!target || document.querySelector('[data-contrast-repeatable-fixture]')) {
        return;
      }

      target.insertAdjacentHTML(
        'beforeend',
        `
          <div class="repeatable-card" data-contrast-repeatable-fixture="true">
            <div class="label">Repeatable entry</div>
            <div class="admin-inline-help">Editable repeated rows should stay readable in dark mode.</div>
            <input class="field-input" value="Readable value" aria-label="Repeatable value" />
          </div>
        `
      );
    });

    await expect(page.locator('[data-contrast-repeatable-fixture]')).toBeVisible();

    await expectReadableTextContrast(
      page,
      [
        '.admin-shell-note-card',
        '.admin-panel',
        '.admin-rail-card',
        '.admin-scenario-picker-panel',
        '.admin-empty-state',
        '.field-input',
        '.field-textarea',
        '.repeatable-card'
      ].join(',')
    );
  });
}

test('admin app uses scenario and evaluation language', async ({ page }) => {
  await routeAdminApp(page);

  await page.goto(`${staticServer.baseUrl}/admin.html`);
  await expectNoPageHorizontalOverflow(page);

  await expect(page.getByText('Create and refine coaching scenario bundles')).toBeVisible();
  await expect(page.getByRole('button', { name: /Scenarios & Evaluations/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Create New Scenario' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Coaching Brief' })).toBeVisible();
  await expect(page.getByText('Alternate Framings')).toBeVisible();
  await expect(page.getByText('Voice Cues')).toBeVisible();
  await expect(page.getByText(/Differential Diagnoses|Audible Symptoms|Evidence Ledger|Speaker \/ Interview/i)).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('heading', { name: 'Create New Scenario' })).toBeVisible();
  await expectNoPageHorizontalOverflow(page);
});
