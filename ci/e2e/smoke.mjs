// Headless browser smoke test for Teamspace (DEMO_MODE) and the Enterprise Vibes Clubhouse studio (local storage,
// mock watsonx.ai, one-time launch link). CI only: Playwright and axe-core are dev dependencies of ci/e2e, never of
// the apps. For each app and viewport (360, 768, 1440): load Home, open every drawer and its tabs, fail on console
// errors, uncaught page errors or serious/critical axe-core violations (WCAG 2.2 AA), controls under 44×44 px
// (2.5.5) and missing or covered focus rings (2.4.11/2.4.13), and save screenshots. Teamspace runs in light, dark and
// the High contrast theme, where axe's enhanced contrast rule (7:1, 1.4.6) also fails the run; the Clubhouse studio in
// light and dark. Keyboard flows, forced colors, reflow and text spacing are in keyboard.mjs.
//
//   node smoke.mjs [teamspace|clubhouse ...]     (default: both)
//   SCREENSHOT_DIR=shots  AXE_ALLOW=rule-id,rule-id (temporarily downgrade named axe rules to warnings)
//   THEMES=light,dark,high-contrast  VIEWPORTS=360,768,1440 (subsets for local runs)
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { AxeBuilder } from '@axe-core/playwright';
import { focusProblems, newPage as openPage, setTeamspaceTheme, smallTargets, startServer } from './lib.mjs';

const SHOTS = path.resolve(process.env.SCREENSHOT_DIR || 'screenshots');
const VP_ONLY = (process.env.VIEWPORTS || '').split(',').filter(Boolean);
const VIEWPORTS = [
  { name: '360', width: 360, height: 780 },
  { name: '768', width: 768, height: 1024 },
  { name: '1440', width: 1440, height: 900 }
].filter((v) => !VP_ONLY.length || VP_ONLY.includes(v.name));
const THEME_ONLY = (process.env.THEMES || '').split(',').filter(Boolean);
// Teamspace: the default theme in light and dark, and High contrast (held to 7:1 text contrast, WCAG 1.4.6).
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
async function drawer(page, { app, vp, theme, errors, name, open, root, close, reveal }) {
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
 * Panels don't jump and the page doesn't scroll behind them: toggling an app mid-list in Manage apps keeps that row's
 * top within 2px and the panel's scrollTop unchanged; wheeling past the end of the drawer, or over the backdrop,
 * never moves the page, and closing puts the page back exactly where it was.
 */
async function panelStability(page, vp, close) {
  const label = `teamspace ${vp.name} manage-apps stability`;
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
  // The click may scroll the opener clear of the sticky header first; the lock saves where the page was at open.
  const atOpen = locked.top ? Math.abs(parseFloat(locked.top)) : y0;
  if (Math.abs(yEnd - atOpen) > 1) fail(`${label}: closing the drawer didn't restore the page scroll (${atOpen} → ${yEnd})`);
  summary.push(`${label}: checked`);
}

/** The "/" skill type-ahead: rows at full height (no clipped slivers of the description), no list markers. */
async function skillPicker(page, at, vp) {
  await page.locator('#tc-hero-input').click();
  await page.keyboard.type('/');
  const list = page.locator('#tc-hero-form .tc-skill-picker:has([role="listbox"])');
  try { await list.waitFor({ state: 'visible', timeout: 3000 }); } catch { fail(`${at}: skill type-ahead did not open`); return; }
  await shot(page, 'teamspace', vp, 'light-skill-picker');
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
  await shot(page, 'teamspace', vp, 'light-ask-mentions');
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
  await shot(page, 'teamspace', vp, 'light-ask-attachments');
  await axe(page, `${at} ask attachments`, '.tc-hero-card');
  if (!(await page.locator('.tc-hero-card button[aria-label="Remove deploy.log"]').count())) fail(`${at}: chip has no labelled remove button`);
  await page.locator('#tc-hero-input').fill('Why did this fail?');
  await page.locator('#tc-hero-form .tc-hero-submit').click();
  await page.locator('.tc-chat-attach-note').first().waitFor({ timeout: 8000 }).catch(() => fail(`${at}: chat reply has no attachment note`));
  await shot(page, 'teamspace', vp, 'light-ask-attachments-chat');
  await axe(page, `${at} ask attachments chat`, '#tc-drawer');
  await page.locator('#tc-drawer-close').click();
  await page.locator('#tc-drawer').waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
}

async function teamspace(browser) {
  const srv = await startServer({ name: 'teamspace', cwd: 'team-console-app', port: Number(process.env.TS_PORT || 8191), env: { DEMO_MODE: 'true', WATSONX_MOCK: 'true' } });
  try {
    for (const theme of TS_THEMES) {
      await setTeamspaceTheme(srv.base, theme.theme);
      for (const vp of VIEWPORTS) {
        const { context, page, errors } = await openPage(browser, vp, srv.base, { colorScheme: theme.colorScheme });
        const at = `teamspace ${vp.name} ${theme.name}`;
        await page.goto(`${srv.base}/`, { waitUntil: 'networkidle' });
        await page.locator('#tc-hero-heading').waitFor({ state: 'visible' });
        await shot(page, 'teamspace', vp, `${theme.name}-home`);
        await axe(page, `${at} home`, undefined, theme);
        if (vp.name === '1440' && theme.name === 'light') for (const p of await focusProblems(page, 'body', 60)) fail(`${at} home: ${p}`);
        checkErrors(errors, `${at} home`);
        if (theme.name === 'light') { await skillPicker(page, at, vp); await askMentions(page, at, vp); await askAttachments(page, at, vp); }
        const close = async () => {
          await page.locator('#tc-drawer-close').click();
          await page.locator('#tc-drawer').waitFor({ state: 'hidden', timeout: 3000 }).catch(() => fail(`${at}: drawer did not close`));
        };
        const common = { app: 'teamspace', vp, theme, errors, root: '#tc-drawer', close };
        // Customize lives in the view menu (the role chip in the header).
        const customize = '#tc-view-menu button:has-text("Customize")';
        const revealViewMenu = async () => { await page.locator('#tc-role-chip').click(); return page.locator(customize).first(); };
        await drawer(page, { ...common, name: 'customize', open: customize, reveal: revealViewMenu });
        await drawer(page, { ...common, name: 'work-with-ai', open: '#tc-btn-connect-ai' });
        await drawer(page, { ...common, name: 'manage-team', open: '#tc-btn-team' });
        await drawer(page, { ...common, name: 'start-a-project', open: '#tc-btn-new-project' });
        await drawer(page, { ...common, name: 'manage-apps', open: '#tc-btn-apps-picker' });
        await drawer(page, { ...common, name: 'activity', open: '#tc-btn-activity' });
        await drawer(page, { ...common, name: 'account', open: '#tc-user-avatar' });
        await drawer(page, { ...common, name: 'project', open: '#tc-projects-grid .tc-view-outputs-link' });
        // Live architecture viewer: from a project tile's ⋯ menu (Diagram and List tabs are checked like any drawer).
        const revealArch = async () => { await page.locator('#tc-projects-grid .tc-project-more .tc-overflow-btn').first().click(); return page.locator('#tc-projects-grid [role="menuitem"]:has-text("View architecture")').first(); };
        await drawer(page, { ...common, name: 'architecture', open: '#tc-projects-grid [role="menuitem"]:has-text("View architecture")', reveal: revealArch });
        await drawer(page, { ...common, name: 'edit-shortcuts', open: '#tc-btn-edit-shortcuts' });
        if (theme.name === 'light') await panelStability(page, vp, close);
        await context.close();
      }
    }
  } finally { srv.stop(); }
}

async function clubhouse(browser) {
  const token = 'e2e-launch-token-0123456789abcdef';
  const srv = await startServer({
    name: 'clubhouse', cwd: 'app', port: 8192,
    env: { WATSONX_MOCK: 'true', BOOTSTRAP_TOKEN: token, SESSION_SECRET: 'e2e-session-secret-0123456789abcdef0123', PUBLIC_BASE_URL: 'http://127.0.0.1:8192' } // pragma: allowlist secret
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
      await page.locator('#uploadToggle').waitFor({ state: 'visible' });
      await shot(page, 'clubhouse', vp, `${theme.name}-home`);
      await axe(page, `${at} home`, undefined, theme);
      checkErrors(errors, `${at} home`);
      for (const [name, toggle, panel, menuLabel] of [
        ['upload', '#uploadToggle', '#uploadPanel', 'Upload'],
        ['code', '#codeToggle', '#codeFlyout', 'Code'],
        ['ai-builder', '#aiToggle', '#aiFlyout', 'AI builder'],
        ['share-export', '#shareToggle', '#sharePanel', 'Share & export']
      ]) {
        // Panels slide in with .is-open; on narrow screens the header buttons move into the ⋮ menu.
        const open = page.locator(`${panel}.is-open`);
        const close = async () => {
          // Escape closes a panel when focus is inside it; otherwise its own Close button (the toggle may sit in ⋮).
          await page.locator(`${panel} [data-close-flyout]`).first().focus().catch(() => {});
          await page.keyboard.press('Escape');
          if (await open.count()) await page.locator(`${panel} [data-close-flyout]`).first().click({ timeout: 3000 }).catch(() => {});
          await open.waitFor({ state: 'detached', timeout: 3000 }).catch(() => fail(`${at} ${name}: did not close`));
        };
        if (await open.count()) await close(); // e.g. Upload opens by itself on an empty site
        const reveal = async () => {
          if (await page.locator('#moreMenu.hidden').count()) await page.locator('#moreMenuBtn').click();
          return page.locator('#moreUtils button', { hasText: menuLabel }).first();
        };
        await drawer(page, { app: 'clubhouse', vp, theme, errors, name, open: toggle, root: `${panel}.is-open`, close, reveal });
      }
      await context.close();
    }
  } finally { srv.stop(); }
}

const targets = process.argv.slice(2).length ? process.argv.slice(2) : ['teamspace', 'clubhouse'];
const browser = await chromium.launch();
const started = Date.now();
try {
  for (const t of targets) {
    if (t === 'teamspace') await teamspace(browser);
    else if (t === 'clubhouse') await clubhouse(browser);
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
