import { CARD_LIMITS, CARD_SOURCES, CARD_STATES, filterText } from './cardTypes.js';

/**
 * The words on a chip: a short phrase with the number inside it, such as "3 failed deploys" or "No failed deploys". A
 * card can bring its own (`phrase: { one, many, none }`, with {n} for the number); any form it leaves out is built from
 * what the card counts. Workplane fills in the number, and the checks here keep the words true to the card's filters.
 */
export const PHRASE_FORMS = ['one', 'many', 'none'];
export const REGIONS = ['us-south', 'us-east', 'eu-gb', 'eu-de', 'eu-es', 'ca-tor', 'ca-mon', 'jp-tok', 'jp-osa', 'au-syd', 'br-sao'];
const REGION = new RegExp(`\\b(?:${REGIONS.join('|')})\\b`, 'gi');
const CITIES = { dallas: 'us-south', washington: 'us-east', london: 'eu-gb', frankfurt: 'eu-de', madrid: 'eu-es', toronto: 'ca-tor', montreal: 'ca-mon', tokyo: 'jp-tok', osaka: 'jp-osa', sydney: 'au-syd', 'sao paulo': 'br-sao' };
/** What a region can be called in a question: its ID or its city. */
export const PLACES = [...REGIONS, ...Object.keys(CITIES)];
export const placeId = (name) => CITIES[name] || name;
export const regionsIn = (text) => [...new Set((String(text).match(REGION) || []).map((r) => r.toLowerCase()))];

const asList = (v) => (Array.isArray(v) ? v : v === undefined ? [] : [v]);
const BOOLEANS = { oneClick: ['one click deploy', 'not one click deploy'], updateAvailable: ['update available', 'up to date'] };
const WHOSE = { mine: 'yours', team: 'the team’s' };

/** What narrows a card, in words: ["status failed or attention", "region eu-de", "last 7 days"]. */
export function conditions(source, { where = {}, within } = {}) {
  const fields = CARD_SOURCES[source]?.fields || {};
  return [
    ...Object.entries(where).map(([k, v]) => (k === 'whose' ? WHOSE[v] || String(v) : typeof v === 'boolean' ? BOOLEANS[k]?.[v ? 0 : 1] || `${k} ${v}` : `${(fields[k]?.label || k).toLowerCase()} ${asList(v).join(' or ')}`)),
    ...(within?.days ? [filterText(source, { within })] : [])
  ];
}

/** The phrase Workplane makes by itself: "{n} projects, status failed". */
export function builtPhrase(card) {
  const { noun, fields } = CARD_SOURCES[card.source];
  if (card.measure === 'percentLeft' && card.where?.whose) {
    const text = `{n}% of ${card.where.whose === 'mine' ? 'your' : 'the team’s'} AI tokens left`;
    return { one: text, many: text, none: text };
  }
  const tail = conditions(card.source, card).map((c) => `, ${c}`).join('');
  const says = card.measure && card.measure !== 'count' ? fields[card.measure]?.says : null;
  if (says) return { one: `${says.one || says.many}${tail}`, many: `${says.many}${tail}`, none: `${says.many}${tail}` };
  return { one: `{n} ${noun[0]}${tail}`, many: `{n} ${noun[1]}${tail}`, none: `No ${noun[1]}${tail}` };
}

/**
 * The phrase for a value, as [before, number, after], or [words] when it has no number in it. `extra` are filters a pin
 * adds to the card: a built phrase has them already, and the card's own words get them at the end.
 */
export function phraseParts(card, value, extra = null) {
  const form = value === 0 ? 'none' : value === 1 ? 'one' : 'many';
  const own = card.phrase?.[form];
  const text = own ? `${own}${extra ? conditions(card.source, extra).map((c) => `, ${c}`).join('') : ''}` : builtPhrase(card)[form];
  const at = text.indexOf('{n}');
  return at < 0 ? [text] : [text.slice(0, at), Number(value).toLocaleString('en-US'), text.slice(at + 3)];
}

/* ---------- What words claim, and whether the card counts that ---------- */
const PROBLEMS = ['failed', 'attention', 'red', 'yellow'];
const CLAIMS = [
  { re: /\b(?:fail\w*|broken?|errors?|red)\b/i, values: ['failed', 'red'] },
  { re: /\b(?:attention|drift\w*|problems?|issues?|trouble|wrong|unhealthy|not healthy|yellow)\b/i, values: PROBLEMS },
  { re: /(?<!not )\b(?:healthy|green)\b/i, values: ['healthy', 'green'] },
  { re: /\b(?:deploying|validating)\b/i, values: ['deploying', 'validating', 'approving'] }
];
/** The project status, or statuses, a question's words ask for; undefined when it names none. */
export const statusAsked = (text) => [['failed'], ['failed', 'attention'], ['healthy']].map((s) => (s.length > 1 ? s : s[0]))[CLAIMS.slice(0, 3).findIndex(({ re }) => re.test(text || ''))];
export const NOT = /\b(?:not|no|without)\b|n['’]t\b/i;
export const TIME = /\b(?:today|yesterday|recent(?:ly)?|soon|(?:this|last|past|next) (?:\d+ )?(?:hours?|days?|weeks?|months?))\b/i;
const stateValues = (where = {}) => ['status', 'stage', 'level'].flatMap((k) => asList(where[k]));
const inRegions = (card, r) => asList(card.where?.region).some((v) => String(v).toLowerCase() === r);

/** The first thing `text` says that the card's filters don't back up, or ''. */
export function unbacked(text, card, { none = false } = {}) {
  const has = stateValues(card.where);
  for (const { re, values } of CLAIMS) {
    const said = String(text).match(re)?.[0];
    if (!said || (has.length && has.every((v) => values.includes(v)))) continue;
    // "All projects healthy", when none of the failed and attention ones are left.
    if (none && values.includes('healthy') && ['failed', 'attention'].every((v) => has.includes(v))) continue;
    return said;
  }
  const when = String(text).match(TIME)?.[0];
  if (when && !card.within?.days && card.source !== 'allowance') return when;
  return regionsIn(text).find((r) => !inRegions(card, r)) || '';
}

/**
 * A phrase someone (or a model) drafted, with the region it forgot added, or '' when it leaves out something else the card
 * narrows by: "3 projects" isn't the whole story on a card that counts only the failed ones.
 */
export function wholePhrase(text, card) {
  let out = text;
  for (const [k, v] of Object.entries(card.where || {})) {
    const says = asList(v).some((x) => out.toLowerCase().includes(String(x).toLowerCase()));
    if (k === 'region' && !says) out = `${out} in ${v}`;
    else if (['status', 'stage', 'level'].includes(k) ? !says && !CLAIMS.some(({ re }) => re.test(out)) && !/\bprogress\b/.test(out) : typeof v === 'string' && k !== 'whose' && !says) return '';
    else if (k === 'updateAvailable' && !/\bupdate/.test(out)) return '';
  }
  if (card.within?.days && !TIME.test(out)) return '';
  return out.length <= CARD_LIMITS.phrase ? out : '';
}

/** Conditions a person asked for that the card leaves out, in their words. A chart by state covers every state. */
export function leftOut(prompt, card) {
  const text = String(prompt || '');
  const has = stateValues(card.where);
  const split = ['status', 'stage', 'level'].includes(card.group);
  const out = CLAIMS.filter(({ re, values }) => re.test(text) && !split && !has.some((v) => values.includes(v))
    // "Not failed" is answered by any other state, and "Is everything healthy?" by what isn't.
    && !(has.length && NOT.test(text)) && !(values.includes('healthy') && has.includes('failed') && has.includes('attention'))).map(({ re }) => text.match(re)[0]);
  const when = text.match(TIME)?.[0];
  if (when && !card.within?.days && card.source !== 'allowance') out.push(when);
  return [...out, ...regionsIn(text).filter((r) => !inRegions(card, r) && card.group !== 'region')];
}

/** Problems with a card's own phrase: [{ path, message }]. Its lengths and characters are in CARD_SCHEMA. */
export function phraseProblems(card) {
  if (!card?.phrase) return [];
  if (!card.otherwise) return [{ path: '/phrase', message: 'is the words on a chip, so the card needs `otherwise` too' }];
  return PHRASE_FORMS.flatMap((form) => {
    const text = card.phrase[form];
    if (text === undefined) return [];
    const path = `/phrase/${form}`;
    const rest = text.replace('{n}', '');
    if (/[{}]/.test(rest)) return [{ path, message: 'can hold {n} once, and no other braces' }];
    if (/\d/.test(rest)) return [{ path, message: 'can’t hold figures: {n} is the number' }];
    if (form === 'many' && rest === text) return [{ path, message: 'needs {n} where the number goes' }];
    const said = unbacked(text, card, { none: form === 'none' });
    return said ? [{ path, message: `says “${said}”, and the card’s filters don’t` }] : [];
  });
}

/** True when the phrase already tells the state, so nothing more needs saying to people who can't see the icon. */
export function saysState(text, state, word = '') {
  const t = String(text).toLowerCase();
  const none = /^(?:no|nothing|all)\b/.test(t);
  if ((word && t.includes(word.toLowerCase())) || (state === 'neutral' && word === CARD_STATES.neutral)) return true;
  const problem = CLAIMS.slice(0, 2).some(({ re }) => re.test(t));
  return state === 'good' ? /\bhealthy\b/.test(t) || (none && (problem || word === 'None')) : (state === 'bad' || state === 'warning') && problem && !none;
}

/* ---------- The same card, and the states a count deserves ---------- */
/** What a card counts, whatever it's called or however it's drawn: cards with one key have the same chip. */
export function cardKey(card) {
  const where = Object.entries(card.where || {}).map(([k, v]) => [k, asList(v).map((x) => String(x).trim().toLowerCase()).sort()]).sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify([card.source, where, card.within?.days || 0, ['micro', 'number'].includes(card.type) ? card.measure || 'count' : 'count', card.type === 'chart' ? card.group : '']);
}

/** True when the card counts only things that went wrong or run out, so that having any is worth a warning. */
const countsTrouble = (card) => {
  const has = stateValues(card.where);
  return (has.length > 0 && has.every((v) => PROBLEMS.includes(v))) || (card.source === 'timers' && Boolean(card.within?.days)) || card.where?.updateAvailable === true;
};

/** True when a card turns yellow or red just because something exists: one project isn't a problem by itself. */
export function alarmsOnAny(card) {
  if ((card.measure || 'count') !== 'count' || countsTrouble(card)) return false;
  const at = (n) => ((card.states || []).find((r) => Object.entries(r.when || {}).every(([op, x]) => ({ lt: n < x, lte: n <= x, gt: n > x, gte: n >= x, eq: n === x })[op])) || card.otherwise)?.state;
  const worry = (s) => s === 'bad' || s === 'warning';
  return worry(at(1)) && !worry(at(0));
}

/** Fair states for a count nobody gave any: trouble is yellow or red, anything else stays neutral. */
export function fairStates(card) {
  if ((card.measure || 'count') !== 'count' || !countsTrouble(card)) return { otherwise: { state: 'neutral' } };
  const failed = stateValues(card.where).every((v) => v === 'failed' || v === 'red') && stateValues(card.where).length > 0;
  return { states: [{ when: { gte: 1 }, state: failed ? 'bad' : 'warning' }], otherwise: { state: 'good', word: 'None' } };
}
