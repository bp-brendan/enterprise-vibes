import { regionsIn } from '../../public/cardPhrases.js';
import { CARD_SOURCES } from '../../public/cardTypes.js';
import { answerInWords, fits, projectsNamed, TEXT_ONLY } from './question.js';

/**
 * Questions Workplane answers by itself, with no AI and no tokens. `planned` matches words in a question to a card;
 * `sureCard` keeps that card only when every word of the question is accounted for, so one that asks for anything more
 * goes to the model. Demo mode, which has no model, uses `planned` more freely (demo.js).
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
    // A project's status is one of a few kinds (draft covers undeployed, too); its state is in the words IBM Cloud uses.
    const named = { day: CARD_SOURCES[source].time, type: 'kind', ...(source === 'projects' ? { status: 'state' } : {}) }[by] || by;
    const group = Object.hasOwn(CARD_SOURCES[source].fields, named || '') ? named : /over time/.test(p) && CARD_SOURCES[source].time ? CARD_SOURCES[source].time : { projects: 'state', deploys: 'stage', activity: 'kind', status: 'level', timers: 'ends', catalog: 'template', outputs: 'project', allowance: 'whose' }[source];
    return { type, source, group, style: CARD_SOURCES[source].fields[group].kind === 'time' && /line|over time/.test(p) ? 'line' : 'bar' };
  }
  return { type: type || 'list', source, fields, limit: 10, ...extra };
}

const ASKS_IF_FINE = /\b(?:is|are) (?:everything|all|we|our|the|things)\b.*\b(?:healthy|ok|okay|fine|good|well)\b/;
const words = (one, many, none) => ({ one: `{n} ${one}`, many: `{n} ${many}`, none });

/** A count of projects in these states, as a title and the phrases a chip and an answer use. */
export function projectWords(status) {
  const states = status === undefined ? [] : [status].flat();
  const of = states.length > 1 ? { title: 'Projects with problems', ...words('project with problems', 'projects with problems', 'No projects with problems') } : {
    failed: { title: 'Failed projects', ...words('failed project', 'failed projects', 'No failed projects') },
    attention: { title: 'Projects that need attention', ...words('project needs attention', 'projects need attention', 'No projects need attention') },
    healthy: { title: 'Healthy projects', ...words('healthy project', 'healthy projects', 'No healthy projects') },
    draft: { title: 'Draft projects', ...words('draft project', 'draft projects', 'No draft projects') },
    deploying: { title: 'Projects being deployed', ...words('project deploying', 'projects deploying', 'No projects deploying') }
  }[states[0]];
  const { title, ...phrase } = of || { title: 'Projects', ...words('project', 'projects', 'No projects') };
  return { title, phrase };
}

/** The card a question asks for, or null when these rules know none. */
export function planned(prompt, last = null, follows = false) {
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
  const asksIfFine = ASKS_IF_FINE.test(p);
  const trouble = asksIfFine ? ['failed', 'attention'] : /\bfail\w*|\bbroken?\b|\bred\b/.test(p) ? ['failed'] : /\battention\b|\bproblems?\b|\bissues?\b|\btrouble\b|\bwrong\b|\bunhealthy\b/.test(p) ? ['failed', 'attention'] : /\bdrift\w*|\byellow\b/.test(p) ? ['attention'] : /\bhealthy\b|\bgreen\b/.test(p) ? ['healthy'] : null;
  if (/\bdeploys\b|\bdeployments\b|\bbeing deployed\b|\bdeploying\b/.test(p)) {
    const stage = /\bdeploying\b|\bbeing deployed\b|\brunning\b|\bin progress\b/.test(p) ? ['validating', 'approving', 'deploying'] : null;
    // What failed is about projects: Workplane only dates the deploys it started itself.
    if (!trouble) return { title: stage ? 'Deploys in progress' : 'Deploys', ...shaped(type, 'deploys', ['project', 'stage', 'started'], p, { sort: { by: 'started', direction: 'desc' } }), where: stage ? { stage } : {}, ...within, phrase: stage ? words('deploy in progress', 'deploys in progress', 'No deploys in progress') : {} };
  }
  const draft = /\bdrafts?\b|not deployed/.test(p) ? ['draft'] : null;
  if (!trouble && !draft && !region && !/\bprojects?\b|\bregions\b|\bstatus of (?:everything|all)\b/.test(p)) return null;
  const status = trouble || draft;
  const where = { ...(status ? { status: status.length > 1 ? status : status[0] } : {}), ...(region ? { region } : {}) };
  // "How are our projects doing?" is about the spread, so a chart by state.
  const kind = type || (!status && /\bhow (?:are|is)\b|\bstatus\b/.test(p) ? 'chart' : '');
  const shape = shaped(kind, 'projects', ['project', 'state', 'region'], p, { sort: { by: 'project', direction: 'asc' } });
  const { title, phrase } = projectWords(where.status);
  return { title: `${title}${shape.group ? ` by ${shape.group === 'state' ? 'status' : shape.group}` : ''}${region ? ` in ${region}` : ''}`, ...shape, where, phrase };
}

function followUp(p, last, { days, region, type }) {
  const { title, phrase, states, otherwise, within, ...card } = structuredClone(last);
  const where = { ...(card.where || {}), ...(region ? { region } : {}) };
  if (card.source === 'projects' && /\bfail/.test(p)) where.status = 'failed';
  if (card.source === 'projects' && /\bhealthy\b/.test(p)) where.status = 'healthy';
  const next = type || (/\blist\b/.test(p) ? 'list' : '');
  if (!region && !days && !next && where.status === card.where?.status) return null;
  const base = next && next !== card.type ? shaped(next, card.source, Object.keys(CARD_SOURCES[card.source].fields).slice(0, 3), p) : card;
  const at = where.region ? ` in ${where.region}` : '';
  const changed = { ...base, where, ...(days || within ? { days: days || within.days } : {}) };
  // Its name, words and colours were for other states or days: those are written again.
  if (where.status !== card.where?.status) {
    const now = projectWords(where.status);
    return { ...changed, title: now.title + at, phrase: now.phrase };
  }
  if (days) return changed;
  return { ...changed, title: region ? title.replace(/ in [a-z]{2}-[a-z]+$/, '') + at : title, phrase, ...(states ? { states } : {}), otherwise };
}

/* ---------- Sure enough to answer without the model ---------- */
/** Words that ask, and add nothing a card would have to answer. "Not", "and", "my", "it" and the like aren't here on purpose. */
const ASKING = new Set('a all an any anything are at be current currently did do does doing each every everything for from going got has have hey hi in is just list look looking name names now of ok okay on our overview please quick quickly right s see show some still team tell that the there thing things to ve view we what whats which with'.split(' '));
const POLITE = /\b(?:(?:can|could|would|will) you|(?:show|give|tell|let) (?:me|us)|for (?:me|us))\b/g;
/** "What are templates?" wants to know what they are. One project ("did the project fail?") isn't named, and "deploy it" isn't a question. */
const UNSURE = /[?!.;:]\s*\S|@|^what(?:'s| is| are) (?:an? |the |ai |team |self-destruct )*(?:timers?|sandbox(?:es)?|self-destruct|templates?|catalog|tokens?|allowance|projects?|activity|changes)\W*$|\b(?:the|this|that) project\b|\b(?:is|did|was|has|does) that\b|^(?:update|change|end|expire)\b/;
const STATE_WORDS = {
  failed: /\b(?:fail(?:s|ed|ing|ures?)?(?: to deploy)?|broken?|breaking|red|deploys|deployments)\b/g,
  attention: /\b(?:(?:needs?|needing) attention|attention|problems?|issues?|trouble|wrong|unhealthy|yellow)\b/g,
  healthy: /\b(?:healthy|green)\b/g
};
const FOLLOWING = /\b(?:only|then|instead|make|it|this|them|those|ones?|about|as|same|how about)\b/g;

/** What a plan takes in of the question: these words can go, and any left over mean it asked for more. Null for a card that can't be trusted to hold it all. */
function takesIn(plan, p, follows) {
  const { source, type, group, where = {} } = plan;
  const { ahead, time } = CARD_SOURCES[source];
  const states = [where.status ?? []].flat();
  const out = [];
  if (source === 'projects') {
    // "Draft" also covers projects being deployed outside Workplane.
    if (states.some((s) => !STATE_WORDS[s])) return null;
    out.push(/\bprojects?\b/g, ...states.map((s) => STATE_WORDS[s]));
    if (states.length > 1 && ASKS_IF_FINE.test(p)) out.push(/\b(?:healthy|ok|okay|fine|good|well)\b/g);
    if (group) out.push(/\bhow (?:are|is)\b|\bhow's\b/g);
  } else if (source === 'activity') {
    // A change of several kinds is filed under its first, so a count of one kind could miss some.
    if (where.kind) return null;
    out.push(/\b(?:what's new|chang(?:e|ed|es)|activity|happen(?:ed|ing|s)?|recent|recently|latest|who|was|were|been)\b/g);
  } else if (source === 'timers') out.push(/\b(?:timers?|self-destruct|expir(?:e|es|ing)|sandbox(?:es)?|end(?:s|ing)?|when|projects?)\b/g, /\bsoon\b/g);
  else if (source === 'catalog') {
    out.push(/\b(?:templates?|catalog|versions?|available)\b/g);
    if (where.updateAvailable) out.push(/\b(?:updates?|out of date|newer)\b/g);
    if (where.oneClick) out.push(/\bone.?click(?: deploys?)?\b/g);
  } else if (source === 'allowance') out.push(/\b(?:ai|allowance|tokens?|budget|left|remaining|how (?:much|many)|my|mine|i|this month)\b/g);
  else if (source === 'deploys' && where.stage) out.push(/\b(?:projects|deploys|deployments|deploying|being deployed|running|in progress)\b/g);
  else return null; // notices and pinned outputs hold more, or less, than people mean by them
  if (type === 'chart') {
    if (source !== 'projects' && CARD_SOURCES[source].fields[group].kind !== 'time') return null;
    out.push(/\b(?:as an? )?(?:(?:bar|line) )?(?:charts?|graphs?)\b|\bbreak ?down\b|\bhow many\b|\bnumber of\b/g);
    out.push({ region: /\b(?:by )?regions?\b/g, owner: /\bby owners?\b/g, state: /\b(?:by )?status(?:es)?\b/g }[group] || /\bby day\b|\bover time\b/g);
  } else if (type === 'number') out.push(/\bhow many\b|\bnumber of\b|\bcount(?: of)?\b/g);
  else if (type === 'table') out.push(/\b(?:as an? )?tables?\b/g);
  if (time || (source === 'projects' && !follows)) {
    out.push(ahead ? /\b(?:today|(?:this|next) (?:week|month)|next (?:[1-8]?\d days?|(?:\d|1[0-2]) weeks?))\b/g : /\b(?:today|(?:this|last|past) (?:week|month)|(?:last|past) (?:24 hours|[1-8]?\d days?|(?:\d|1[0-2]) weeks?))\b/g);
  }
  if (where.region) out.push(new RegExp(`\\b${where.region}(?: region)?\\b`, 'g'));
  if (follows) out.push(FOLLOWING);
  return out;
}
const left = (text, takes) => takes.reduce((s, re) => s.replace(re, ' '), text).match(/[\p{L}\p{N}]+/gu) || [];
const opened = (text) => text.replace(/^(?:(?:ok|okay|and|now|hey|hi|then|please)[, ]+)+/, '');

/** The card that answers a question for certain, or null: what `planned` says, when nothing in the question is left over. */
export function sureCard(q, last = null) {
  const p = opened(q.text);
  if (q.words || UNSURE.test(p) || regionsIn(p).length > 1) return null;
  const plan = planned(q.text, last, q.followUp);
  if (!plan || !fits({ ...plan, ...(plan.days ? { within: { days: plan.days } } : {}) }, q, last)) return null;
  const takes = takesIn(plan, p, q.followUp);
  return takes && left(p, [POLITE, ...takes]).every((w) => ASKING.has(w)) ? plan : null;
}

const WORDS_FOR = { owner: /\b(?:who|whose|owns?|owned by|owner|project|is responsible for)\b/g, outputs: /\b(?:outputs?|urls?|endpoints?|hostnames?|where|project)\b/g };
/** Who owns one named project, or what its outputs are, when that's all that was asked and Workplane holds it. '' otherwise. */
export function sureWords(q, projects) {
  const topic = q.topics.find((t) => t.id !== 'who')?.id;
  const p = q.named.length === 1 && projects.find((x) => x.id === q.named[0].id);
  if (!p || !WORDS_FOR[topic] || q.topics.some((t) => ![topic, 'who'].includes(t.id)) || /[?!.;:]\s+\S|@/.test(q.text) || projectsNamed(q.text, projects).length !== 1) return '';
  // An owner Workplane can't name yet, or outputs it couldn't read, isn't the same as none.
  if (topic === 'owner' ? !p.owner?.name || p.owner.name.includes('@') : p.configsUnavailable) return '';
  const name = new Set(p.name.toLowerCase().match(/[\p{L}\p{N}]+/gu));
  return left(opened(q.text), [POLITE, WORDS_FOR[topic]]).every((w) => ASKING.has(w) || name.has(w)) ? answerInWords(q, { projects }) : '';
}
