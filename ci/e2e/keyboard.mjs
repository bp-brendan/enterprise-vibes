// Keyboard, motion, reflow and forced-colors checks for Workplane (DEMO_MODE), complementing smoke.mjs (axe per
// theme, 44px targets, focus rings). CI only. Fails on any problem below; screenshots go to SCREENSHOT_DIR/keyboard.
//
// - Keyboard flows: every Home drawer opens from its button with Enter, focus moves in and stays in (Tab trap),
//   its main control works by keyboard, Escape closes and focus returns to the opener. Same for the view switcher
//   and Ask.
// - Header stability: switching Admin view ↔ User view moves no header control (±1 px).
// - Reduced motion: no animation or transition longer than 10 ms while the OS asks for reduced motion.
// - Reflow (WCAG 1.4.10): no sideways page scroll at 320 px (400% zoom) and 640 px (200%), drawer open or not.
// - Text spacing (1.4.12): with the WCAG spacing overrides, still no sideways page scroll.
// - Forced colors: focus rings stay visible (outline, not box-shadow) and screenshots are saved for review.
// - Home cards never trap scrolling: at 390 px the wheel over a card scrolls it to its end, then the page.
// - Drag reorder: dropping a project back on itself changes nothing; dropping it one slot on moves it by one.
// - Tabless drawers start at the standard gap under the header.
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { newPage, setWorkplaneTheme, startServer } from './lib.mjs';

const SHOTS = path.resolve(process.env.SCREENSHOT_DIR || 'screenshots', 'keyboard');
const failures = [];
const passes = [];
const fail = (m) => { failures.push(m); console.log(`FAIL ${m}`); };
const ok = (m) => { passes.push(m); console.log(`ok   ${m}`); };
const shot = async (page, name) => { await fs.mkdir(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
const active = (page) => page.evaluate(() => {
  const a = document.activeElement;
  return { id: a?.id || '', inDrawer: Boolean(a?.closest?.('#tc-drawer')), tag: a?.tagName, text: (a?.getAttribute('aria-label') || a?.textContent || '').trim().slice(0, 40) };
});
const drawerOpen = (page) => page.locator('#tc-drawer').isVisible();

async function home(browser, base, vp, opts = {}) {
  const ctx = await newPage(browser, vp, base, opts);
  await ctx.page.goto(`${base}/`, { waitUntil: 'networkidle' });
  await ctx.page.locator('#tc-hero-heading').waitFor({ state: 'visible' });
  return ctx;
}

/** Open a drawer by keyboard from `opener`, check focus and trap, run `main`, Escape, check focus returns. */
async function keyboardDrawer(page, name, opener, main, { open = null, returnTo = opener } = {}) {
  const before = failures.length;
  if (open) await open();
  else {
    await page.locator(opener).focus();
    await page.keyboard.press('Enter');
  }
  try { await page.locator('#tc-drawer').waitFor({ state: 'visible', timeout: 4000 }); } catch { fail(`${name}: Enter on ${opener} did not open the drawer`); return; }
  await page.waitForTimeout(350);
  if (!(await active(page)).inDrawer) fail(`${name}: focus did not move into the drawer`);
  for (let i = 0; i < 40; i += 1) await page.keyboard.press('Tab');
  if (!(await active(page)).inDrawer) fail(`${name}: Tab left the open drawer (no focus trap)`);
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('Shift+Tab');
  if (!(await active(page)).inDrawer) fail(`${name}: Shift+Tab left the open drawer`);
  if (main) await main().catch((e) => fail(`${name}: main action: ${e.message.split('\n')[0]}`));
  // Escape closes what's on top first (a listbox, a sub-view), then the drawer.
  for (let i = 0; i < 3 && (await drawerOpen(page)); i += 1) { await page.keyboard.press('Escape'); await page.waitForTimeout(350); }
  if (await drawerOpen(page)) { fail(`${name}: Escape did not close the drawer`); return; }
  const a = await active(page);
  const want = returnTo.startsWith('#') ? returnTo.slice(1) : '';
  if (want && a.id !== want) fail(`${name}: focus went to ${a.tag}#${a.id} "${a.text}" after closing, not back to ${returnTo}`);
  if (failures.length === before) ok(`${name}: keyboard open, trap, main action, Escape, focus back`);
}

/** Arrow keys on the drawer's first tab row select the next tab. */
async function arrowTabs(page) {
  const tab = page.locator('#tc-drawer [role="tab"][aria-selected="true"]').first();
  if (!(await tab.count())) throw new Error('no tab row');
  await tab.focus();
  const before = await tab.getAttribute('id');
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(250);
  const after = await page.evaluate(() => document.activeElement?.getAttribute('aria-selected') === 'true' && document.activeElement.id);
  if (!after || after === before) throw new Error('ArrowRight did not select the next tab');
}

async function keyboardFlows(browser, base) {
  const { context, page, errors } = await home(browser, base, { width: 1440, height: 900 });
  await keyboardDrawer(page, 'work-with-ai', '#tc-btn-connect-ai', () => arrowTabs(page));
  await keyboardDrawer(page, 'manage-apps', '#tc-btn-apps-picker', () => arrowTabs(page));
  await keyboardDrawer(page, 'start-a-project', '#tc-btn-new-project', () => arrowTabs(page));
  await keyboardDrawer(page, 'manage-team', '#tc-btn-team', async () => {
    await page.locator('#tc-drawer [role=tab][data-key="invite"]').focus();
    await page.keyboard.press('Enter');
    await page.locator('#tc-invite-email').waitFor({ state: 'visible' });
    if ((await active(page)).id !== 'tc-invite-email') throw new Error('Invite did not focus the Email field');
    await page.keyboard.type('new.person@workplane.example');
    await page.waitForTimeout(150);
    const opt = page.locator('[role="option"]', { hasText: 'New user: new.person@workplane.example' });
    if (!(await opt.isVisible())) throw new Error('no "New user" option for a new email');
    await page.keyboard.press('ArrowDown');
    if (!(await page.locator('#tc-invite-email').getAttribute('aria-activedescendant'))) throw new Error('ArrowDown did not move into the listbox');
    await page.keyboard.press('Escape'); // closes the listbox
    await page.keyboard.press('Escape'); // leaves Invite for People
    await page.waitForTimeout(150);
    if ((await page.locator('#tc-drawer [role=tab][data-key="people"]').getAttribute('aria-selected')) !== 'true') throw new Error('Escape did not return to People');
  });
  await keyboardDrawer(page, 'account', '#tc-user-avatar', async () => {
    const head = page.locator('#tc-profile-a11y > button');
    if ((await head.getAttribute('aria-expanded')) !== 'true') {
      await head.focus();
      await page.keyboard.press('Enter');
    }
    const sw = page.locator('#tc-profile-a11y input[role="switch"]');
    await sw.focus();
    await page.keyboard.press('Space');
    if ((await page.evaluate(() => localStorage.getItem('tc-keep-notifications'))) !== '1') throw new Error('Space on Keep notifications until dismissed did not turn it on');
    await page.keyboard.press('Space');
  });
  // Customize: the view switcher popover → Customize, all by keyboard. Focus returns to the switcher.
  await keyboardDrawer(page, 'customize', '#tc-role-chip', () => arrowTabs(page), {
    open: async () => {
      await page.locator('#tc-role-chip').focus();
      await page.keyboard.press('Enter');
      await page.locator('#tc-view-menu').waitFor({ state: 'visible' });
      for (let i = 0; i < 4; i += 1) {
        if (await page.evaluate(() => /Customize/.test(document.activeElement?.textContent || ''))) break;
        await page.keyboard.press('ArrowDown');
      }
      await page.keyboard.press('Enter');
    }
  });
  // Live architecture: project details → the Architecture preview, by keyboard; arrows pan, + zooms, Tab reaches the resources,
  // arrow keys move between them, Enter selects (the details panel fills), Escape clears.
  const openViewerByKeyboard = async () => {
    await page.locator('.tc-view-outputs-link >> nth=0').focus();
    await page.keyboard.press('Enter');
    const preview = page.locator('#tc-drawer .tc-arch-preview-btn').first();
    await preview.waitFor({ state: 'visible', timeout: 6000 });
    await preview.focus();
    await page.keyboard.press('Enter');
    await page.locator('#tc-drawer .tc-arch-canvas').waitFor({ state: 'visible', timeout: 6000 });
  };
  await keyboardDrawer(page, 'architecture', '.tc-view-outputs-link >> nth=0', async () => {
    const canvas = page.locator('#tc-drawer .tc-arch-canvas');
    await canvas.waitFor({ state: 'visible' });
    await canvas.focus();
    const transform = () => page.locator('#tc-drawer .tc-arch-world').evaluate((n) => n.style.transform);
    const t0 = await transform();
    await page.keyboard.press('ArrowRight');
    if ((await transform()) === t0) throw new Error('ArrowRight did not pan the diagram');
    const z0 = await page.locator('#tc-drawer .tc-arch-zoom').textContent();
    await page.keyboard.press('+');
    if ((await page.locator('#tc-drawer .tc-arch-zoom').textContent()) === z0) throw new Error('+ did not zoom in');
    await page.keyboard.press('Tab');
    const onNode = await page.evaluate(() => document.activeElement?.getAttribute('role') === 'button' && Boolean(document.activeElement.getAttribute('data-node-id')));
    if (!onNode) throw new Error('Tab from the canvas did not reach a resource');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(150);
    const title = await page.locator('#tc-drawer .tc-arch-inspect-title').textContent();
    if (title === 'Details') throw new Error('Enter on a resource did not show its details');
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(150);
    if (!(await page.evaluate(() => Boolean(document.activeElement?.getAttribute('data-node-id'))))) throw new Error('arrow keys lost focus from the resources');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    if ((await page.locator('#tc-drawer .tc-arch-inspect-title').textContent()) !== 'Details') throw new Error('Escape did not clear the selection');
  }, { open: openViewerByKeyboard, returnTo: '.tc-view-outputs-link >> nth=0' });
  checkErrors(errors, 'keyboard flows');
  await context.close();
}

/** The view switcher (a dialog popover) and Ask, by keyboard. */
async function headerAndAsk(browser, base) {
  const { context, page, errors } = await home(browser, base, { width: 1440, height: 900 });
  await page.locator('#tc-role-chip').focus();
  await page.keyboard.press('Enter');
  await page.locator('#tc-view-menu').waitFor({ state: 'visible' });
  const inMenu = await page.evaluate(() => Boolean(document.activeElement?.closest('#tc-view-menu')));
  if (!inMenu) fail('view switcher: focus did not move into the popover');
  const described = await page.evaluate(() => document.activeElement?.getAttribute('aria-describedby') === 'tc-view-desc' && Boolean(document.getElementById('tc-view-desc')?.textContent));
  if (!described) fail('view switcher: the focused option has no description (aria-describedby)');
  await page.keyboard.press('Escape');
  if ((await active(page)).id !== 'tc-role-chip') fail('view switcher: Escape did not return focus to the switcher');
  else ok('view switcher: keyboard open, described options, Escape returns focus');

  // Header stability: Admin view ↔ User view moves nothing (±1 px).
  const rects = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.tc-header button, .tc-header a')].filter((n) => n.offsetParent).map((n) => { const r = n.getBoundingClientRect(); return [n.id || n.className, [Math.round(r.left), Math.round(r.width)]]; })));
  const before = await rects();
  for (const target of ['User view', 'Admin view']) {
    await page.locator('#tc-role-chip').click();
    await page.locator('#tc-view-menu button', { hasText: target }).click();
    await page.waitForTimeout(900);
    await page.keyboard.press('Escape');
    const now = await rects();
    for (const [k, [x, w]] of Object.entries(before)) {
      if (!now[k]) continue; // an admin-only control keeps its slot invisibly; checked by position of the others
      if (Math.abs(now[k][0] - x) > 1 || Math.abs(now[k][1] - w) > 1) fail(`header: ${k} moved switching to ${target} (${x},${w} → ${now[k][0]},${now[k][1]})`);
    }
  }
  ok('header: switching views moves no header control');

  // Ask by keyboard: type, Enter, the answer drawer opens; Escape returns focus to the field.
  await page.locator('#tc-hero-input').focus();
  await page.keyboard.type('What needs attention?');
  await page.keyboard.press('Enter');
  try {
    await page.locator('#tc-drawer').waitFor({ state: 'visible', timeout: 4000 });
    await page.waitForTimeout(500);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(350);
    if ((await active(page)).id !== 'tc-hero-input') fail('ask: focus did not return to the Ask field');
    else ok('ask: Enter opens the answer, Escape returns focus');
  } catch { fail('ask: Enter did not open the answer drawer'); }
  // With nothing typed, Ask opens the chat ready to type and sends nothing.
  await page.locator('#tc-hero-input').fill('');
  const sentBefore = await page.evaluate(() => performance.getEntriesByType('resource').filter((r) => /\/api\/chat$/.test(r.name)).length);
  await page.locator('.tc-hero-submit').focus();
  await page.keyboard.press('Enter');
  try {
    await page.locator('#tc-drawer .tc-chat-composer-input').waitFor({ state: 'visible', timeout: 4000 });
    await page.waitForTimeout(500);
    const typing = await page.evaluate(() => document.activeElement?.classList.contains('tc-chat-composer-input'));
    const sentAfter = await page.evaluate(() => performance.getEntriesByType('resource').filter((r) => /\/api\/chat$/.test(r.name)).length);
    if (!typing) fail('ask: the empty Ask button opened the chat, but not ready to type');
    else if (sentAfter !== sentBefore) fail('ask: the empty Ask button sent a question');
    else ok('ask: with nothing typed, Ask opens the chat ready to type');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(350);
  } catch { fail('ask: with nothing typed, Ask did not open the chat'); }
  checkErrors(errors, 'header and ask');
  await context.close();
}

async function reducedMotion(browser, base) {
  const { context, page } = await home(browser, base, { width: 1440, height: 900 }, { reducedMotion: 'reduce' });
  await page.locator('#tc-btn-connect-ai').click();
  await page.waitForTimeout(60);
  const long = await page.evaluate(() => document.getAnimations().map((a) => a.effect?.getComputedTiming?.()).filter((t) => t && (t.duration > 10 || t.iterations === Infinity)).length);
  if (long) fail(`reduced motion: ${long} animation(s) or transition(s) still run longer than 10 ms`);
  else ok('reduced motion: drawers and Home have no motion');
  await context.close();
}

/** Viewer opened from project details: ×, Escape and Back return to the panel (scroll kept, focus on "Open full viewer"); zoom under 250ms, none under reduced motion. */
async function viewerReturn(browser, base) {
  for (const motion of ['no-preference', 'reduce']) {
    const { context, page } = await home(browser, base, { width: 1440, height: 900 }, { reducedMotion: motion });
    const openPanel = async () => {
      await page.locator('.tc-view-outputs-link:not([disabled]) >> nth=0').click();
      await page.locator('#tc-drawer .tc-arch-open-full').waitFor({ state: 'visible', timeout: 8000 });
    };
    const viaFull = async () => {
      await page.evaluate(() => { document.getElementById('tc-drawer-body').scrollTop = 40; });
      await page.locator('#tc-drawer .tc-arch-open-full').click();
      await page.locator('#tc-drawer .tc-arch-canvas').waitFor({ state: 'visible', timeout: 8000 });
      await page.waitForTimeout(30);
      const durs = await page.evaluate(() => document.getAnimations().filter((a) => a.effect?.target?.closest?.('.tc-arch-canvas, .tc-arch-preview')).map((a) => a.effect?.getComputedTiming?.().duration || 0).filter((d) => d > 10));
      if (motion === 'reduce' && durs.length) fail(`viewer zoom: ${durs.length} animation(s) under reduced motion`);
      if (durs.some((d) => d > 250)) fail(`viewer zoom: motion longer than 250ms (${Math.max(...durs)}ms)`);
      await page.waitForTimeout(300);
    };
    const back = async (label) => {
      await page.locator('#tc-drawer .tc-arch-open-full').waitFor({ state: 'visible', timeout: 8000 });
      await page.waitForTimeout(300);
      const st = await page.evaluate(() => ({ cls: document.activeElement?.classList.contains('tc-arch-open-full'), open: Boolean(document.querySelector('#tc-drawer .tc-arch-preview')) }));
      if (!st.open) fail(`viewer return (${motion}, ${label}): the project panel did not come back`);
      else if (!st.cls) fail(`viewer return (${motion}, ${label}): focus not on "Open full viewer"`);
      else ok(`viewer return (${motion}, ${label}): back to the project panel, focus restored`);
    };
    try {
      await openPanel();
      await viaFull(); await page.locator('#tc-drawer-close').click(); await back('×');
      await viaFull(); await page.keyboard.press('Escape'); await back('Escape');
      await viaFull(); await page.goBack(); await back('Back');
    } catch (e) { fail(`viewer return (${motion}): ${e.message.split('\n')[0]}`); }
    await context.close();
  }
}

/** Every element in a project tile stays inside the tile's content box (±1px) at 360/768/1024/1440. */
async function tileContainment(browser, base) {
  for (const width of [360, 768, 1024, 1440]) {
    const { context, page } = await home(browser, base, { width, height: 900 });
    await page.locator('.tc-project-card').first().waitFor({ state: 'visible', timeout: 8000 });
    const bad = await page.evaluate(() => [...document.querySelectorAll('.tc-project-card')].flatMap((card) => {
      const r = card.getBoundingClientRect();
      const cs = getComputedStyle(card);
      const right = r.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight);
      const left = r.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft);
      return [...card.querySelectorAll('*')].filter((n) => !n.closest('.tc-self-destruct, .tc-sr-only') && n.getClientRects().length)
        .map((n) => [n, n.getBoundingClientRect()]).filter(([, b]) => b.width && (b.right > right + 1 || b.left < left - 1))
        .map(([n, b]) => `${card.querySelector('.tc-project-name')?.textContent?.trim()}: ${n.className || n.tagName} ${Math.round(b.right - right)}px`);
    }));
    if (bad.length) fail(`project tile at ${width}px: ${bad.length} element(s) outside the content box (${bad.slice(0, 3).join('; ')})`);
    else ok(`project tile at ${width}px: everything inside the content box`);
    await context.close();
  }
}

async function reflowAndSpacing(browser, base) {
  for (const vp of [{ width: 320, height: 256, name: '400%' }, { width: 640, height: 480, name: '200%' }]) {
    const { context, page } = await home(browser, base, vp);
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const o1 = await overflow();
    if (o1 > 1) fail(`reflow ${vp.name}: Home scrolls sideways by ${o1}px at ${vp.width}px`);
    await page.locator('#tc-btn-connect-ai').click();
    await page.locator('#tc-drawer').waitFor({ state: 'visible' });
    const o2 = await page.evaluate(() => { const d = document.getElementById('tc-drawer-body'); return d.scrollWidth - d.clientWidth; });
    if (o2 > 1) fail(`reflow ${vp.name}: Work with AI scrolls sideways by ${o2}px`);
    await page.keyboard.press('Escape');
    // WCAG 1.4.12 overrides.
    await page.addStyleTag({ content: '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }' });
    await page.waitForTimeout(200);
    const o3 = await overflow();
    if (o3 > 1) fail(`text spacing ${vp.name}: Home scrolls sideways by ${o3}px`);
    await shot(page, `reflow-${vp.width}`);
    if (o1 <= 1 && o2 <= 1 && o3 <= 1) ok(`reflow and text spacing at ${vp.width}px`);
    await context.close();
  }
}

async function forcedColors(browser, base) {
  const { context, page, errors } = await home(browser, base, { width: 1440, height: 900 }, { forcedColors: 'active' });
  await shot(page, 'forced-colors-home');
  await page.locator('#tc-btn-team').focus();
  const ring = await page.evaluate(() => { const cs = getComputedStyle(document.activeElement); return cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2; });
  if (!ring) fail('forced colors: no visible outline on a focused header button');
  await page.keyboard.press('Enter');
  await page.locator('#tc-drawer').waitFor({ state: 'visible' });
  await page.waitForTimeout(300);
  await shot(page, 'forced-colors-team');
  const borders = await page.evaluate(() => getComputedStyle(document.getElementById('tc-drawer')).borderLeftStyle !== 'none');
  if (!borders) fail('forced colors: the drawer has no visible edge');
  checkErrors(errors, 'forced colors');
  if (ring && borders) ok('forced colors: rings and edges visible (screenshots saved)');
  await context.close();
}

/** Home cards never trap scrolling: a card scrolls to its end, then the page moves on. */
async function cardScroll(browser, base) {
  const { context, page } = await home(browser, base, { width: 390, height: 780 });
  for (const sel of ['#tc-notes-view', '#tc-status-stack']) {
    const card = page.locator(sel);
    await card.scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollTo(0, Math.max(0, window.scrollY - 40)));
    const box = await card.boundingBox();
    if (!box) { fail(`${sel}: not visible at 390px`); continue; }
    await page.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height / 2, 60));
    const scroller = await card.evaluate((n) => n.classList.contains('is-scroller'));
    const y0 = await page.evaluate(() => window.scrollY);
    for (let i = 0; i < 25; i += 1) { await page.mouse.wheel(0, 240); await page.waitForTimeout(30); }
    const end = await card.evaluate((n) => ({ atEnd: n.scrollTop + n.clientHeight >= n.scrollHeight - 2, top: n.scrollTop }));
    const y1 = await page.evaluate(() => window.scrollY);
    if (scroller && !end.atEnd) fail(`${sel}: the card did not scroll to its end`);
    if (y1 <= y0) fail(`${sel}: the page did not scroll on past the card (${scroller ? 'overflowing' : 'no overflow'})`);
    else ok(`${sel}: ${scroller ? 'scrolls to its end, then the page' : 'not a scroller: the page scrolls'}`);
  }
  await context.close();
}

async function dragReorder(browser, base) {
  const { context, page } = await home(browser, base, { width: 1440, height: 900 });
  const order = () => page.evaluate(() => [...document.querySelectorAll('#tc-projects-grid [data-drag-id]')].map((n) => n.dataset.dragId));
  const start = await order();
  if (start.length < 2) { fail('drag: fewer than two projects in demo data'); await context.close(); return; }
  const cards = page.locator('#tc-projects-grid [data-drag-id]');
  const head = (i) => cards.nth(i).locator('.tc-project-sub');
  await head(0).dragTo(head(0), { targetPosition: { x: 10, y: 5 } });
  await page.waitForTimeout(500);
  if ((await order()).join() !== start.join()) fail('drag: dropping a project back where it started changed the order');
  const b1 = await cards.nth(1).boundingBox();
  await head(0).dragTo(cards.nth(1), { targetPosition: { x: b1.width - 8, y: 20 } });
  await page.waitForTimeout(800);
  const moved = await order();
  if (moved[1] !== start[0] || moved[0] !== start[1]) fail(`drag: one slot on did not move it by one (${start.slice(0, 3)} → ${moved.slice(0, 3)})`);
  else ok('drag: drop back is a no-op, one slot on moves by one');
  const undo = page.locator('#tc-toast button', { hasText: 'Undo' });
  if (await undo.isVisible()) { await undo.click(); await page.waitForTimeout(800); if ((await order()).join() !== start.join()) fail('drag: Undo did not restore the order'); }
  else fail('drag: no "Moved · Undo" toast after a real move');
  await context.close();
}

/** Drawers without a tab row start at the drawer body's own top padding under the header (no empty tab gap). */
async function tablessGap(browser, base) {
  const { context, page } = await home(browser, base, { width: 1440, height: 900 });
  await page.evaluate(() => fetch('/api/demo/role', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'user' }) }));
  await page.evaluate(() => localStorage.setItem('tc-view', 'regular'));
  await page.reload({ waitUntil: 'networkidle' });
  for (const [name, sel] of [['start-a-project (member)', '#tc-btn-new-project'], ['account', '#tc-user-avatar'], ['manage-team (member)', '#tc-btn-team']]) {
    await page.locator(sel).click();
    await page.locator('#tc-drawer').waitFor({ state: 'visible' });
    await page.waitForTimeout(500);
    const g = await page.evaluate(() => {
      const head = document.querySelector('.tc-drawer-head').getBoundingClientRect().bottom;
      const body = document.getElementById('tc-drawer-body');
      const first = [...body.querySelectorAll('*')].find((n) => { const r = n.getBoundingClientRect(); return r.height > 0 && r.width > 0; });
      return { gap: first.getBoundingClientRect().top - head, pad: parseFloat(getComputedStyle(body).paddingTop) };
    });
    if (g.gap > g.pad + 6) fail(`${name}: ${Math.round(g.gap)}px gap under the header (standard ${Math.round(g.pad)}px)`);
    else ok(`${name}: content starts at the standard gap`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(350);
  }
  await page.evaluate(() => fetch('/api/demo/role', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'admin' }) }));
  await context.close();
}

function checkErrors(errors, label) { for (const e of errors.splice(0)) fail(`${label}: ${e}`); }

const srv = await startServer({ name: 'workplane-kb', cwd: 'team-console-app', port: 8194, env: { DEMO_MODE: 'true', WATSONX_MOCK: 'true' } });
const browser = await chromium.launch();
const started = Date.now();
try {
  await setWorkplaneTheme(srv.base, 'carbon-white');
  for (const step of [keyboardFlows, headerAndAsk, reducedMotion, viewerReturn, tileContainment, reflowAndSpacing, forcedColors, cardScroll, dragReorder, tablessGap]) {
    try { await step(browser, srv.base); } catch (e) { fail(`${step.name}: ${e.message.split('\n')[0]}`); }
  }
} finally { await browser.close(); srv.stop(); }

const report = [
  `## Keyboard, motion, reflow and forced colors (Workplane) in ${Math.round((Date.now() - started) / 1000)}s`, '',
  failures.length ? `**${failures.length} failure(s)**` : 'All checks passed.', '',
  ...failures.map((f) => `- FAIL ${f}`), '',
  '<details><summary>Checks passed</summary>', '', ...passes.map((p) => `- ${p}`), '', '</details>', ''
].join('\n');
if (process.env.GITHUB_STEP_SUMMARY) await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, report);
console.log(report);
process.exit(failures.length ? 1 : 0);
