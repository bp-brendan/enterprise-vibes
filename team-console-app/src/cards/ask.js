import { cardKey, alarmsOnAny, builtPhrase, conditions, fairStates, leftOut, PHRASE_FORMS, phraseProblems, TIME, unbacked, wholePhrase } from '../../public/cardPhrases.js';
import { CARD_LIMITS, CARD_SOURCES, CARD_TYPE_IDS, chipOf, withFilters } from '../../public/cardTypes.js';
import { cardErrors } from '../repo/schemas.js';

/**
 * Cards and the assistant. The model may answer with a card: one this person has, with filters, or a new one in the same
 * small format the make-a-card skill drafts. Neither is trusted. Both go through `tidyCard` or the card's own checks, and
 * the model never supplies a card's data: every figure on a card, and in the sentence above it, comes from Workplane.
 */
const MAX_LINE = 900;
const CARD_LINE = /^[ \t>*`-]*CARD[ \t:]*(\{.*\})[ \t`*]*$/;
const MAX_CARDS = 2;

/** Questions that want words, not data. They stay text, and their prompt leaves the cards out, so they cost nothing more. */
export const TEXT_ONLY = /^(?:please |can you |could you )?(?:how (?:do|can|could|should|to)\b|should\b|why\b|what (?:is|does|are) (?:a|an|the (?:best|difference|point|purpose))\b|write\b|draft\b|explain\b|describe\b|summari[sz]e\b|help\b|tell me how\b|recommend\b|suggest\b|who should\b|what should\b)/i;

const fieldList = (source) => Object.entries(CARD_SOURCES[source].fields).map(([k, f]) => (f.values ? `${k}(${f.values.join('|')})` : f.kind === 'time' ? `${k}(date)` : f.kind === 'number' ? `${k}(number)` : f.kind === 'boolean' ? `${k}(true|false)` : k)).join(' ');
/** The fixed part of the prompt: the same for every question, and written from the vocabulary so it can't drift from the checks. */
const FORMAT = [
  '## Cards',
  'Workplane can show a live card under your answer, and fills in every figure itself.',
  'When someone asks about the state of their projects, deploys, changes, notices, timers, templates or AI allowance, reply with one short sentence without figures, then one line:',
  'CARD {"title":"Failed projects in eu-de","type":"list","source":"projects","where":{"status":"failed","region":"eu-de"},"fields":["project","state"],"phrase":{"one":"{n} failed project in eu-de","many":"{n} failed projects in eu-de","none":"No failed projects in eu-de"}}',
  'or, when a saved card fits: CARD {"card":"<name>","where":{"region":"eu-de"},"days":7}',
  'Keep every condition they asked for and add none. A `where` value can be a list, meaning any of them. `days` looks back, or ahead for timers; leave it out where there is no date. For how-to, advice, opinion or writing, answer in text with no CARD line.',
  `Types: ${CARD_TYPE_IDS.filter((t) => t !== 'micro').join(', ')}. list and table take fields, sort {"by","direction"} and limit; number takes measure; chart takes group and style (bar, or line by date).`,
  'Sources and their fields:',
  ...Object.keys(CARD_SOURCES).map((s) => `- ${s}: ${fieldList(s)}`),
  'deploys holds only deploys started in Workplane, so use projects for what is failing now.'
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

/**
 * What a reply in Ask holds: { text, picks, bad }. `picks` are up to two { name, filters, notes } or { card, notes }; `bad`
 * means it asked for a card that doesn't exist or doesn't fit. `text` never has a CARD line left in it.
 */
export function readCards(reply, { cards, filtersFor, prompt = '' }) {
  const lines = String(reply || '').split('\n');
  const text = lines.filter((l) => !/^[ \t>*`-]*CARD[ \t:]*\{/.test(l)).join('\n').replace(/```\w*\s*```/g, '').trim();
  const asked = lines.filter((l) => l.length <= MAX_LINE && CARD_LINE.test(l)).slice(0, MAX_CARDS);
  const picks = [];
  const seen = new Set();
  for (const line of asked) {
    let raw;
    try {
      raw = JSON.parse(line.match(CARD_LINE)[1]);
    } catch {
      continue;
    }
    const pick = typeof raw.card === 'string' ? savedPick(raw, cards, filtersFor, prompt) : tidyCard(raw, prompt);
    if (!pick || pick.errors) continue;
    const key = cardKey(pick.card || withFilters(cards[pick.name].card, pick.filters));
    if (!seen.has(key)) picks.push(pick);
    seen.add(key);
  }
  return { text, picks, bad: !picks.length && text !== String(reply || '').trim() };
}

function savedPick(raw, cards, filtersFor, prompt) {
  const entry = Object.hasOwn(cards, raw.card) ? cards[raw.card] : null;
  const filters = entry && filtersFor(entry.card, { where: raw.where ?? undefined, within: raw.days === undefined || raw.days === null ? undefined : { days: raw.days } });
  if (!filters) return null;
  const missing = leftOut(prompt, withFilters(entry.card, filters));
  return { name: raw.card, filters, notes: missing.length ? [missingNote(missing, entry.card)] : [] };
}

/* ---------- The sentence above a card ---------- */
const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Figures on a card: its value, total, points and cells. */
function figuresOn(result, card) {
  const cells = (result.rows || []).flatMap((r) => r.cells);
  return new Set([result.value, result.total, card.within?.days, ...(result.points || []).map((p) => p.value), ...cells].filter((n) => typeof n === 'number'));
}

/** True when a sentence a model wrote says nothing about numbers, or none, that the card doesn't show. */
function holdsUp(sentence, card, result) {
  if (result.unavailable || result.partial) return false;
  const count = result.total ?? (Array.isArray(result.points) ? result.points.reduce((n, p) => n + p.value, 0) : result.value);
  // Names on the card may have digits of their own.
  const names = (result.rows || []).flatMap((r) => r.cells).filter((c) => typeof c === 'string' && c.length > 1);
  const said = names.reduce((s, n) => s.replace(new RegExp(escapeRe(n), 'gi'), ' '), sentence);
  const figures = [...(said.match(/\d[\d,]*(?:\.\d+)?/g) || []).map((n) => Number(n.replace(/,/g, ''))), ...NUMBER_WORDS.flatMap((w, n) => (new RegExp(`\\b${w}\\b`, 'i').test(said) ? [n] : []))];
  const shown = figuresOn(result, card);
  if (figures.some((n) => !shown.has(n))) return false;
  const none = /\b(?:no|none|not|nothing|nobody|never|without)\b|n['’]t\b/i.test(said);
  if (count === 0 ? !none : none) return false;
  if (/\b(?:all|every\w*|each|always|fine|great|good|okay|dozens?|hundreds?|thousands?|several|many|few|most|half)\b/i.test(said)) return false;
  return !unbacked(said, card, { none });
}

/** The one sentence above a card: the model's when the card backs it up, otherwise Workplane's own. */
export function sentenceFor(text, card, result, chip) {
  const first = String(text || '').replace(/[*_`#>]/g, '').split('\n').map((l) => l.trim()).find(Boolean)?.match(/^.+?[.!?](?=\s|$)|^.+$/)?.[0] || '';
  if (first && first.length <= 200 && holdsUp(first, card, result)) return /[.!?:]$/.test(first) ? first : `${first}.`;
  if (result.unavailable) return result.unavailable;
  if (result.partial) return 'Some of this couldn’t be read, so it may not be everything.';
  if (chip?.phrase && result.type !== 'chart') return `${chip.phrase.join('')}.`;
  const name = result.title.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase());
  return result.type === 'chart' ? `Here’s a chart of ${name}.` : `Here’s ${name}.`;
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
  try {
    return tidyCard(JSON.parse(json), prompt);
  } catch {
    return { errors: ['the draft wasn’t complete'] };
  }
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
