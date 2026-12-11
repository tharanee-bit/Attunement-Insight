const WELLBEING_INTENTS = [
  {
    intent_id: 'calmer',
    label: 'Feel calmer',
    icon: '🌿',
    description: 'Notice one body signal, thought, or cue before choosing your next response.',
    scenario_id: 'mindful_pause_001',
    promise: 'Leave with one grounded pause and response choice you can repeat today.',
    prebriefFocus: 'This run is about noticing one ordinary moment clearly before deciding what to do next.'
  },
  {
    intent_id: 'decision',
    label: 'Make a decision',
    icon: '⚖️',
    description: 'Separate the pressure around a decision from the value you want to practice.',
    scenario_id: 'values_clarity_001',
    promise: 'Leave with one value-aligned tiny next step.',
    prebriefFocus: 'This run is about naming the decision, noticing the pressure around it, and letting one value guide the next step.'
  },
  {
    intent_id: 'stress',
    label: 'Reframe stress',
    icon: '🌊',
    description: 'Look at what a stressful thought is actually telling you.',
    scenario_id: 'stress_reframing_001',
    promise: 'Leave with a more honest and balanced way to see the situation.',
    prebriefFocus: 'This run is about examining one stressful thought — checking what it is really saying, and whether it holds up.'
  },
  {
    intent_id: 'habit',
    label: 'Start a tiny habit',
    icon: '🔁',
    description: 'Find the one small action that might actually stick.',
    scenario_id: 'habit_change_001',
    promise: 'Leave with one small, specific action tied to a moment in your real day.',
    prebriefFocus: 'This run is about finding the version of the habit that is small enough to actually follow through on.'
  },
  {
    intent_id: 'self_support',
    label: 'Be kinder to myself',
    icon: '🤍',
    description: 'Practice talking to yourself the way you would talk to someone you care about.',
    scenario_id: 'positive_affirmations_001',
    promise: 'Leave with one honest, believable phrase you could actually say to yourself.',
    prebriefFocus: 'This run is about finding language that is genuinely kind — the kind you would offer a friend, turned toward yourself.'
  },
  {
    intent_id: 'listen',
    label: 'Listen before responding',
    icon: '👂',
    description: 'Check your first interpretation before you answer.',
    scenario_id: 'listening_before_responding_001',
    promise: 'Leave with one listening cue you can use in a real conversation.',
    prebriefFocus: 'This run is about noticing the cue or assumption that pulls you into reacting, then listening first.'
  },
  {
    intent_id: 'repair',
    label: 'Repair a conflict',
    icon: '🤝',
    description: 'Separate the conflict story from the part you can own.',
    scenario_id: 'repair_after_conflict_001',
    promise: 'Leave with one repair step that is honest, respectful, and small enough to try.',
    prebriefFocus: 'This run is about checking the story you are carrying and choosing one repairable next step.'
  },
  {
    intent_id: 'thought_examination',
    label: 'Untangle a worry',
    icon: '🔍',
    description: 'Slow down and look at one thought that has been weighing on you.',
    scenario_id: 'thought_examination_001',
    promise: 'Leave with a clearer, more honest picture of what that thought is actually saying.',
    prebriefFocus: 'This run is about taking one heavy or recurring thought and looking at it carefully — checking what it is saying, and whether it holds up.'
  }
];
const WELLBEING_INTENT_BY_ID = new Map(
  WELLBEING_INTENTS.map((intent) => [intent.intent_id, intent])
);
const WELLBEING_INTENT_BY_SCENARIO_ID = new Map(
  WELLBEING_INTENTS.map((intent) => [intent.scenario_id, intent])
);

const LEARNER_GUIDE_LABELS = {
  defines_mindfulness: 'Describe the skill in your own words',
  names_next_step: 'Choose one pause and response choice',
  names_stress_thought: 'Name the situation and thought',
  balanced_reframe: 'Check the evidence and balance the thought',
  spots_pattern: 'Notice the thought pattern or body signal',
  grounded_action: 'Choose one grounded next action',
  tiny_action: 'Shrink the behavior',
  cue_connection: 'Attach it to a real cue',
  barrier_plan: 'Plan for the friction point',
  next_attempt: 'Choose one tiny experiment',
  believable_affirmation: 'Keep the phrase believable',
  supportive_language: 'Use honest self-support',
  identifies_self_talk: 'Name the harsh thought',
  practice_plan: 'Choose a practice cue',
  value_vs_goal: 'Separate value from outcome',
  names_value: 'Name one personal value',
  applies_to_decision: 'Apply it to the tradeoff',
  values_action: 'Choose a values-aligned tiny action',
  defines_listening_first: 'Describe listening first',
  defines_repair: 'Describe repair in your own words',
  names_relationship_value: 'Name the relationship value',
  names_thought: 'Name the thought or worry',
  balanced_view: 'Build a balanced view',
  examines_evidence: 'Check what supports and complicates it',
  notices_shift: 'Notice the shift or next experiment',
  coaching_concept_explored: 'Name the concept in your own words',
  personalizes_concept: 'Connect the concept to your life',
  identifies_barrier: 'Notice barriers or unhelpful patterns',
  listening_cue: 'Name one listening cue',
  reflects_before_reply: 'Reflect before responding',
  repair_accountability: 'Name your part without over-blaming',
  repair_next_step: 'Choose one respectful repair step',
  current_insight: 'Share your current insight',
  differential_awareness: 'Consider another balanced perspective',
  initial_plan: 'Choose a realistic next practice',
  client_communication: 'Use clear self-supportive language',
  organization: 'Wrap up with one grounded next step'
};
// Keep top-level focus prompts broad so the client sees direction without evaluation leakage.
const ITEM_FOCUS_GUIDANCE = {
  names_stress_thought: {
    title: 'Situation and thought',
    liveNudge: 'You may still want to name the specific situation and the thought it triggered.',
    summaryFocus:
      'Start the next reflection by naming the situation and the thought your mind is offering.'
  },
  names_thought: {
    title: 'Thought or worry',
    liveNudge: 'You may still want to put the thought or worry into one clear sentence.',
    summaryFocus:
      'Name the thought as a thought, then check whether it is the full picture.'
  },
  balanced_reframe: {
    title: 'Balanced view',
    liveNudge: 'There may be room to check the evidence and name what else is also true.',
    summaryFocus:
      'Strengthen the reflection by putting both sides into one honest, balanced sentence.'
  },
  balanced_view: {
    title: 'Balanced view',
    liveNudge: 'There may be room to hold both the concern and another honest perspective.',
    summaryFocus:
      'Try writing one sentence that includes the worry and what else is also true.'
  },
  examines_evidence: {
    title: 'Evidence check',
    liveNudge: 'You may still want to name what supports the thought and what complicates it.',
    summaryFocus:
      'Check both sides of the thought so the next view is fair, not forced-positive.'
  },
  spots_pattern: {
    title: 'Pattern or body signal',
    liveNudge: 'You may still want to notice the thought pattern, feeling, or body signal.',
    summaryFocus:
      'Name the signal that shows up before the thought starts steering the moment.'
  },
  grounded_action: {
    title: 'Grounded action',
    liveNudge: 'A tiny next action could help this balanced view become usable.',
    summaryFocus:
      'Choose one small next action that fits the more balanced view.'
  },
  tiny_action: {
    title: 'Tiny behavior',
    liveNudge: 'There may be room to make the behavior smaller and easier to start.',
    summaryFocus:
      'Shrink the action until it feels realistic on an ordinary day.'
  },
  cue_connection: {
    title: 'Real cue',
    liveNudge: 'You may still want to attach the behavior to a cue that already happens.',
    summaryFocus:
      'Tie the tiny action to a real moment, routine, or trigger.'
  },
  barrier_plan: {
    title: 'Friction point',
    liveNudge: 'You may still want to name what could get in the way.',
    summaryFocus:
      'Plan for the likely friction point so the habit does not depend on motivation alone.'
  },
  next_attempt: {
    title: 'Tiny experiment',
    liveNudge: 'A small experiment could make the next attempt easier to try.',
    summaryFocus:
      'Choose one tiny experiment and treat the result as information, not a verdict.'
  },
  identifies_self_talk: {
    title: 'Harsh thought',
    liveNudge: 'You may still want to name the harsh thought before rewriting it.',
    summaryFocus:
      'Put the harsh thought in plain language, then turn toward a kinder alternative.'
  },
  practice_plan: {
    title: 'Practice cue',
    liveNudge: 'You may still want to choose when you will practice the phrase.',
    summaryFocus:
      'Attach the supportive phrase to one cue so it is easier to remember.'
  },
  applies_to_decision: {
    title: 'Decision tradeoff',
    liveNudge: 'There may be room to name the tradeoff or pressure around the decision.',
    summaryFocus:
      'Clarify the tradeoff so the value-guided action becomes easier to choose.'
  },
  values_action: {
    title: 'Values action',
    liveNudge: 'A tiny value-aligned action could give this reflection a practical close.',
    summaryFocus:
      'Choose one small action that expresses the value, even if the outcome is uncertain.'
  },
  listening_cue: {
    title: 'Reaction cue',
    liveNudge: 'You may still want to name the cue, feeling, or assumption that makes you react quickly.',
    summaryFocus:
      'Notice the cue or assumption that shows up before you answer.'
  },
  reflects_before_reply: {
    title: 'Reflect first',
    liveNudge: 'There may be room to reflect what you heard before adding your own point.',
    summaryFocus:
      'Practice reflecting the other person’s meaning before adding your own response.'
  },
  repair_accountability: {
    title: 'Balanced accountability',
    liveNudge: 'You may still want to name your part without taking responsibility for everything.',
    summaryFocus:
      'Separate accountability from over-blame before choosing the repair step.'
  },
  repair_next_step: {
    title: 'Tiny repair step',
    liveNudge: 'A respectful tiny repair step could make this easier to try.',
    summaryFocus:
      'Choose one repair step that is honest, respectful, and small enough to attempt.'
  },
  notices_shift: {
    title: 'Shift or experiment',
    liveNudge: 'You may still want to notice what shifted or choose one tiny experiment.',
    summaryFocus:
      'Name any shift in the thought, then choose one small experiment that fits the balanced view.'
  },
  coaching_concept_explored: {
    title: 'Concept clarity',
    liveNudge: 'There may be room to explain the concept more clearly.',
    summaryFocus:
      'Revisit the concept in your own words so the reflection has a clearer frame.'
  },
  personalizes_concept: {
    title: 'Personal example',
    liveNudge: 'There may be room to connect this to a specific moment.',
    summaryFocus:
      'Strengthen the reflection by naming a real example from daily life.'
  },
  identifies_barrier: {
    title: 'Barriers',
    liveNudge: 'You may still want to name what makes this hard.',
    summaryFocus:
      'Leave space to name a barrier or pattern that could get in the way.'
  },
  current_insight: {
    title: 'Current insight',
    liveNudge: 'A clearer insight may still help tie the reflection together.',
    summaryFocus:
      'A more explicit insight could help the reflection and next step feel connected.'
  },
  differential_awareness: {
    title: 'Balanced perspective',
    liveNudge: 'There may be room to consider a more balanced view.',
    summaryFocus:
      'Briefly naming another balanced perspective could strengthen the next pass.'
  },
  initial_plan: {
    title: 'Next practice',
    liveNudge: 'A clearer first step could strengthen the close of this session.',
    summaryFocus:
      'A more practical next step would give the reflection a steadier close.'
  },
  client_communication: {
    title: 'Self-supportive language',
    liveNudge: 'A bit more grounded self-support could strengthen this reflection.',
    summaryFocus:
      'A little more kind, plain-language self-talk could make the practice more supportive.'
  },
  organization: {
    title: 'Organized wrap-up',
    liveNudge: 'A clearer summary and transition may still help this feel more organized.',
    summaryFocus:
      'A cleaner summary and next-step transition would make the close feel more organized and confident.'
  }
};

export {
  WELLBEING_INTENTS,
  WELLBEING_INTENT_BY_ID,
  WELLBEING_INTENT_BY_SCENARIO_ID,
  LEARNER_GUIDE_LABELS,
  ITEM_FOCUS_GUIDANCE
};
