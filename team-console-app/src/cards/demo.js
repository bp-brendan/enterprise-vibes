import { regionsIn, statusAsked } from '../../public/cardPhrases.js';
import { answerInWords, readQuestion, TEXT_ONLY } from './question.js';
import { projectWords, sureCard } from './rules.js';

/** Demo mode has no model. Questions rules.js knows are answered before they get here; these stand in for the model. */

/** What the demo says when it doesn't know the question. */
export const DEMO_NO_ANSWER = 'This demo has scripted answers and can’t answer that one. In a deployed Workplane, the AI assistant answers from your team’s projects, notes and skills.';

/** Words from the sample data when the question is about a project or a fact, or '' to leave it to the other scripted answers (notes, skills, agents). */
export const mockAnswer = (q, facts = {}) => (TEXT_ONLY.test(q.text) && !q.named.length ? '' : answerInWords(q, facts));

/** What a draft is about when it isn't projects. */
const KINDS = [
  [/allowance|tokens/i, () => sureCard(readQuestion('my AI allowance'))],
  [/notice/i, () => ({ title: 'Notices', source: 'status', fields: ['notice', 'about'] })],
  [/output/i, () => ({ title: 'Pinned outputs', source: 'outputs', fields: ['project', 'output', 'value'] })],
  [/deploys|deployments/i, () => ({ title: 'Deploys this week', source: 'deploys', days: 7, fields: ['project', 'stage', 'started'] })]
];

/** A card as make-a-card would draft it. A figure fits a chip best, so it's one unless they ask for rows or a chart. */
export function mockDraft(prompt) {
  const status = statusAsked(prompt);
  const [region] = regionsIn(prompt);
  const plan = sureCard(readQuestion(prompt)) || KINDS.find(([re]) => re.test(prompt))?.[1]() || { ...projectWords(status), source: 'projects', where: { ...(status ? { status } : {}), ...(region ? { region } : {}) }, fields: ['project', 'state'] };
  const { limit, sort, fields, group, style, ...card } = plan;
  const rows = /\b(?:list|table|which|chart|graph|by)\b/i.test(prompt);
  return JSON.stringify(rows ? { ...card, ...(fields ? { fields, limit, sort } : {}), ...(group ? { group, style } : {}) } : { ...card, type: 'micro', fields: ['label', 'value'] });
}
