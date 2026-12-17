import { regionsIn } from '../../public/cardPhrases.js';
import { CARD_SOURCES } from '../../public/cardTypes.js';
import { answerInWords, fits, readQuestion, TEXT_ONLY } from './question.js';

/**
 * Demo mode has no model, so fixed rules here stand in for one: they match words in the question and write the same
 * CARD line or draft a model would, which then goes through the same checks. Nothing here runs outside demo mode.
 */
function daysIn(p) {
  const n = p.match(/\b(?:last|past|next) (\d{1,2}) (hours?|days?|weeks?)\b/);
  if (n) return Math.min(90, n[2].startsWith('h') ? 1 : Number(n[1]) * (n[2].startsWith('w') ? 7 : 1));
  return /\btoday\b|last 24 hours/.test(p) ? 1 : /\byesterday\b/.test(p) ? 2 : /\b(?:this|last|past|next) week\b/.test(p) ? 7 : /\b(?:this|last|past|next) month\b/.test(p) ? 30 : 0;
}
const typeIn = (p) => (/\b(?:what|which) (?:regions?|stages?) (?:are|do|have)\b|\b(?:charts?|graphs?|break ?down|over time|by (?:status|region|stage|day|owner|type))\b/.test(p) ? 'chart' : /\bhow many\b|\bnumber of\b|\bcount\b/.test(p) ? 'number' : /\btable\b/.test(p) ? 'table' : '');

/** Shape a card by type: rows with fields, one figure, or a chart by the source's natural grouping. */
function shaped(type, source, fields, p, extra = {}) {
  if (type === 'number') return { type, source };
  if (type === 'chart') {
    const by = p.match(/\b(?:by|what|which) (status|region|stage|day|owner|type)s?\b/)?.[1];
    const named = { day: CARD_SOURCES[source].time, type: 'kind' }[by] || by;
    const group = Object.hasOwn(CARD_SOURCES[source].fields, named || '') ? named : /over time/.test(p) && CARD_SOURCES[source].time ? CARD_SOURCES[source].time : { projects: 'status', deploys: 'stage', activity: 'kind', status: 'level', timers: 'ends', catalog: 'template', outputs: 'project', allowance: 'whose' }[source];
    return { type, source, group, style: CARD_SOURCES[source].fields[group].kind === 'time' && /line|over time/.test(p) ? 'line' : 'bar' };
  }
  return { type: type || 'list', source, fields, limit: 10, ...extra };
}

const words = (one, many, none) => ({ one: `{n} ${one}`, many: `{n} ${many}`, none });

/** The card a question asks for, or null when it isn't one this stand-in knows. */
function planned(prompt, last, follows = false) {
  const p = String(prompt).toLowerCase().replace(/[’]/g, "'").trim();
  const days = daysIn(p);
  const region = regionsIn(p)[0];
  const type = typeIn(p);
  if (last && follows) return followUp(p, last, { days, region, type });
  if (TEXT_ONLY.test(p) || p.length > 200) return null;
  const within = days ? { days } : {};

  if (/\ballowance\b|\btokens?\b(?!.*\bmcp\b)|\bai (?:usage|budget)\b/.test(p) && !/mcp/.test(p)) {
    const whose = /\bteam\b|\bwe\b|\bour\b|everyone/.test(p) ? 'team' : 'mine';
    return { title: `${whose === 'team' ? 'Team' : 'My'} AI allowance left`, type: 'number', source: 'allowance', where: { whose }, measure: 'percentLeft', states: [{ when: { lte: 5 }, state: 'bad', word: 'Almost out' }, { when: { lte: 25 }, state: 'warning', word: 'Running low' }], otherwise: { state: 'good', word: 'Plenty' } };
  }
  if (/\btimers?\b|self-destruct|\bexpir\w+|\bsandbox(?:es)? (?:end|expire)|\bending\b/.test(p)) {
    const span = days || (/\bsoon\b/.test(p) ? 3 : 0);
    return { title: span ? `Timers ending in ${span} days` : 'Self-destruct timers', ...shaped(type, 'timers', ['project', 'ends', 'owner'], p, { sort: { by: 'ends', direction: 'asc' } }), ...(span ? { days: span } : {}), phrase: span ? words('timer ending soon', 'timers ending soon', 'No timers ending soon') : {} };
  }
  if (/\btemplates?\b|\bteam catalog\b/.test(p)) {
    const where = { ...(/\bupdates?\b|out of date|newer/.test(p) ? { updateAvailable: true } : {}), ...(/one.?click/.test(p) ? { oneClick: true } : {}) };
    return { title: where.updateAvailable ? 'Templates with an update' : 'Team catalog templates', ...shaped(type, 'catalog', ['template', 'version'], p), where, phrase: where.updateAvailable ? words('template has an update', 'templates have updates', 'No template updates') : {} };
  }
  if (/\bpinned outputs?\b/.test(p)) return { title: 'Pinned outputs', ...shaped(type, 'outputs', ['output', 'value', 'project'], p) };
  if (/\bnotices?\b|\bincidents?\b|\boutages?\b/.test(p)) return { title: 'Notices', ...shaped(type, 'status', ['notice', 'about'], p) };
  if (/\bactivity\b|\bchang(?:ed|es)\b|\bhappened\b|\bedit(?:ed|s)?\b|\bwho (?:did|added|updated)\b|\bwhat's new\b/.test(p)) {
    const kind = [['skills', /\bskills?\b/], ['notes', /\bnotes?\b/], ['catalog', /\bcatalog\b/], ['people', /\b(?:people|members?|admins?)\b/], ['projects', /\bprojects?\b/]].find(([, re]) => re.test(p))?.[0];
    const span = days || 7;
    return { title: kind ? `Changes to ${kind}` : 'Recent changes', ...shaped(type, 'activity', ['change', 'who', 'at'], p, { sort: { by: 'at', direction: 'desc' } }), where: kind ? { kind } : {}, days: span, phrase: kind ? words(`recent change to ${kind}`, `recent changes to ${kind}`, `No recent changes to ${kind}`) : words('recent change', 'recent changes', 'No recent changes') };
  }
  const asksIfFine = /\b(?:is|are) (?:everything|all|we|our|the|things)\b.*\b(?:healthy|ok|okay|fine|good|well)\b/.test(p);
  const trouble = asksIfFine ? ['failed', 'attention'] : /\bfail\w*|\bbroken?\b|\bred\b/.test(p) ? ['failed'] : /\battention\b|\bproblems?\b|\bissues?\b|\btrouble\b|\bwrong\b|\bunhealthy\b/.test(p) ? ['failed', 'attention'] : /\bdrift\w*|\byellow\b/.test(p) ? ['attention'] : /\bhealthy\b|\bgreen\b/.test(p) ? ['healthy'] : null;
  if (/\bdeploys\b|\bdeployments\b|\bbeing deployed\b|\bdeploying\b/.test(p)) {
    const stage = /\bdeploying\b|\bbeing deployed\b|\brunning\b|\bin progress\b/.test(p) ? ['validating', 'approving', 'deploying'] : null;
    // What failed is about projects: Workplane only dates the deploys it started itself.
    if (!trouble) return { title: stage ? 'Deploys in progress' : 'Deploys', ...shaped(type, 'deploys', ['project', 'stage', 'started'], p, { sort: { by: 'started', direction: 'desc' } }), where: stage ? { stage } : {}, ...within, phrase: stage ? words('deploy in progress', 'deploys in progress', 'No deploys in progress') : {} };
  }
  const draft = /\bdrafts?\b|not deployed/.test(p) ? ['draft'] : null;
  if (!trouble && !draft && !region && !/\bprojects?\b|\bregions\b|\bstatus of (?:everything|all)\b/.test(p)) return null;
  const status = trouble || draft;
  const name = !status ? ['project', 'projects', 'No projects', 'Projects'] : trouble?.length > 1 ? ['project with problems', 'projects with problems', 'All projects healthy', 'Projects with problems'] : { failed: ['failed project', 'failed projects', 'No failed projects', 'Failed projects'], attention: ['project needs attention', 'projects need attention', 'No projects need attention', 'Projects that need attention'], healthy: ['healthy project', 'healthy projects', 'No healthy projects', 'Healthy projects'], draft: ['draft project', 'draft projects', 'No draft projects', 'Draft projects'] }[status[0]];
  const where = { ...(status ? { status: status.length > 1 ? status : status[0] } : {}), ...(region ? { region } : {}) };
  // "How are our projects doing?" is about the spread, so a chart by status.
  const kind = type || (!status && /\bhow (?:are|is)\b|\bstatus\b/.test(p) ? 'chart' : '');
  const shape = shaped(kind, 'projects', ['project', 'state', 'region'], p, { sort: { by: 'project', direction: 'asc' } });
  return { ...(kind === 'chart' ? { say: shape.group === 'status' ? 'Here’s how your projects are doing.' : `Here are your projects by ${shape.group}.` } : {}), title: `${name[3]}${shape.group ? ` by ${shape.group}` : ''}${region ? ` in ${region}` : ''}`, ...shape, where, phrase: words(name[0], name[1], name[2]) };
}

function followUp(p, last, { days, region, type }) {
  const { title, phrase, states, otherwise, within, ...card } = structuredClone(last);
  const where = { ...(card.where || {}), ...(region ? { region } : {}) };
  if (card.source === 'projects' && /\bfail/.test(p)) where.status = 'failed';
  if (card.source === 'projects' && /\bhealthy\b/.test(p)) where.status = 'healthy';
  const next = type || (/\blist\b/.test(p) ? 'list' : '');
  if (!region && !days && !next && where.status === card.where?.status) return null;
  const base = next && next !== card.type ? shaped(next, card.source, Object.keys(CARD_SOURCES[card.source].fields).slice(0, 3), p) : card;
  return { title: region ? `${title.replace(/ in [a-z]{2}-[a-z]+$/, '')} in ${region}` : title, ...base, where, ...(days || within ? { days: days || within.days } : {}), phrase, ...(states ? { states } : {}), otherwise };
}

/** What the demo says when none of its rules know the question. */
export const DEMO_NO_ANSWER = 'This demo has scripted answers and can’t answer that one. In a deployed Workplane, the AI assistant answers from your team’s projects, notes and skills.';

/**
 * A whole reply: a sentence and a CARD line when a card answers the question, words from the sample data when it's about a
 * project or a fact, or '' to leave it to the other scripted answers (notes, skills, agents).
 */
export function mockAnswer(prompt, { last = null, q = readQuestion(prompt, { last }), facts = {}, cards = true } = {}) {
  const plan = cards ? planned(prompt, last, q.followUp) : null;
  const shown = plan && { ...plan, ...(plan.days ? { within: { days: plan.days } } : {}) };
  if (plan && fits(shown, q, last)) {
    const { say, ...card } = plan;
    return `${say ? `${say}\n` : ''}CARD ${JSON.stringify(card)}`;
  }
  return TEXT_ONLY.test(q.text) && !q.named.length ? '' : answerInWords(q, facts);
}

/** The same card as make-a-card would draft it. A figure fits a chip best, so it's one unless they ask for rows or a chart. */
export function mockDraft(prompt) {
  const plan = planned(/\b(?:projects?|deploys|changes|timers?|allowance|tokens?|templates?|notices?|outputs?)\b/i.test(prompt) ? prompt : `${prompt} projects`, null) || planned('projects', null);
  const { say, limit, sort, fields, group, style, ...card } = plan;
  const rows = /\b(?:list|table|which|chart|graph|by)\b/i.test(prompt);
  return JSON.stringify(rows ? { ...card, ...(fields ? { fields, limit, sort } : {}), ...(group ? { group, style } : {}) } : { ...card, type: 'micro', fields: ['label', 'value'] });
}
