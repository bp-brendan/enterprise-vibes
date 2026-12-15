import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installDom } from './dom-shim.js';
import { ICON_PACK_MAP, MAP_PACKS } from '../scripts/iconPackMap.js';
import { DEFAULT_ICON_PACK, ICON_PACK_IDS, ICON_PACKS, normalizeIconPack, UI_NEUTRAL } from '../public/iconPacks.js';
import { PICKER_ICONS } from '../public/pickerIcons.js';
import { CONSOLE_SCHEMA, ADMIN_SETTINGS, validate } from '../src/repo/schemas.js';
import { configPatchFromConsoleJson, consoleJsonFromConfig } from '../src/repo/export.js';
import { createStore } from '../src/store.js';
import { loadConfig } from '../src/config.js';
import { makeTempDir } from './helpers.js';

const doc = installDom();
const icons = await import('../public/icons.js');
const { createIconPicker } = await import('../public/iconPicker.js');
const { createIconPackPicker } = await import('../public/iconPackPicker.js');
const packs = Object.fromEntries(await Promise.all(MAP_PACKS.map(async (id) => [id, await import(`../public/iconPacks/${id}.js`)])));
const tick = () => new Promise((r) => setTimeout(r, 10));
const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

const NEUTRAL = [...PICKER_ICONS.map((i) => i.key.slice(2)), ...Object.values(UI_NEUTRAL)];

test('packs: Carbon default plus Lucide (ISC), Phosphor (MIT), Tabler (MIT); unknown ids fall back to Carbon', () => {
  assert.deepEqual(ICON_PACK_IDS, ['carbon', 'lucide', 'phosphor', 'tabler']);
  assert.equal(DEFAULT_ICON_PACK, 'carbon');
  assert.deepEqual(ICON_PACK_IDS.map((id) => ICON_PACKS[id].licence), ['Apache-2.0', 'ISC', 'MIT', 'MIT']);
  assert.equal(normalizeIconPack('nope'), 'carbon');
  assert.equal(normalizeIconPack('__proto__'), 'carbon');
  assert.deepEqual(MAP_PACKS, ICON_PACK_IDS.filter((id) => id !== 'carbon'));
});

test('every neutral icon name maps in each pack or falls back to Carbon', async () => {
  for (const name of NEUTRAL) {
    assert.ok(name in ICON_PACK_MAP, `${name} is in scripts/iconPackMap.js`);
    for (const [i, pack] of MAP_PACKS.entries()) {
      const mapped = ICON_PACK_MAP[name][i];
      assert.equal(Boolean(packs[pack].ICONS[name]), Boolean(mapped), `${pack}/${name}: generated subset matches the table`);
    }
  }
  // Only what is used is shipped: no pack icon without a neutral name.
  for (const pack of MAP_PACKS) for (const k of Object.keys(packs[pack].ICONS)) assert.ok(NEUTRAL.includes(k), `${pack} ships unused ${k}`);
  // A gap draws in Carbon: Phosphor has no router.
  await icons.setIconPack('phosphor', null);
  const router = PICKER_ICONS.find((i) => i.key === 'c-router');
  assert.match(icons.pickerIconSvg(router), /viewBox="0 0 32 32"/);
  assert.match(icons.pickerIconSvg(PICKER_ICONS[0]), /data-icon-pack="phosphor"/);
  await icons.setIconPack('carbon', null);
});

test('pack SVGs: safe, currentColor only, one 24 px grid and one stroke width', () => {
  for (const pack of MAP_PACKS) {
    const { PACK, ICONS } = packs[pack];
    assert.equal(PACK.id, pack);
    assert.match(PACK.attrs, pack === 'phosphor' ? /viewBox="0 0 256 256" fill="currentColor"/ : /viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1\.75"/);
    for (const [k, body] of Object.entries(ICONS)) {
      assert.doesNotMatch(body, /<script|<style|\son\w+=|href=|<svg/i, `${pack}/${k}`);
      assert.doesNotMatch(body, /(fill|stroke)="(?!none|currentColor)[^"]*"/, `${pack}/${k} uses currentColor`);
    }
  }
});

test('licence files and NOTICE entries for every pack', () => {
  const notice = read('../public/icons/NOTICE.md');
  assert.match(read('../public/icons/licenses/lucide.txt'), /^ISC License/);
  assert.match(read('../public/icons/licenses/phosphor.txt'), /MIT License[\s\S]*Phosphor Icons/);
  assert.match(read('../public/icons/licenses/tabler.txt'), /MIT License[\s\S]*Paweł Kuna/);
  for (const name of ['Lucide', 'Phosphor', 'Tabler', 'licenses/lucide.txt', 'licenses/phosphor.txt', 'licenses/tabler.txt', 'iconPackMap.js']) assert.ok(notice.includes(name), name);
});

test('switching packs re-skins UI icons and custom app icons in place, and back to Carbon', async () => {
  assert.match(icons.UI_ICONS.settings, /data-ui-icon="settings"[^>]*viewBox="0 0 32 32"|viewBox="0 0 32 32"[\s\S]*data-ui-icon/);
  const app = icons.createAppIconElement({ id: 'custom-1', icon: 'c-rocket' });
  doc.body.appendChild(app);
  await tick();
  assert.equal(app.getAttribute('data-app-icon'), 'rocket');
  assert.match(app.innerHTML, /viewBox="0 0 32 32"/);

  await icons.setIconPack('lucide');
  assert.equal(icons.activeIconPack(), 'lucide');
  assert.equal(doc.documentElement.dataset.iconPack, 'lucide');
  assert.match(icons.UI_ICONS.settings, /width="18" height="18"[^>]*data-ui-icon="settings"[^>]*data-icon-pack="lucide"[^>]*viewBox="0 0 24 24"/);
  assert.match(icons.UI_ICONS.check, /data-icon="checkmark"/);
  assert.match(app.innerHTML, /data-icon-pack="lucide"/, 'custom app re-skinned without re-picking');
  // Product tiles, the AI label and brand marks stay Carbon.
  assert.doesNotMatch(icons.UI_ICONS.spark, /data-icon-pack/);
  assert.equal(icons.CARBON_UI_ICONS.settings.includes('data-icon-pack'), false);

  await icons.setIconPack('carbon');
  assert.match(app.innerHTML, /viewBox="0 0 32 32"/);
  assert.doesNotMatch(icons.UI_ICONS.settings, /data-icon-pack/);
});

test('picker: shows the active pack; picking applies, closes, returns focus and announces; Escape keeps the icon', async () => {
  await icons.setIconPack('tabler');
  const p = createIconPicker({ label: 'Icon', value: 'c-application' });
  doc.body.appendChild(p);
  await p.open(true);
  assert.match(p.querySelector('.tc-icon-picker-pack').textContent, /Tabler \(MIT\), Carbon where it has no match/);
  const toggle = p.querySelector('.tc-icon-picker-toggle');
  const panel = p.querySelector('.tc-icon-picker-panel');
  const status = p.querySelector('[role="status"]');
  assert.ok(!panel.contains?.(status) && status.parentNode === p, 'live region stays outside the closing panel');
  const opt = p.querySelector('[data-key="c-rocket"]');
  assert.match(opt.innerHTML, /data-icon-pack="tabler"/);
  opt.focus();
  opt.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  assert.equal(p.value, 'c-rocket');
  assert.equal(panel.hidden, true);
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(doc.activeElement, toggle);
  assert.equal(status.textContent, 'Icon set to Rocket');

  await p.open(true);
  p.querySelector('[data-key="c-cloud"]').click();
  assert.equal(p.value, 'c-cloud');
  assert.equal(panel.hidden, true);
  assert.equal(status.textContent, 'Icon set to Cloud');

  await p.open(true);
  const other = p.querySelector('[data-key="c-chat"]');
  other.focus();
  other.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(p.value, 'c-cloud', 'Escape changes nothing');
  assert.equal(panel.hidden, true);
  assert.equal(doc.activeElement, toggle);
  await icons.setIconPack('carbon');
});

test('Customize pack picker: a radio group; choosing calls onChange; locked disables it', () => {
  const seen = [];
  const picker = createIconPackPicker({ value: 'carbon', onChange: (id) => seen.push(id) });
  assert.equal(picker.tagName, 'FIELDSET');
  const radios = picker.querySelectorAll('input[type="radio"]');
  assert.equal(radios.length, 4);
  radios[2].checked = true;
  radios[2].dispatchEvent(new Event('change'));
  assert.deepEqual(seen, ['phosphor']);
  assert.equal(picker.value, 'phosphor');
  const locked = createIconPackPicker({ value: 'tabler', locked: true });
  assert.ok(locked.querySelectorAll('input[type="radio"]').every((r) => r.disabled));
});

test('iconPack: console.json schema, fleet key, repo round-trip and store validation', async () => {
  assert.deepEqual(CONSOLE_SCHEMA.properties.brand.properties.iconPack.enum, ICON_PACK_IDS);
  assert.equal(ADMIN_SETTINGS['brand.iconPack'].field, 'iconPack');
  assert.deepEqual(validate(CONSOLE_SCHEMA, { version: 1, title: 'T', brand: { iconPack: 'lucide' } }), []);
  assert.ok(validate(CONSOLE_SCHEMA, { version: 1, title: 'T', brand: { iconPack: 'fontawesome' } }).length);
  assert.equal(consoleJsonFromConfig({ title: 'T', iconPack: 'carbon', apps: [], shortcuts: [] }).brand.iconPack, undefined, 'default not written');
  assert.equal(consoleJsonFromConfig({ title: 'T', iconPack: 'tabler', apps: [], shortcuts: [] }).brand.iconPack, 'tabler');
  assert.equal(configPatchFromConsoleJson({ version: 1, title: 'T', brand: { iconPack: 'phosphor' } }).iconPack, 'phosphor');
  assert.equal(configPatchFromConsoleJson({ version: 1, title: 'T', brand: {} }).iconPack, 'carbon');

  const dir = await makeTempDir();
  const store = createStore(loadConfig({ DATA_DIR: dir, DEMO_MODE: 'true', FLEET_POLICY: JSON.stringify({ defaults: { 'brand.iconPack': 'lucide' }, locked: ['brand.iconPack'] }) }));
  await store.init?.();
  const cfg = await store.getConfig();
  assert.equal(cfg.iconPack, 'lucide', 'fleet default applies');
  await assert.rejects(store.updateConfig({ iconPack: 'tabler' }), (err) => err.statusCode === 403);
  const open = createStore(loadConfig({ DATA_DIR: await makeTempDir(), DEMO_MODE: 'true' }));
  await open.init?.();
  assert.equal((await open.getConfig()).iconPack, 'carbon');
  assert.equal((await open.updateConfig({ iconPack: 'phosphor' })).iconPack, 'phosphor');
  await assert.rejects(open.updateConfig({ iconPack: 'emoji' }), (err) => err.statusCode === 400);
});
