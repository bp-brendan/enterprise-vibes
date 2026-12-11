// Carbon design-system mode: the single write gate shared by every HTML write path
// (studio PUT, HTML/ZIP upload, MCP write_file/upload_bundle, AI apply — all go through storage).
import { httpError } from '../errors.js';
import { responsiveViolations } from '../responsive.js';
import { CARBON_VERSION } from './manifest.js';
import { validateCarbon } from './validate.js';

export { validateCarbon } from './validate.js';
export { getCarbonTemplate, listCarbonTemplates } from './templates.js';
export { CARBON_VERSION } from './manifest.js';

export const DESIGN_SYSTEMS = ['none', 'carbon'];
export const DESIGN_ENFORCEMENTS = ['off', 'report', 'enforce'];

// Writes that restore known content rather than author new content are never blocked or checked.
const UNGATED_SOURCES = new Set(['restore', 'starter', 'starter-reset', 'catalog-initial-html', 'recovered']);

const HTML_RE = /\.html?$/i;
const REPORT = new WeakMap();

/** Returns the design report attached to a manifest returned by a storage write, or null. */
export function designReportOf(manifest) {
  return (manifest && typeof manifest === 'object' && REPORT.get(manifest)) || null;
}

/** Attaches a design report to a manifest object without serializing it into the stored manifest. */
export function attachDesignReport(manifest, report) {
  if (manifest && typeof manifest === 'object' && report) REPORT.set(manifest, report);
  return manifest;
}

/** Response fields for a write: { designReport } when a report exists, else {}. */
export function designFields(manifest) {
  const report = designReportOf(manifest);
  return report ? { designReport: report } : {};
}

export function normalizeDesignSystem(value) {
  const v = String(value || '').trim().toLowerCase();
  return DESIGN_SYSTEMS.includes(v) ? v : 'none';
}

export function normalizeDesignEnforcement(value) {
  const v = String(value || '').trim().toLowerCase();
  return DESIGN_ENFORCEMENTS.includes(v) ? v : 'report';
}

/**
 * @param {{ designSystem?: string, designEnforcement?: string }} config
 */
export function createDesignGate(config = {}) {
  const system = normalizeDesignSystem(config.designSystem);
  const enforcement = normalizeDesignEnforcement(config.designEnforcement);
  const active = system === 'carbon' && enforcement !== 'off';

  /**
   * Validates the HTML files among `entries` ([path, Buffer|string][]) being written.
   * report mode: returns a combined report. enforce mode: throws 422 (err.designReport) on any error.
   * Returns null when the gate is off, the source is ungated, or no HTML file is written.
   */
  function check(entries, { source } = {}) {
    if (UNGATED_SOURCES.has(source)) return null;
    // Without a design system, pages still get a report-only responsive check (warnings, never blocking).
    if (system === 'none') return responsiveReport(entries);
    if (!active) return null;
    const report = evaluate(entries);
    if (report && enforcement === 'enforce' && report.errors > 0) {
      const first = report.violations.find((v) => v.severity === 'error');
      const err = httpError(
        422,
        `Carbon design check failed (enforce mode): ${report.errors} error(s)${first ? `, e.g. ${first.path ? `${first.path} ` : ''}line ${first.line}: ${first.message}` : ''}. Nothing was saved.`
      );
      err.designReport = report;
      throw err;
    }
    return report;
  }

  /** Same report as check(), never throws; null when no HTML file is among entries or Carbon mode is off. */
  function evaluate(entries) {
    if (system !== 'carbon') return null;
    const htmlFiles = [];
    for (const [p, data] of entries) {
      if (HTML_RE.test(String(p))) htmlFiles.push([String(p), data]);
    }
    if (htmlFiles.length === 0) return null;

    const files = [];
    const violations = [];
    let errors = 0;
    let warnings = 0;
    for (const [p, data] of htmlFiles) {
      const text = Buffer.isBuffer(data) ? data.toString('utf8') : String(data ?? '');
      const r = validateCarbon(text, { mode: enforcement === 'enforce' ? 'enforce' : 'report', path: p });
      files.push({ path: p, ok: r.ok, errors: r.errors, warnings: r.warnings, components: r.stats.distinctComponents.length });
      errors += r.errors;
      warnings += r.warnings;
      for (const v of r.violations) if (violations.length < 300) violations.push(v);
    }
    return {
      designSystem: 'carbon',
      version: CARBON_VERSION,
      enforcement,
      ok: errors === 0,
      errors,
      warnings,
      files,
      violations
    };
  }

  /** Non-Carbon pages: viewport + fixed-width warnings. Null when every HTML file is fine. */
  function responsiveReport(entries) {
    const files = [];
    const violations = [];
    for (const [p, data] of entries) {
      if (!HTML_RE.test(String(p))) continue;
      const text = Buffer.isBuffer(data) ? data.toString('utf8') : String(data ?? '');
      const found = responsiveViolations(text, { path: String(p) });
      files.push({ path: String(p), ok: true, errors: 0, warnings: found.length, components: 0 });
      for (const v of found) if (violations.length < 300) violations.push(v);
    }
    if (violations.length === 0) return null;
    return { designSystem: 'none', check: 'responsive', enforcement: 'report', ok: true, errors: 0, warnings: violations.length, files, violations };
  }

  return { system, enforcement, active, check, evaluate };
}
