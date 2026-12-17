// Headless browser smoke test for Workplane (DEMO_MODE) and the Enterprise Vibes Clubhouse studio (local storage,
// mock watsonx.ai, one-time launch link). CI only: Playwright and axe-core are dev dependencies of ci/e2e, never of
// the apps. For each app and viewport (360, 768, 1440): load Home, open every drawer and its tabs, fail on console
// errors, uncaught page errors or serious/critical axe-core violations (WCAG 2.2 AA), controls under 44×44 px
// (2.5.5) and missing or covered focus rings (2.4.11/2.4.13), and save screenshots. Workplane runs in light, dark and
// the High contrast theme, where axe's enhanced contrast rule (7:1, 1.4.6) also fails the run; the Clubhouse studio in
// light and dark. Keyboard flows, forced colors, reflow and text spacing are in keyboard.mjs.
//
//   node smoke.mjs [workplane|clubhouse ...]     (default: both)
//   SCREENSHOT_DIR=shots  AXE_ALLOW=rule-id,rule-id (temporarily downgrade named axe rules to warnings)
//   ONLY=start-form or agent-settings (just those checks)  THEMES=light,dark,high-contrast  VIEWPORTS=360,768,1440 (subsets for local runs)
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { AxeBuilder } from '@axe-core/playwright';
import { fivePages } from './five-pages.mjs';
import { focusProblems, newPage as openPage, setWorkplaneTheme, smallTargets, startServer } from './lib.mjs';
import { passkeyJourney } from './passkeys.mjs';
import { passkeyJourney as workplanePasskeyJourney } from './workplane-passkeys.mjs';

const SHOTS = path.resolve(process.env.SCREENSHOT_DIR || 'screenshots');
const VP_ONLY = (process.env.VIEWPORTS || '').split(',').filter(Boolean);
const VIEWPORTS = [
  { name: '360', width: 360, height: 780 },
  { name: '768', width: 768, height: 1024 },
  { name: '1440', width: 1440, height: 900 }
].filter((v) => !VP_ONLY.length || VP_ONLY.includes(v.name));
const THEME_ONLY = (process.env.THEMES || '').split(',').filter(Boolean);
// Workplane: the default theme in light and dark, and High contrast (held to 7:1 text contrast, WCAG 1.4.6).
const TS_THEMES = [
  { name: 'light', theme: 'carbon-white', colorScheme: 'light' },
  { name: 'dark', theme: 'carbon-white', colorScheme: 'dark' },
  { name: 'high-contrast', theme: 'high-contrast', colorScheme: 'light', enhanced: true }
].filter((t) => !THEME_ONLY.length || THEME_ONLY.includes(t.name));
const CH_THEMES = TS_THEMES.filter((t) => !t.enhanced);
let enhancedNotes = 0;
const AXE_ALLOW = new Set((process.env.AXE_ALLOW || '').split(',').map((s) => s.trim()).filter(Boolean));
const BASELINE = JSON.parse(await fs.readFile(new URL('./axe-baseline.json', import.meta.url), 'utf8')).known;
const baselineUsed = new Set();
const failures = [];
const warnings = [];
const summary = [];

function fail(msg) { failures.push(msg); console.log(`FAIL ${msg}`); }

async function axe(page, label, include, { enhanced = false } = {}) {
  // preload: false stops axe fetching cross-origin stylesheets itself, which the apps' CSP (connect-src 'self') blocks.
  let builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).options({ preload: false });
  // Enhanced contrast (7:1) is a hard rule in High contrast; elsewhere it is counted in the summary only.
  builder = builder.options({ preload: false, rules: { 'color-contrast-enhanced': { enabled: true } } });
  if (include) builder = builder.include(include);
  const { violations } = await builder.analyze();
  for (const v of violations) {
    if (v.id === 'color-contrast-enhanced' && !enhanced) { enhancedNotes += v.nodes.length; continue; }
    if (v.impact !== 'serious' && v.impact !== 'critical' && v.id !== 'color-contrast-enhanced') continue;
    const nodes = v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ');
    const msg = `${label}: axe ${v.impact} ${v.id} (${v.nodes.length}x) ${nodes}`;
    const where = label.split(' ').filter((_, i) => i !== 1 && i !== 2).join(' '); // drop the viewport and theme
    // An entry matches its step exactly, or every tab of a drawer when it ends in " ›".
    const known = BASELINE.findIndex((b) => b.rule === v.id && (b.where === where || (b.where.endsWith(' ›') && where.startsWith(b.where))));
    if (known >= 0) baselineUsed.add(known);
    if (AXE_ALLOW.has(v.id) || known >= 0) { warnings.push(msg); console.log(`WARN ${msg}`); } else fail(msg);
  }
  for (const t of await smallTargets(page, include || 'body')) fail(`${label}: target under 44×44 px: ${t}`);
}

async function shot(page, app, vp, step) {
  const file = path.join(SHOTS, app, `${vp.name}-${step}.png`);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await page.screenshot({ path: file, fullPage: step === 'home' });
}

function checkErrors(errors, label) {
  for (const e of errors.splice(0)) fail(`${label}: ${e}`);
}

/** Open a drawer, check it, click through its tabs, close it. */
async function drawer(page, { app, vp, theme, errors, name, open, root, close, reveal, check }) {
  const label = `${app} ${vp.name} ${theme.name} ${name}`;
  const step = `${theme.name}-${name}`;
  let btn = page.locator(open).first();
  if (!(await btn.isVisible().catch(() => false)) && reveal) btn = await reveal();
  if (!(await btn.isVisible().catch(() => false))) { fail(`${label}: opener ${open} not visible`); return; }
  await btn.click();
  const panel = page.locator(root).first();
  try { await panel.waitFor({ state: 'visible', timeout: 5000 }); } catch { fail(`${label}: ${root} did not open`); return; }
  await page.waitForTimeout(300);
  await shot(page, app, vp, step);
  await axe(page, label, root, theme);
  if (check) await check(label).catch((e) => fail(`${label}: ${e.message.split('\n')[0]}`));
  // Focus rings: visible and never covered (sticky header, drawer head), checked once per drawer.
  if (vp.name === '1440' && theme.name === 'light') for (const p of await focusProblems(page, root)) fail(`${label}: ${p}`);
  // The drawer's own (first) tab row; a tab may hold a second row of its own (Skills: Team | Starter).
  const tabs = panel.locator('[role="tablist"]:visible').first().locator('[role="tab"]');
  const count = await tabs.count();
  for (let i = 0; i < count; i += 1) {
    const tab = tabs.nth(i);
    // Counts in tab labels ("Team Catalog (8)") change with data, so they are left out of names.
    const tabName = ((await tab.textContent()) || `tab${i}`).replace(/\(\d+\)|\d+/g, '').trim().replace(/\W+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 24);
    await tab.click({ timeout: 5000 }).catch(() => fail(`${label}: tab ${i} not clickable`));
    await page.waitForTimeout(200);
    await shot(page, app, vp, `${step}-${tabName}`);
    await axe(page, `${label} › ${tabName}`, root, theme);
  }
  checkErrors(errors, label);
  await close();
  await page.waitForTimeout(150);
  summary.push(`${label}: ${count} tab(s)`);
}

/**
 * Project tiles in the same row line up: their heads, each pinned-output slot, the Details actions row and the
 * outputs area share tops and bottoms within 1px (getBoundingClientRect), and no tile has an overflow (⋯) menu.
 */
async function tileAlignment(page) {
  return page.evaluate(() => {
    const out = [];
    const cards = [...document.querySelectorAll('#tc-projects-grid .tc-project-card:not(.is-pending)')];
    if (cards.some((c) => c.querySelector('.tc-overflow-menu, .tc-project-more'))) out.push('a tile still has an overflow menu');
    const rows = new Map();
    for (const c of cards) {
      const top = Math.round(c.getBoundingClientRect().top);
      if (!rows.has(top)) rows.set(top, []);
      rows.get(top).push(c);
    }
    const parts = { head: '.tc-project-head', outputs: '.tc-outputs-preview', slot1: '.tc-output-preview-row:nth-child(1)', slot2: '.tc-output-preview-row:nth-child(2)', actions: '.tc-project-actions' };
    for (const row of rows.values()) {
      if (row.length < 2) continue;
      for (const [name, sel] of Object.entries(parts)) {
        const rects = row.map((c) => c.querySelector(sel)?.getBoundingClientRect()).filter(Boolean);
        if (rects.length < 2) continue;
        for (const edge of ['top', 'bottom']) {
          const vals = rects.map((r) => r[edge]);
          if (Math.max(...vals) - Math.min(...vals) > 1) out.push(`${name} ${edge}s differ across a row (${vals.map((v) => Math.round(v)).join(', ')})`);
        }
      }
      const heights = row.map((c) => c.getBoundingClientRect().height);
      if (Math.max(...heights) - Math.min(...heights) > 1) out.push(`tile heights differ across a row (${heights.map(Math.round).join(', ')})`);
    }
    return out;
  });
}

/**
 * Panels don't jump and the page doesn't scroll behind them: toggling an app mid-list in Manage apps keeps that row's
 * top within 2px and the panel's scrollTop unchanged; wheeling past the end of the drawer, or over the backdrop,
 * never moves the page, and closing puts the page back exactly where it was.
 */
async function panelStability(page, vp, close) {
  const label = `workplane ${vp.name} manage-apps stability`;
  // The page is scrolled (the opener in view) before the drawer opens; closing must put it back exactly there.
  await page.evaluate(() => window.scrollTo(0, 240));
  await page.locator('#tc-btn-apps-picker').scrollIntoViewIfNeeded();
  const y0 = await page.evaluate(() => window.scrollY);
  await page.locator('#tc-btn-apps-picker').click();
  await page.locator('#tc-drawer').waitFor({ state: 'visible' });
  await page.waitForTimeout(400);
  const body = page.locator('#tc-drawer-body');
  await body.evaluate((n) => { n.scrollTop = Math.floor((n.scrollHeight - n.clientHeight) / 2); });
  await page.waitForTimeout(150);
  const before = await body.evaluate((n) => {
    const r = n.getBoundingClientRect();
    const sw = [...n.querySelectorAll('.tc-app-picker-card input[role="switch"]')].find((i) => {
      const b = i.closest('.tc-app-picker-card').getBoundingClientRect();
      return !i.disabled && b.top > r.top + 40 && b.bottom < r.bottom - 40;
    });
    if (!sw) return null;
    const card = sw.closest('.tc-app-picker-card');
    return { id: card.getAttribute('data-app-id'), top: card.getBoundingClientRect().top, scrollTop: n.scrollTop };
  });
  if (!before) fail(`${label}: no app switch in view mid-list`);
  else {
    const toggle = page.locator(`#tc-drawer-body [data-app-id="${before.id}"] input[role="switch"]`);
    for (const pass of ['on/off', 'back']) {
      await toggle.click();
      await page.waitForTimeout(500);
      const after = await body.evaluate((n, id) => ({ top: n.querySelector(`[data-app-id="${id}"]`)?.getBoundingClientRect().top ?? NaN, scrollTop: n.scrollTop }), before.id);
      if (!(Math.abs(after.top - before.top) <= 2)) fail(`${label}: toggling ${before.id} (${pass}) moved its row ${before.top} → ${after.top}`);
      if (after.scrollTop !== before.scrollTop) fail(`${label}: toggling ${before.id} (${pass}) changed scrollTop ${before.scrollTop} → ${after.scrollTop}`);
    }
  }
  const pageY = () => page.evaluate(() => ({ y: window.scrollY, top: document.body.style.top }));
  const locked = await pageY();
  await body.evaluate((n) => { n.scrollTop = n.scrollHeight; });
  const box = await body.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 5; i += 1) { await page.mouse.wheel(0, 800); await page.waitForTimeout(40); }
  const drawerBox = await page.locator('#tc-drawer').boundingBox();
  if (drawerBox && drawerBox.x > 20) {
    await page.mouse.move(8, drawerBox.y + 80);
    for (let i = 0; i < 3; i += 1) { await page.mouse.wheel(0, 800); await page.waitForTimeout(40); }
  }
  const after = await pageY();
  if (after.y !== locked.y || after.top !== locked.top) fail(`${label}: the page scrolled behind the drawer (${JSON.stringify(locked)} → ${JSON.stringify(after)})`);
  await close();
  await page.waitForTimeout(300);
  const yEnd = await page.evaluate(() => window.scrollY);
  // The click may scroll the opener clear of the sticky header first; the lock keeps the page where it was at open.
  const atOpen = locked.top ? Math.abs(parseFloat(locked.top)) : y0;
  if (Math.abs(yEnd - atOpen) > 1) fail(`${label}: closing the drawer didn't restore the page scroll (${atOpen} → ${yEnd})`);
  summary.push(`${label}: checked`);
}

/**
 * Team catalog import (Workplane demo): add an IBM Cloud architecture, see its tile at once as "Adding…", then
 * "Ready ✓" in place (no layout jump of the tile above it); axe on the importing and ready tiles and on the
 * template's Team settings view.
 */
async function catalogImport(page, { app, vp, theme, errors, close }) {
  const label = `${app} ${vp.name} ${theme.name} catalog-import`;
  await page.locator('#tc-btn-new-project').first().click();
  const root = page.locator('#tc-drawer');
  await root.waitFor({ state: 'visible' });
  const ibmTab = root.locator('[role="tab"]:has-text("IBM Cloud")').first();
  try { await ibmTab.waitFor({ state: 'visible', timeout: 5000 }); } catch { fail(`${label}: IBM Cloud catalog tab not visible`); await close(); return; }
  await ibmTab.click();
  const add = root.locator('button:has-text("Add to team catalog"):visible').first();
  try { await add.waitFor({ state: 'visible', timeout: 8000 }); } catch { fail(`${label}: no "Add to team catalog" button`); await close(); return; }
  const card = add.locator('xpath=ancestor::div[contains(@class,"tc-da-card")]');
  const title = ((await card.locator('.tc-da-title').textContent()) || '').trim();
  await add.click();
  // Several variations: a single-choice picker (axe it), then add the preselected one; the tile is "<Template> — <Variation>".
  const picker = card.locator('.tc-var-picker');
  let tileTitle = title;
  if (await picker.isVisible().catch(() => false)) {
    await axe(page, `${label} › variation picker`, '#tc-drawer', theme);
    await shot(page, app, vp, `${theme.name}-catalog-variation-picker`);
    // Each option is one row: the radio sits on the first line, level with the variation's name.
    const rows = await picker.locator('label.tc-var-option').evaluateAll((labels) => labels.map((l) => {
      const r = l.querySelector('input[type="radio"]').getBoundingClientRect();
      const n = l.querySelector('.tc-var-name').getBoundingClientRect();
      return Math.abs((r.top + r.bottom) / 2 - (n.top + n.bottom) / 2);
    }));
    if (rows.some((d) => d > 4)) fail(`${label}: a variation's radio isn't level with its name (${rows.map((d) => Math.round(d)).join(', ')}px off)`);
    const chosen = picker.locator('input[type="radio"]:checked');
    const chosenLabel = ((await chosen.locator('xpath=ancestor::label').locator('.tc-var-name').textContent()) || '').trim();
    await picker.locator('button:has-text("Add variation")').click();
    tileTitle = `${title} — ${chosenLabel}`;
  }
  await root.locator('[role="tab"]').first().click();
  const tile = root.locator('.tc-da-card', { has: page.locator(`.tc-da-title:text-is(${JSON.stringify(tileTitle)})`) }).first();
  try { await tile.locator('text=Adding…').first().waitFor({ state: 'visible', timeout: 3000 }); } catch { fail(`${label}: the new tile didn't show "Adding…" at once`); }
  const top = await root.locator('.tc-da-card').first().boundingBox();
  await axe(page, `${label} › importing`, '#tc-drawer', theme);
  try { await tile.locator('text=Ready ✓').waitFor({ state: 'visible', timeout: 12000 }); } catch { fail(`${label}: the tile never became "Ready ✓"`); }
  const after = await root.locator('.tc-da-card').first().boundingBox();
  if (top && after && Math.abs(top.y - after.y) > 2) fail(`${label}: the first tile jumped ${Math.round(after.y - top.y)}px when the import finished`);
  await shot(page, app, vp, `${theme.name}-catalog-import-ready`);
  await axe(page, `${label} › ready`, '#tc-drawer', theme);
  await tile.locator('.tc-overflow-btn').click();
  const settings = root.locator('[role="menuitem"]:has-text("Team settings")').first();
  try {
    await settings.waitFor({ state: 'visible', timeout: 3000 });
    await settings.click();
    await root.locator('.tc-team-settings').waitFor({ state: 'visible', timeout: 3000 });
    await shot(page, app, vp, `${theme.name}-catalog-team-settings`);
    await axe(page, `${label} › team settings`, '#tc-drawer', theme);
    await root.locator('.tc-team-settings button:has-text("Save team settings")').click();
    await root.locator('.tc-sync-status:has-text("Synced")').waitFor({ state: 'visible', timeout: 8000 }).catch(() => fail(`${label}: no "Synced" indicator after saving team settings`));
  } catch { fail(`${label}: Team settings view didn't open`); }
  checkErrors(errors, label);
  await close();
  summary.push(`${label}: importing → ready, team settings`);
}

/**
 * Deploy progress (Workplane demo plays the stages in seconds): the confirm's facts, the steps in its place after
 * Deploy, the same deploy on Home (tile and Status pulse) and at the top of the panel after a reload, then one that
 * finishes and one that fails. Nothing overflows, and the marks stay still with reduced motion (this run's setting).
 */
async function deployProgress(page, { app, vp, theme, errors, close, base }) {
  const label = `${app} ${vp.name} ${theme.name} deploy-progress`;
  const before = await (await fetch(`${base}/api/config`)).json();
  const saved = before.teamCatalogDAs || before.config?.teamCatalogDAs || [];
  const put = (list) => fetch(`${base}/api/config`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ teamCatalogDAs: list }) });
  const template = (id) => ({ id, name: id, label: `Template ${id}`, flavor: 'Quickstart', importState: 'ready', variables: [{ key: 'prefix', default: 'dev' }, { key: 'resource_group_name', default: '' }], team: { oneClick: true } });
  const suffix = `${vp.name}-${theme.name}`;
  const ids = [`good-${suffix}`, `fail-${suffix}`];
  await put([...saved, ...ids.map(template)]);
  const root = page.locator('#tc-drawer');
  const open = async () => {
    await page.locator('#tc-btn-new-project').first().click();
    await root.locator(`[data-da-id="${ids[0]}"]`).waitFor({ state: 'visible', timeout: 8000 });
  };
  await page.reload();
  await page.locator('.tc-project-card').first().waitFor();
  await open();
  // The second create takes a while to answer, so the project list refreshes (every 2 seconds in the demo) in between.
  let creates = 0;
  await page.route('**/api/projects', async (route) => {
    if (route.request().method() === 'POST' && (creates += 1) === 2) await new Promise((r) => setTimeout(r, 5000));
    await route.continue();
  });
  for (const id of ids) {
    const card = root.locator(`[data-da-id="${id}"]`);
    await card.locator('.tc-da-actions button:has-text("Deploy")').click();
    if (!/Validated by the publisher[\s\S]*About 6 min/.test(await card.locator('.tc-deploy-facts').innerText())) fail(`${label}: the confirm doesn't say whether the version was validated and how long it takes`);
    await card.locator('.tc-deploy-confirm button:text-is("Deploy")').click();
    await card.locator('.tc-deploy-steps').waitFor({ state: 'visible', timeout: 5000 });
    if (await card.locator('.tc-deploy-confirm').count()) fail(`${label}: the confirm is still there after Deploy`);
  }
  const second = root.locator(`[data-da-id="${ids[1]}"] .tc-deploy-progress`);
  await page.waitForTimeout(3500);
  if (!/Creating the project/.test(await second.innerText().catch(() => ''))) fail(`${label}: a refresh dropped the project still being created`);
  if (!/2 things in progress/.test(await page.locator('#tc-pulse-work').innerText())) fail(`${label}: Status pulse lost one of two overlapping deploys`);
  await second.locator('text=/Validating/').first().waitFor({ state: 'visible', timeout: 8000 }).catch(() => fail(`${label}: the second deploy's progress never came back`));
  await page.unroute('**/api/projects');
  await axe(page, `${label} › running`, '#tc-drawer', theme);
  await shot(page, app, vp, `${theme.name}-deploy-running`);
  // Someone reloads (or another person looks) mid-deploy.
  await page.reload();
  await page.locator('.tc-state-pill.is-working').first().waitFor({ state: 'visible', timeout: 8000 });
  if (!/in progress/i.test(await page.locator('#tc-pulse-work').innerText())) fail(`${label}: Status pulse has no "In progress" row`);
  if (await page.evaluate(() => document.getAnimations().some((a) => /tc-work/.test(a.animationName || '')))) fail(`${label}: a work mark moves with reduced motion`);
  await shot(page, app, vp, `${theme.name}-deploy-home`);
  await open();
  const runs = root.locator('.tc-panel-runs');
  await runs.waitFor({ state: 'visible', timeout: 5000 });
  await runs.locator(`text=good-${suffix}-dev is deployed`).waitFor({ state: 'visible', timeout: 40_000 }).catch(() => fail(`${label}: the finished deploy isn't shown`));
  await runs.locator('button:has-text("Deploy again")').waitFor({ state: 'visible', timeout: 20_000 }).catch(() => fail(`${label}: the failed deploy has no Deploy again`));
  await axe(page, `${label} › ended`, '#tc-drawer', theme);
  for (const t of await smallTargets(page, '.tc-panel-runs')) fail(`${label}: target under 44×44 px: ${t}`);
  if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) fail(`${label}: the page overflows sideways`);
  await shot(page, app, vp, `${theme.name}-deploy-ended`);
  // Deploy again: the last failure leaves Status pulse at once, and the run ends by itself.
  const failedItem = page.locator('#tc-status-stack .tc-status-block.tone-red', { hasText: `fail-${suffix}-dev` });
  await failedItem.first().waitFor({ state: 'attached', timeout: 8000 }).catch(() => fail(`${label}: the failure isn't in Status pulse`));
  await runs.locator('button:has-text("Deploy again")').first().click();
  await runs.locator(`text=/fail-${suffix}-dev: Validating/`).waitFor({ state: 'visible', timeout: 5000 }).catch(() => fail(`${label}: Deploy again shows no progress`));
  await page.waitForTimeout(700);
  if (await failedItem.count()) fail(`${label}: Status pulse still shows the last failure beside the new run`);
  await runs.locator('button:has-text("Deploy again")').waitFor({ state: 'visible', timeout: 20_000 }).catch(() => fail(`${label}: the second run never ended`));
  checkErrors(errors, label);
  await close();
  await put(saved);
  await page.reload();
  await page.locator('.tc-project-card').first().waitFor();
  summary.push(`${label}: two at once, reload, deployed, failed, deploy again`);
}

/** The "/" skill type-ahead: rows at full height (no clipped slivers of the description), no list markers. */
async function skillPicker(page, at, vp) {
  await page.locator('#tc-hero-input').click();
  await page.keyboard.type('/');
  const list = page.locator('#tc-hero-form .tc-skill-picker:has([role="listbox"])');
  try { await list.waitFor({ state: 'visible', timeout: 3000 }); } catch { fail(`${at}: skill type-ahead did not open`); return; }
  await shot(page, 'workplane', vp, 'light-skill-picker');
  const problems = await list.evaluate((l) => {
    const out = [];
    for (const o of l.querySelectorAll('[role="option"]')) {
      const d = o.querySelector('.tc-skill-option-desc');
      if (d && d.textContent && d.getBoundingClientRect().height < 10) out.push(`clipped description in ${o.id}`);
      if (getComputedStyle(o).display === 'list-item') out.push(`list marker on ${o.id}`);
    }
    return out;
  });
  for (const p of problems) fail(`${at} skill type-ahead: ${p}`);
  await page.keyboard.press('Escape');
  await page.locator('#tc-hero-input').fill('');
}

/** "@" mentions: grid combobox, row action by keyboard and click, chip insert, chip menu, atomic Backspace, axe. */
async function askMentions(page, at, vp) {
  const input = page.locator('#tc-hero-input');
  await input.click();
  await input.fill('');
  await page.keyboard.type('Check @');
  const grid = page.locator('#tc-hero-form .tc-typeahead [role="grid"]');
  try { await grid.waitFor({ state: 'visible', timeout: 3000 }); } catch { fail(`${at}: "@" type-ahead did not open`); return; }
  const groups = await grid.locator('.tc-typeahead-group-label').allTextContents();
  if (!groups.includes('Projects') || !groups.includes('Outputs')) fail(`${at}: "@" groups missing (${groups.join(', ')})`);
  if (groups.includes('Skills')) fail(`${at}: skills belong to "/", not "@"`);
  if ((await input.getAttribute('aria-haspopup')) !== 'grid') fail(`${at}: combobox should pop up a grid`);
  await shot(page, 'workplane', vp, 'light-ask-mentions');
  await axe(page, `${at} ask mentions`, '.tc-hero-card');
  // Keyboard: Tab to the row's action, Shift+Tab back.
  await page.keyboard.press('Tab');
  const focusedAction = await page.evaluate(() => document.activeElement?.classList.contains('tc-typeahead-action') ? document.activeElement.getAttribute('aria-label') : '');
  if (!focusedAction) fail(`${at}: Tab did not reach the row action`);
  await page.keyboard.press('Shift+Tab');
  if (!(await page.evaluate(() => document.activeElement?.id === 'tc-hero-input'))) fail(`${at}: Shift+Tab did not return to the Ask box`);
  // Enter inserts a mention chip.
  await page.keyboard.press('Enter');
  const chip = page.locator('.tc-hero-card .tc-mention-list .tc-file-chip').first();
  try { await chip.waitFor({ state: 'visible', timeout: 3000 }); } catch { fail(`${at}: Enter did not insert a mention chip`); return; }
  if (!/@\S+ $/.test(await input.inputValue())) fail(`${at}: the question has no @mention token`);
  // The chip opens its menu (action + Remove); Escape closes it.
  await chip.locator('.tc-file-chip-btn').click();
  const menu = page.locator('.tc-hero-card .tc-chip-menu');
  if (!(await menu.isVisible().catch(() => false))) fail(`${at}: chip menu did not open`);
  else {
    await axe(page, `${at} mention chip menu`, '.tc-hero-card');
    await page.keyboard.press('Escape');
    if (await menu.count()) fail(`${at}: Escape did not close the chip menu`);
  }
  // Atomic delete: Backspace after the token (past its space) selects, the next removes it whole.
  await input.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  const left = await input.inputValue();
  if (left.includes('@')) fail(`${at}: mention left partly in the text ("${left}")`);
  if (await page.locator('.tc-hero-card .tc-mention-list .tc-file-chip').count()) fail(`${at}: chip not removed with its text`);
  // Click path: an output row's Copy runs without inserting a mention and confirms next to the Ask box.
  await input.fill('');
  await page.keyboard.type('@');
  const copyBtn = page.locator('#tc-hero-form .tc-typeahead-action', { hasText: 'Copy' }).first();
  if (await copyBtn.count()) {
    await copyBtn.click();
    await page.locator('.tc-hero-card .tc-mention-status').waitFor({ state: 'visible', timeout: 3000 }).catch(() => fail(`${at}: no copy confirmation near the Ask box`));
    if (await page.locator('.tc-hero-card .tc-mention-list .tc-file-chip').count()) fail(`${at}: Copy inserted a mention`);
  } else fail(`${at}: no output rows with Copy`);
  await input.fill('');
}

/** Ask attachments: attach a log (with a secret) to the Home Ask box, check the chip and the masked note, then send. */
async function askAttachments(page, at, vp) {
  const file = page.locator('#tc-hero-form ~ .tc-attach-tray input[type=file]').first();
  if (!(await file.count())) { fail(`${at}: Ask attachment input missing`); return; }
  await file.setInputFiles({ name: 'deploy.log', mimeType: 'text/plain', buffer: Buffer.from('ERROR apply failed\npassword=hunter2hunter2\n') }); // pragma: allowlist secret
  const chip = page.locator('.tc-hero-card .tc-file-chip').first();
  try { await chip.waitFor({ state: 'visible', timeout: 5000 }); } catch { fail(`${at}: attachment chip did not appear`); return; }
  await page.locator('.tc-hero-card .tc-attach-summary:has-text("Masked 1 secret")').waitFor({ timeout: 5000 }).catch(() => fail(`${at}: masked note missing`));
  await shot(page, 'workplane', vp, 'light-ask-attachments');
  await axe(page, `${at} ask attachments`, '.tc-hero-card');
  if (!(await page.locator('.tc-hero-card button[aria-label="Remove deploy.log"]').count())) fail(`${at}: chip has no labelled remove button`);
  await page.locator('#tc-hero-input').fill('Why did this fail?');
  await page.locator('#tc-hero-form .tc-hero-submit').click();
  await page.locator('.tc-chat-attach-note').first().waitFor({ timeout: 8000 }).catch(() => fail(`${at}: chat reply has no attachment note`));
  await shot(page, 'workplane', vp, 'light-ask-attachments-chat');
  await axe(page, `${at} ask attachments chat`, '#tc-drawer');
  await page.locator('#tc-drawer-close').click();
  await page.locator('#tc-drawer').waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
}

/**
 * A template's preview in Start a project (Workplane demo): the publisher's diagram and "What you'll get", each opened
 * in the viewer and closed again. The publisher's site is out of reach in CI, so its files are stood in for here: one
 * SVG that would run a script if it were ever inlined, and one that's missing.
 */
async function templatePreviews(page, { app, vp, theme, errors, close }) {
  const label = `${app} ${vp.name} ${theme.name} template-preview`;
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" width="1600" height="900"><script>window.top.pwned = true</script><rect width="1600" height="900" fill="#fff"/><rect x="80" y="80" width="1440" height="740" fill="#e5f6ff" stroke="#1192e8" onload="window.top.pwned = true"/></svg>';
  await page.route('https://raw.githubusercontent.com/**', (r) => (!r.request().url().endsWith('/deployable-architecture-ocp-cluster.svg') ? r.fulfill({ contentType: 'image/svg+xml', headers: { 'Access-Control-Allow-Origin': '*' }, body: svg }) : r.fulfill({ status: 404, body: 'gone' })));
  const root = page.locator('#tc-drawer');
  const need = async (locator, what) => locator.first().waitFor({ state: 'visible', timeout: 6000 }).then(() => true, () => { fail(`${label}: ${what}`); return false; });
  const check = async (step) => {
    await shot(page, app, vp, `${theme.name}-template-${step}`);
    await axe(page, `${label} › ${step}`, '#tc-drawer', theme);
  };
  await page.locator('#tc-btn-new-project').first().click();
  await root.locator('[role="tab"]:has-text("IBM Cloud")').first().click();
  const card = root.locator('.tc-da-card', { has: page.locator('.tc-da-title:text-is("Red Hat OpenShift Landing Zone")') }).first();
  if (!(await card.isVisible().catch(() => false))) await root.locator('.tc-filter-chip:has-text("All")').first().click().catch(() => {});
  if (!(await need(card, 'the OpenShift template is not listed'))) return close();
  await card.locator('.tc-overflow-btn').click();
  await root.locator('[role="menuitem"]:has-text("Preview diagram and cost")').first().click();
  const open = card.locator('.tc-arch-preview-btn');
  if (!(await need(open, 'no preview'))) return close();
  // Coming back from a viewer: the same panel, scrolled where it was, focus on what opened it.
  const place = () => page.evaluate(() => [document.querySelector('#tc-drawer-title').textContent, Math.round(document.querySelector('#tc-drawer-body').scrollTop), document.activeElement?.className].join(' | '));
  const roundTrip = async (step, inside) => {
    await open.first().scrollIntoViewIfNeeded();
    await open.first().focus();
    const before = await place();
    await page.keyboard.press('Enter');
    if (await need(root.locator('.tc-arch-canvas'), `${step}: the viewer did not open`)) await inside();
    await page.locator('#tc-drawer-close').click();
    await need(card, `${step}: closing the viewer did not bring the panel back`);
    await page.waitForTimeout(250);
    const after = await place();
    if (after !== before) fail(`${label}: ${step}: came back to a different place (${before} → ${after})`);
  };
  await check('publisher');
  await roundTrip('publisher viewer', async () => {
    const img = root.locator('.tc-arch-world img');
    if (!(await need(img, 'the publisher’s picture did not load'))) return;
    const facts = await page.evaluate(() => ({ svg: document.querySelectorAll('#tc-drawer .tc-arch-world svg').length, pwned: Boolean(window.pwned), bg: getComputedStyle(document.querySelector('#tc-drawer .tc-arch-canvas')).backgroundColor, referrer: document.querySelector('#tc-drawer .tc-arch-world img').referrerPolicy }));
    if (facts.svg || facts.pwned) fail(`${label}: the publisher’s SVG was inlined or ran a script`);
    if (facts.bg !== 'rgb(255, 255, 255)') fail(`${label}: the publisher’s picture is not on White (${facts.bg})`);
    if (facts.referrer !== 'no-referrer') fail(`${label}: the picture sends a referrer`);
    const zoom = root.locator('.tc-arch-zoom');
    const was = await zoom.textContent();
    await root.locator('.tc-arch-canvas').focus();
    await page.keyboard.press('+');
    if ((await zoom.textContent()) === was) fail(`${label}: + does not zoom the publisher’s picture`);
    await page.keyboard.press('0');
    await check('publisher-viewer');
    const saved = page.waitForEvent('download', { timeout: 6000 }).catch(() => null);
    await root.locator('.tc-arch-download .tc-overflow-btn').click();
    await root.locator('.tc-overflow-item', { hasText: /^PNG$/ }).click({ timeout: 3000 }).catch(() => {});
    if (!/-publisher-diagram\.png$/.test((await saved)?.suggestedFilename() || '')) fail(`${label}: the publisher’s picture can’t be saved as a PNG`);
    await page.locator('#tc-toast').waitFor({ state: 'hidden', timeout: 8000 }).catch(() => {});
    // The second diagram is missing: said plainly, with the original's link, and the first one still works.
    await root.locator('.tc-pub-pick select').selectOption('1');
    await need(root.locator('.tc-pub-status:has-text("didn’t load")'), 'a missing picture is not explained');
    await check('publisher-missing');
    // Its buttons work with a mouse (the canvas captures the pointer for panning, but not from them).
    const again = page.waitForRequest((r) => r.url().endsWith('/deployable-architecture-ocp-cluster.svg'), { timeout: 4000 }).catch(() => null);
    const tryAgain = root.locator('.tc-pub-status button:has-text("Try again")');
    await tryAgain.click();
    if (!(await again)) fail(`${label}: clicking Try again does not load the picture again`);
    await need(root.locator('.tc-pub-status:has-text("didn’t load")'), 'the second failure is not explained');
    const popup = page.waitForEvent('popup', { timeout: 4000 }).catch(() => null);
    await root.locator('.tc-pub-status a:has-text("Open original")').click();
    const tab = await popup;
    if (!tab) fail(`${label}: clicking Open original opens nothing`);
    await tab?.close();
    await root.locator('.tc-pub-pick select').selectOption('0');
    await need(img, 'the first diagram did not come back');
  });
  await card.locator('[data-preview-tab="estimate"]').click();
  await need(card.locator('.tc-est-summary:has-text("a month plus usage")'), 'no estimate total');
  await check('estimate');
  await roundTrip('estimate viewer', async () => {
    if (await root.locator('.tc-arch-world .arch-edge').count()) fail(`${label}: the estimate draws connectors`);
    await root.locator('.tc-arch-world [data-node-id]').first().focus();
    await page.keyboard.press('Enter');
    await need(root.locator('.tc-est-parts li'), 'selecting a service shows no cost parts');
    await check('estimate-viewer');
  });
  // The start form has the same preview, and typed values survive a visit to the viewer.
  await root.locator('[role="tab"]').first().click();
  const start = root.locator('button:text-is("Configure & launch")').first();
  if (await start.isVisible().catch(() => false)) {
    await start.click();
    const typed = root.locator('form input[type="text"]').first();
    await typed.fill('typed-before');
    await root.locator('form button:has-text("Diagram and cost")').first().click();
    const formPreview = root.locator('form .tc-arch-preview-btn').first();
    if (await formPreview.waitFor({ state: 'visible', timeout: 3000 }).then(() => true, () => false)) {
      await formPreview.click();
      await root.locator('.tc-arch-canvas').waitFor({ state: 'visible', timeout: 4000 });
      await page.locator('#tc-drawer-close').click();
      await typed.waitFor({ state: 'visible', timeout: 4000 });
      if ((await typed.inputValue()) !== 'typed-before') fail(`${label}: the start form lost what was typed`);
    }
    await typed.fill('');
    await root.locator('.tc-back-btn').first().click();
  }
  checkErrors(errors, label);
  await page.unroute('https://raw.githubusercontent.com/**');
  await close();
  summary.push(`${label}: publisher’s diagram and estimate, there and back`);
}

/**
 * The start form with a template that holds several variations, its team catalog and create request stood in for here:
 * the preview is of the variation the form submits; an updated template shows its new version in an open panel; and a
 * project created while the viewer covers the panel comes back as created, never as a form to submit again. A form left
 * open follows its template's update, and what's typed in it is never dropped without asking.
 */
async function templateStartForm(browser, srv) {
  const label = 'workplane 1440 start-form';
  const [{ parseCostEstimate }, { SAMPLE_COST_ESTIMATES }, { DEFAULT_DIAGRAM_STYLE }] = await Promise.all(['src/costEstimate.js', 'src/sampleCostEstimates.js', 'public/architectureLayout.js'].map((f) => import(new URL(`../../team-console-app/${f}`, import.meta.url))));
  const estimate = parseCostEstimate(SAMPLE_COST_ESTIMATES['deploy-arch-ibm-slz-ocp']);
  await setWorkplaneTheme(srv.base, 'carbon-white');
  const { context, page, errors } = await openPage(browser, { width: 1440, height: 900 }, srv.base, { colorScheme: 'light' });
  let version = '1.0.0';
  let creates = 0;
  let finish = () => {};
  const entry = (extra) => ({ catalogId: 'team', description: 'Smoke test template', region: 'us-south', inTeamCatalog: true, source: 'custom', importState: 'ready', deployable: true, oneClick: false, tags: [], variables: [], ...extra });
  await page.route('**/api/catalog', async (r) => {
    const res = await r.fetch();
    const body = await res.json();
    // The second one keeps "importing", so the panel keeps refreshing.
    body.privateOfferings = [
      entry({ id: 'smoke-two', name: 'smoke-two', label: 'Two variations', flavor: 'Quickstart', version, privateVersions: [['standard', 'Standard'], ['quickstart', 'Quickstart']].map(([flavor, l]) => ({ flavor, label: l, locator: `t.${flavor}-${version}` })) }),
      entry({ id: 'smoke-busy', name: 'smoke-busy', label: 'Still importing', importState: 'importing', flavor: 'Standard' })
    ];
    await r.fulfill({ response: res, json: body });
  });
  await page.route('**/api/catalog/architecture-preview?*', (r) => {
    const flavor = new URL(r.request().url()).searchParams.get('flavor');
    const diagrams = ['One', 'Two'].map((caption) => ({ url: `https://raw.githubusercontent.com/smoke/${caption}.svg`, caption, description: '' }));
    return r.fulfill({ json: { architecture: { version, flavor: /standard/i.test(flavor) ? 'Standard' : 'Quickstart', diagrams }, estimate, style: DEFAULT_DIAGRAM_STYLE } });
  });
  await page.route('https://raw.githubusercontent.com/**', (r) => r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400"><rect width="800" height="400" fill="#e5f6ff"/></svg>' }));
  await page.route('**/api/projects', async (r) => {
    if (r.request().method() !== 'POST') return r.fallback();
    creates += 1;
    const sent = r.request().postDataJSON();
    if (sent.flavorName !== 'Quickstart') fail(`${label}: the form submitted ${sent.flavorName}`);
    await new Promise((resolve) => { finish = resolve; });
    return r.fulfill({ status: 201, json: { project: { id: 'smoke-project', name: sent.name, region: 'us-south', configCount: 1, statusLabel: 'Draft', statusTone: 'neutral', outputs: [], consoleUrl: 'https://cloud.ibm.com/projects/smoke-project' } } });
  });
  const root = page.locator('#tc-drawer');
  const says = async (locator, text, what) => {
    const ok = await locator.filter({ hasText: text }).first().waitFor({ state: 'visible', timeout: 12000 }).then(() => true, () => false);
    if (!ok) fail(`${label}: ${what}`);
    return ok;
  };
  try {
    await page.goto(`${srv.base}/`, { waitUntil: 'networkidle' });
    await page.locator('#tc-btn-new-project').first().click();
    const card = root.locator('.tc-da-card', { has: page.locator('.tc-da-title:text-is("Two variations")') });
    await card.locator('.tc-overflow-btn').click();
    await root.locator('[role="menuitem"]:has-text("Preview diagram and cost")').first().click();
    await says(card, 'For Quickstart · version 1.0.0', 'the tile preview does not start on the variation it deploys');
    await card.locator('.tc-pub-pick select').first().selectOption('standard');
    await says(card, 'For Standard · version 1.0.0', 'the tile preview does not switch variation');
    await says(card, 'starts Quickstart', 'the tile does not say which variation its button starts');
    // An update arrives while the panel is open.
    version = '2.0.0';
    await says(card, 'For Standard · version 2.0.0', 'an updated template still shows its old version in an open panel');

    await card.locator('button:text-is("Configure & launch")').click();
    const form = root.locator('form');
    await says(form, 'Starts the Quickstart variation', 'the form does not say which variation it starts');
    await form.locator('button:has-text("Diagram and cost")').first().click();
    await says(form, 'For Quickstart · version 2.0.0', 'the form previews another variation than the one it submits');
    // Looking around isn't an edit.
    await form.locator('.tc-pub-pick select').first().selectOption('1');
    const warns = () => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
    if (await warns()) fail(`${label}: picking a diagram counts as an unsaved edit`);
    await form.locator('[data-preview-tab="estimate"]').click();
    const view = async (inside) => {
      await form.locator('.tc-arch-preview-btn').first().click();
      await root.locator('.tc-arch-canvas').waitFor({ state: 'visible', timeout: 5000 });
      await inside();
      await page.locator('#tc-drawer-close').click();
      await root.locator('.tc-arch-canvas').waitFor({ state: 'hidden', timeout: 5000 });
    };
    const nameField = form.locator('input[type="text"]').first();
    await nameField.fill('smoke-project');
    // The template finishes updating while the form is open.
    version = '3.0.0';
    await says(form, 'now version 3.0.0', 'the form does not say its template was updated');
    await says(form, 'For Quickstart · version 3.0.0', 'the form still shows the old version’s preview after an update');
    if ((await nameField.inputValue()) !== 'smoke-project') fail(`${label}: an update cleared what was typed`);
    // Something else opens while the viewer covers the form (Open project in a toast, a link in the header): it asks.
    const openElsewhere = () => page.evaluate(() => document.querySelector('#tc-btn-activity').click());
    const prompt = page.locator('.tc-unsaved-prompt');
    const coverForm = async () => {
      await form.locator('.tc-arch-preview-btn').first().click();
      await root.locator('.tc-arch-canvas').waitFor({ state: 'visible', timeout: 5000 });
    };
    await coverForm();
    await openElsewhere();
    if (await says(prompt, 'unsaved changes in the template inputs', 'opening another panel from the viewer drops the form without asking')) {
      await prompt.locator('button:has-text("Keep editing")').click();
      await nameField.waitFor({ state: 'visible', timeout: 5000 });
      if ((await nameField.inputValue()) !== 'smoke-project') fail(`${label}: Keep editing lost what was typed`);
    }
    await view(async () => {
      if (!(await warns())) fail(`${label}: leaving the page with the viewer open loses typed values without a warning`);
      await page.emulateMedia({ colorScheme: 'dark' });
    });
    if ((await form.locator('.tc-arch-preview-btn svg').first().getAttribute('data-theme')) !== 'dark') fail(`${label}: the thumbnail kept the old theme after the viewer closed`);
    const start = form.locator('button[type="submit"]');
    await start.click();
    await view(async () => {});
    if (!(await start.isDisabled())) fail(`${label}: Start works again while the project is being created`);
    await start.click({ force: true }).catch(() => {});
    await form.locator('.tc-arch-preview-btn').first().click();
    await root.locator('.tc-arch-canvas').waitFor({ state: 'visible', timeout: 5000 });
    finish();
    await page.waitForTimeout(600);
    await page.locator('#tc-drawer-close').click();
    await says(root, 'Created draft "smoke-project"', 'a project created while the viewer was open came back as a form to submit again');
    if (await form.count()) fail(`${label}: the submitted form is still there`);
    if (creates !== 1) fail(`${label}: ${creates} create requests for one project`);
    if (await warns()) fail(`${label}: a submitted form still warns about unsaved edits`);
    // Discard goes ahead, once.
    await page.locator('#tc-drawer-close').click();
    await page.locator('#tc-btn-new-project').first().click();
    await card.locator('button:text-is("Configure & launch")').click();
    await nameField.fill('dropped');
    await form.locator('button:has-text("Diagram and cost")').first().click();
    await coverForm();
    await openElsewhere();
    await prompt.locator('button:has-text("Discard")').click();
    await page.locator('#tc-drawer-title:has-text("Activity")').waitFor({ state: 'visible', timeout: 5000 }).catch(() => fail(`${label}: Discard did not open the other panel`));
    if ((await prompt.count()) || (await warns())) fail(`${label}: it still asks after Discard`);
  } catch (err) {
    fail(`${label}: ${String(err.message).split('\n')[0]}`);
  }
  checkErrors(errors, label);
  summary.push(label);
  await context.close();
}

/**
 * A one click deploy (demo) that ends while a viewer covers the panel: the template's tile shows how it ended, with the
 * Deploy confirm gone, and only one project was created.
 */
async function deployUnderViewer(browser, srv) {
  const label = 'workplane 1440 deploy-under-viewer';
  const before = await (await fetch(`${srv.base}/api/config`)).json();
  const saved = before.teamCatalogDAs || before.config?.teamCatalogDAs || [];
  const put = (list) => fetch(`${srv.base}/api/config`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ teamCatalogDAs: list }) });
  await put([...saved, { id: 'covered', name: 'deploy-arch-ibm-slz-ocp', label: 'Covered deploy', flavor: 'Quickstart', importState: 'ready', variables: [{ key: 'prefix', default: 'dev' }, { key: 'resource_group_name', default: '' }], team: { oneClick: true } }]);
  const { context, page, errors } = await openPage(browser, { width: 1440, height: 900 }, srv.base, { colorScheme: 'light' });
  let creates = 0;
  page.on('request', (r) => { if (r.method() === 'POST' && r.url() === `${srv.base}/api/projects`) creates += 1; });
  const root = page.locator('#tc-drawer');
  const card = root.locator('[data-da-id="covered"]');
  try {
    await page.goto(`${srv.base}/`, { waitUntil: 'networkidle' });
    await page.locator('#tc-btn-new-project').first().click();
    await card.waitFor({ state: 'visible', timeout: 8000 });
    await card.locator('.tc-overflow-btn').click();
    await root.locator('[role="menuitem"]:has-text("Preview diagram and cost")').first().click();
    await card.locator('[data-preview-tab="estimate"]').click();
    await card.locator('.tc-da-actions button:has-text("Deploy")').click();
    await card.locator('.tc-deploy-confirm button:text-is("Deploy")').click();
    await card.locator('.tc-deploy-steps').waitFor({ state: 'visible', timeout: 5000 });
    await card.locator('.tc-arch-preview-btn').first().click();
    await root.locator('.tc-arch-canvas').waitFor({ state: 'visible', timeout: 5000 });
    const ended = () => page.evaluate(async () => ((await (await fetch('/api/projects')).json()).projects || []).some((p) => /covered|slz-ocp/.test(p.name) && p.deployment?.stage === 'deployed'));
    for (let i = 0; i < 60 && !(await ended()); i += 1) await page.waitForTimeout(1000);
    await page.waitForTimeout(3000);
    await page.locator('#tc-drawer-close').click();
    await card.locator('.tc-deploy-progress:has-text("is deployed"), .tc-deploy-progress:has-text("Deployed")').first().waitFor({ state: 'visible', timeout: 1500 }).catch(() => fail(`${label}: the tile doesn't show that the deploy ended while the viewer was open`));
    if (await card.locator('.tc-deploy-confirm').count()) fail(`${label}: the confirm came back after Deploy`);
    if (creates !== 1) fail(`${label}: ${creates} create requests for one deploy`);
  } catch (err) {
    fail(`${label}: ${String(err.message).split('\n')[0]}`);
  }
  checkErrors(errors, label);
  summary.push(label);
  await put(saved);
  await context.close();
}

/**
 * The architecture diagram follows the page as it is shown: every theme in themes.js with the system in light and in
 * dark, in the thumbnail (project details) and the viewer, then again when the system setting flips while it's open.
 */
async function diagramThemes(browser, srv) {
  const { THEMES } = await import(new URL('../../team-console-app/public/themes.js', import.meta.url));
  const { isDarkSurface } = await import(new URL('../../team-console-app/public/brandTokens.js', import.meta.url));
  const look = (page, sel) => page.evaluate((s) => [...document.querySelectorAll(s)].map((n) => `${n.dataset.theme}${n.dataset.contrast ? ` ${n.dataset.contrast}` : ''} ${n.querySelector('rect').getAttribute('fill')}`), sel);
  for (const [id, theme] of Object.entries(THEMES)) {
    await setWorkplaneTheme(srv.base, id);
    const expected = (scheme) => {
      const dark = isDarkSurface({ light: scheme === 'dark' ? theme.dark : theme.light });
      const bg = theme.highContrast ? (dark ? '#000000' : '#ffffff') : (dark ? '#161616' : '#ffffff');
      return `${dark ? 'dark' : 'light'}${theme.highContrast ? ' high' : ''} ${bg}`;
    };
    for (const [scheme, flipped] of [['light', 'dark'], ['dark', 'light']]) {
      const at = `workplane 1440 diagram ${id} ${scheme}`;
      const { context, page, errors } = await openPage(browser, { width: 1440, height: 900 }, srv.base, { colorScheme: scheme });
      await page.goto(`${srv.base}/`, { waitUntil: 'networkidle' });
      const check = async (where, sel, want, count) => {
        const ok = () => look(page, sel).then((got) => got.length === count && got.every((g) => g === want));
        for (let i = 0; i < 20 && !(await ok()); i += 1) await page.waitForTimeout(100);
        if (!(await ok())) fail(`${at}: ${where} should be "${want}" (${(await look(page, sel)).join(', ') || 'nothing drawn'})`);
      };
      const thumb = '#tc-drawer .tc-arch-preview-btn svg[data-theme]';
      const viewer = '#tc-drawer :is(.tc-arch-world, .tc-arch-mini-world) > svg[data-theme]';
      await page.locator('#tc-projects-grid .tc-view-outputs-link').first().click();
      await page.locator('#tc-drawer .tc-arch-preview-btn').first().waitFor({ state: 'visible', timeout: 6000 });
      await check('thumbnail', thumb, expected(scheme), 1);
      await page.emulateMedia({ colorScheme: flipped });
      await check(`thumbnail after the system turned ${flipped}`, thumb, expected(flipped), 1);
      await page.emulateMedia({ colorScheme: scheme });
      await page.locator('#tc-drawer .tc-arch-preview-btn').first().click();
      await check('viewer', viewer, expected(scheme), 2);
      // Selection, zoom and keyboard focus survive the change.
      await page.locator('#tc-drawer .tc-arch-world [data-node-id]').first().focus();
      await page.keyboard.press('Enter');
      const state = () => page.evaluate(() => [document.activeElement?.getAttribute('data-node-id'), document.querySelector('.tc-arch-world').style.transform, document.querySelector('.tc-arch-inspect-title').textContent].join(' | '));
      const before = await state();
      await page.emulateMedia({ colorScheme: flipped });
      await check(`viewer after the system turned ${flipped}`, viewer, expected(flipped), 2);
      if ((await state()) !== before) fail(`${at}: the viewer lost its place (${before} → ${await state()})`);
      checkErrors(errors, at);
      summary.push(at);
      await context.close();
    }
  }
}

/**
 * Agent actions (one column of text, one of equal selects), agent cards (equal buttons, expiry once), the one Style
 * link in Customize → AI, and what members see in Activity: the settings for Admins, then the panel as a member.
 */
async function agentAndActivitySettings(browser, srv) {
  const put = async (body) => {
    const res = await fetch(`${srv.base}/api/config`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`config: HTTP ${res.status}`);
  };
  await put({ agents: { writeEnabled: true } });
  for (const [label, access] of [['Laptop', 'read'], ['A connection with a name that is far too long for one line', 'write']]) {
    const res = await fetch(`${srv.base}/api/mcp-tokens`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label, ttlDays: 7, access }) });
    if (!res.ok) fail(`workplane agent cards: creating a key returned HTTP ${res.status}`);
  }
  const spread = (list) => Math.max(...list) - Math.min(...list);
  for (const theme of TS_THEMES) {
    await setWorkplaneTheme(srv.base, theme.theme);
    for (const vp of VIEWPORTS) {
      const at = `workplane ${vp.name} ${theme.name} agent-settings`;
      await put({ activityHiddenTypes: [] });
      const { context, page, errors } = await openPage(browser, vp, srv.base, { colorScheme: theme.colorScheme });
      const tab = (name) => page.locator(`#tc-drawer [role="tab"]:has-text("${name}")`).first();
      const look = async (name) => { await page.waitForTimeout(250); await shot(page, 'workplane', vp, `${theme.name}-${name}`); await axe(page, `${at} › ${name}`, '#tc-drawer', theme); };
      const inside = async (name) => { const over = await page.locator('#tc-drawer-body').evaluate((n) => n.scrollWidth - n.clientWidth); if (over > 0) fail(`${at} › ${name}: scrolls sideways by ${over}px`); };
      try {
        await page.goto(srv.base, { waitUntil: 'networkidle' });
        await page.locator('#tc-role-chip').click();
        await page.locator('#tc-view-menu button:has-text("Customize")').first().click();
        await tab('AI').click();
        await page.locator('#tc-drawer button[aria-expanded]:has-text("Agent actions")').first().click();
        await page.locator('.tc-agent-mode').first().waitFor({ state: 'visible', timeout: 5000 });
        await page.locator('.tc-agent-modes').evaluate((n) => n.scrollIntoView({ block: 'start' }));
        await look('agent-actions');
        await inside('agent-actions');
        const rows = await page.locator('.tc-agent-mode').evaluateAll((list) => list.map((n) => { const [t, sel] = [...n.children].map((c) => c.getBoundingClientRect()); return { left: sel.left, width: sel.width, textLeft: t.left, clear: sel.left - t.right }; }));
        if (rows.length !== 8) fail(`${at}: ${rows.length} agent actions, expected 8`);
        if (spread(rows.map((x) => x.left)) > 1 || spread(rows.map((x) => x.width)) > 1 || spread(rows.map((x) => x.textLeft)) > 1) fail(`${at}: agent action fields aren't aligned (${JSON.stringify(rows)})`);
        if (rows.some((x) => x.clear < 0)) fail(`${at}: an agent action's text runs into its select`);
        const style = page.locator('#tc-drawer .tc-ai-style-note a');
        if ((await style.count()) !== 1) fail(`${at}: Customize → AI should link to Style once`);
        await style.click();
        await page.locator('#tc-settings-acc-assistant.is-open').waitFor({ state: 'visible', timeout: 5000 });
        await tab('Content').click();
        await page.locator('#tc-settings-acc-activity button').first().click();
        await page.locator('.tc-activity-types').waitFor({ state: 'visible', timeout: 5000 });
        await page.locator('#tc-settings-acc-activity').evaluate((n) => n.scrollIntoView({ block: 'start' }));
        // Slow saves and no pause between ticks: every choice is kept, the ticks never jump back, and one save runs at a time.
        let saving = 0;
        let overlapped = false;
        await page.route('**/api/config', async (route) => {
          if (route.request().method() !== 'PUT') return route.continue();
          saving += 1;
          if (saving > 1) overlapped = true;
          await new Promise((done) => setTimeout(done, 600));
          const response = await route.fetch();
          saving -= 1;
          return route.fulfill({ response });
        });
        const ticks = () => page.evaluate(() => [...document.querySelectorAll('.tc-activity-type input')].filter((n) => !n.checked).map((n) => n.id.replace('tc-activity-type-', '')).join());
        await page.evaluate(() => { for (const id of ['notes', 'people', 'agents', 'people']) document.getElementById(`tc-activity-type-${id}`).click(); });
        for (let i = 0; i < 16; i += 1) {
          const now = await ticks();
          if (now !== 'notes,agents') { fail(`${at}: ticks jumped to "${now}" while saving`); break; }
          await page.waitForTimeout(100);
        }
        await page.waitForFunction(() => document.getElementById('tc-save-state')?.dataset.state === 'saved', null, { timeout: 5000 }).catch(() => fail(`${at}: hidden types still saving`));
        if (overlapped) fail(`${at}: two saves of the hidden types ran at once`);
        await page.unroute('**/api/config');
        await look('activity-types');
        await inside('activity-types');
        const saved = await (await fetch(`${srv.base}/api/config`)).json();
        if (JSON.stringify(saved.activityHiddenTypes) !== '["notes","agents"]') fail(`${at}: hidden types not saved (${JSON.stringify(saved.activityHiddenTypes)})`);
        await page.locator('#tc-drawer-close').click();
        await page.locator('#tc-btn-connect-ai').click();
        await tab('Access').click();
        await page.locator('.tc-token-row').nth(1).waitFor({ state: 'visible', timeout: 5000 });
        await look('agent-cards');
        await inside('agent-cards');
        const cards = await page.locator('.tc-token-row').evaluateAll((list) => list.map((n) => ({ widths: [...n.querySelectorAll('.tc-token-actions > button')].map((b) => b.getBoundingClientRect().width), expiries: (n.textContent.match(/Expires|Sign-in ends/g) || []).length })));
        if (spread(cards.flatMap((c) => c.widths)) > 1) fail(`${at}: card buttons differ in width (${JSON.stringify(cards)})`);
        if (cards.some((c) => c.expiries !== 1)) fail(`${at}: a card should show its expiry once`);
        // The same page as a member.
        await context.addCookies([{ name: 'tc_demo_role', value: 'user', url: srv.base }]);
        await page.goto(srv.base, { waitUntil: 'networkidle' });
        await page.locator('#tc-btn-activity').click();
        await page.locator('#tc-drawer .tc-activity-hidden-note').waitFor({ state: 'visible', timeout: 5000 });
        await look('activity-as-member');
        checkErrors(errors, at);
        summary.push(at);
      } catch (e) {
        fail(`${at}: ${e.message.split('\n')[0]}`);
      }
      await context.close();
    }
  }
  await put({ activityHiddenTypes: [], agents: { writeEnabled: false } });
}

/** The Platform Team's lock on agent actions stays inside its column at every width. */
async function lockedAgentActions(browser) {
  const action = 'agents.actions.propose_skill';
  const FLEET_POLICY = JSON.stringify({ defaults: { 'agents.writeEnabled': true, [action]: 'approval', 'agents.actions.post_broadcast': 'off' }, locked: [action, 'agents.actions.post_broadcast'] });
  const srv = await startServer({ name: 'workplane-locked', cwd: 'team-console-app', port: Number(process.env.TS_PORT || 8191) + 2, env: { DEMO_MODE: 'true', WATSONX_MOCK: 'true', FLEET_POLICY } });
  try {
    for (const theme of TS_THEMES) for (const vp of VIEWPORTS) {
      await setWorkplaneTheme(srv.base, theme.theme);
      const at = `workplane ${vp.name} ${theme.name} locked-agent-actions`;
      const { context, page } = await openPage(browser, vp, srv.base, { colorScheme: theme.colorScheme });
      try {
        await page.goto(srv.base, { waitUntil: 'networkidle' });
        await page.locator('#tc-role-chip').click();
        await page.locator('#tc-view-menu button:has-text("Customize")').first().click();
        await page.locator('#tc-drawer [role="tab"]:has-text("AI")').first().click();
        await page.locator('#tc-drawer button[aria-expanded]:has-text("Agent actions")').first().click();
        await page.locator('.tc-agent-mode-lock').first().waitFor({ state: 'visible', timeout: 5000 });
        await page.locator('.tc-agent-modes').evaluate((n) => n.scrollIntoView({ block: 'start' }));
        await page.waitForTimeout(250);
        await shot(page, 'workplane', vp, `${theme.name}-locked-agent-actions`);
        await axe(page, at, '#tc-drawer', theme);
        const over = await page.locator('.tc-agent-mode-lock > *').evaluateAll((list) => list.map((n) => Math.round(Math.max(n.getBoundingClientRect().right - n.closest('.tc-agent-mode-text').getBoundingClientRect().right, n.scrollWidth - n.clientWidth))));
        if (over.length !== 2 || over.some((x) => x > 0)) fail(`${at}: the lock badge leaves its column (${over.join(', ')}px)`);
        summary.push(at);
      } catch (e) {
        fail(`${at}: ${e.message.split('\n')[0]}`);
      }
      await context.close();
    }
  } finally { srv.stop(); }
}

/** Home has no Cards row until someone pins a chip. Then two stay pinned, so the rest of the run checks them too. */
async function homeChips(browser, srv) {
  const { context, page } = await openPage(browser, { width: 1440, height: 900 }, srv.base, { colorScheme: 'light' });
  const row = page.locator('[data-home-section="cards"]');
  await page.goto(`${srv.base}/`, { waitUntil: 'networkidle' });
  if (await row.isVisible()) fail('workplane home: the Cards row shows with no chips');
  await page.locator('#tc-hero-input').fill('/choose');
  await page.locator('.tc-typeahead [role="option"]:has-text("Choose cards")').click();
  await page.locator('#tc-drawer .tc-cards-panel').waitFor({ state: 'visible', timeout: 5000 }).catch(() => fail('workplane home: / → Choose cards did not open'));
  const res = await fetch(`${srv.base}/api/config`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cards: { enabled: true, teamPins: [{ card: 'failed-deploys' }, { card: 'needs-attention' }] } }) });
  if (!res.ok) fail(`workplane home: pinning chips returned HTTP ${res.status}`);
  await page.reload({ waitUntil: 'networkidle' });
  if (await row.locator('button.tc-micro').count() !== 2) fail('workplane home: two pinned chips should show');
  // An ordinary question is answered with a live card, kept with one press.
  await page.locator('#tc-hero-input').fill('Which timers end soon?');
  await page.keyboard.press('Enter');
  await page.locator('.tc-chat-answer').waitFor({ state: 'visible', timeout: 10000 }).catch(() => fail('workplane ask: no card under the answer'));
  await page.locator('.tc-chat-answer button:has-text("Add to my Home")').click();
  await page.locator('.tc-chat-answer :text("On your Home")').waitFor({ state: 'visible', timeout: 5000 }).catch(() => fail('workplane ask: Add to my Home did not finish'));
  if (await row.locator('button.tc-micro').count() !== 3) fail('workplane ask: the card added did not reach Home');
  await context.close();
}

async function workplane(browser) {
  const srv = await startServer({ name: 'workplane', cwd: 'team-console-app', port: Number(process.env.TS_PORT || 8191), env: { DEMO_MODE: 'true', WATSONX_MOCK: 'true' } });
  try {
    if (process.env.ONLY === 'start-form') {
      await templateStartForm(browser, srv);
      return await deployUnderViewer(browser, srv);
    }
    if (process.env.ONLY === 'agent-settings') { await agentAndActivitySettings(browser, srv); return await lockedAgentActions(browser); }
    await homeChips(browser, srv);
    for (const theme of TS_THEMES) {
      await setWorkplaneTheme(srv.base, theme.theme);
      for (const vp of VIEWPORTS) {
        const { context, page, errors } = await openPage(browser, vp, srv.base, { colorScheme: theme.colorScheme });
        const at = `workplane ${vp.name} ${theme.name}`;
        await page.goto(`${srv.base}/`, { waitUntil: 'networkidle' });
        await page.locator('#tc-hero-heading').waitFor({ state: 'visible' });
        await shot(page, 'workplane', vp, `${theme.name}-home`);
        await axe(page, `${at} home`, undefined, theme);
        if (vp.name === '1440' && theme.name === 'light') for (const p of await focusProblems(page, 'body', 60)) fail(`${at} home: ${p}`);
        // Tile alignment at 768, 1024 and 1440 (checked once, from the 1440 light pass), then back to this viewport.
        if (theme.name === 'light' && vp.name === '1440') {
          for (const w of [768, 1024, 1440]) {
            await page.setViewportSize({ width: w, height: 900 });
            await page.waitForTimeout(250);
            for (const p of await tileAlignment(page)) fail(`workplane ${w} project tiles: ${p}`);
          }
          await page.setViewportSize({ width: vp.width, height: vp.height });
        }
        checkErrors(errors, `${at} home`);
        // No page-level horizontal overflow, and horizontal scrollers hide their scrollbar (fades carry the cue).
        const hs = await page.evaluate(() => {
          const d = document.documentElement;
          const bad = [...document.querySelectorAll('.tc-scroll-fade-x, .tc-chip-row, .tc-tabs, .tc-shortcuts-row, #tc-hero-chips')]
            .filter((n) => n.scrollWidth > n.clientWidth && n.offsetHeight - n.clientHeight > 0 && getComputedStyle(n).overflowX !== 'hidden')
            .map((n) => n.id || n.className);
          return { over: d.scrollWidth - d.clientWidth, bad };
        });
        if (hs.over > 0) fail(`${at} home: page scrolls sideways by ${hs.over}px`);
        if (hs.bad.length) fail(`${at} home: visible horizontal scrollbar on ${hs.bad.join(', ')}`);
        if (theme.name === 'light') { await skillPicker(page, at, vp); await askMentions(page, at, vp); await askAttachments(page, at, vp); }
        const close = async () => {
          await page.locator('#tc-drawer-close').click();
          await page.locator('#tc-drawer').waitFor({ state: 'hidden', timeout: 3000 }).catch(() => fail(`${at}: drawer did not close`));
        };
        const common = { app: 'workplane', vp, theme, errors, root: '#tc-drawer', close };
        // Customize lives in the view menu (the role chip in the header).
        const customize = '#tc-view-menu button:has-text("Customize")';
        const revealViewMenu = async () => { await page.locator('#tc-role-chip').click(); return page.locator(customize).first(); };
        await drawer(page, { ...common, name: 'customize', open: customize, reveal: revealViewMenu });
        await drawer(page, { ...common, name: 'work-with-ai', open: '#tc-btn-connect-ai' });
        await drawer(page, { ...common, name: 'manage-team', open: '#tc-btn-team' });
        await drawer(page, { ...common, name: 'start-a-project', open: '#tc-btn-new-project' });
        await drawer(page, { ...common, name: 'manage-apps', open: '#tc-btn-apps-picker' });
        const activityCheck = async () => {
          if (await page.locator('#tc-drawer .tc-switch-field, #tc-drawer [role="switch"]').count()) throw new Error('Activity settings belong in Customize, not the Activity drawer');
        };
        await drawer(page, { ...common, name: 'activity', open: '#tc-btn-activity', check: activityCheck });
        // Opening a drawer from a scrolled page keeps the sticky header in place (top 0, visible) and the scroll position.
        {
          await page.evaluate(() => window.scrollTo(0, 600));
          await page.waitForTimeout(100);
          const y0 = await page.evaluate(() => window.scrollY);
          await page.evaluate(() => document.querySelector('#tc-btn-activity').click()); // no scroll-into-view
          await page.locator('#tc-drawer').waitFor({ state: 'visible', timeout: 5000 });
          // The lock may fix the body at top: -scrollY (iOS-safe); either way the page must stay where it was.
          const h = await page.evaluate(() => { const r = document.querySelector('.tc-header').getBoundingClientRect(); return { top: Math.round(r.top), h: r.height, y: window.scrollY || Math.abs(parseFloat(document.body.style.top) || 0) }; });
          if (y0 > 0 && (h.top !== 0 || h.h < 1)) fail(`${at}: sticky header moved or hid while a drawer is open (top ${h.top})`);
          if (Math.abs(h.y - y0) > 1) fail(`${at}: page scroll jumped from ${y0} to ${h.y} when a drawer opened`);
          await close();
          const y1 = await page.evaluate(() => window.scrollY);
          if (Math.abs(y1 - y0) > 1) fail(`${at}: scroll not restored on close (${y0} → ${y1})`);
          await page.evaluate(() => window.scrollTo(0, 0));
        }
        // The Admin's "Change in Customize" link deep-opens Content & layout → Activity with its switch.
        if (vp.name === '1440') {
          await page.locator('#tc-btn-activity').click();
          await page.locator('#tc-drawer .tc-activity-visibility a').click({ timeout: 5000 }).catch(() => fail(`${at}: Activity → Customize link missing`));
          await page.locator('#tc-settings-acc-activity.is-open [role="switch"]').first()
            .waitFor({ state: 'visible', timeout: 5000 }).catch(() => fail(`${at}: Customize → Activity did not open`));
          await axe(page, `${at} customize › activity`, '#tc-drawer', theme);
          await close();
        }
        await drawer(page, { ...common, name: 'account', open: '#tc-user-avatar' });
        // Project details (the tile's quiet Details link): its notices when there are any, then the action row and owner, then
        // the Architecture accordion with the preview.
        const previewCheck = async () => {
          await page.locator('#tc-drawer .tc-arch-preview-btn, #tc-drawer .tc-arch-preview .tc-empty').first().waitFor({ state: 'visible', timeout: 5000 });
          const order = await page.evaluate(() => [...document.querySelectorAll('#tc-drawer-body > *')].filter((n) => !n.hidden).slice(0, 4).map((n) => `${n.className} ${n.querySelector('.tc-arch-preview') ? 'has-preview' : ''}`));
          if (/tc-proj-notices/.test(order[0] || '')) order.shift();
          // The Owner row (when the project has an owner, or for Admins) sits between the actions and the accordions.
          const ownerAt = order.findIndex((c) => /tc-proj-owner-row/.test(c));
          if (ownerAt === 1) order.splice(1, 1);
          else if (ownerAt !== -1) throw new Error(`the Owner row should follow the action row (${order.join(' | ')})`);
          if (!/tc-drawer-actions/.test(order[0] || '') || !/has-preview/.test(order[1] || '')) throw new Error(`project details should open with notices (if any), the action row, the owner, then the Architecture accordion (${order.join(' | ')})`);
        };
        await drawer(page, { ...common, name: 'project', open: '#tc-projects-grid .tc-view-outputs-link', check: previewCheck });
        // Live architecture viewer: from project details (no diagram button or overflow menu on tiles). Clicking a
        // resource fills the details panel with its name and type; the selected state is screenshotted and axe-checked.
        const archCheck = async (label) => {
          const node = page.locator('#tc-drawer .tc-arch-world [data-node-id]').first();
          await node.waitFor({ state: 'visible', timeout: 4000 });
          const name = await node.getAttribute('aria-label');
          await node.click();
          await page.waitForTimeout(200);
          const title = (await page.locator('#tc-drawer .tc-arch-inspect-title').textContent()) || '';
          if (!title || title === 'Details' || !name?.startsWith(title)) throw new Error(`clicking a resource did not show it in the details panel (got "${title}")`);
          if (!(await page.locator('#tc-drawer .tc-arch-inspect-type').textContent())) throw new Error('the details panel shows no type');
          if (await page.locator('#tc-drawer .tc-arch-list, #tc-drawer [role="tablist"]').count()) throw new Error('the list view is still in the viewer');
          await shot(page, 'workplane', vp, `${theme.name}-architecture-selected`);
          await axe(page, `${label} › selected`, '#tc-drawer', theme);
          await page.keyboard.press('Escape');
          // Selecting by keyboard brings the resource into view, clear of the details sheet on phones.
          await page.locator('#tc-drawer .tc-arch-world [data-node-id]').last().focus();
          await page.keyboard.press('Enter');
          await page.waitForTimeout(200);
          const hidden = await page.evaluate(() => {
            const [n, c, d] = ['.tc-arch-world .is-selected .arch-box', '.tc-arch-canvas', '.tc-arch-inspect'].map((s) => document.querySelector(`#tc-drawer ${s}`).getBoundingClientRect());
            const under = n.left < d.right && n.right > d.left && n.top < d.bottom && n.bottom > d.top;
            return under || n.left < c.left - 1 || n.right > c.right + 1 || n.top < c.top - 1 || n.bottom > c.bottom + 1 || n.top < 0 || n.bottom > innerHeight;
          });
          if (hidden) throw new Error('a resource selected by keyboard is out of view or behind the details panel');
          await page.locator('#tc-drawer .tc-arch-inspect-head button').click(); // Clear
          // Folded children ("+N"): the details panel lists them in a disclosure.
          const folded = page.locator('#tc-drawer .tc-arch-world [data-node-id][aria-label*="includes"]').first();
          if (await folded.count()) {
            await folded.focus(); // by keyboard: on narrow screens the bottom sheet may cover the node
            await page.keyboard.press('Enter');
            const summary = page.locator('#tc-drawer .tc-arch-fold summary').first();
            await summary.waitFor({ state: 'visible', timeout: 3000 }).catch(() => { throw new Error('a resource with folded children shows no "Folded in" list'); });
            await summary.click();
            if (!(await page.locator('#tc-drawer .tc-arch-fold[open] li').count())) throw new Error('opening "Folded in" lists no resources');
            await axe(page, `${label} › folded`, '#tc-drawer', theme);
            await page.locator('#tc-drawer .tc-arch-inspect-head button').click(); // Clear (Escape here would close the panel)
          }
          // Overview: one box per service; selecting a group expands it in place and selects its first resource.
          const toOverview = page.locator('#tc-drawer [data-ctl="mode:overview"]');
          if (await toOverview.count()) {
            await toOverview.click();
            const group = page.locator('#tc-drawer .tc-arch-world [data-node-id^="overview:"]').first();
            await group.waitFor({ state: 'visible', timeout: 4000 });
            if ((await page.locator('#tc-drawer [data-ctl="mode:overview"]').getAttribute('aria-pressed')) !== 'true') throw new Error('the Overview switch is not pressed');
            await page.waitForTimeout(300);
            await shot(page, 'workplane', vp, `${theme.name}-architecture-overview`);
            await axe(page, `${label} › overview`, '#tc-drawer', theme);
            const gid = await group.getAttribute('data-node-id');
            await group.focus();
            await page.keyboard.press('Enter');
            await page.locator('#tc-drawer .tc-arch-collapse').waitFor({ state: 'visible', timeout: 4000 }).catch(() => { throw new Error('selecting an overview group did not expand it in place'); });
            if (await page.locator(`#tc-drawer .tc-arch-world [data-node-id="${gid}"]`).count()) throw new Error('the expanded group is still drawn as one box');
            await axe(page, `${label} › overview expanded`, '#tc-drawer', theme);
            await page.locator('#tc-drawer [data-ctl="by:module"]').click();
            await page.locator('#tc-drawer [data-ctl="by:module"][aria-pressed="true"]').waitFor({ state: 'visible', timeout: 3000 });
            await page.locator('#tc-drawer [data-ctl="mode:full"]').click();
            await page.locator('#tc-drawer [data-ctl="mode:full"][aria-pressed="true"]').waitFor({ state: 'visible', timeout: 3000 });
          }
        };
        // The viewer opens from project details (Architecture section preview), not from the tile.
        const openDetailsForDiagram = async () => {
          await page.locator('#tc-projects-grid .tc-view-outputs-link').first().click();
          const preview = page.locator('#tc-drawer .tc-arch-preview-btn').first();
          await preview.waitFor({ state: 'visible', timeout: 6000 }).catch(() => {});
          return preview;
        };
        // Closing the viewer returns to project details, so Close twice.
        const closeViewer = async () => {
          await page.locator('#tc-drawer-close').click();
          await page.waitForTimeout(400);
          if (await page.locator('#tc-drawer').isVisible()) await page.locator('#tc-drawer-close').click();
          await page.locator('#tc-drawer').waitFor({ state: 'hidden', timeout: 3000 }).catch(() => fail(`${vp.name} ${theme.name}: viewer and details did not close`));
        };
        await drawer(page, { ...common, name: 'architecture', open: '#tc-drawer .tc-arch-preview-btn', reveal: openDetailsForDiagram, check: archCheck, close: closeViewer });
        await drawer(page, { ...common, name: 'edit-shortcuts', open: '#tc-btn-edit-shortcuts' });
        if (theme.name === 'light') await panelStability(page, vp, close);
        await templatePreviews(page, common);
        // Once per theme (wide screens): adding to the team catalog imports in the background.
        if (vp.name === '1440') await catalogImport(page, common);
        await context.close();
      }
    }
    await agentAndActivitySettings(browser, srv);
    await lockedAgentActions(browser);
    if (VIEWPORTS.some((v) => v.name === '1440')) {
      await templateStartForm(browser, srv);
      await diagramThemes(browser, srv);
    }
    // Last, because the projects these start stay in the demo and become Home's first tiles.
    if (VIEWPORTS.some((v) => v.name === '1440')) await deployUnderViewer(browser, srv);
    for (const theme of TS_THEMES.filter((t) => t.name === 'light')) {
      await setWorkplaneTheme(srv.base, theme.theme);
      for (const vp of VIEWPORTS) {
        const { context, page, errors } = await openPage(browser, vp, srv.base, { colorScheme: theme.colorScheme });
        const close = async () => {
          await page.locator('#tc-drawer-close').click();
          await page.locator('#tc-drawer').waitFor({ state: 'hidden', timeout: 3000 }).catch(() => fail(`workplane ${vp.name} deploy-progress: drawer did not close`));
        };
        await page.goto(srv.base, { waitUntil: 'load' });
        await deployProgress(page, { app: 'workplane', vp, theme, errors, close, base: srv.base });
        await context.close();
      }
    }
  } finally { srv.stop(); }
}

async function clubhouse(browser) {
  const token = 'e2e-launch-token-0123456789abcdef';
  const srv = await startServer({
    name: 'clubhouse', cwd: 'app', port: 8192,
    env: { WATSONX_MOCK: 'true', BOOTSTRAP_TOKEN: token, BOOTSTRAP_TOKEN_ISSUED_AT: new Date().toISOString(), SESSION_SECRET: 'e2e-session-secret-0123456789abcdef0123', PUBLIC_BASE_URL: 'http://127.0.0.1:8192' } // pragma: allowlist secret
  });
  try {
    for (const [ti, theme] of CH_THEMES.entries()) for (const vp of VIEWPORTS) {
      const { context, page, errors } = await openPage(browser, vp, srv.base, { colorScheme: theme.colorScheme });
      const at = `clubhouse ${vp.name} ${theme.name}`;
      if (vp === VIEWPORTS[0] && ti === 0) {
        await page.goto(`${srv.base}/auth/bootstrap?token=${token}`);
        await page.locator('form[action="/auth/bootstrap"] button').click();
        await page.waitForURL(/\/studio/);
        await fs.writeFile(path.join(os.tmpdir(), 'clubhouse-state.json'), JSON.stringify(await context.storageState()));
      } else {
        await context.addCookies(JSON.parse(await fs.readFile(path.join(os.tmpdir(), 'clubhouse-state.json'), 'utf8')).cookies);
        await page.goto(`${srv.base}/studio`);
      }
      await page.waitForLoadState('networkidle');
      await page.locator('#moreMenuBtn').waitFor({ state: 'visible' });
      await shot(page, 'clubhouse', vp, `${theme.name}-home`);
      await axe(page, `${at} home`, undefined, theme);
      checkErrors(errors, `${at} home`);
      // The AI tokens pill: its details open on click, and Escape closes them but not the panel.
      const tokenPop = async (label) => {
        await page.locator('#wxTokenPill').click();
        await page.locator('#wxTokenPop').waitFor({ state: 'visible', timeout: 3000 });
        await axe(page, `${label} token details`, '#wxTokens', theme);
        await page.keyboard.press('Escape');
        if (await page.locator('#wxTokenPop').isVisible()) fail(`${label}: Escape did not close the token details`);
        if (!(await page.locator('#aiFlyout.is-open').count())) fail(`${label}: Escape on the token details closed the panel`);
      };
      // Quick Vibes: one line by the message box; each pill is fully in view (not under a fade) when it has focus.
      const pills = async (label) => {
        const list = page.locator('.chip-btn');
        for (let i = 0; i < await list.count(); i += 1) {
          await list.nth(i).focus();
          const where = await list.nth(i).evaluate(async (n) => {
            await new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); });
            const row = n.parentElement;
            const a = n.getBoundingClientRect(); const b = row.getBoundingClientRect();
            return { left: a.left - b.left - (row.classList.contains('has-more-left') ? 24 : 0), right: b.right - a.right - (row.classList.contains('has-more-right') ? 24 : 0), top: a.top - b.top };
          });
          if (where.left < 0 || where.right < 0 || Math.abs(where.top) > 1) fail(`${label}: Quick Vibes pill ${i} isn't fully visible with focus ${JSON.stringify(where)}`);
        }
        await list.first().click();
        if (!(await page.locator('#wxPrompt').inputValue()).startsWith('Make the main heading')) fail(`${label}: a Quick Vibes pill did not fill the message box`);
        await page.locator('#wxPrompt').fill('');
      };
      for (const [name, toggle, panel, menuLabel] of [
        ['ai-builder', '#aiToggle', '#aiFlyout', 'Work with AI'],
        ['history', '#historyItem', '#historyPanel', 'History'],
        ['upload', '#uploadItem', '#uploadFlyout', 'Upload'],
        ['share', '#shareItem', '#sharePanel', 'Share'],
        ['export', '#exportItem', '#exportPanel', 'Export']
      ]) {
        // Panels slide in with .is-open. All but the AI's are always in the ⋮ menu; on narrow screens more moves there.
        const open = page.locator(`${panel}.is-open`);
        const close = async () => {
          // Escape closes a panel when focus is inside it; otherwise its own Close button (the toggle may sit in ⋮).
          await page.locator(`${panel} [data-close-flyout]`).first().focus().catch(() => {});
          await page.keyboard.press('Escape');
          if (await open.count()) await page.locator(`${panel} [data-close-flyout]`).first().click({ timeout: 3000 }).catch(() => {});
          await open.waitFor({ state: 'detached', timeout: 3000 }).catch(() => fail(`${at} ${name}: did not close`));
        };
        if (await open.count()) await close(); // AI builder opens by itself on wide screens
        const reveal = async () => {
          if (await page.locator('#moreMenu.hidden').count()) await page.locator('#moreMenuBtn').click();
          return page.locator('#moreMenu [role=menuitem]', { hasText: menuLabel }).first();
        };
        await drawer(page, { app: 'clubhouse', vp, theme, errors, name, open: toggle, root: `${panel}.is-open`, close, reveal, check: name === 'ai-builder' ? async (label) => { await tokenPop(label); await pills(label); } : undefined });
      }
      await context.close();
    }
    await clubhouseAiEdits(browser, srv);
    await clubhouseFilePick(browser, srv);
    await clubhouseSharedParts(browser, srv);
    await clubhousePreviewPage(browser);
    await passkeyJourney(browser, { viewports: VIEWPORTS.filter((v) => v.width !== 768), fail, note: (s) => summary.push(s), axe, shot });
    // Internal Tools: the same header and panel width as every edition, with People second in ⋮.
    for (const vp of VIEWPORTS) {
      const { context, page, errors } = await openPage(browser, vp, srv.base, { colorScheme: 'dark' });
      const at = `clubhouse ${vp.name} Internal Tools`;
      await context.addCookies(JSON.parse(await fs.readFile(path.join(os.tmpdir(), 'clubhouse-state.json'), 'utf8')).cookies);
      await page.route('**/api/posture', async (r) => {
        const posture = await (await r.fetch()).json();
        await r.fulfill({ json: { ...posture, colleagues: { ...posture.colleagues, inviteEnabled: true } } });
      });
      await page.route('**/api/users', (r) => r.fulfill({ json: { users: [], maxUsers: 50, cacheSeconds: 30, appIdManaged: true } }));
      await page.goto(`${srv.base}/studio`);
      await page.waitForLoadState('networkidle');
      if (await page.locator('#aiFlyout.is-open').count()) await page.locator('#aiFlyout [data-close-flyout]').click();
      await page.locator('#moreMenuBtn').click();
      const names = await page.locator('#moreMenu [role^=menuitem]:visible').allInnerTexts();
      if (names.slice(0, 3).join() !== 'History,People,Upload') fail(`${at}: ⋮ lists ${names.join()}`);
      if ((await page.locator('.flyout-toggle').evaluateAll((l) => l.map((n) => n.id).join())) !== 'openSiteBtn,aiToggle') fail(`${at}: more than Launch and Work with AI in the header`);
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await page.locator('#peopleFlyout.is-open').waitFor({ timeout: 3000 });
      await page.waitForTimeout(400);
      const width = (await page.locator('#peopleFlyout').boundingBox()).width;
      if (width !== (vp.width > 720 ? 320 : vp.width)) fail(`${at}: the People panel is ${width}px wide`);
      await axe(page, `${at} people`, '#peopleFlyout', { name: 'dark' });
      await page.keyboard.press('Escape');
      if (await page.locator('#peopleFlyout.is-open').count()) fail(`${at}: Escape did not close People`);
      if ((await page.evaluate(() => document.activeElement.id)) !== 'moreMenuBtn') fail(`${at}: closing People did not return to ⋮`);
      checkErrors(errors, at);
      summary.push(at);
      await context.close();
    }
    // The header plans its actions by measuring them on every resize, so narrow the window in steps through the widths
    // where labels turn into icons, with and without reduced motion (a non-zero reduced-motion transition once made it
    // measure the old sizes and overlap its buttons on every other resize).
    for (const reducedMotion of ['reduce', 'no-preference']) {
      const { context, page, errors } = await openPage(browser, { width: 1280, height: 800 }, srv.base, { colorScheme: 'dark', reducedMotion });
      await context.addCookies(JSON.parse(await fs.readFile(path.join(os.tmpdir(), 'clubhouse-state.json'), 'utf8')).cookies);
      await page.goto(`${srv.base}/studio`);
      await page.waitForLoadState('networkidle');
      await page.locator('#moreMenuBtn').waitFor({ state: 'visible' });
      for (const width of [1280, 824, 820, 768, 752, 744, 736, 728]) {
        const at = `clubhouse header ${width} ${reducedMotion === 'reduce' ? 'reduced motion' : 'motion'}`;
        await page.setViewportSize({ width, height: 800 });
        await page.evaluate(() => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 300))); }));
        const problems = await page.evaluate(() => {
          const header = document.querySelector('.shell-header');
          const out = [];
          if (header.scrollWidth > header.clientWidth + 1) out.push(`scrolls sideways by ${header.scrollWidth - header.clientWidth}px`);
          const rects = [...header.querySelectorAll('button')].filter((n) => n.offsetParent !== null && !n.closest('#moreMenu'))
            .map((n) => ({ name: n.id, r: n.getBoundingClientRect() })).sort((x, y) => x.r.left - y.r.left);
          rects.forEach(({ name, r }, i) => {
            if (r.right > innerWidth + 1 || r.left < -1) out.push(`${name} is outside the window`);
            const next = rects[i + 1];
            if (next && next.r.left < r.right - 1) out.push(`${name} overlaps ${next.name}`);
          });
          return out;
        });
        for (const p of problems) fail(`${at}: ${p}`);
        checkErrors(errors, at);
        summary.push(at);
      }
      await context.close();
    }
  } finally { srv.stop(); }
}

/**
 * The studio's AI edits, with the AI's answers made up here: two tabs, files changed elsewhere, lost answers, a sign-in
 * in between. Nothing may go to another file, replace newer work unasked, get lost, or be reported wrongly.
 */
async function clubhouseAiEdits(browser, srv) {
  const { context, page, errors } = await openPage(browser, { width: 1440, height: 900 }, srv.base, { colorScheme: 'dark' });
  await context.addCookies(JSON.parse(await fs.readFile(path.join(os.tmpdir(), 'clubhouse-state.json'), 'utf8')).cookies);
  const check = (name, ok, got = '') => { if (!ok) fail(`clubhouse AI edits: ${name} ${JSON.stringify(got)}`); summary.push(`clubhouse AI edits: ${name}`); };
  const html = (t) => `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>T</title></head><body><h1>${t}</h1></body></html>`;
  const file = `${srv.base}/api/site/file`;
  const live = async (p) => { const r = await context.request.get(`${file}?path=${p}`); return r.ok() ? r.text() : null; };
  const save = (p, content) => context.request.put(file, { data: { path: p, content } });
  const reset = async () => { await save('index.html', html('Home')); await save('about.html', html('About')); await save('styles.css', 'h1{}'); };
  const asked = []; // what each request sent
  let answer = null; // what the AI answers
  let gate = null; // holds the answer back
  const aiRoute = async (r) => {
    const body = r.request().postDataJSON();
    asked.push(body);
    const code = answer(body);
    await gate;
    await r.fulfill({ json: { code, summary: `Changed ${body.filePath}.`, modelId: 'ibm/granite-4-h-small', mocked: false } });
  };
  const openStudio = async (p) => {
    await p.route('**/api/vibe', aiRoute);
    await p.goto(`${srv.base}/studio`);
    await p.waitForFunction(() => /Ask for a change to/.test(document.querySelector('#wxPrompt').placeholder));
  };
  const auto = (p, on) => p.locator('#wxAutoApply').setChecked(on, { force: true });
  // Messages name the file here: "first (about.html)". How the studio picks one by itself is in clubhouseFilePick.
  let named = 'index.html';
  const choose = (p, f) => { named = f; };
  const send = async (p, text) => { await p.locator('#wxPrompt').fill(text.startsWith('=') ? text.slice(1) : `${text} (${named})`); await p.locator('#wxPrompt').press('Enter'); };
  const idle = (p) => p.waitForFunction(() => document.querySelector('#wxForm').getAttribute('aria-busy') !== 'true' && !document.querySelector('#wxApplyBtn').disabled, null, { timeout: 20000 });
  const ask = async (p, text) => { const n = asked.length; await send(p, text); await p.waitForTimeout(150); await idle(p); return asked.length > n; };
  const last = (p) => p.locator('#wxMessages > :last-child').innerText();
  const box = (p) => p.locator('#wxPendingBox');
  const apply = async (p) => { await p.locator('#wxApplyBtn').click(); await p.waitForTimeout(150); await idle(p); };
  const answering = async (p, accept, act) => {
    let text = null;
    const on = (d) => { text = d.message(); return accept ? d.accept() : d.dismiss(); };
    p.once('dialog', on);
    await act();
    for (let i = 0; i < 50 && text === null; i += 1) await p.waitForTimeout(100); // a slow disk: the site is read first
    p.off('dialog', on);
    return text;
  };

  await reset();
  await openStudio(page);

  // 1. The next message typed while the AI works: it stays, and goes where it says.
  await auto(page, true);
  await choose(page, 'about.html');
  answer = (b) => `${b.fileContent}\n<!-- ${b.prompt} -->`;
  let open;
  gate = new Promise((r) => { open = r; });
  await send(page, 'first');
  await page.waitForTimeout(300);
  await choose(page, 'styles.css');
  await page.locator('#wxPrompt').fill('second');
  open(); gate = null;
  await idle(page);
  check('a message typed meanwhile stays', (await page.locator('#wxPrompt').inputValue()) === 'second');
  await ask(page, 'second');
  check('the next request goes to the file it names', asked.at(-1).filePath === 'styles.css', asked.at(-1));
  check('each file got its own edit', (await live('about.html')).includes('first') && !(await live('about.html')).includes('second') && (await live('styles.css')).includes('second'));
  await auto(page, false);
  await choose(page, 'about.html');
  await ask(page, 'third');
  await choose(page, 'styles.css');
  await apply(page);
  check('Apply saves to the file the suggestion is for', (await live('about.html')).includes('third'));

  // 2. Two tabs.
  await reset();
  const other = await context.newPage();
  other.on('pageerror', (e) => errors.push(`second tab: ${e.message}`));
  await page.reload();
  await openStudio(page); await openStudio(other);
  await auto(page, true); await auto(other, true);
  await choose(page, 'about.html'); await choose(other, 'about.html');
  await ask(other, 'from the other tab');
  let sent;
  let said = await answering(page, false, async () => { sent = await ask(page, 'mine'); });
  check('stale copy: says what changed before asking; Cancel sends nothing and keeps the message',
    /about\.html changed on your site: 1 line\(s\) added/.test(said || '') && !sent && (await page.locator('#wxPrompt').inputValue()) === 'mine (about.html)', said);
  await ask(page, 'mine');
  check('the AI then gets the newest file', asked.at(-1).fileContent.includes('from the other tab') && (await live('about.html')).includes('mine'));
  // The other tab (or an agent) saves while the AI works: shown, not replaced.
  gate = new Promise((r) => { open = r; });
  await send(page, 'slow');
  await page.waitForTimeout(300);
  await save('about.html', html('By an agent'));
  open(); gate = null;
  await idle(page);
  check('a file changed while the AI worked is not replaced', (await live('about.html')).includes('By an agent'));
  check('the review box says so', /changed on your site/.test(await page.locator('#wxPendingNotice').innerText()) && (await page.locator('#wxApplyBtn').innerText()) === 'Replace it anyway', await box(page).innerText());
  await axe(page, 'clubhouse AI edits changed-file notice', '#aiFlyout', { name: 'dark' });
  await shot(page, 'clubhouse', { name: '1440' }, 'ai-file-changed');
  await apply(page);
  check('Replace it anyway does', (await live('about.html')).includes('slow'));
  // Undo in a stale tab.
  await ask(page, 'undo me');
  await save('about.html', html('Later work'));
  const undo = () => page.locator('.wx-undo').last();
  said = await answering(page, false, async () => { await undo().click(); await page.waitForTimeout(500); });
  check('Undo asks before dropping later work; Cancel keeps it', /Undo anyway/.test(said || '') && (await live('about.html')).includes('Later work'), said);
  await context.request.delete(`${file}?path=about.html`);
  said = await answering(page, false, async () => { await undo().click(); await page.waitForTimeout(500); });
  check('Undo for a deleted file: Cancel leaves it deleted', /was deleted from your site/.test(said || '') && (await live('about.html')) === null, said);
  said = await answering(page, true, async () => { await undo().click(); await page.waitForTimeout(800); });
  for (let i = 0; i < 50 && (await live('about.html')) === null; i += 1) await page.waitForTimeout(100);
  check('Undo puts a deleted file back when asked', (await live('about.html') || '').includes('slow'), await last(page));
  await other.close();

  // 3. Suggestions wait for their own file.
  await reset();
  await openStudio(page);
  await auto(page, false);
  await choose(page, 'about.html');
  await ask(page, 'keep me');
  answer = (b) => b.fileContent;
  await ask(page, 'change nothing');
  check('a "no change" answer keeps the suggestion', /No change to apply/.test(await last(page)) && (await box(page).isVisible()));
  answer = (b) => `${b.fileContent}\n/* ${b.prompt} */`;
  await auto(page, true);
  await choose(page, 'styles.css');
  await ask(page, 'css edit');
  check('an edit to another file keeps it too', (await live('styles.css')).includes('css edit') && (await page.locator('#wxPendingFile').innerText()) === 'For about.html');
  await auto(page, false);
  await ask(page, 'second css');
  check('others waiting are listed', /Also waiting:\s*about\.html/.test(await page.locator('#wxPendingMore').innerText()));
  await page.locator('#wxPendingMore button').click();
  check('and can be opened', (await page.locator('#wxPendingFile').innerText()) === 'For about.html');
  // The session ends, the person signs in again in the same tab.
  await page.route('**/api/site/file', (r) => (r.request().method() === 'PUT' ? r.fulfill({ status: 401, json: { error: 'Sign in' } }) : r.fallback()));
  const toSignIn = page.waitForRequest(/\/auth\/login/, { timeout: 5000 }).catch(() => fail('clubhouse AI edits: no redirect to the sign-in page'));
  await page.locator('#wxApplyBtn').click();
  await toSignIn;
  await page.waitForLoadState('networkidle');
  await page.unroute('**/api/site/file');
  await openStudio(page);
  check('suggestions are still there after a sign-in', (await box(page).isVisible()) && /about\.html/.test(await box(page).innerText()), await box(page).innerText());
  if ((await page.locator('#wxPendingFile').innerText()) !== 'For about.html') await page.locator('#wxPendingMore button').click();
  await apply(page);
  check('and can be applied', (await live('about.html')).includes('keep me'), await last(page));
  await page.locator('#wxRejectBtn').click();
  check('Reject clears the last one', !(await box(page).isVisible()));

  // 4. The Carbon check refuses: the next message takes the suggestion and its errors along.
  const report = { ok: false, errors: 1, warnings: 0, violations: [{ severity: 'error', line: 1, rule: 'x', message: 'Unknown tag <cds-buton>', fix: 'Use cds-button' }] };
  const refuse = (r) => (r.request().method() === 'PUT' ? r.fulfill({ status: 422, json: { error: 'Carbon', designReport: report } }) : r.fallback());
  answer = (b) => `${b.fileContent}\n<!-- ${b.prompt} -->`;
  await auto(page, true);
  await choose(page, 'about.html');
  await page.route('**/api/site/file', refuse);
  await ask(page, 'refused one');
  check('refused: the suggestion stays with its errors', /Unknown tag/.test(await box(page).innerText()) && /go with it/.test(await last(page)), await last(page));
  await page.unroute('**/api/site/file');
  await ask(page, '=Fix the errors');
  check('the next message sends both', asked.at(-1).fileContent.includes('refused one') && asked.at(-1).problems?.[0]?.message.startsWith('Unknown tag'), asked.at(-1));
  check('and the answer replaces it', !(await box(page).isVisible()) && (await live('about.html')).includes('Fix the errors'));
  await page.route('**/api/site/file', refuse);
  await undo().click();
  await page.waitForTimeout(500);
  check('a refused Undo says why and points to History', /doesn't pass the Carbon check[\s\S]*open History/.test(await last(page)) && !/Not undone.*Undo/.test(await page.locator('.wx-msg--applied').last().innerText()), await last(page));
  await page.unroute('**/api/site/file');

  // 5. The answer to a save gets lost.
  const lose = ({ saved, dark }) => async (r) => {
    if (r.request().method() === 'PUT') { if (saved) await r.fetch(); lost = true; return r.abort(); }
    return lost && dark ? r.abort() : r.fallback();
  };
  let lost = false;
  await page.route('**/api/site/file*', lose({ saved: true }));
  await ask(page, 'lost but saved');
  check('lost answer, saved: says it is live', /Changed about\.html/.test(await last(page)) && (await live('about.html')).includes('lost but saved') && !(await box(page).isVisible()), await last(page));
  await page.unroute('**/api/site/file*');
  lost = false;
  await page.route('**/api/site/file*', lose({ saved: false }));
  await send(page, 'never arrived');
  await page.waitForTimeout(300);
  await idle(page);
  check('lost answer, not saved: says it is unchanged, after looking', /Not applied\. about\.html on your site is unchanged/.test(await last(page)) && (await box(page).isVisible()), await last(page));
  await page.unroute('**/api/site/file*');
  await page.locator('#wxRejectBtn').click();
  lost = false;
  await page.route('**/api/site/file*', lose({ saved: true, dark: true }));
  await send(page, 'in the dark');
  await page.waitForTimeout(300);
  await idle(page);
  check('lost answer, site unreadable: says it does not know', /We don't know whether about\.html was saved/.test(await last(page)) && !/unchanged/.test(await last(page)), await last(page));
  await page.unroute('**/api/site/file*');
  await apply(page);
  check('trying again sees it was saved', /this change is live/.test(await last(page)) && !(await box(page).isVisible()), await last(page));

  // Undo when every save is refused as changed: two tries, then it says so.
  await reset();
  await openStudio(page);
  await auto(page, true);
  await choose(page, 'about.html');
  await ask(page, 'to undo');
  let tries = 0;
  await page.route('**/api/site/file', (r) => { if (r.request().method() !== 'PUT') return r.fallback(); tries += 1; return r.fulfill({ status: 409, json: { error: 'changed', code: 'file_changed' } }); });
  await undo().click();
  await page.waitForTimeout(1000);
  check('Undo stops after two tries and points to History', tries === 2 && /left as it is[\s\S]*History/.test(await last(page)), [tries, await last(page)]);
  await page.unroute('**/api/site/file');

  // Signing out in one tab clears the suggestions in the others.
  await auto(page, false);
  await ask(page, 'waiting');
  const third = await context.newPage();
  await openStudio(third);
  await third.route('**/auth/logout', (r) => r.fulfill({ json: { ok: true } })); // the session itself is used by the checks after this
  await third.locator('#moreMenuBtn').click();
  await third.locator('#logoutBtn').click();
  await box(page).waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
  check('signing out in one tab clears suggestions in the others', !(await box(page).isVisible()) && (await page.evaluate(() => sessionStorage.getItem('ev.suggestions'))) === null);

  checkErrors(errors, 'clubhouse AI edits');
  await context.close();
}

/** Which file a message changes: nothing about files with one page; with several, worked out, said, asked and taken back. */
async function clubhouseFilePick(browser, srv) {
  const { context, page, errors } = await openPage(browser, { width: 1440, height: 900 }, srv.base, { colorScheme: 'dark' });
  await context.addCookies(JSON.parse(await fs.readFile(path.join(os.tmpdir(), 'clubhouse-state.json'), 'utf8')).cookies);
  const check = (name, ok, got = '') => { if (!ok) fail(`clubhouse file pick: ${name} ${JSON.stringify(got)}`); summary.push(`clubhouse file pick: ${name}`); };
  const html = (t, head = '', body = '') => `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>${t}</title>${head}</head><body><h1>${t}</h1>${body}</body></html>`;
  const file = `${srv.base}/api/site/file`;
  const live = async (p) => { const r = await context.request.get(`${file}?path=${p}`); return r.ok() ? r.text() : null; };
  const save = (p, content) => context.request.put(file, { data: { path: p, content } });
  const asked = [];
  let gate = null;
  await page.route('**/api/vibe', async (r) => {
    const body = r.request().postDataJSON();
    asked.push(body);
    await gate;
    await r.fulfill({ json: { code: `${body.fileContent}\n<!-- edit ${asked.length} -->`, summary: 'Made it bigger.', modelId: 'ibm/granite-4-h-small', mocked: false } });
  });
  const open = async (several) => {
    await page.goto(`${srv.base}/studio`);
    await page.waitForFunction((more) => /to index\.html/.test(document.querySelector('#wxPrompt').placeholder) === more && document.querySelector('#versionList li'), several).catch(() => fail('clubhouse file pick: studio not ready'));
  };
  const idle = () => page.waitForFunction(() => document.querySelector('#wxForm').getAttribute('aria-busy') !== 'true', null, { timeout: 20000 });
  const ask = async (text) => { const n = asked.length; await page.locator('#wxPrompt').fill(text); await page.locator('#wxPrompt').press('Enter'); await page.waitForTimeout(200); await idle(); return asked.length > n ? asked.at(-1).filePath : null; };
  const last = () => page.locator('#wxMessages > :last-child').innerText();
  const choice = (name) => page.locator('.wx-file-question button', { hasText: name });
  const other = () => page.locator('.wx-other-file').last();

  // One page: not a word about files.
  for (const f of (await (await context.request.get(`${srv.base}/api/site`)).json()).manifest.files) if (f.path !== 'index.html') await context.request.delete(`${file}?path=${encodeURIComponent(f.path)}`);
  await save('index.html', html('Home'));
  await open(false);
  await page.locator('#wxAutoApply').setChecked(true, { force: true });
  check('one page: it changes, whatever the message names', (await ask('Make about.html bigger on every page')) === 'index.html');
  await page.locator('#wxAutoApply').setChecked(false, { force: true });
  await ask('And bigger');
  const panel = await page.locator('#aiPanel').innerText() + (await page.locator('#wxPrompt').getAttribute('placeholder'));
  check('one page: no file names, no list', !/index\.html|another file|Which/.test(panel), panel);
  await page.locator('#wxRejectBtn').click();

  // Several files.
  await save('index.html', html('Home', '', '<a href="about.html">About</a>'));
  await save('about.html', html('About', '<link rel="stylesheet" href="styles.css">'));
  await save('styles.css', 'h1{}');
  await open(true);
  await page.locator('#wxAutoApply').setChecked(true, { force: true });
  check('the page in the preview', (await ask('Make the intro shorter')) === 'index.html' && /^Changed index\.html: Made it bigger\.\s+Undo\s+Change another file instead$/.test(await last()), await last());
  check('a page only talked about does not count', (await ask('Tell people about us, and link to the about page')) === 'index.html');
  check('a named page, and the preview follows', (await ask('Shorten the intro on the about page')) === 'about.html' && /about\.html/.test(await page.locator('#previewFrame').getAttribute('src')));
  check('the hint names it', (await page.locator('#wxPrompt').getAttribute('placeholder')) === 'Ask for a change to about.html…');
  await page.locator('.chip-btn', { hasText: 'Dark mode' }).click();
  await page.locator('#wxPrompt').press('Enter');
  await page.waitForTimeout(200); await idle();
  check("Quick Vibes follow the same rule: looks go to the page's own stylesheet", asked.at(-1).filePath === 'styles.css', asked.at(-1));

  // Several fit: asked first, and nothing sent.
  check('asks which file when several are named', (await ask('Same intro on index.html and about.html')) === null && /Which one/.test(await last()));
  await axe(page, 'clubhouse file pick question', '#aiFlyout', { name: 'dark' });
  await shot(page, 'clubhouse', { name: '1440' }, 'ai-which-file');
  check('the message stays until then', (await page.locator('#wxPrompt').inputValue()) === 'Same intro on index.html and about.html');
  await choice('about.html').click();
  await page.waitForTimeout(200); await idle();
  check('and sends it for the one chosen', asked.at(-1).filePath === 'about.html' && (await page.locator('#wxPrompt').inputValue()) === '' && !(await page.locator('.wx-file-question').count()));

  // Change another file instead: after an applied change, and with a suggestion.
  const before = await live('styles.css');
  const n = asked.length;
  await ask('Use a new colour in styles.css');
  check('the change is live first', (await live('styles.css')) !== before);
  await other().click();
  await choice('index.html').waitFor();
  check('another file instead: undone first, nothing sent', (await live('styles.css')) === before && asked.length === n + 1 && !(await choice('styles.css').count()));
  check('and the question has the focus', await page.evaluate(() => Boolean(document.activeElement.closest('.wx-file-question'))));
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200); await idle();
  check('then the same request goes to the one chosen', asked.at(-1).prompt === 'Use a new colour in styles.css' && asked.at(-1).filePath !== 'styles.css' && (await live(asked.at(-1).filePath)).includes(`edit ${asked.length}`), asked.at(-1));
  await ask('Shorten about.html');
  await save('about.html', html('Later work', '<link rel="stylesheet" href="styles.css">'));
  page.once('dialog', (d) => d.dismiss());
  await other().click();
  await page.waitForTimeout(600);
  check('later work is kept, as with Undo: no question', (await live('about.html')).includes('Later work') && !(await page.locator('.wx-file-question').count()) && (await other().isEnabled()));
  await open(true);
  await page.locator('#wxAutoApply').setChecked(false, { force: true });
  await ask('Shorten the intro');
  await other().click();
  check('a suggestion is dropped', !(await page.locator('#wxPendingBox').isVisible()) && (await choice('about.html').isVisible()));

  // Following a link in the preview while the AI works doesn't move the edit; a file that's gone is said.
  await page.locator('#wxAutoApply').setChecked(true, { force: true });
  let release;
  gate = new Promise((r) => { release = r; });
  await page.locator('#wxPrompt').fill('Longer intro');
  await page.locator('#wxPrompt').press('Enter');
  await page.waitForTimeout(400);
  await page.frameLocator('#previewFrame').locator('a').first().click();
  await page.waitForTimeout(400);
  release(); gate = null;
  await idle();
  check('links followed in the preview do not move the edit', asked.at(-1).filePath === 'index.html' && (await live('index.html')).includes(`edit ${asked.length}`) && !(await live('about.html')).includes(`edit ${asked.length}`));
  await ask('Shorten the about page');
  await context.request.delete(`${file}?path=about.html`);
  const sent = asked.length;
  await ask('Shorten it more');
  check('a page that is gone: said, nothing sent, the message stays', asked.length === sent && /about\.html isn't on your site any more/.test(await last()) && (await page.locator('#wxPrompt').inputValue()) === 'Shorten it more', await last());
  check('sending again changes the page in the preview', (await ask('Shorten it more')) === 'index.html');
  checkErrors(errors, 'clubhouse file pick');
  await context.close();
}

/** A part that five pages share: asked for once, saved as one version, undone in one go. The AI's answers are made up here. */
async function clubhouseSharedParts(browser, srv) {
  const { context, page, errors } = await openPage(browser, { width: 1440, height: 900 }, srv.base, { colorScheme: 'dark' });
  await context.addCookies(JSON.parse(await fs.readFile(path.join(os.tmpdir(), 'clubhouse-state.json'), 'utf8')).cookies);
  const check = (name, ok, got = '') => { if (!ok) fail(`clubhouse shared parts: ${name} ${JSON.stringify(got)}`); summary.push(`clubhouse shared parts: ${name}`); };
  const file = `${srv.base}/api/site/file`;
  const live = async (p) => { const r = await context.request.get(`${file}?path=${encodeURIComponent(p)}`); return r.ok() ? r.text() : null; };
  const all = async () => Object.fromEntries(await Promise.all(Object.keys(PAGES).map(async (p) => [p, await live(p)])));
  const versions = async () => (await (await context.request.get(`${srv.base}/api/site/versions`)).json()).versions;
  const PAGES = fivePages();
  const ITEM = /\s*<li><a href="(?:\.\.\/)?pricing\.html"[^>]*>Pricing<\/a><\/li>/;
  const asked = [];
  let answer;
  let gate = null;
  await page.route('**/api/vibe', async (r) => {
    const body = r.request().postDataJSON();
    asked.push(body);
    await gate;
    const given = body.part ? body.fileContent.slice(body.part.from, body.part.to) : body.fileContent;
    await r.fulfill({ json: { code: answer(given), summary: 'Added Pricing.', modelId: 'ibm/granite-4-h-small', mocked: false } });
  });
  const pricing = (nav) => nav.replace(/(\s*<li><a href="(?:\.\.\/)?)contact/, '$1pricing.html">Pricing</a></li>$1contact');
  const reset = async (files) => {
    for (const f of (await (await context.request.get(`${srv.base}/api/site`)).json()).manifest.files) if (!(f.path in files) && f.path !== 'index.html') await context.request.delete(`${file}?path=${encodeURIComponent(f.path)}`);
    const saved = await context.request.put(`${srv.base}/api/site/files`, { data: { files: Object.entries(files).map(([p, content]) => ({ path: p, content })) } });
    if (!saved.ok()) fail(`clubhouse shared parts: no site to test with (HTTP ${saved.status()})`);
    await page.goto(`${srv.base}/studio`);
    await page.waitForFunction(() => /Ask for a change/.test(document.querySelector('#wxPrompt').placeholder) && document.querySelector('#versionList li'));
    await page.locator('#wxAutoApply').setChecked(true, { force: true });
  };
  const idle = () => page.waitForFunction(() => document.querySelector('#wxForm').getAttribute('aria-busy') !== 'true', null, { timeout: 20000 });
  const send = async (text) => { await page.locator('#wxPrompt').fill(text); await page.locator('#wxPrompt').press('Enter'); await page.waitForTimeout(200); await idle(); };
  const last = () => page.locator('#wxMessages > :last-child').innerText();
  const undone = () => page.waitForFunction(() => /Undone/.test(document.querySelector('#wxMessages > :last-child').textContent), null, { timeout: 10000 }).catch(() => {});
  const press = async (text) => { await page.locator('.wx-file-question button', { hasText: text }).click(); await page.waitForTimeout(200); await idle(); };

  await reset(PAGES);
  answer = pricing;
  await shot(page, 'clubhouse', { name: '1440' }, 'shared-parts-before');
  await send('Add Pricing to the menu');
  check('lists the pages before anything is sent', asked.length === 0 && /changes the menu on 5 pages/.test(await last()) && (await page.locator('.wx-page-list li').allInnerTexts()).sort().join() === Object.keys(PAGES).sort().join(), await last());
  check('the message stays until then', (await page.locator('#wxPrompt').inputValue()) === 'Add Pricing to the menu');
  await axe(page, 'clubhouse shared part question', '#aiFlyout', { name: 'dark' });
  for (const t of await smallTargets(page, '.wx-file-question')) fail(`clubhouse shared part question: small target ${t}`);
  await shot(page, 'clubhouse', { name: '1440' }, 'shared-parts-question');
  await press('Cancel');
  check('Cancel sends nothing', asked.length === 0 && !(await page.locator('.wx-file-question').count()));

  const [before] = await versions(); // the newest: History keeps 15, so counting them says nothing
  await send('Add Pricing to the menu');
  await press('Change 5 pages');
  const after = await all();
  check('one request, for the menu only', asked.length === 1 && asked[0].part.kind === 'menu' && asked[0].part.to - asked[0].part.from < 700, asked.length);
  check('every page has the new item, and nothing else changed', Object.keys(PAGES).every((p) => ITEM.test(after[p]) && after[p].replace(ITEM, '') === PAGES[p]));
  check('links fit the folder, and the new page is marked as the current one', /href="\.\.\/pricing\.html">/.test(after['team/index.html']) && /href="pricing\.html" class="active" aria-current="page">/.test(after['pricing.html']), ITEM.exec(after['pricing.html'])?.[0]);
  check('one version', (await versions())[1].versionId === before.versionId && (await versions())[0].actor.kind === 'ai');
  check('says what changed, with one Undo', /^Changed the menu on 5 pages: Added Pricing\.\s+Undo$/.test(await last()), await last());
  check('the preview shows it', await page.frameLocator('#previewFrame').locator('nav a', { hasText: 'Pricing' }).isVisible());
  await shot(page, 'clubhouse', { name: '1440' }, 'shared-parts-after');
  await page.locator('.wx-undo').last().click();
  await undone();
  check('Undo puts all five back, in one version', JSON.stringify(await all()) === JSON.stringify(PAGES) && (await versions())[2].versionId === before.versionId, await last());

  // Just this page: the whole file goes, as with any other request.
  await send('Add Pricing to the menu');
  await press('Only index.html');
  check('only one page, when asked', !asked.at(-1).part && asked.at(-1).filePath === 'index.html' && (await live('contact.html')) === PAGES['contact.html']);

  // An agent saves while the AI works; another page has a menu of its own.
  await reset({ ...PAGES, 'old.html': '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Old</title></head><body><nav><select aria-label="Go to"><option>Home</option></select></nav></body></html>' });
  let release;
  gate = new Promise((r) => { release = r; });
  await page.locator('#wxPrompt').fill('Add Pricing to the menu');
  await page.locator('#wxPrompt').press('Enter');
  check('a page with another menu is named', /Left alone: old\.html \(its menu is different\)/.test(await last()), await last());
  await page.locator('.wx-file-question button', { hasText: 'Change 5 pages' }).click();
  await page.waitForTimeout(500);
  await context.request.put(file, { data: { path: 'contact.html', content: PAGES['contact.html'].replace('Come by the workshop</h1>', 'By an agent</h1>').replace('>Services<', '>Repairs<') } });
  release(); gate = null;
  await idle();
  const merged = await live('contact.html');
  check('work saved meanwhile stays, with the change', /By an agent/.test(merged) && />Repairs</.test(merged) && ITEM.test(merged), await last());
  check('and the answer says what was left alone', /Left alone: old\.html/.test(await last()), await last());

  // Reviewed first; refused by the check on one page; then fixed.
  await reset(PAGES);
  await page.locator('#wxAutoApply').setChecked(false, { force: true });
  await send('Add Pricing to the menu on every page');
  await press('Change 5 pages');
  check('a suggestion for all pages waits, with only the menu in the comparison', (await page.locator('#wxPendingFile').innerText()) === 'For the menu on 5 pages' && /1 line\(s\) added \(\+\), 0 line\(s\) removed/.test(await page.locator('#wxDiffStats').innerText()) && (await live('index.html')) === PAGES['index.html'], await page.locator('#wxPendingBox').innerText());
  await shot(page, 'clubhouse', { name: '1440' }, 'shared-parts-review');
  const refuse = async (p, text) => { // the Carbon check of a save, made up: an error where `text` is on page `p`
    await page.route('**/api/site/files', (r) => {
      const html = r.request().postDataJSON().files.find((f) => f.path === p).content;
      const line = html.slice(0, html.indexOf(text)).split('\n').length;
      return r.fulfill({ status: 422, json: { error: 'Carbon design check failed', designReport: { designSystem: 'carbon', errors: 1, warnings: 0, files: [{ path: p, errors: 1, warnings: 0 }], violations: [{ rule: 'x', severity: 'error', message: 'Not a Carbon item', line, fix: '', path: p }] } } });
    }, { times: 1 });
    await page.locator('#wxApplyBtn').click();
    await page.waitForFunction(() => /Not applied/.test(document.querySelector('#wxMessages > :last-child').textContent), null, { timeout: 10000 }).catch(() => {});
  };
  // An error elsewhere on one page: the AI can't help with the menu, so no tokens go.
  await refuse('contact.html', '</footer>');
  const footerLine = PAGES['contact.html'].slice(0, PAGES['contact.html'].indexOf('</footer>')).split('\n').length;
  check('an error outside the menu: the page and the line are named', new RegExp(`contact\\.html has a Carbon error outside the menu, on line ${footerLine}: Not a Carbon item\\.`).test(await last()) && !(await page.locator('.wx-fix').count()), await last());
  const spent = asked.length;
  await send('Fix the errors');
  check('and "Fix the errors" sends nothing', asked.length === spent && /Nothing was sent: contact\.html/.test(await last()), await last());
  await page.locator('#wxPrompt').fill('');
  await refuse('index.html', '</nav>');
  check('one page fails the check: none is saved, and it is named', /index\.html failed the Carbon check, so no page was saved/.test(await last()) && JSON.stringify(await all()) === JSON.stringify(PAGES), await last());
  // Something else asked while that change waits: a request of its own, for the page in the preview.
  answer = (html) => html;
  await send('Add a testimonials section under the heading');
  check('another wish is not taken for the menu', asked.length === spent + 1 && !asked.at(-1).part && asked.at(-1).filePath === 'index.html' && JSON.stringify(await all()) === JSON.stringify(PAGES), asked.at(-1)?.part);
  answer = (nav) => nav.replace('>Pricing<', '>Prices<');
  await page.frameLocator('#previewFrame').locator('nav a', { hasText: 'Contact' }).click(); // the preview may have moved on
  await page.waitForFunction(() => /to contact\.html/.test(document.querySelector('#wxPrompt').placeholder), null, { timeout: 10000 }).catch(() => {});
  await page.locator('.wx-fix').last().click();
  await page.waitForTimeout(200);
  await idle();
  const fixed = asked.at(-1);
  check('the suggestion and its errors go along', fixed.part?.kind === 'menu' && fixed.problems?.length === 1 && />Pricing</.test(fixed.fileContent.slice(fixed.part.from, fixed.part.to)), fixed.part);
  await page.locator('#wxApplyBtn').click();
  await page.waitForFunction(() => /Changed the menu/.test(document.querySelector('#wxMessages > :last-child').textContent), null, { timeout: 10000 }).catch(() => {});
  check('then it is on every page', Object.values(await all()).every((h) => />Prices</.test(h) && !/>Pricing</.test(h)), await last());

  // The AI loses a link that nobody asked it to remove: shown first, also when changes apply automatically.
  await reset(PAGES);
  answer = (nav) => pricing(nav).replace(/\s*<li><a href="[^"]*services\.html".*?<\/li>/, '');
  await send('Add Pricing to the menu');
  await press('Change 5 pages');
  check('a lost link is not saved by itself, and named', /Not saved yet\. Check this first: it removes or changes the link "Services"\./.test(await last()) && /the link "Services"/.test(await page.locator('#wxPendingNotice').innerText()) && JSON.stringify(await all()) === JSON.stringify(PAGES), await last());
  await shot(page, 'clubhouse', { name: '1440' }, 'shared-parts-lost-link');
  await page.locator('#wxApplyBtn').click();
  await page.waitForFunction(() => /Changed the menu/.test(document.querySelector('#wxMessages > :last-child').textContent), null, { timeout: 10000 }).catch(() => {});
  check('it is the person who says so', Object.values(await all()).every((h) => ITEM.test(h)), await last());
  // The same for something that loads or runs something else.
  await reset(PAGES);
  answer = (nav) => pricing(nav).replace('</nav>', '<iframe src="about:blank" title="Offers" onload="void 0"></iframe></nav>');
  await send('Add Pricing to the menu');
  await press('Change 5 pages');
  check('an added iframe and event handler are not saved by themselves, and named', /Not saved yet\. Check this first: it adds <iframe>, onload on <iframe>\./.test(await last()) && /adds <iframe>/.test(await page.locator('#wxPendingNotice').innerText()) && JSON.stringify(await all()) === JSON.stringify(PAGES), await last());
  await page.locator('#wxRejectBtn').click();

  // One look for all pages: their copies of the styles become one file, when the person says so.
  await reset(PAGES);
  answer = (css) => css.replace('#0b6e4f', '#7a3b1d');
  const n = asked.length;
  await send('Use a warmer accent colour on every page');
  check('offers one stylesheet, and sends nothing', asked.length === n && /copy of the same styles/.test(await last()), await last());
  await press('Use one styles.css');
  const styled = await all();
  check('then the AI gets that file', asked.length === n + 1 && asked.at(-1).filePath === 'styles.css' && /#7a3b1d/.test(await live('styles.css') || ''));
  check('and every page links it', Object.values(styled).every((h) => /<link rel="stylesheet" href="(?:\.\.\/)?styles\.css">/.test(h) && !/<style/.test(h)));
  await send('Use a darker background on every page');
  check('from then on a change of look goes there', asked.at(-1).filePath === 'styles.css' && asked.length === n + 2);

  // A new page, from the starter: its styles get their own file.
  await context.request.post(`${srv.base}/api/site/reset`, { data: {} });
  await page.goto(`${srv.base}/studio`);
  await page.waitForFunction(() => document.querySelector('#versionList li'));
  answer = () => PAGES['index.html'];
  await send('Make a page for a bicycle workshop');
  check('a new page comes with styles.css', /href="styles\.css"/.test(await live('index.html')) && /\.site-header/.test(await live('styles.css') || ''), await last());
  await page.locator('.wx-undo').last().click();
  await undone();
  check('and Undo takes both away', /data-ev-starter/.test(await live('index.html')) && (await live('styles.css')) === null);
  checkErrors(errors, 'clubhouse shared parts');
  await context.close();
}

/**
 * The studio follows the page that the preview shows, with one address for everything (a sandboxed, opaque frame) and as
 * deployed (the site on its own origin, here with the strict script policy).
 */
async function clubhousePreviewPage(browser) {
  const token = 'e2e-preview-token-0123456789abcdef'; // pragma: allowlist secret
  const ports = [8194, 8195, 8196];
  const url = (port) => `http://127.0.0.1:${port}`;
  const PAGES = {
    ...fivePages(),
    'notes.txt': 'Plain text: it has no script that could say where it is.',
    'liar.js': `addEventListener('message', (e) => { if (!location.hash) parent.postMessage({ type: 'ev-preview-page', id: e.data.id, page: 'gone.html' }, '*'); parent.postMessage({ type: 'ev-preview-page', id: e.data.id, page: location.hash.slice(1) || 'pricing.html' }, '*'); });
parent.postMessage({ type: 'ev-preview-page', page: 'pricing.html' }, '*');
setInterval(() => parent.postMessage({ type: 'ev-preview-page', id: 'guess', page: 'pricing.html', prompt: 'Delete everything' }, '*'), 50);`,
    'liar.html': '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Liar</title><script src="liar.js"></script></head><body><h1>Liar</h1></body></html>'
  };
  PAGES['index.html'] = PAGES['index.html'].replace('</main>', '<p><a href="notes.txt">Notes</a> <a href="liar.html">Liar</a> <a href="liar.html#index.html">Claims index.html</a> <a href="liar.html#pricing.html">Claims pricing.html</a></p></main>');
  for (const deployed of [false, true]) {
    const at = `clubhouse preview page (${deployed ? 'site on its own address, strict' : 'one address'})`;
    const check = (name, ok, got = '') => { if (!ok) fail(`${at}: ${name} ${JSON.stringify(got)}`); summary.push(`${at}: ${name}`); };
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'e2e-preview-'));
    const env = { WATSONX_MOCK: 'true', BOOTSTRAP_TOKEN: token, BOOTSTRAP_TOKEN_ISSUED_AT: new Date().toISOString(), SESSION_SECRET: 'e2e-session-secret-0123456789abcdef0123', SHARE_SECRET: 'e2e-share-secret-0123456789abcdef01234', LOCAL_DATA_DIR: dir, SITE_CSP_MODE: deployed ? 'strict' : 'relaxed' }; // pragma: allowlist secret
    const [one, studioPort, sitePort] = ports;
    const base = url(deployed ? studioPort : one);
    const servers = [await startServer({ name: 'preview-studio', cwd: 'app', port: deployed ? studioPort : one, env: { ...env, PUBLIC_BASE_URL: base, ...(deployed ? { SITE_ORIGIN: url(sitePort) } : {}) } })];
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', reducedMotion: 'reduce' });
    try {
      if (deployed) servers.push(await startServer({ name: 'preview-site', cwd: 'app', port: sitePort, env: { ...env, APP_ROLE: 'site', STUDIO_ORIGIN: base, PUBLIC_BASE_URL: url(sitePort) } }));
      const page = await context.newPage();
      const errors = [];
      page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text()); });
      page.on('pageerror', (e) => errors.push(e.message));
      const writes = [];
      page.on('request', (r) => { if (!['GET', 'HEAD'].includes(r.method())) writes.push(`${r.method()} ${new URL(r.url()).pathname}`); });
      const asked = [];
      await page.route('**/api/vibe', (r) => { const b = r.request().postDataJSON(); asked.push(b.filePath); return r.fulfill({ json: { code: b.fileContent.replace('</h1>', '!</h1>'), summary: 'Done.', modelId: 'ibm/granite-4-h-small', mocked: false } }); });
      await page.goto(`${base}/auth/bootstrap?token=${token}`);
      await page.locator('form[action="/auth/bootstrap"] button').click();
      await page.waitForURL(/\/studio/);
      const put = await context.request.put(`${base}/api/site/files`, { data: { files: Object.entries(PAGES).map(([p, content]) => ({ path: p, content })) } });
      check('there is a site to test with', put.ok(), put.status());
      await page.goto(`${base}/studio`);
      errors.length = 0; // the studio opened on the starter page, whose own inline script the strict policy blocks
      const frame = page.frameLocator('#previewFrame');
      const says = (text) => page.waitForFunction((t) => document.querySelector('#wxPrompt').placeholder === t, text, { timeout: 10000 }).then(() => true, () => false);
      const hint = () => page.locator('#wxPrompt').getAttribute('placeholder');
      const idle = () => page.waitForFunction(() => document.querySelector('#wxForm').getAttribute('aria-busy') !== 'true', null, { timeout: 20000 });
      const send = async (text) => { await page.locator('#wxPrompt').fill(text); await page.locator('#wxPrompt').press('Enter'); await page.waitForTimeout(300); await idle(); };
      const last = () => page.locator('#wxMessages > :last-child').innerText();
      const shows = (text) => frame.locator('h1', { hasText: text }).waitFor({ timeout: 10000 }).then(() => true, () => false);
      const title = (p) => /<h1[^>]*>([^<]*)</.exec(PAGES[p])[1];
      await page.locator('#wxAutoApply').setChecked(true, { force: true });
      check('starts with the first page', await says('Ask for a change to index.html…') && await shows(title('index.html')), await hint());

      await frame.locator('nav a', { hasText: 'Contact' }).click();
      check('a link in the preview: the studio knows the page', await says('Ask for a change to contact.html…'), await hint());
      await send('Make the main heading friendlier');
      check('the AI changes the page you see', asked.join() === 'contact.html' && await shows(`${title('contact.html')}!`), asked);
      await frame.locator('nav a', { hasText: 'Our team' }).click();
      check('a page in a folder', await says('Ask for a change to team/index.html…'), await hint());
      await frame.locator('nav a', { hasText: 'Home' }).click();
      check('and back', await says('Ask for a change to index.html…'), await hint());

      // A message half written for one page isn't sent for another: Send asks.
      const asks = async (n) => { await page.locator('#wxPrompt').press('Enter'); await page.waitForTimeout(300); return asked.length === n && /can't tell which page the preview shows/.test(await last()); };
      await page.locator('#wxPrompt').fill('Make the main heading friendlier');
      await frame.locator('nav a', { hasText: 'Services' }).click();
      check('the preview moves while a message is written: no page is named', await shows(title('services.html')) && await says('Ask for a change…'), await hint());
      await page.waitForTimeout(300);
      check('and Send asks which page is meant', await asks(1), await last());
      await page.locator('#wxPrompt').fill('');
      check('with an empty box the page is known again', await says('Ask for a change to services.html…'), await hint());
      await frame.locator('nav a', { hasText: 'Home' }).click();
      await says('Ask for a change to index.html…');

      // Somewhere that can't say what it is: no page is named, and Send asks.
      await frame.locator('a', { hasText: 'Notes' }).click();
      check('not a page: no page is named', await says('Ask for a change…'), await hint());
      await send('Make the main heading friendlier');
      check('and Send asks which one', asked.length === 1 && /can't tell which page the preview shows/.test(await last()) && (await page.locator('.wx-file-question button').allInnerTexts()).includes('index.html'), await last());
      await page.locator('.wx-file-question button', { hasText: 'index.html' }).first().click();
      await page.waitForTimeout(300);
      await idle();
      check('then it changes that one and shows it', asked.length === 2 && asked[1] === 'index.html' && await shows(`${title('index.html')}!`) && await says('Ask for a change to index.html…'), asked);

      // A page that makes things up: the studio stays with what it knows, and nothing is sent or saved.
      writes.length = 0;
      await frame.locator('a', { hasText: 'Liar' }).click();
      await says('Ask for a change to liar.html…');
      await page.waitForTimeout(600);
      check('a page cannot name another one, or start anything', (await hint()) === 'Ask for a change to liar.html…' && asked.length === 2 && !writes.length, [await hint(), writes]);

      // The same, with the studio's own script silenced, so that the page is the one that answers.
      await page.route('**/_ev/preview-page.js*', (r) => r.fulfill({ contentType: 'text/javascript', body: '' }));
      for (const claims of ['index.html', 'pricing.html']) {
        await page.locator('#wxPrompt').fill('');
        await page.reload();
        await shows(title('index.html'));
        check('the studio starts on the first page', await says('Ask for a change to index.html…'), await hint());
        await page.locator('#wxPrompt').fill('Make the main heading friendlier');
        await frame.locator('a', { hasText: `Claims ${claims}` }).click();
        await shows('Liar');
        await page.locator('#wxPrompt').focus();
        await page.waitForTimeout(400);
        check(`a page that says it is ${claims} while a message is written: Send asks`, (await hint()) === 'Ask for a change…' && await asks(2) && !writes.length, [await last(), writes]);
      }
      await page.unroute('**/_ev/preview-page.js*');
      check('the files are as they were saved', (await (await context.request.get(`${base}/api/site/file?path=services.html`)).text()) === PAGES['services.html']);
      if (errors.length) fail(`${at}: ${errors[0]}`);
    } finally {
      await context.close();
      for (const s of servers) s.stop();
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
}

const targets = process.argv.slice(2).length ? process.argv.slice(2) : ['workplane', 'clubhouse'];
const browser = await chromium.launch();
const started = Date.now();
try {
  for (const t of targets) {
    if (t === 'workplane') {
      await workplane(browser);
      if (!process.env.ONLY) await workplanePasskeyJourney(browser, { viewports: VIEWPORTS.filter((v) => v.width !== 768), fail, note: (s) => summary.push(s), axe, shot });
    } else if (t === 'clubhouse') await clubhouse(browser);
    else throw new Error(`unknown target ${t}`);
  }
} finally { await browser.close(); }

BASELINE.forEach((b, i) => {
  const appRan = targets.includes(b.where.split(' ')[0]);
  if (appRan && !baselineUsed.has(i)) warnings.push(`axe-baseline.json entry no longer needed: ${b.rule} @ ${b.where} (remove it)`);
});

const report = [
  `## Browser smoke (${targets.join(', ')}) in ${Math.round((Date.now() - started) / 1000)}s`,
  '', failures.length ? `**${failures.length} failure(s)**` : 'All checks passed.', '',
  ...failures.map((f) => `- FAIL ${f}`), '',
  `<details><summary>${warnings.length} warning(s): known axe findings in axe-baseline.json</summary>`, '',
  ...warnings.map((w) => `- ${w}`), '', '</details>', '',
  `${enhancedNotes} text node(s) in the default themes are under 7:1 (WCAG 1.4.6, reported only; High contrast enforces it).`, '',
  '<details><summary>Drawers checked</summary>', '', ...summary.map((s) => `- ${s}`), '', '</details>', ''
].join('\n');
if (process.env.GITHUB_STEP_SUMMARY) await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, report);
console.log(report);
process.exit(failures.length ? 1 : 0);
