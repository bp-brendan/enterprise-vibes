import { answerInWords, fits, readQuestion, TEXT_ONLY } from './question.js';
import { planned } from './rules.js';

/**
 * Demo mode has no model. What rules.js is sure of is answered before it gets here; for the rest, this writes the same CARD
 * line or draft a model would, which then goes through the same checks. Nothing here runs outside demo mode.
 */

/** What the demo says when none of its rules know the question. */
export const DEMO_NO_ANSWER = 'This demo has scripted answers and can’t answer that one. In a deployed Workplane, the AI assistant answers from your team’s projects, notes and skills.';

/**
 * A whole reply: a CARD line when a card answers the question, words from the sample data when it's about a
 * project or a fact, or '' to leave it to the other scripted answers (notes, skills, agents).
 */
export function mockAnswer(prompt, { last = null, q = readQuestion(prompt, { last }), facts = {}, cards = true } = {}) {
  const plan = cards ? planned(prompt, last, q.followUp) : null;
  const shown = plan && { ...plan, ...(plan.days ? { within: { days: plan.days } } : {}) };
  if (plan && fits(shown, q, last)) return `CARD ${JSON.stringify(plan)}`;
  return TEXT_ONLY.test(q.text) && !q.named.length ? '' : answerInWords(q, facts);
}

/** The same card as make-a-card would draft it. A figure fits a chip best, so it's one unless they ask for rows or a chart. */
export function mockDraft(prompt) {
  const plan = planned(/\b(?:projects?|deploys|changes|timers?|allowance|tokens?|templates?|notices?|outputs?)\b/i.test(prompt) ? prompt : `${prompt} projects`, null) || planned('projects', null);
  const { limit, sort, fields, group, style, ...card } = plan;
  const rows = /\b(?:list|table|which|chart|graph|by)\b/i.test(prompt);
  return JSON.stringify(rows ? { ...card, ...(fields ? { fields, limit, sort } : {}), ...(group ? { group, style } : {}) } : { ...card, type: 'micro', fields: ['label', 'value'] });
}
