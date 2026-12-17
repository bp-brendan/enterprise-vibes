import { placeId, PLACES, statusAsked } from '../../public/cardPhrases.js';
import { CARD_SOURCES } from '../../public/cardTypes.js';
import { answerInWords, projectsNamed } from './question.js';

/**
 * Questions Workplane answers by itself, with no AI and no tokens. Each form below is a whole sentence with a few slots.
 * A question either matches one from its first word to its last, or it goes to the model: nothing in it is ever skipped.
 */
const STATE = 'failed|failing|broken|red|unhealthy|healthy|green';
const NOW = '(?: (?:right now|now|currently|at the moment))?';
const IN = `(?: (?:in|from) (?:the )?(?<place>${PLACES.join('|')})(?: region)?)?`;
const DAYS = '(?:24 hours|(?:[1-9]|[1-8]\\d) days?|(?:[1-9]|1[0-2]) weeks?)';
const SPAN = `(?:last|past) ${DAYS}`;
const SINCE = `(?: (?:(?:in|over) )?(?<when>today|this week|this month|(?:the )?${SPAN}|the (?:last|past) (?:week|month)))?`;
const AHEAD = `(?: (?:(?:in|within|over) )?(?<when>soon|today|this week|this month|(?:the )?next ${DAYS}|the next (?:week|month)))?`;
const TYPE = '(?:as|in) an? (?<type>list|table|(?:bar )?(?:chart|graph))';
const AS = `(?: ${TYPE})?`;
const SHOW = '(?:(?:can|could) you )?(?:please )?(?:just )?(?:show|list|give|tell)(?: me| us)? ';
const HAVE = '(?:are there|do we have|have we got) ';
const OUR = '(?:(?:a )?list of )?(?:all |any )?(?:of )?(?:our |the )?';
const ASK = `(?:${SHOW}|${HAVE}(?!all )|what are (?=(?:all )?(?:our|the) ))?`;
const PROJECTS = `(?:(?:(?<adj>${STATE}) )?projects|(?<deploys>failed) (?:deploys|deployments))`;
const IS = `(?:(?:that |which )?(?:(?:are|have) )?(?:currently )?(?<is>${STATE}|need attention|needing attention)|(?:that have|which have|have|with) (?<trouble>problems|issues))`;
const WHICH = '(?:which|what)(?: of)?(?: our| the)?';
const ALL = '(?:all )?(?:(?:our|the) )?projects';
const FAILING = '(?:have )?(?<deploys>failed|failing)';
const TIMERS = '(?:self-destruct )?timers';
const ENDING = '(?:that )?(?:are )?(?:end|ending|expire|expiring|running out)';
const TEMPLATES = '(?:(?<click>one.click) )?templates';
const STALE = '(?<stale>(?:with|have|need|that have|that need) (?:an )?updates?|(?:that are |are )?out of date|(?:with|have|that have) (?:a )?newer versions?)';

/** [a whole question, the card it asks for from its slots] */
const FORMS = [
  // Projects
  [`${ASK}${OUR}${PROJECTS}(?: (?!(?:are |currently )*(?:healthy|green)\\b)${IS})?${IN}${SINCE}${NOW}${AS}`, projects],
  [`(?:${WHICH}|(?<count>how many)(?: of)?(?: our| the)?) (?:projects ${IS}|(?:deploys|deployments) ${FAILING})${IN}${SINCE}${NOW}${AS}`, projects],
  [`(?:which|what|(?<count>how many)) ${PROJECTS}(?: do we have| have we got| are there| are(?= in )|(?= in ))${IN}${NOW}${AS}`, projects],
  [`(?<count>how many) ${PROJECTS}${SINCE}${NOW}`, projects],
  [`(?:(?:(?:do|did|are|have) )?any (?:of (?:our|the) )?projects|(?:(?:is|did|has) )?anything|what(?:'s| is| has)?) (?:(?<is>fail|failed|failing|broken|red|unhealthy|wrong|needs? attention)|ha(?:s|ve) (?<trouble>problems|issues))${IN}${SINCE}${NOW}`, projects],
  [`(?:${HAVE})?any (?<trouble>problems|issues)${IN}${NOW}`, projects],
  // Asked if all is well, so what isn't is the answer.
  [`(?:(?:is )?everything|is (?:every|each) project|(?:(?:are|do we have|have we got) )?(?:all (?:of )?)?(?:our |the )?projects(?: are)?)(?: all)? (?:healthy|ok|okay|fine|green|good)${IN}${NOW}`, (s) => projects({ ...s, trouble: 'problems' })],
  [`(?:how(?: are|'s| is) ${ALL} (?:doing|going|looking)|(?:${SHOW}|what(?:'s| is) )?(?:the )?(?:status|state) of ${ALL})${IN}${NOW}`, (s) => projects({ ...s, by: 'status' })],
  [`(?:${SHOW}|how many )?(?:an? )?(?:(?:chart|graph|breakdown) of )?${OUR}${PROJECTS} (?:by|per|in each) (?<by>status|state|region|owner)${IN}${AS}`, projects],
  [`${SHOW}(?:an? )?(?:bar )?(?:chart|graph|breakdown) of ${OUR}${PROJECTS}${IN}`, (s) => projects({ ...s, by: 'status' })],
  [`(?:which|what) regions are (?:we|our projects|the projects) in${NOW}`, () => projects({ by: 'region' })],
  // Deploys started in Workplane
  [`(?:which|what) (?:(?:deploys|deployments) are (?:running|in progress)|projects are (?:deploying|being deployed))${NOW}${AS}`, deploys],
  [`(?:is anything|what(?:'s| is)) (?:being deployed|deploying)${NOW}`, deploys],
  [`${ASK}${OUR}(?:deploys|deployments) (?:running|in progress)${NOW}${AS}`, deploys],
  [`how many (?:deploys|deployments) are (?:running|in progress)${NOW}`, () => deploys({ type: 'number' })],
  // Changes, whatever they were to
  [`what(?:'s| has)? (?:changed|happened)${SINCE}`, changes],
  [`(?:what's new|who changed what)${SINCE}`, changes],
  [`${ASK}${OUR}(?:(?:recent|latest) (?:changes|activity)|changes(?= )|activity)${SINCE}${AS}`, changes],
  [`how many changes(?: were there| have there been)?(?= )${SINCE}`, (s) => changes({ ...s, type: 'number' })],
  // Self-destruct timers
  [`(?:which|what) (?:${TIMERS}|sandboxes) ${ENDING}${AHEAD}${AS}`, timers],
  [`${ASK}${OUR}${TIMERS}(?: ${ENDING}${AHEAD})?${AS}`, timers],
  [`how many ${TIMERS}(?: are there| do we have| ${ENDING}${AHEAD})?`, (s) => timers({ ...s, type: 'number' })],
  [`when do (?:our|the) (?:${TIMERS}|sandboxes) (?:end|expire)`, timers],
  // The team catalog
  [`${ASK}${OUR}${TEMPLATES}(?: ${STALE})?${AS}`, templates],
  [`(?:which|what) ${TEMPLATES} (?:do we have|are available|are in (?:the|our) (?:team )?catalog|${STALE})${AS}`, templates],
  [`(?:what(?:'s| is) in |${SHOW})(?:the|our) (?:team )?catalog`, templates],
  [`(?:${HAVE})?any (?<stale>template updates)`, templates],
  [`how many ${TEMPLATES} (?:are there|do we have|${STALE})`, (s) => templates({ ...s, type: 'number' })],
  // The AI allowance
  [`how (?:much|many)(?: of (?<whose>my|our|the team's))? (?:ai(?: allowance| tokens)?|allowance|tokens)(?:(?: is| are)? (?:left|remaining)| (?:do|does) (?<who>i|we|the team|our team) have(?: left| remaining)?)(?: this month)?`, allowance],
  [`(?:${SHOW}|what(?:'s| is) )?(?<whose>my|our|the team's) (?:ai|token) allowance`, allowance]
].map(([form, make]) => [new RegExp(`^(?:${form})$`), make]);

/** What a question can be about. With none of these it's about whatever was being discussed, if anything was. */
const SUBJECT = /\b(?:projects?|deploy\w*|timers?|sandboxes|templates?|catalog|change[sd]?|activity|allowance|tokens|ai)\b/;

/** What can follow a card and means nothing without it: "us-south?", "how many in us-south?", "as a chart", "only the failed ones". */
const LEAD = '(?:(?:only|just|show|show me|what about|how about|any|which(?: ones)? are|(?<count>how many)(?: are)?) )?';
const FOLLOWS = [
  `${LEAD}(?:(?:in|for|from) )?(?:the )?(?<place>${PLACES.join('|')})(?: region)?(?:,? (?:and )?${TYPE})?(?: instead)?`,
  `(?:(?:show|make) (?:it|that|them) |only |just )?${TYPE}(?: instead)?`,
  'make (?:it|that) a (?<type>list|table|chart|graph)',
  `(?:(?:show|make) (?:it|that|them) )?by (?<by>status|state|region|owner)(?: instead)?`,
  `(?:only|just|what about|how about|show|show me) (?:the )?(?<is>${STATE}) ones(?: instead)?`,
  `(?:(?:only|just|what about|how about) )?(?:(?:for|in|over) )?(?<when>today|this week|this month|(?:the )?${SPAN}|the (?:last|past) (?:week|month))(?: instead)?`
].map((form) => new RegExp(`^(?:${form})$`));

/* ---------- The cards ---------- */
const daysOf = (when) => {
  if (!when) return undefined;
  const [, n, unit] = when.match(/(\d+) (day|week)/) || [];
  return n ? n * (unit === 'week' ? 7 : 1) : /today|24 hours/.test(when) ? 1 : when === 'soon' ? 3 : when.includes('month') ? 30 : 7;
};
const CHART = /chart|graph/;
const GROUPS = { projects: 'state', timers: 'ends' };

/** A card of this type: rows with fields, one figure, or a chart by one field. */
function shaped(source, type = 'list', fields = Object.keys(CARD_SOURCES[source].fields).slice(0, 3), extra = {}, by = '') {
  if (by || CHART.test(type)) return { type: 'chart', source, group: by && !/stat/.test(by) ? by : GROUPS[source], style: 'bar' };
  return type === 'number' ? { type, source } : { type, source, fields, limit: 10, ...extra };
}

const words = (one, many, none) => ({ one: `{n} ${one}`, many: `{n} ${many}`, none });
/** A count of projects in these states, as a title and the phrases a chip and an answer use. */
export function projectWords(status) {
  const states = [status ?? []].flat();
  const of = states.length > 1 ? { title: 'Projects with problems', ...words('project with problems', 'projects with problems', 'No projects with problems') }
    : states[0] === 'attention' ? { title: 'Projects that need attention', ...words('project needs attention', 'projects need attention', 'No projects need attention') }
      : states[0] ? { title: `${states[0][0].toUpperCase()}${states[0].slice(1)} projects`, ...words(`${states[0]} project`, `${states[0]} projects`, `No ${states[0]} projects`) }
        : { title: 'Projects', ...words('project', 'projects', 'No projects') };
  const { title, ...phrase } = of;
  return { title, phrase };
}
/** What a projects card is called, and the words for its count. */
function named({ status, region }, group) {
  const { title, phrase } = projectWords(status);
  return { title: `${title}${group ? ` by ${group === 'state' ? 'status' : group}` : ''}${region ? ` in ${region}` : ''}`, phrase };
}

function projects({ count, adj, deploys: failed, is, trouble, place, type, by }) {
  const said = is || trouble || failed;
  if (adj && said) return null;
  const status = statusAsked(adj || said);
  const region = placeId(place);
  const where = { ...(status ? { status } : {}), ...(region ? { region } : {}) };
  const card = shaped('projects', type || (count && 'number'), ['project', 'state', 'region'], { sort: { by: 'project', direction: 'asc' } }, by);
  return { ...card, where, ...named(where, card.group) };
}
function deploys({ type } = {}) {
  if (CHART.test(type)) return null;
  return { title: 'Deploys in progress', ...shaped('deploys', type, ['project', 'stage', 'started'], { sort: { by: 'started', direction: 'desc' } }), where: { stage: ['validating', 'approving', 'deploying'] }, phrase: words('deploy in progress', 'deploys in progress', 'No deploys in progress') };
}
// Changes and timers get their title and words from Workplane, with the days in them.
function changes({ type, when }) {
  return CHART.test(type) ? null : { ...shaped('activity', type, ['change', 'who', 'at'], { sort: { by: 'at', direction: 'desc' } }), days: daysOf(when) || 7 };
}
function timers({ type, when }) {
  return { ...shaped('timers', type, ['project', 'ends', 'owner'], { sort: { by: 'ends', direction: 'asc' } }), days: daysOf(when) };
}
function templates({ type, stale, click }) {
  if (CHART.test(type)) return null;
  return { title: stale ? 'Templates with an update' : 'Team catalog templates', ...shaped('catalog', type, ['template', 'version']), where: { ...(stale ? { updateAvailable: true } : {}), ...(click ? { oneClick: true } : {}) }, ...(stale && !click ? { phrase: words('template has an update', 'templates have updates', 'No template updates') } : {}) };
}
function allowance({ whose = '', who = '' } = {}) {
  const team = /our|we|team/.test(whose + who);
  return { title: `${team ? 'Team' : 'My'} AI allowance left`, type: 'number', source: 'allowance', where: { whose: team ? 'team' : 'mine' }, measure: 'percentLeft', states: [{ when: { lte: 5 }, state: 'bad', word: 'Almost out' }, { when: { lte: 25 }, state: 'warning', word: 'Running low' }], otherwise: { state: 'good', word: 'Plenty' } };
}

/** The card on screen with a follow-up's change, or null when the change doesn't apply to it. */
function changed(last, { place, when, type, by, is, count }) {
  const { title, phrase, states, otherwise, within, ...card } = last; // its rules are for what it counted
  const fields = CARD_SOURCES[card.source].fields;
  const next = count ? 'number' : CHART.test(type) ? 'chart' : type;
  const chart = by || next === 'chart';
  if ((place && !fields.region) || (is && card.source !== 'projects') || (when && (!CARD_SOURCES[card.source].time || CARD_SOURCES[card.source].ahead)) || (chart && !(by && !/stat/.test(by) ? fields[by] : GROUPS[card.source] || card.group))) return null;
  const where = { ...card.where, ...(place ? { region: placeId(place) } : {}), ...(is ? { status: statusAsked(is) } : {}) };
  const base = by || (next && next !== card.type) ? shaped(card.source, next, undefined, {}, by) : card;
  const days = daysOf(when) || within?.days;
  // Its own name and words fit while it counts the same things the same way.
  const same = !place && !is && days === within?.days && base.group === card.group;
  if (same && base === card) return last;
  return { ...base, where, days, ...(same ? { title, phrase } : card.source === 'projects' ? named(where, base.group) : {}) };
}

/** A question as the forms read it: no greeting or thanks, and a place it starts with at its end. */
const tidy = (text) => text.replace(/[?!.\s]+$/, '').replace(/^(?:(?:ok|okay|hey|hi|hello|please|so|and|now|then)[, ]+)+/, '').replace(/,? (?:please|thanks|thank you)$/, '').replace(new RegExp(`^(in (?:the )?(?:${PLACES.join('|')})),? (?=(?:how|which|what|are|is|do|show|list|any)\\b)(.+)$`), '$2 $1');
const match = (forms, p) => forms.map((re) => p.match(re)).find(Boolean)?.groups;

/** The card that answers a question for certain, or null when it isn't one of the forms above. `last` is the card on screen. */
export function sureCard(q, last = null, history = []) {
  const p = tidy(q.text);
  if (q.named.length) return null;
  if (last) {
    const change = match(FOLLOWS, p);
    if (change) return changed(last, change);
    if (/^(?:(?:all|any|our|the) )*projects$/.test(p)) return null; // those on the card, or all of them?
  }
  if ((last || history?.length) && !SUBJECT.test(p)) return null;
  const [form, make] = FORMS.find(([re]) => re.test(p)) || [];
  return form ? make({ ...p.match(form).groups }) : null;
}

const KIND = '(?:outputs|urls?|endpoints?|hostnames?)';
const WORDS = [
  ['owner', /^(?:who(?:'s| is) (?:the owner of|responsible for)|who owns) (?:the )?(?:project )?@(?: project)?$/],
  ['outputs', new RegExp(`^(?:${SHOW}|what(?:'s| is| are) )?(?:(?:the |all )*${KIND} (?:of|for|from) @|(?:the )?@(?:'s)? ${KIND})$|^where(?:'s| is| are) (?:the )?@(?:'s)? ${KIND}$`)]
];
/** Who owns one project named in full, or what its outputs are: { reply, project }, or null when it asks more or Workplane can't say. */
export function sureWords(q, list) {
  const p = q.named.length === 1 && projectsNamed(q.text, list).length === 1 && list.find((x) => x.id === q.named[0].id);
  const topic = p && !q.text.includes('@') && WORDS.find(([, re]) => re.test(tidy(q.text.replace(p.name.toLowerCase(), '@'))))?.[0];
  // An owner Workplane can't name yet, or outputs it couldn't read, isn't the same as none.
  if (!topic || (topic === 'owner' ? !p.owner?.name || p.owner.name.includes('@') : p.configsUnavailable)) return null;
  return { reply: answerInWords({ ...q, topics: [{ id: topic }] }, { projects: list }), project: p };
}
