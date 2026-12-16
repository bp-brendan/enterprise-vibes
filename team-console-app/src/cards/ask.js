import { CARD_SOURCES, fieldsOf } from '../../public/cardTypes.js';
import { cardErrors } from '../repo/schemas.js';

/**
 * Cards and the assistant. The model may do two things, and neither is trusted:
 * - name a card and its filters in one `CARD {…}` line, which is checked against the cards this person has;
 * - draft a new card as JSON (the make-a-card skill), which is checked like any other card file and never saved here.
 * It never supplies a card's data: every figure on a card comes from Workplane.
 */
const MAX_LINE = 600;
const CARD_LINE = /^[ \t>*`]*CARD[ \t:]*(\{.*\})[ \t`*]*$/;

/** What a filter may hold, in as few words as the prompt allows. */
function filtersText(card) {
  const fields = fieldsOf(card.source);
  const open = Object.entries(fields).filter(([k, f]) => f.kind === 'enum' && !Object.hasOwn(card.where || {}, k)).map(([k, f]) => `${k} (${f.values.join('|')})`);
  const free = Object.entries(fields).filter(([k, f]) => f.kind === 'text' && ['project', 'region', 'owner', 'who', 'template'].includes(k) && !Object.hasOwn(card.where || {}, k)).map(([k]) => k);
  return [...open, ...free, ...(CARD_SOURCES[card.source].time ? ['days'] : [])].join(', ');
}

/** The part of the system prompt that lets the model pick a card. `cards` is { [name]: { card } }. */
export function cardsPrompt(cards) {
  const names = Object.keys(cards);
  if (!names.length) return '';
  return [
    '## Cards',
    'Workplane can show live cards. When one below answers the question better than text, reply with only this line:',
    'CARD {"card":"<name>","where":{"<field>":"<value>"},"days":7}',
    'Leave out where and days unless the person asked for them. Never write the figures yourself; the card shows them. When no card fits, answer normally and never mention cards.',
    ...names.slice(0, 20).map((n) => `- ${n}: ${cards[n].card.title}${filtersText(cards[n].card) ? `. Filters: ${filtersText(cards[n].card)}` : ''}`)
  ].join('\n');
}

/**
 * The card a reply asks for: { name, filters, text } when it fits, { text, bad: true } when it names one that doesn't,
 * { text } when there is none. `text` never has a CARD line left in it.
 */
export function readCardLine(reply, cards, filtersFor) {
  const lines = String(reply || '').split('\n');
  const at = lines.findIndex((l) => l.length <= MAX_LINE && CARD_LINE.test(l));
  const text = lines.filter((l) => !/^[ \t>*`]*CARD[ \t:]*\{/.test(l)).join('\n').trim();
  if (at < 0) return text === String(reply || '').trim() ? { text } : { text, bad: true };
  let asked;
  try {
    asked = JSON.parse(lines[at].match(CARD_LINE)[1]);
  } catch {
    return { text, bad: true };
  }
  const name = asked && typeof asked.card === 'string' ? asked.card : '';
  const entry = Object.hasOwn(cards, name) ? cards[name] : null;
  if (!entry) return { text, bad: true };
  const filters = filtersFor(entry.card, { where: asked.where ?? undefined, within: asked.days === undefined || asked.days === null ? undefined : { days: asked.days } });
  return filters ? { name, filters, text } : { text, bad: true };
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

/** A drafted card from a reply: { card } when valid, { errors } when not, or { none: true } when there's no JSON in it. */
export function readDraft(reply) {
  const json = firstObject(reply);
  if (!json) return { none: true };
  let card;
  try {
    card = JSON.parse(json);
  } catch {
    return { errors: ['the draft wasn’t complete'] };
  }
  if (card && typeof card === 'object' && !Array.isArray(card)) {
    delete card.enabled;
    delete card.$schema;
    delete card.visibility; // who sees it is the person's choice, in the form
  }
  const errors = cardErrors(card);
  return errors.length ? { errors: errors.slice(0, 3).map((e) => `${e.path === '/' ? 'the card' : e.path.slice(1).replace(/\//g, ' → ')} ${e.message}`) } : { card };
}

/* ---------- Demo mode (no model): the same formats, so the checks above run on them too ---------- */
const words = (t) => String(t).toLowerCase().match(/[a-z]{3,}/g) || [];
const stem = (w) => w.replace(/(?:ing|ed|s)$/, '');

/** A CARD line when the question names a card, or ''. */
export function mockCardLine(prompt, cards) {
  const asked = new Set(words(prompt).map(stem));
  const name = Object.keys(cards).find((n) => words(cards[n].card.title).map(stem).filter((w) => !['left', 'soon', 'need', 'end'].includes(w)).every((w) => asked.has(w)));
  if (!name) return '';
  const region = String(prompt).match(/\b(?:us-south|us-east|eu-gb|eu-de|ca-tor)\b/)?.[0];
  return `CARD ${JSON.stringify({ card: name, ...(region && fieldsOf(cards[name].card.source).region ? { where: { region } } : {}) })}`;
}

export function mockDraft(prompt) {
  const p = String(prompt).toLowerCase();
  const region = p.match(/\b(?:us-south|us-east|eu-gb|eu-de|ca-tor)\b/)?.[0];
  const status = /fail/.test(p) ? 'failed' : /attention|drift/.test(p) ? 'attention' : /healthy/.test(p) ? 'healthy' : '';
  const where = { ...(status ? { status } : {}), ...(region ? { region } : {}) };
  const title = `${status ? `${status.charAt(0).toUpperCase()}${status.slice(1)} projects` : 'Projects'}${region ? ` in ${region}` : ''}`;
  if (/chart|graph/.test(p)) return JSON.stringify({ title: `${title} by region`, type: 'chart', source: 'projects', ...(Object.keys(where).length ? { where } : {}), group: 'region' });
  if (/list|table|which/.test(p)) return JSON.stringify({ title, type: 'list', source: 'projects', ...(Object.keys(where).length ? { where } : {}), fields: ['project', 'state'], limit: 5, ...(status === 'failed' || status === 'attention' ? { states: [{ when: { gte: 1 }, state: status === 'failed' ? 'bad' : 'warning' }], otherwise: { state: 'good', word: 'None' } } : {}) });
  return JSON.stringify({ title, type: 'micro', source: 'projects', ...(Object.keys(where).length ? { where } : {}), measure: 'count', fields: ['label', 'value'], states: [{ when: { gte: 1 }, state: status === 'healthy' ? 'good' : 'bad' }], otherwise: { state: status === 'healthy' ? 'warning' : 'good', word: 'None' } });
}
