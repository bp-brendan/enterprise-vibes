import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { installDom } from './dom-shim.js';

const doc = installDom();
const icons = await import('../public/icons.js');
const { PICKER_ICONS } = await import('../public/pickerIcons.js');
const { createIconPicker, filterPickerIcons } = await import('../public/iconPicker.js');
const tick = () => new Promise((r) => setTimeout(r, 10));

test('picker set: 80-120 generic Carbon icons, valid keys, categories, labels', () => {
  assert.ok(PICKER_ICONS.length >= 80 && PICKER_ICONS.length <= 120, `got ${PICKER_ICONS.length}`);
  const keys = new Set();
  for (const i of PICKER_ICONS) {
    assert.match(i.key, /^c-[A-Za-z0-9-]{1,30}$/);
    assert.ok(!keys.has(i.key), `duplicate ${i.key}`); keys.add(i.key);
    assert.ok(i.label && i.category && i.body.startsWith('<'));
    assert.doesNotMatch(i.body, /<script|<style|on\w+=/i);
  }
  assert.ok(new Set(PICKER_ICONS.map((i) => i.category)).size >= 8);
  assert.ok(keys.has(icons.DEFAULT_CUSTOM_ICON));
});

test('product icons are excluded from the custom set', () => {
  const offered = PICKER_ICONS.map((i) => `${i.key} ${i.label} ${i.keywords}`.toLowerCase()).join(' ');
  for (const k of icons.PRODUCT_ICON_KEYS) assert.ok(!PICKER_ICONS.some((i) => i.key === k), k);
  assert.doesNotMatch(offered, /watsonx|orchestrate|code engine|cloudability|paver|openshift|ibm/);
});

test('search matches name and keywords; all words must match', () => {
  assert.ok(filterPickerIcons(PICKER_ICONS, 'git').some((i) => i.key === 'c-branch'));
  assert.ok(filterPickerIcons(PICKER_ICONS, 'billing').some((i) => i.key === 'c-currency'));
  assert.ok(filterPickerIcons(PICKER_ICONS, 'DATABASE').some((i) => i.key === 'c-data--base'));
  assert.equal(filterPickerIcons(PICKER_ICONS, 'zzqx').length, 0);
  assert.equal(filterPickerIcons(PICKER_ICONS, '').length, PICKER_ICONS.length);
});

test('picker: listbox with named options, search filters, keyboard selects', async () => {
  const p = createIconPicker({ label: 'Icon' });
  doc.body.appendChild(p);
  await p.open(true);
  const grid = p.querySelector('[role="listbox"]');
  assert.ok(grid.getAttribute('aria-label'));
  const opts = grid.querySelectorAll('[role="option"]');
  assert.equal(opts.length, PICKER_ICONS.length);
  for (const o of opts) assert.ok(o.getAttribute('aria-label'));
  const search = p.querySelector('input[type="search"]');
  search.value = 'terminal';
  search.dispatchEvent(new Event('input'));
  const hit = grid.querySelector('[data-key="c-terminal"]');
  assert.ok(hit);
  hit.focus();
  hit.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  assert.equal(p.value, 'c-terminal');
  assert.equal(hit.getAttribute('aria-selected'), 'true');
});

test('legacy product icon on a custom app still renders; picker icons render lazily', async () => {
  const legacy = icons.createAppIconElement({ id: 'custom-1', icon: 'watsonx' });
  assert.match(legacy.innerHTML, /<svg/);
  const p = createIconPicker({ value: 'codeengine' });
  assert.equal(p.value, 'codeengine');
  const generic = icons.createAppIconElement({ id: 'custom-2', icon: 'c-rocket' });
  await tick();
  assert.match(generic.innerHTML, /viewBox="0 0 32 32"/);
});

test('NOTICE names the picker set', async () => {
  const notice = await fs.readFile(new URL('../public/icons/NOTICE.md', import.meta.url), 'utf8');
  assert.match(notice, /pickerIcons\.js/);
});
