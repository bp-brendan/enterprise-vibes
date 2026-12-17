// Retrieval + prompt building for Carbon-grounded AI edits (watsonx.ai Granite) and agent tools.
import { CARBON_RESPONSIVE_PROMPT_RULE, RESPONSIVE_PROMPT_RULES } from '../responsive.js';
import { ASSET_BASE, CARBON_VERSION, TAGS, entryScript } from './manifest.js';
import { CORE_RULES, FAMILIES, findFamily } from './rules.js';
import { CARBON_TEMPLATES } from './templates.js';

const DEFAULT_FAMILIES = ['layout', 'button', 'ui-shell-header', 'text-input', 'tile', 'notification'];
const MIN_CARDS = 6;
const MAX_CARDS = 10;
const MAX_ATTRS_PER_TAG = 10;
// Attributes worth showing first on a component card.
const PRIORITY_ATTRS = new Set([
  'kind', 'size', 'type', 'label', 'label-text', 'title-text', 'legend-text', 'helper-text', 'placeholder', 'name', 'value',
  'href', 'title', 'subtitle', 'disabled', 'required', 'invalid', 'invalid-text', 'open', 'target', 'aria-label',
  'button-label-active', 'button-label-inactive', 'menu-bar-label', 'prefix', 'collapse-mode', 'is-sortable',
  'use-zebra-styles', 'page-size', 'total-items', 'current-index', 'orientation', 'checked', 'toggled', 'label-a', 'label-b',
  'min', 'max', 'step', 'rows', 'status', 'description', 'low-contrast', 'is-currentpage', 'selected', 'expanded', 'active'
]);

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Picks 6–10 component families relevant to the prompt and the current file:
 * families whose tags already appear in the file, then keyword matches in the prompt, then defaults.
 * @returns {Array<object>} family objects from rules.js
 */
export function selectFamilies(prompt, fileContent = '', { min = MIN_CARDS, max = MAX_CARDS } = {}) {
  const text = ` ${String(prompt || '').toLowerCase()} `;
  const file = String(fileContent || '');
  const scores = new Map();
  const bump = (id, n) => scores.set(id, (scores.get(id) || 0) + n);

  const presentTags = new Set((file.match(/<cds-[a-z0-9-]+/g) || []).map((t) => t.slice(1)));
  for (const fam of FAMILIES) {
    let present = 0;
    for (const tag of Object.keys(fam.tags)) if (presentTags.has(tag)) present += 1;
    if (present) bump(fam.id, 4 + present);
    for (const kw of fam.keywords) {
      if (new RegExp(`[^a-z]${escapeRe(kw)}(?:s|es)?[^a-z]`).test(text)) bump(fam.id, kw.includes(' ') ? 6 : 5);
    }
    for (const tag of Object.keys(fam.tags)) if (text.includes(tag)) bump(fam.id, 8);
  }
  if (/\b(form|sign ?up|register|contact|checkout|survey)\b/.test(text)) {
    for (const id of ['form', 'text-input', 'button', 'select', 'checkbox']) bump(id, 2);
  }
  if (/\b(dashboard|admin|console|app)\b/.test(text)) {
    for (const id of ['ui-shell-header', 'ui-shell-side-nav', 'tile', 'data-table']) bump(id, 2);
  }
  if (/\b(landing|marketing|home ?page|hero|product page)\b/.test(text)) {
    for (const id of ['layout', 'button', 'tile', 'accordion', 'link']) bump(id, 2);
  }

  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  const chosen = [];
  for (const id of ranked) if (chosen.length < max && !chosen.includes(id)) chosen.push(id);
  for (const id of DEFAULT_FAMILIES) if (chosen.length < min && !chosen.includes(id)) chosen.push(id);
  if (!chosen.includes('layout') && chosen.length < max) chosen.push('layout');
  return chosen.map((id) => FAMILIES.find((f) => f.id === id)).filter(Boolean);
}

function attrSummary(tag, rule) {
  const attrs = TAGS[tag]?.attrs || {};
  const names = Object.keys(attrs).filter((a) => !attrs[a].dep);
  const required = new Set([...(rule.required || []), ...(rule.name || []).filter((n) => n.startsWith('attr:')).map((n) => n.slice(5))]);
  names.sort((a, b) => (required.has(b) - required.has(a)) || (PRIORITY_ATTRS.has(b) - PRIORITY_ATTRS.has(a)));
  return names.slice(0, MAX_ATTRS_PER_TAG).map((a) => {
    const spec = rule.enums?.[a] ? { t: 'enum', v: rule.enums[a] } : attrs[a];
    if (spec.t === 'enum') return `${a}=${spec.v.filter(Boolean).join('|')}`;
    if (spec.t === 'boolean') return `${a}(bool)`;
    return a;
  });
}

/** Compact, model-facing card for one family (rules + attributes + canonical snippet). */
export function componentCard(family) {
  const lines = [`### ${family.title}`, `Use when: ${family.useWhen}`];
  if (family.avoidWhen) lines.push(`Avoid when: ${family.avoidWhen}`);
  for (const [tag, rule] of Object.entries(family.tags)) {
    const bits = [];
    if (rule.parents) bits.push(`parent: ${rule.parents.join('|')}`);
    if (rule.ancestors) bits.push(`inside: ${rule.ancestors.join('|')}`);
    if (rule.slot) bits.push(`slot="${rule.slot}"`);
    if (rule.required?.length) bits.push(`required: ${rule.required.join(', ')}`);
    if (rule.name) bits.push(`label via: ${rule.name.map((n) => n.replace(/^attr:/, '').replace(/^slot:/, 'slot ').replace(/^child:/, 'child ')).join(' or ')}`);
    const attrs = attrSummary(tag, rule);
    lines.push(`- <${tag}>${bits.length ? ` (${bits.join('; ')})` : ''}${attrs.length ? ` attrs: ${attrs.join(', ')}` : ''}`);
  }
  lines.push('```html', family.snippet, '```');
  return lines.join('\n');
}

/** Full JSON-friendly description of a family for MCP get_carbon_component. */
export function describeFamily(family) {
  return {
    id: family.id,
    title: family.title,
    useWhen: family.useWhen,
    avoidWhen: family.avoidWhen || null,
    tags: Object.entries(family.tags).map(([tag, rule]) => ({
      tag,
      description: TAGS[tag]?.d || '',
      script: entryScript(TAGS[tag]?.entry || ''),
      parents: rule.parents || null,
      ancestors: rule.ancestors || null,
      requiredChildren: rule.children || [],
      slot: rule.slot || null,
      requiredAttributes: rule.required || [],
      recommendedAttributes: rule.recommended || [],
      accessibleName: rule.name || null,
      notes: rule.notes || null,
      attributes: Object.fromEntries(
        Object.entries(TAGS[tag]?.attrs || {}).map(([name, spec]) => [
          name,
          rule.enums?.[name] ? { type: 'enum', values: rule.enums[name] } : { type: spec.t, ...(spec.v ? { values: spec.v } : {}), ...(spec.def ? { default: spec.def } : {}), ...(spec.dep ? { deprecated: spec.dep } : {}) }
        ])
      )
    })),
    snippet: family.snippet
  };
}

export function getCarbonComponent(name) {
  const fam = findFamily(name);
  return fam ? describeFamily(fam) : null;
}

export function listCarbonComponents() {
  return {
    version: CARBON_VERSION,
    assets: { css: `${ASSET_BASE}/carbon.css`, js: `${ASSET_BASE}/carbon.js` },
    families: FAMILIES.map((f) => ({ id: f.id, title: f.title, tags: Object.keys(f.tags), useWhen: f.useWhen })),
    otherVendoredTags: Object.keys(TAGS).filter((t) => !FAMILIES.some((f) => f.tags[t]))
  };
}

/** Suggests a starter template for a prompt (used when the AI starts a page from scratch). */
export function pickTemplateForPrompt(prompt) {
  const t = String(prompt || '').toLowerCase();
  if (/\b(table|list of|records|customers|users|orders|invoices|inventory|crm)\b/.test(t)) return 'data-table';
  if (/\b(form|sign ?up|register|contact|checkout|survey|application|request)\b/.test(t)) return 'form-page';
  if (/\b(dashboard|admin|console|monitor|metrics|kpi|analytics|ops)\b/.test(t)) return 'shell-dashboard';
  return 'landing';
}

/**
 * System prompt for Carbon mode. `families` from selectFamilies(). `piece`: the instructions for a request about one
 * piece that pages share, in place of those for a whole file.
 */
export function buildCarbonSystemPrompt({ targetPath, families, piece = null }) {
  const allowed = families.flatMap((f) => Object.keys(f.tags));
  const who = 'You are Enterprise Vibes AI, an expert front-end engineer building with the IBM Carbon Design System (Carbon Web Components) on IBM watsonx.ai.';
  if (piece) {
    return [
      who,
      ...piece,
      'Carbon rules (a validator checks every save):',
      ...CORE_RULES.slice(1).map((r, i) => `${i + 1}. ${r}`), // the first is about <head>
      `Use the Carbon components in the cards below (${allowed.join(', ')}) and components already in the piece. Never invent cds-* tags or attributes.`,
      '',
      'Component cards:',
      ...families.map(componentCard)
    ].join('\n');
  }
  return [
    who,
    `The user is editing "${targetPath}", a static HTML page. First say what you changed in one short sentence, with no heading or introduction. Then give ONE fenced \`\`\`html code block containing the COMPLETE updated file.`,
    'Carbon rules (a validator checks every save):',
    ...CORE_RULES.map((r, i) => `${i + 1}. ${r}`),
    `Use the Carbon components in the cards below (${allowed.join(', ')}), components already in the file, and plain semantic HTML (main, section, h1-h6, p, ul, form, div with Carbon grid classes). Never invent cds-* tags or attributes.`,
    'Responsive layout (also checked on save):',
    ...[...RESPONSIVE_PROMPT_RULES, CARBON_RESPONSIVE_PROMPT_RULE].map((r) => `- ${r}`),
    'Keep existing working sections and the Carbon <link>/<script> tags unless the user asks otherwise.',
    `Available templates if the user wants a fresh page: ${CARBON_TEMPLATES.map((t) => t.name).join(', ')}.`,
    '',
    'Component cards:',
    ...families.map(componentCard)
  ].join('\n');
}

/** Repair instruction listing the violations to fix (errors first, max 15). */
export function buildRepairPrompt(report, what = 'file') {
  const items = [...report.violations]
    .sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1))
    .slice(0, 15)
    .map((v) => `- [${v.severity}] line ${v.line}: ${v.message}${v.fix ? ` Fix: ${v.fix}` : ''}`);
  return [
    `The Carbon design validator found these problems in your ${what}:`,
    ...items,
    `Fix every error (and warnings where you can) without removing the requested changes. Say what you fixed in one short sentence, with no heading or introduction, then give ONE fenced \`\`\`html block with the COMPLETE corrected ${what}.`
  ].join('\n');
}
