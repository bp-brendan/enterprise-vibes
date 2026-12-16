import test from 'node:test';
import assert from 'node:assert/strict';
import { cardProblems, cleanPins, stateFor } from '../public/cardTypes.js';
import { STARTER_CARDS } from '../src/cards/starters.js';
import { changedCategories, filesFromModel, modelFromFiles } from '../src/repo/export.js';
import { cardErrors, cardFileText, DEFAULT_PR_REQUIRED_FOR, EVERYDAY_CATEGORIES, validateCardFile } from '../src/repo/schemas.js';
import { createStore } from '../src/store.js';
import { loadConfig } from '../src/config.js';
import { makeTempDir } from './helpers.js';

const micro = STARTER_CARDS['failed-deploys'];
const list = STARTER_CARDS['needs-attention'];

test('card schema: the starters are valid; anything that could carry code, markup or an address is not', () => {
  for (const [name, card] of Object.entries(STARTER_CARDS)) assert.deepEqual(cardErrors(card), [], name);
  const bad = {
    'unknown type': { ...list, type: 'html' },
    'status is part of micro now': { ...list, type: 'status' },
    'unknown source': { ...list, source: 'https://example.com/data' },
    'inherited name as a source': { ...list, source: 'constructor' },
    'extra key': { ...list, script: 'alert(1)' },
    'url key': { ...list, url: 'https://example.com' },
    'another source’s field': { ...list, fields: ['template'] },
    'inherited name as a field': { ...list, fields: ['toString'] },
    'filter on an unknown field': { ...list, where: { password: 'x' } },
    'filter value not on the list': { ...list, where: { status: 'broken' } },
    'filter that is an expression': { ...list, where: { status: { gte: 1 } } },
    'window on a source without dates': { ...list, within: { days: 7 } },
    'window too long': { ...STARTER_CARDS['timers-ending-soon'], within: { days: 900 } },
    'long title': { ...list, title: 'x'.repeat(61) },
    'line break in the title': { ...list, title: 'a\nb' },
    'direction override in the title': { ...list, title: 'a‮b' },
    'list without fields': { ...list, fields: [] },
    'chart without a group': { ...STARTER_CARDS['projects-by-status'], group: undefined },
    'line without dates': { ...STARTER_CARDS['projects-by-status'], style: 'line' },
    'measure that is text': { ...micro, measure: 'project' },
    'state we don’t have': { ...micro, otherwise: { state: 'unknown' } },
    'rule as code': { ...micro, states: [{ when: 'value > 1', state: 'bad' }] },
    'rule without a comparison': { ...micro, states: [{ when: {}, state: 'bad' }] },
    'long word': { ...micro, otherwise: { state: 'good', word: 'x'.repeat(25) } },
    'value without its label': { ...micro, fields: ['value'] },
    'micro with nothing to fall back to': { ...micro, otherwise: undefined },
    'states on a list': { ...list, states: [] }
  };
  for (const [why, card] of Object.entries(bad)) assert.ok(cardErrors(JSON.parse(JSON.stringify(card))).length, why);
  for (const odd of [null, [], 'x', 5]) assert.ok(cardErrors(odd).length);
  for (const name of ['Failed', '../x', 'a/b', '', '-a', 'a-', 'x'.repeat(49)]) assert.ok(validateCardFile(name, cardFileText(list)).errors.length, name);
  assert.match(validateCardFile('x', `{"title":"${'x'.repeat(9000)}"}`).errors[0].message, /8 KB/);
  assert.match(validateCardFile('x', '{nope').errors[0].message, /not valid JSON/);
  const ok = validateCardFile('mine', cardFileText(list, false));
  assert.deepEqual([ok.errors, ok.enabled, ok.card], [[], false, list], 'the switch is kept apart from the card');
});

test('micro states: rules in order, and what isn’t a number is never good', () => {
  const at = (v) => stateFor(STARTER_CARDS['ai-allowance-left'], v);
  assert.deepEqual([at(3), at(20), at(80)].map((s) => s.state), ['bad', 'warning', 'good']);
  for (const v of [null, undefined, NaN, '80', Infinity]) assert.deepEqual(at(v), { state: 'unknown', word: 'Unknown' });
  assert.equal(stateFor({ states: [], otherwise: { state: 'neutral' } }, 1).word, 'OK', 'a word of our own when the card sets none');
  assert.deepEqual(cardProblems({ ...micro, fields: undefined }), [], 'state only');
});

test('pins: known shape only, no repeats, at most 12', () => {
  assert.deepEqual(cleanPins([{ card: 'a' }, { card: 'a', where: {} }, { card: 'b', where: { z: 'x', a: true }, within: { days: 7 }, extra: 1 }, { card: '../x' }, null]), [{ card: 'a' }, { card: 'b', where: { a: true, z: 'x' }, within: { days: 7 } }]);
  assert.equal(cleanPins(Array.from({ length: 30 }, (_, i) => ({ card: `c${i}` }))).length, 12);
  assert.deepEqual(cleanPins('nope'), []);
});

const base = () => ({ console: { version: 1, title: 'T' }, notes: { title: 'N', markdown: '' }, skills: {}, catalog: { prune: false, offerings: [], ibmArchitectures: [] }, cards: { mine: { card: list, enabled: true } } });

test('repo files: cards round-trip, errors name the file, and no cards/ folder means keep what’s here', () => {
  const files = filesFromModel(base());
  assert.equal(files.get('cards/mine.json'), cardFileText(list, true));
  assert.deepEqual(modelFromFiles(files).model.cards, { mine: { card: list, enabled: true } });
  files.set('cards/broken.json', '{"title":"x","type":"list","source":"projects","fields":["nope"]}');
  files.set('cards/README.txt', 'hi');
  const res = modelFromFiles(files);
  assert.equal(res.model, null, 'all or nothing, like every other file');
  assert.deepEqual(res.errors, [{ file: 'cards/broken.json', path: '/fields/0', message: "isn't a field of projects" }]);
  assert.ok(res.warnings.some((w) => /README\.txt/.test(w)));
  const none = filesFromModel({ ...base(), cards: {} });
  assert.equal(modelFromFiles(none).model.cards, null);
});

test('governance: content needs a pull request by default, a switch is an everyday edit', () => {
  assert.ok(DEFAULT_PR_REQUIRED_FOR.includes('cards-content') && !DEFAULT_PR_REQUIRED_FOR.includes('cards-toggle'));
  assert.ok(EVERYDAY_CATEGORIES.includes('cards-toggle') && !EVERYDAY_CATEGORIES.includes('cards-content'));
  const change = (fn) => { const next = base(); fn(next); return changedCategories(base(), next); };
  assert.deepEqual(change((m) => { m.cards.mine.enabled = false; }), ['cards-toggle']);
  assert.deepEqual(change((m) => { m.cards.mine.card = { ...list, limit: 9 }; }), ['cards-content']);
  assert.deepEqual(change((m) => { m.cards.other = { card: micro, enabled: true }; }), ['cards-content']);
  assert.deepEqual(change((m) => { delete m.cards.mine; }), ['cards-content']);
  assert.deepEqual(change((m) => { m.console.cards = { teamPins: [{ card: 'mine' }] }; }), ['cards-toggle']);
});

test('store: starters follow the code until a team file replaces one; delete goes back; a repo import replaces team cards', async () => {
  const store = createStore(loadConfig({ STORAGE_MODE: 'local', DATA_DIR: await makeTempDir('tc-cards-'), DEMO_MODE: 'true' }));
  assert.deepEqual(Object.keys(await store.getAllCards()), Object.keys(STARTER_CARDS));
  await store.setCardEnabled('failed-deploys', false);
  assert.deepEqual((await store.getAllCards())['failed-deploys'], { card: micro, enabled: false, starter: true });
  await assert.rejects(store.setCardEnabled('nope', true), (e) => e.statusCode === 404);
  await store.putCard('failed-deploys', { ...micro, title: 'Broken' });
  assert.deepEqual([(await store.getAllCards())['failed-deploys'].card.title, (await store.getAllCards())['failed-deploys'].enabled, (await store.getAllCards())['failed-deploys'].starter], ['Broken', false, false]);
  await store.deleteCard('failed-deploys');
  assert.equal((await store.getAllCards())['failed-deploys'].card.title, 'Failed deploys');
  await store.putCard('mine', list);
  await store.replaceCards({ theirs: { card: list, enabled: true }, 'needs-attention': { card: JSON.parse(JSON.stringify(list)), enabled: false } });
  const after = await store.getAllCards();
  assert.equal(after.mine, undefined);
  assert.ok(after.theirs && after['needs-attention'].starter && !after['needs-attention'].enabled);
  assert.deepEqual((await store.updateUserPrefs('a@corp.example', { cardPins: [{ card: 'mine' }] })).cardPins, [{ card: 'mine' }]);
  assert.deepEqual((await store.updateUserPrefs('a@corp.example', { appOrder: ['x'] })).cardPins, [{ card: 'mine' }], 'another preference leaves pins alone');
});
