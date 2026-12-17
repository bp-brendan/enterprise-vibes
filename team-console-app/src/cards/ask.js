import { cardKey, alarmsOnAny, builtPhrase, conditions, fairStates, leftOut, PHRASE_FORMS, phraseProblems, regionsIn, TIME, unbacked, wholePhrase } from '../../public/cardPhrases.js';
import { CARD_LIMITS, CARD_SOURCES, CARD_TYPE_IDS, chipOf, withFilters } from '../../public/cardTypes.js';
import { cardErrors } from '../repo/schemas.js';
import { isStub, onlyAsked, readQuestion, statesMore, TEXT_ONLY } from './question.js';
import { projectWords } from './rules.js';

/**
 * Cards and the assistant. The model may answer with a card: one this person has, with filters, or a new one in the same
 * small format the make-a-card skill drafts. Neither is trusted. Both go through `tidyCard` or the card's own checks, and
 * the model never supplies a card's data: every figure on a card, and in the sentence above it, comes from Workplane.
 */
const MAX_CARD = 900;
const MAX_CARDS = 2;

const fieldList = (source) => Object.entries(CARD_SOURCES[source].fields).map(([k, f]) => (f.values ? `${k}(${f.values.join('|')})` : f.kind === 'time' ? `${k}(date)` : f.kind === 'number' ? `${k}(number)` : f.kind === 'boolean' ? `${k}(true|false)` : k)).join(' ');
/** The fixed part of the prompt: the same for every question, and written from the vocabulary so it can't drift from the checks. */
const FORMAT = [
  '## Cards',
  'Workplane can show a live card under your answer, and fills in every figure. A card answers only a question for a list, count or spread of things picked by the fields below. For those, reply with one short sentence without figures, then one line:',
  'CARD {"title":"<title>","type":"<type>","source":"<source>","where":{"<field>":"<value>"},"fields":["<field>"]}',
  'or, when a saved card fits: CARD {"card":"<name>"}',
  '`where` and `days` hold only conditions the question states; with none, leave them out. A `where` value can be a list, meaning any of them. `days` looks back, or ahead for timers.',
  'Answer anything else in words, with no CARD line. If the state lacks the fact, say so and where to look; never guess.',
  `Types: ${CARD_TYPE_IDS.filter((t) => t !== 'micro').join(', ')}. list and table take fields, sort {"by","direction"} and limit; number takes measure; chart takes group and style (bar, or line by date).`,
  'Sources and their fields:',
  ...Object.keys(CARD_SOURCES).map((s) => `- ${s}: ${fieldList(s)}`),
  'deploys holds only those started in Workplane; use projects for what is failing now.'
].join('\n');

/** A card without what Workplane works out again: its states and words. */
const brief = ({ title, type, source, where, within, measure, fields, group, style }) => ({ title, type, source, where, ...(within ? { days: within.days } : {}), measure, fields, group, style });

/** The part of the system prompt that lets the model answer with a card. `last` is the card the person is looking at. */
export function cardsPrompt(cards, last = null) {
  const names = Object.keys(cards).slice(0, 12);
  return [
    FORMAT,
    ...(names.length ? ['Saved cards:', ...names.map((n) => `- ${n}: ${cards[n].card.title}`)] : []),
    ...(last ? [`The last card shown was ${JSON.stringify(brief(last))}. For a follow-up such as “only us-south” or “as a chart”, send that card again in full with the change.`] : [])
  ].join('\n');
}

/**
 * A card as a model wrote it, put right where that's safe: { card, notes } or { errors }. `notes` say what was changed, in
 * words for the person. It's the one path for a draft from make-a-card and for a card Ask proposes.
 */
export function tidyCard(raw, prompt = '') {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { errors: ['the draft wasn’t a card'] };
  const { enabled: _on, $schema: _schema, visibility: _who, card: _name, days, ...card } = raw; // who sees it is the person's choice
  const source = Object.hasOwn(CARD_SOURCES, card.source) ? CARD_SOURCES[card.source] : null;
  if (days !== undefined && days !== null && card.within === undefined) card.within = { days };
  if (card.where && typeof card.where === 'object' && !Object.keys(card.where).length) delete card.where;
  if (source && !source.time) delete card.within;
  if (card.type === undefined) card.type = 'list';
  if (source && ['list', 'table'].includes(card.type) && !card.fields) card.fields = Object.keys(source.fields).slice(0, 2);
  // Every drafted card gets a chip, so it can go on Home.
  if (!card.otherwise && source && (card.where === undefined || (card.where && typeof card.where === 'object'))) Object.assign(card, { ...fairStates(card), ...(card.states ? { states: card.states } : {}) });
  const { phrase, ...rest } = card;
  const errors = cardErrors({ title: 'x', ...rest });
  if (errors.length) return { errors: errors.slice(0, 3).map((e) => `${e.path === '/' ? 'the card' : e.path.slice(1).replace(/\//g, ' → ')} ${e.message}`) };

  const notes = [];
  if (alarmsOnAny(card)) {
    delete card.states;
    Object.assign(card, fairStates(card));
    notes.push('It counts everything, so having some isn’t shown as a problem.');
  }
  const built = builtPhrase(card).many.replace(/^\{n\}%? ?/, '');
  if (!card.title || unbacked(card.title, card)) card.title = `${built.charAt(0).toUpperCase()}${built.slice(1)}`.slice(0, CARD_LIMITS.title);
  // Words that don't fit the card are left out one by one: Workplane writes those itself.
  delete card.phrase;
  for (const form of PHRASE_FORMS) {
    const one = { [form]: typeof phrase?.[form] === 'string' ? wholePhrase(phrase[form], card) : '' };
    if (one[form] && !cardErrors({ ...card, phrase: one }).length && !phraseProblems({ ...card, phrase: one }).length) card.phrase = { ...card.phrase, ...one };
  }
  const missing = leftOut(prompt, card);
  if (missing.length) notes.push(missingNote(missing, card));
  return { card, notes };
}

function missingNote(missing, card) {
  const said = missing.map((m) => `“${m}”`).join(' and ');
  if (card.source === 'projects' && missing.every((m) => TIME.test(m))) return `Workplane doesn’t know when a project’s status changed, so this is how things are now, not only ${said}.`;
  return CARD_SOURCES[card.source].time ? `It doesn’t narrow by ${said}.` : `${CARD_SOURCES[card.source].label} can’t be narrowed by ${said} here, so this is how things are now.`;
}

/* ---------- Finding a card in a reply ---------- */
/** The end of the JSON value that starts at `from`, or -1 when it's never closed. */
function jsonEnd(s, from) {
  let depth = 0;
  for (let i = from; i < Math.min(s.length, from + 4000); i += 1) {
    const c = s[i];
    if (c === '"') {
      for (i += 1; i < s.length && s[i] !== '"'; i += 1) if (s[i] === '\\') i += 1;
    } else if (c === '{' || c === '[') depth += 1;
    else if ((c === '}' || c === ']') && --depth === 0) return i + 1;
  }
  return -1;
}
/** JSON as a model writes it: a comma before a closing bracket is dropped. Undefined when it still doesn't parse. */
function looseJson(text) {
  try {
    return JSON.parse(text.replace(/("(?:[^"\\]|\\.)*")|,(?=\s*[}\]])/g, (_, quoted) => quoted || ''));
  } catch {
    return undefined;
  }
}
/** {"card": {…}} is the card inside it. */
const unwrap = (raw) => (raw?.card && typeof raw.card === 'object' && !Array.isArray(raw.card) ? { ...raw, card: undefined, ...raw.card } : raw);
const listOf = (raw) => (Array.isArray(raw) ? raw : Array.isArray(raw?.cards) ? raw.cards : [raw]).map(unwrap);
/** Whether JSON with no CARD in front of it is still one of ours, and not something the person asked for. */
const isCardShaped = (raw) => Boolean(raw) && typeof raw === 'object' && !Array.isArray(raw)
  && (typeof raw.card === 'string' ? Object.keys(raw).every((k) => ['card', 'where', 'days', 'within'].includes(k))
    : Object.hasOwn(CARD_SOURCES, raw.source) && (CARD_TYPE_IDS.includes(raw.type) || Array.isArray(raw.fields) || Boolean(raw.where && typeof raw.where === 'object')));
const CUT = new RegExp(`^[\\[\\s]*\\{\\s*"card"\\s*:|"type"\\s*:\\s*"(?:${CARD_TYPE_IDS.join('|')})"|"source"\\s*:\\s*"(?:${Object.keys(CARD_SOURCES).join('|')})"`);
const looksCut = (text) => CUT.test(text) && Object.hasOwn(CARD_SOURCES, text.match(/"source"\s*:\s*"([^"]*)"/)?.[1] ?? 'projects');
const MARK = /(\n)?[ \t>*_`-]*(?<![A-Za-z0-9])CARD[*_`]*[ \t:]*[*_`]*\s*(?:```\w*\s*)?$/;
const ASKS_JSON = /\b(?:json|ya?ml|config\w*|examples?|samples?|snippets?|schemas?|payloads?|code|files?|syntax|format)\b/i;
const MAX_REPLY = 20_000;

/**
 * Cards in a reply, wherever the model put them: after CARD on one line or several, in a code block, or in the middle of a
 * sentence. Returns { text, found, cut }: the reply without them, what they hold, and whether anything was taken out.
 * JSON that isn't a card stays, and so does any the person asked for, or that may come from a file they attached.
 */
function takeCards(reply, prompt, attached) {
  let s = reply.slice(0, MAX_REPLY);
  const found = [];
  const asksJson = attached || TEXT_ONLY.test(prompt.trim()) || ASKS_JSON.test(prompt);
  let cut = false;
  let at = 0;
  while (at < s.length) {
    const next = s.slice(at).search(/[{[]/);
    if (next < 0) break;
    const from = at + next;
    const mark = s.slice(Math.max(0, from - 60), from).match(MARK);
    if (s[from] === '[' && !/^\[\s*\{/.test(s.slice(from, from + 40))) {
      at = from + 1;
      continue;
    }
    const closed = jsonEnd(s, from);
    // One that's never closed was cut off: it runs to the next empty line, or to the end.
    const gap = s.indexOf('\n\n', from);
    let end = closed > 0 ? closed : gap > 0 ? gap : s.length;
    const body = s.slice(from, end);
    const raw = closed > 0 ? looseJson(body) : undefined;
    const ours = raw === undefined ? looksCut(body) : listOf(raw).length > 0 && listOf(raw).every(isCardShaped);
    const ownLine = mark && (mark[1] || mark[0].length === from);
    if (!(mark ? ours || ownLine : ours && !asksJson)) {
      at = closed > 0 ? closed : from + 1;
      continue;
    }
    if (raw !== undefined) found.push(...listOf(raw));
    let start = mark ? from - mark[0].length + (mark[1] || '').length : from;
    // Its code block goes with it. A fence that closes an earlier block stays with that one.
    const inBlock = (text) => text.split('```').length % 2 === 0;
    const closes = mark?.[0].match(/^\s*```(?=[ \t>*_`-]*CARD)/);
    if (closes && inBlock(s.slice(0, start))) start += closes[0].length - (mark[1] || '').length;
    const before = s.slice(0, start);
    const open = (inBlock(before) && before.match(/(?:^|\n)[ \t]*```\w*\s*$/)) || (/```/.test(s.slice(start, from)) ? [''] : null);
    const after = s.slice(end).match(/^\s*```/) || s.slice(end).match(/^[ \t*_`]+(?=\n|$)/);
    if (open) start -= open[0].length;
    if (after && (open || !after[0].includes('```'))) end += after[0].length;
    s = `${s.slice(0, start)}${open ? '\n' : ''}${s.slice(end)}`;
    at = start;
    cut = true;
  }
  // "CARD" with nothing after it: the reply ended there.
  const bare = s.replace(/(?:^|\n)[ \t>*_`-]*CARD[ \t:*_`]*(?=\n|$)/g, '');
  cut ||= bare !== s;
  return { text: cut ? bare.replace(/[ \t]{2,}(?=\S)/g, (m, i) => (i && bare[i - 1] !== '\n' ? ' ' : m)).replace(/\n{3,}/g, '\n\n').trim() : reply.trim(), found, cut };
}

/**
 * What a reply in Ask holds: { text, picks, bad }. `picks` are up to two { name, filters, notes } or { card, notes }; `bad`
 * means it asked for a card that doesn't exist or doesn't fit. `text` never has a card's JSON left in it.
 */
export function readCards(reply, { cards, filtersFor, prompt = '', q = readQuestion(prompt), last = null, attached = false }) {
  const { text, found, cut } = takeCards(String(reply || ''), prompt, attached);
  const picks = [];
  const seen = new Set();
  for (const raw of found.slice(0, MAX_CARDS)) {
    if (!raw || JSON.stringify(raw).length > MAX_CARD) continue;
    const pick = typeof raw.card === 'string' ? savedPick(raw, cards, filtersFor, prompt, q, last) : tidyCard(asAsked(raw, q, last), prompt);
    if (!pick || pick.errors) continue;
    const key = cardKey(pick.card || withFilters(cards[pick.name].card, pick.filters));
    if (!seen.has(key)) picks.push(pick);
    seen.add(key);
  }
  return { text, picks, bad: cut && !picks.length };
}

const isPlain = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** A new card as a model wrote it, without conditions nobody asked for, in its filters or its words. */
function asAsked(raw, q, last) {
  if (!isPlain(raw) || (raw.where !== undefined && raw.where !== null && !isPlain(raw.where))) return raw;
  const { within, ...card } = raw;
  const { where, days } = onlyAsked({ where: raw.where, days: raw.days ?? within?.days }, q, last);
  const gone = [raw.where?.region].flat().filter((r) => typeof r === 'string' && r && r !== where.region);
  const said = (text) => gone.reduce((s, r) => s.replace(` in ${r}`, ''), text);
  return {
    ...card,
    where,
    days,
    ...(typeof raw.title === 'string' ? { title: said(raw.title) } : {}),
    phrase: isPlain(raw.phrase) ? Object.fromEntries(Object.entries(raw.phrase).map(([k, v]) => [k, typeof v === 'string' ? said(v) : v])) : raw.source === 'projects' ? projectWords(where.status).phrase : undefined
  };
}

function savedPick(raw, cards, filtersFor, prompt, q, last) {
  const entry = Object.hasOwn(cards, raw.card) ? cards[raw.card] : null;
  if (!entry) return null;
  // A saved card keeps its own conditions, so it has to be one that was asked for, by those or by its name.
  const own = onlyAsked({ where: entry.card.where, days: entry.card.within?.days }, q, last);
  const same = Object.keys(own.where).length === Object.keys(entry.card.where || {}).length && own.days === entry.card.within?.days;
  if (!same && !q.text.includes(entry.card.title.toLowerCase())) return null;
  if (raw.where && !isPlain(raw.where)) return null;
  const { where, days } = onlyAsked({ where: raw.where, days: raw.days ?? undefined }, q, last);
  const filters = filtersFor(entry.card, { where, within: days === undefined ? undefined : { days } });
  if (!filters) return null;
  const missing = leftOut(prompt, withFilters(entry.card, filters));
  return { name: raw.card, filters, notes: missing.length ? [missingNote(missing, entry.card)] : [] };
}

/* ---------- The sentence above a card ---------- */
const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A sentence without the names on the card, which may have digits or telling words of their own. */
const withoutNames = (sentence, result) => (result.rows || []).flatMap((r) => r.cells).filter((c) => typeof c === 'string' && c.length > 1).reduce((s, n) => s.replace(new RegExp(escapeRe(n), 'gi'), ' '), sentence);

/** Figures on a card: its value, total, points and cells. */
function figuresOn(result, card) {
  const cells = (result.rows || []).flatMap((r) => r.cells);
  return new Set([result.value, result.total, card.within?.days, ...(result.points || []).map((p) => p.value), ...cells].filter((n) => typeof n === 'number'));
}

/** True when a sentence a model wrote says nothing about numbers, or none, that the card doesn't show. */
function holdsUp(sentence, card, result) {
  if (result.unavailable || result.partial) return false;
  const count = result.total ?? (Array.isArray(result.points) ? result.points.reduce((n, p) => n + p.value, 0) : result.value);
  const said = withoutNames(sentence, result);
  const figures = [...(said.match(/\d[\d,]*(?:\.\d+)?/g) || []).map((n) => Number(n.replace(/,/g, ''))), ...NUMBER_WORDS.flatMap((w, n) => (new RegExp(`\\b${w}\\b`, 'i').test(said) ? [n] : []))];
  const shown = figuresOn(result, card);
  if (figures.some((n) => !shown.has(n))) return false;
  const none = /\b(?:no|none|not|nothing|nobody|never|without)\b|n['’]t\b/i.test(said);
  if (count === 0 ? !none : none) return false;
  if (/\b(?:all|every\w*|each|always|fine|great|good|okay|dozens?|hundreds?|thousands?|several|many|few|most|half)\b/i.test(said)) return false;
  return !unbacked(said, card, { none });
}

/** What Workplane says above a card when the model's own words don't hold up. */
function ownSentence(result, chip) {
  if (result.unavailable) return result.unavailable;
  if (result.partial) return 'Some of this couldn’t be read, so it may not be everything.';
  if (chip?.phrase && !result.dates) {
    const parts = (result.points || []).map((p) => `${p.label || 'Unknown'}${result.points.length > 1 ? ` ${p.value}` : ''}`);
    return `${chip.phrase.join('')}${parts.length ? `: ${parts.join(', ')}` : ''}.`;
  }
  const name = result.title.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase());
  return `Here’s ${result.type === 'chart' ? 'a chart' : 'the card'} of ${name}.`;
}

const THINGS = /\b(?:projects?|deploys?|deployments?|changes?|notices?|timers?|templates?|outputs?|tokens?|they|them|these|those|everything|everyone)\b/i;
const STATES = /\b(?:fail\w*|broken?|errors?|attention|drift\w*|problems?|issues?|wrong|healthy|unhealthy|fine|ok|okay)\b/i;
const COUNTS = /\b(?:there(?:['’]s| is| are| were)|totals?|in all|altogether|of them|makes)\b/i;
const VAGUE = /\b(?:all|every\w*|each|always|dozens?|hundreds?|thousands?|several|many|few|most|half|no|none|nothing|nobody)\b|(?:\bnot|\bnever|n['’]t)\s+(?:\w+\s+)?(?:fail|broken|wrong|healthy)/i;
const UNIT = /\b\d[\d,.]*\s?(?:vCPUs?|[KMGT]i?B|minutes?|seconds?|hours?)\b/gi;

const ADVICE = /\b(?:should|could|can|may|might|if|ask|check|look|see|open|review|contact|try|make sure|don['’]t)\b/i;
/** True when a sentence states something no card here shows: who owns a project, what it costs, if it's safe, or another region. Advice may name these. */
function claimsMore(sentence, shown) {
  if (ADVICE.test(sentence)) return false;
  const regions = regionsIn(sentence);
  return shown.every(({ own: card, result }) => statesMore(withoutNames(sentence, result), card) || regions.some((r) => !regionsIn(JSON.stringify([card.where, result.rows, result.points])).includes(r)));
}

/** True when a sentence beside a card may stay: advice and reasons do, what it says about the card's data must match it. */
function mayStay(sentence, { own: card, result }) {
  if (holdsUp(sentence, card, result)) return true;
  const said = withoutNames(sentence, result).replace(/^\s*(?:\d+[.)]|[-*+])\s+/, '').replace(['timers', 'deploys'].includes(card.source) ? /$^/ : UNIT, ' ');
  const about = THINGS.test(said) || STATES.test(said);
  const shown = figuresOn(result, card);
  const digits = (said.match(/\d[\d,]*(?:\.\d+)?/g) || []).map((n) => Number(n.replace(/,/g, '')));
  if ((about || COUNTS.test(said)) && digits.some((n) => !shown.has(n))) return false;
  if (!about) return !COUNTS.test(said) || !NUMBER_WORDS.some((w, n) => new RegExp(`\\b${w}\\b`, 'i').test(said) && !shown.has(n));
  if (VAGUE.test(said) || NUMBER_WORDS.some((w, n) => n !== 1 && new RegExp(`\\b${w}\\b`, 'i').test(said) && !shown.has(n))) return false;
  return !['projects', 'deploys', 'status'].includes(card.source) || !STATES.test(said) || !unbacked(said, card);
}

/** A line of a list that only repeats a row the card already shows. */
const repeatsRow = (line, result) => (result.rows || []).some((r) => {
  const cells = r.cells.filter((c) => typeof c === 'string' && c.length > 1);
  const says = line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').replace(/[*_`]/g, '').toLowerCase();
  if (!cells.some((c) => says.startsWith(c.toLowerCase()))) return false;
  return (cells.reduce((s, c) => s.replace(new RegExp(escapeRe(c), 'gi'), ' '), line).match(/[a-z]{2,}/gi) || []).length < 4;
});

/**
 * The words around cards: the model's, without what the cards contradict or already show, after a sentence of Workplane's
 * own when nothing it said introduces them. `shown` are { own, result, chip }, `notes` what the cards couldn't hold.
 */
export function wordsAround(text, shown, notes = []) {
  const single = shown.length === 1 ? shown[0] : null;
  let led = false;
  let looked = 0;
  let listing = false; // inside the list after "Here are the failed projects:"
  const kept = [];
  String(text || '').split(/(```[\s\S]*?(?:```|$))/).forEach((part, i) => {
    if (i % 2) return kept.push(part);
    for (const line of part.split('\n')) {
      if (/^\s*\|/.test(line)) continue; // a table of what the card shows
      const item = /^\s*(?:[-*+]|\d+[.)])\s/.test(line);
      if (line.trim() && !item) listing = false;
      if (item && (listing || shown.some((s) => repeatsRow(line, s.result)))) continue;
      const said = (line.match(/.+?[.!?](?=\s|$)|.+$/g) || []).filter((raw) => {
        const plain = raw.replace(/[*_`#>]/g, '').trim();
        if (!plain) return false;
        if (/^\d+[.)]$/.test(plain)) return true;
        looked += 1;
        if (claimsMore(plain, shown)) return false;
        if (single && !item && looked <= 4 && !plain.endsWith(':') && plain.length <= 200 && holdsUp(plain, single.own, single.result)) return (led = true);
        if (isStub(plain.replace(/:$/, ''))) {
          listing = plain.endsWith(':');
          return false;
        }
        return shown.some((s) => mayStay(plain, s));
      });
      const words = said.join('').trim();
      kept.push(/[a-z]/i.test(words) ? (item ? line.match(/^\s*/)[0] + words : words) : '');
    }
  });
  const body = kept.filter((l, i) => {
    if (!/:\s*$/.test(l) || l.includes('```')) return true;
    const next = kept.slice(i + 1).find((x) => x.trim()); // "Next steps:" with none left
    return Boolean(next) && /^\s*(?:[-*+]|\d+[.)]|```)/.test(next);
  }).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const own = led ? [] : shown.map((s) => ownSentence(s.result, s.chip));
  const [first, ...rest] = led ? body.split('\n') : [own.join(' '), ...(body ? ['', ...body.split('\n')] : [])];
  return [[/[.!?:]$/.test(first) || rest.length ? first : `${first}.`, ...notes].join(' '), ...rest].join('\n');
}

/** A card's answer in words, for the model to agree with and for the reply above a card. */
export function cardInWords(result) {
  if (result.unavailable) return `${result.title}: ${result.unavailable}`;
  if (result.type === 'micro' || result.type === 'number') {
    const value = result.value === null || result.value === undefined ? 'unknown' : `${result.value}${result.unit || ''}`;
    return `${result.title}: ${value}${result.word ? `, ${result.word}` : ''}`;
  }
  if (result.type === 'chart') return `${result.title}: ${result.points.map((p) => `${p.label} ${p.value}`).join(', ') || 'nothing to show'}`;
  const rows = result.rows.slice(0, 5).map((r) => r.cells.filter((c) => c !== null && c !== '').join(', '));
  return `${result.title}: ${result.total} in all${rows.length ? `. ${rows.join('; ')}` : ''}`;
}

/** The values a skill's cards show, so its text agrees with them. */
export const skillCardsPrompt = (results) => (results.length ? ['## Cards shown above your answer', 'The person sees these already. Agree with them, and don’t repeat them as a list.', ...results.map((r) => `- ${cardInWords(r)}`)].join('\n') : '');

/** For the make-a-card skill, whose own text holds the format (a test keeps it in step with what the checks accept). */
export const DRAFT_PROMPT = 'Reply with the one JSON object the skill describes and nothing else: no headline, sections or comments.';

/** The first JSON object in a reply, however it's wrapped. */
function firstObject(text) {
  const s = String(text || '').slice(0, 8000);
  const from = s.indexOf('{');
  if (from < 0) return null;
  let depth = 0;
  let quoted = false;
  for (let i = from; i < s.length; i += 1) {
    const c = s[i];
    if (quoted) {
      if (c === '\\') i += 1;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '{') depth += 1;
    else if (c === '}' && --depth === 0) return s.slice(from, i + 1);
  }
  return s.slice(from);
}

/** A card drafted by make-a-card: what `tidyCard` says, or { none: true } when there's no JSON in the reply. */
export function readDraft(reply, prompt = '') {
  const json = firstObject(reply);
  if (!json) return { none: true };
  const raw = looseJson(json);
  return raw === undefined ? { errors: ['the draft wasn’t complete'] } : tidyCard(raw, prompt);
}

/** A card with what a question narrowed it by as its own filters, and a chip: what's saved when someone adds it. */
export function savable(card, filters = {}) {
  const { visibility: _who, ...own } = withFilters(card, filters);
  if (!Object.keys(own.where || {}).length) delete own.where;
  if (!chipOf(own)) Object.assign(own, fairStates(own));
  const extra = conditions(card.source, filters);
  if (extra.length) {
    own.title = `${card.title}, ${extra.join(', ')}`.slice(0, CARD_LIMITS.title);
    delete own.phrase; // its words were for the wider card
  }
  return own;
}
