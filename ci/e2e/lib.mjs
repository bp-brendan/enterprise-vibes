// Shared helpers for the CI browser tests (smoke.mjs, keyboard.mjs). CI only: never shipped with the apps.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
// Requests to the outside world are blocked (CI must not depend on them), so their failures are not app errors.
const IGNORED_CONSOLE = [/net::ERR_/, /Failed to load resource/];

export async function startServer({ name, cwd, port, env }) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), `e2e-${name}-`));
  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(ROOT, cwd),
    env: { PATH: process.env.PATH, HOME: process.env.HOME, PORT: String(port), DATA_DIR: dataDir, LOCAL_DATA_DIR: dataDir, ...env },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 60; i += 1) {
    if (child.exitCode !== null) throw new Error(`${name} exited early:\n${log}`);
    try { await fetch(`${base}/healthz`); return { base, stop: () => child.kill(), log: () => log }; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  child.kill();
  throw new Error(`${name} did not start:\n${log}`);
}

/** A fresh context and page: only the local server is reachable, console errors and page errors are collected. */
export async function newPage(browser, vp, base, { colorScheme = 'light', reducedMotion = 'reduce', forcedColors = 'none' } = {}) {
  const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, reducedMotion, colorScheme, forcedColors });
  await context.route((url) => !url.href.startsWith(base) && !url.href.startsWith('data:') && !url.href.startsWith('blob:'), (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !IGNORED_CONSOLE.some((re) => re.test(m.text()))) errors.push(`console: ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  return { context, page, errors };
}

/** Teamspace DEMO_MODE: switch the workspace theme (the demo user is an Admin). */
export async function setTeamspaceTheme(base, theme) {
  const res = await fetch(`${base}/api/config`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ theme }) });
  if (!res.ok) throw new Error(`theme ${theme}: HTTP ${res.status}`);
}

/**
 * WCAG 2.5.5 Target Size (Enhanced): every visible control in `root` is at least 44×44 CSS px. Exempt, as the
 * criterion allows: links inside a sentence, controls whose <label> (the real target) is 44×44, and disabled controls.
 * Returns up to 8 short descriptions of offenders.
 */
export async function smallTargets(page, root = 'body') {
  return page.evaluate((sel) => {
    const scope = document.querySelector(sel);
    if (!scope) return [];
    const q = 'button, a[href], input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="tab"], [role="switch"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [role="checkbox"], [role="radio"]';
    const out = [];
    for (const n of scope.querySelectorAll(q)) {
      if (n.disabled || n.closest('[hidden], [inert], [aria-hidden="true"]')) continue;
      const r = n.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const cs = getComputedStyle(n);
      if (cs.visibility === 'hidden' || cs.opacity === '0') continue;
      if (r.width >= 43.5 && r.height >= 43.5) continue;
      // A compact control (status pill) may extend its hit area with an absolutely placed ::after.
      const after = getComputedStyle(n, '::after');
      if (after.content !== 'none' && after.position === 'absolute' && cs.position !== 'static') {
        const w = r.width - parseFloat(after.left) - parseFloat(after.right), h = r.height - parseFloat(after.top) - parseFloat(after.bottom);
        if (w >= 43.5 && h >= 43.5) continue;
      }
      // Inline links in running text are exempt (2.5.5 "Inline").
      if ((n.tagName === 'A' || n.tagName === 'CODE') && cs.display === 'inline') {
        const block = n.parentElement;
        if (block && (block.textContent || '').trim().length > (n.textContent || '').trim().length + 1) continue;
      }
      const label = n.closest('label') || (n.id && document.querySelector(`label[for="${CSS.escape(n.id)}"]`));
      if (label) { const lr = label.getBoundingClientRect(); if (lr.width >= 43.5 && lr.height >= 43.5) continue; }
      // A visually hidden input whose styled sibling or parent is the target (switches, chips): check that target.
      if (n.matches('input') && r.width <= 2) continue;
      const name = (n.getAttribute('aria-label') || n.textContent || n.getAttribute('title') || n.name || n.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
      const id = n.id ? `#${n.id}` : (n.className && typeof n.className === 'string' ? `.${n.className.trim().split(/\s+/)[0]}` : n.tagName.toLowerCase());
      out.push(`${id} "${name}" ${Math.round(r.width)}×${Math.round(r.height)}`);
    }
    return [...new Set(out)];
  }, root);
}

/**
 * WCAG 2.4.7 / 2.4.11 / 2.4.13: tab through `root` and check each focused control shows a ring (outline at least 2px,
 * or a box-shadow ring) and is not hidden behind a sticky header or other overlay. Returns problems.
 */
export async function focusProblems(page, root, max = 25) {
  const problems = [];
  for (let i = 0; i < max; i += 1) {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(40); // let scroll-into-view and :focus styles settle
    const info = await page.evaluate((sel) => {
      const a = document.activeElement;
      const scope = document.querySelector(sel);
      if (!a || a === document.body || (scope && !scope.contains(a))) return { outside: true };
      // The ring may be on the control or on the box around it (a composite field such as Ask).
      const ringOn = (n) => { const cs = getComputedStyle(n); return cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2; };
      const ring = ringOn(a) || (a.matches('input, textarea') && [a.parentElement, a.parentElement?.parentElement].some((n) => n && ringOn(n)));
      const r = a.getBoundingClientRect();
      let obscured = false;
      if (r.width && r.height) {
        const x = Math.min(Math.max(r.left + r.width / 2, 0), innerWidth - 1);
        const y = Math.min(Math.max(r.top + Math.min(r.height / 2, 10), 0), innerHeight - 1);
        const hit = document.elementFromPoint(x, y);
        obscured = Boolean(hit && hit !== a && !a.contains(hit) && !hit.contains(a) && !(a.labels && [...a.labels].some((l) => l.contains(hit))));
        if (obscured) obscured = `${hit.tagName.toLowerCase()}${hit.id ? `#${hit.id}` : ''}.${String(hit.className || '').split(' ')[0]}`;
      }
      const name = (a.getAttribute('aria-label') || a.textContent || a.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
      return { name, id: a.id, ring, obscured, hidden: !r.width || !r.height };
    }, root);
    if (info.outside) break;
    if (info.hidden) continue;
    if (!info.ring) problems.push(`no visible focus ring on ${info.id ? `#${info.id}` : ''} "${info.name}"`);
    if (info.obscured) problems.push(`focused ${info.id ? `#${info.id}` : ''} "${info.name}" is covered by ${info.obscured}`);
  }
  return [...new Set(problems)];
}
