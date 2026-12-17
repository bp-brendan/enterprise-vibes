/**
 * Cards: small, governed views of what Workplane already knows, shown in Ask and on Home. One card is one JSON file
 * (`<team_repo_path>/cards/<name>.json`). This module holds the vocabulary both sides share: the five types, the
 * sources with their fields, and the checks the form and the server run. A card is data only: no scripts, HTML,
 * templates, expressions or URLs.
 */
export const CARD_TYPES = [
  { id: 'micro', label: 'Micro', help: 'A state such as Healthy, with a label and value if you want them' },
  { id: 'number', label: 'Number', help: 'One figure with a short label' },
  { id: 'list', label: 'List', help: 'A few rows, the first field in bold' },
  { id: 'table', label: 'Table', help: 'Rows and columns' },
  { id: 'chart', label: 'Chart', help: 'One simple bar or line chart' }
];
export const CARD_TYPE_IDS = CARD_TYPES.map((t) => t.id);

/** The states a micro card can show. `unknown` is Workplane's own: a card can't set it, and it's never green. */
export const CARD_STATES = { good: 'Healthy', warning: 'Needs a look', bad: 'Needs attention', neutral: 'OK' };
export const CARD_STATE_IDS = Object.keys(CARD_STATES);
export const RULE_OPS = { lt: 'under', lte: 'at most', gt: 'over', gte: 'at least', eq: 'exactly' };
export const MICRO_FIELDS = ['label', 'value'];

const text = (label, extra = {}) => ({ kind: 'text', label, ...extra });
const oneOf = (label, values) => ({ kind: 'enum', label, values });
const num = (label, extra = {}) => ({ kind: 'number', label, ...extra });
const time = (label) => ({ kind: 'time', label });
const flag = (label) => ({ kind: 'boolean', label });

/**
 * Where a card's rows come from: only what Workplane already reads. `time` is the field `within` looks at, forwards for
 * things still to come. `opens` is where selecting a micro card leads, `noun` what a count of its rows is called, and a
 * number's `says` how a phrase puts it.
 */
export const CARD_SOURCES = {
  projects: {
    label: 'Projects',
    noun: ['project', 'projects'],
    opens: 'projects',
    fields: { project: text('Project'), status: oneOf('Status', ['healthy', 'attention', 'failed', 'deploying', 'draft']), state: text('State'), region: text('Region'), owner: text('Owner') }
  },
  deploys: {
    label: 'Deploys from Workplane',
    noun: ['deploy', 'deploys'],
    opens: 'projects',
    time: 'started',
    fields: { project: text('Project'), stage: oneOf('Stage', ['validating', 'approving', 'deploying', 'deployed', 'failed']), started: time('Started'), updated: time('Updated'), minutes: num('Minutes', { says: { one: '{n} minute of deploying', many: '{n} minutes of deploying' } }) }
  },
  activity: {
    label: 'Activity',
    noun: ['change', 'changes'],
    opens: 'activity',
    time: 'at',
    fields: { change: text('Change'), kind: oneOf('Type', ['projects', 'look', 'notes', 'skills', 'catalog', 'people', 'agents', 'setup', 'unknown']), who: text('Who'), at: time('When') }
  },
  status: {
    label: 'Status and notices',
    noun: ['notice', 'notices'],
    opens: 'card',
    fields: { notice: text('Notice'), level: oneOf('Level', ['red', 'yellow', 'info', 'green']), about: text('About') }
  },
  outputs: {
    label: 'Pinned outputs',
    noun: ['pinned output', 'pinned outputs'],
    opens: 'projects',
    fields: { project: text('Project'), output: text('Output'), value: text('Value') }
  },
  catalog: {
    label: 'Team catalog',
    noun: ['template', 'templates'],
    opens: 'card',
    fields: { template: text('Template'), version: text('Version'), oneClick: flag('One click deploy'), updateAvailable: flag('Update available') }
  },
  timers: {
    label: 'Self-destruct timers',
    noun: ['self-destruct timer', 'self-destruct timers'],
    opens: 'projects',
    time: 'ends',
    ahead: true,
    fields: { project: text('Project'), ends: time('Ends'), hoursLeft: num('Hours left', { says: { one: '{n} hour left on timers', many: '{n} hours left on timers' } }), owner: text('Owner') }
  },
  allowance: {
    label: 'AI allowance',
    noun: ['allowance', 'allowances'],
    opens: 'card',
    fields: { whose: oneOf('Whose', ['mine', 'team']), used: num('Used', { says: { many: '{n} AI tokens used' } }), limit: num('Limit', { says: { many: 'Limit of {n} AI tokens' } }), left: num('Left', { says: { many: '{n} AI tokens left' } }), percentLeft: num('Left', { unit: '%', says: { many: '{n}% of AI tokens left' } }) }
  }
};
export const CARD_SOURCE_IDS = Object.keys(CARD_SOURCES);

export const CARD_LIMITS = { title: 60, phrase: 40, word: 24, empty: 120, value: 80, rows: 50, days: 90, rules: 6, cards: 40, pins: 12, own: 6 };
export const CARD_NAME_PATTERN = '^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$';
const NAME_RE = new RegExp(CARD_NAME_PATTERN);
/** `constructor` is out: looked up in a plain object, it would find something that isn't a card. */
export const isCardName = (name) => NAME_RE.test(String(name || '')) && name !== 'constructor';

/** "Failed deploys!" → "failed-deploys", for a new card's file name. */
export const cardNameFrom = (title) => String(title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48).replace(/-+$/, '');

/** Fields of a source, or {} when the source is unknown (and never an inherited property such as `constructor`). */
export const fieldsOf = (source) => (Object.hasOwn(CARD_SOURCES, source) ? CARD_SOURCES[source].fields : {});
const fieldOf = (source, name) => (Object.hasOwn(fieldsOf(source), name) ? fieldsOf(source)[name] : null);

/** The problem with one filter value, or ''. */
function filterProblem(field, value, lists) {
  if (lists && Array.isArray(value)) {
    if (field.kind !== 'enum') return 'can hold only one value';
    return value.length && new Set(value).size === value.length ? value.map((v) => filterProblem(field, v)).find(Boolean) || '' : 'must list one or more different values';
  }
  if (field.kind === 'enum') return field.values.includes(value) ? '' : `must be one of ${field.values.join(', ')}`;
  if (field.kind === 'boolean') return typeof value === 'boolean' ? '' : 'must be true or false';
  if (field.kind === 'text') return typeof value === 'string' && value.trim() && value.length <= CARD_LIMITS.value ? '' : `must be text of up to ${CARD_LIMITS.value} characters`;
  return "can't be filtered by an exact value";
}

/** Problems with a set of filters (a card's own, a pin's, or what the assistant asked for): [{ path, message }]. Only a card's own can list several values for a field, meaning any of them (`lists`). */
export function filterProblems(source, { where = {}, within } = {}, { lists = false } = {}) {
  const out = [];
  if (where === null || typeof where !== 'object' || Array.isArray(where)) return [{ path: '/where', message: 'must be an object' }];
  for (const [name, value] of Object.entries(where)) {
    const field = fieldOf(source, name);
    const message = field ? filterProblem(field, value, lists) : `isn't a field of ${source}`;
    if (message) out.push({ path: `/where/${name}`, message });
  }
  if (within !== undefined) {
    if (!CARD_SOURCES[source]?.time) out.push({ path: '/within', message: `doesn't apply to ${source}, which has no dates` });
    else if (!Number.isInteger(within?.days) || within.days < 1 || within.days > CARD_LIMITS.days) out.push({ path: '/within/days', message: `must be 1 to ${CARD_LIMITS.days}` });
  }
  return out;
}

/**
 * Checks that the schema's shape can't express: fields belong to the source, and each type has what it needs. The shape
 * itself (types, lengths, no extra keys) is CARD_SCHEMA in src/repo/schemas.js.
 */
export function cardProblems(card) {
  const out = [];
  const bad = (path, message) => out.push({ path, message });
  const source = card?.source;
  if (!CARD_SOURCE_IDS.includes(source)) return [{ path: '/source', message: `must be one of ${CARD_SOURCE_IDS.join(', ')}` }];
  const fields = fieldsOf(source);
  out.push(...filterProblems(source, card, { lists: true }));
  const measured = card.type === 'number' || card.type === 'micro';
  for (const [i, name] of (card.fields || []).entries()) {
    if (card.type === 'micro' ? !MICRO_FIELDS.includes(name) : !Object.hasOwn(fields, name)) bad(`/fields/${i}`, card.type === 'micro' ? 'must be label or value' : `isn't a field of ${source}`);
  }
  if (card.type === 'micro' && (card.fields || []).includes('value') && !card.fields.includes('label')) bad('/fields', 'a value needs its label');
  if ((card.type === 'list' || card.type === 'table') && !(card.fields || []).length) bad('/fields', 'needs at least one field');
  if ((card.type === 'number' || card.type === 'chart') && card.fields) bad('/fields', `isn't used by a ${card.type} card`);
  if (card.measure !== undefined) {
    if (!measured) bad('/measure', `isn't used by a ${card.type} card`);
    else if (card.measure !== 'count' && fieldOf(source, card.measure)?.kind !== 'number') bad('/measure', 'must be count or a number field');
  }
  if (card.type === 'chart') {
    const f = fieldOf(source, card.group);
    if (!f || f.kind === 'number') bad('/group', 'must be a field to group by, such as a status or a date');
    else if (card.style === 'line' && f.kind !== 'time') bad('/style', 'a line needs a date to run along');
  } else {
    if (card.group !== undefined) bad('/group', 'is only for charts');
    if (card.style !== undefined) bad('/style', 'is only for charts');
  }
  // State rules: a micro card's own, and what gives any other card its chip for Home.
  if (!card.otherwise && (card.type === 'micro' || card.states !== undefined)) bad('/otherwise', 'says what to show when no rule matches');
  for (const [i, rule] of (card.states || []).entries()) if (!Object.keys(rule?.when || {}).length) bad(`/states/${i}/when`, 'needs a comparison');
  if (card.sort && !Object.hasOwn(fields, card.sort.by)) bad('/sort/by', `isn't a field of ${source}`);
  return out;
}

/**
 * A card's chip: the one-line form, and the only form Home shows. A micro card is its own chip. Any other card has one when
 * it has state rules: they read its measure, or how many rows it has. Null when a card has no single value to show.
 */
export function chipOf(card) {
  if (!card?.otherwise) return null;
  if (card.type === 'micro') return card;
  const { title, source, where, within, states, otherwise, phrase } = card;
  return { title, type: 'micro', source, ...(where ? { where } : {}), ...(within ? { within } : {}), measure: card.measure || 'count', fields: ['label', 'value'], ...(states ? { states } : {}), otherwise, ...(phrase ? { phrase } : {}) };
}

/** Pins to a card that has no chip: [{ index, card }]. `cards` is { [name]: { card } }; a pin to a card that isn't there is left alone. */
export const pinsWithoutChip = (pins, cards) => (Array.isArray(pins) ? pins : []).flatMap((p, index) => (Object.hasOwn(cards, p?.card || '') && !chipOf(cards[p.card].card) ? [{ index, card: p.card }] : []));
export const NO_CHIP = 'has no chip, so it can’t be on Home. Add state rules to it first';

/** The state of a micro card: the first rule that fits, else `otherwise`. Anything that isn't a number is unknown. */
export function stateFor(card, value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return { state: 'unknown', word: 'Unknown' };
  const ops = { lt: (n) => value < n, lte: (n) => value <= n, gt: (n) => value > n, gte: (n) => value >= n, eq: (n) => value === n };
  const hit = (card.states || []).find((r) => Object.entries(r.when).every(([op, n]) => ops[op]?.(n))) || card.otherwise;
  return { state: hit.state, word: hit.word || CARD_STATES[hit.state] };
}

const allows = (own, v) => (Array.isArray(own) ? own.includes(v) : own === v);
/** A card together with the filters of a pin or a question: the extra ones narrow it, and never undo its own. */
export function withFilters(card, { where = {}, within } = {}) {
  const own = Object.fromEntries(Object.entries(card.where || {}).filter(([k, v]) => !(Array.isArray(v) && v.includes(where[k]))));
  return { ...card, where: { ...where, ...own }, ...(within ? { within } : {}) };
}
/** True when extra filters contradict the card's own ("failed deploys" asked for with stage deployed). */
export const contradicts = (card, where = {}) => Object.entries(where).some(([k, v]) => Object.hasOwn(card.where || {}, k) && !allows(card.where[k], v));

/** "last 7 days · region: eu-de": the filters a pin adds, for its caption. */
export function filterText(source, { where = {}, within } = {}) {
  const ahead = CARD_SOURCES[source]?.ahead;
  return [
    ...(within?.days ? [`${ahead ? 'next' : 'last'} ${within.days === 1 ? '24 hours' : `${within.days} days`}`] : []),
    ...Object.entries(where).map(([k, v]) => `${fieldOf(source, k)?.label || k}: ${v === true ? 'yes' : v === false ? 'no' : v}`)
  ].join(' · ');
}

/** Pins as stored (a person's own, or the team's in console.json): known shape, no repeats, at most 12. */
export function cleanPins(list) {
  const seen = new Set();
  const out = [];
  for (const p of Array.isArray(list) ? list : []) {
    if (!isCardName(p?.card)) continue;
    const where = Object.fromEntries(Object.entries(p.where && typeof p.where === 'object' && !Array.isArray(p.where) ? p.where : {}).filter(([k, v]) => /^[A-Za-z]{1,24}$/.test(k) && (typeof v === 'boolean' || (typeof v === 'string' && v && v.length <= CARD_LIMITS.value))).slice(0, 5).sort(([a], [b]) => a.localeCompare(b)));
    const pin = { card: p.card, ...(Object.keys(where).length ? { where } : {}), ...(Number.isInteger(p.within?.days) && p.within.days >= 1 && p.within.days <= CARD_LIMITS.days ? { within: { days: p.within.days } } : {}) };
    const key = pinKey(pin);
    if (!seen.has(key)) out.push(pin);
    seen.add(key);
  }
  return out.slice(0, CARD_LIMITS.pins);
}
export const pinKey = (pin) => JSON.stringify([pin?.card, Object.entries(pin?.where || {}).sort(([a], [b]) => a.localeCompare(b)), pin?.within?.days || 0]);
