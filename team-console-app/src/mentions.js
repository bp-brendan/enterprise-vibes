/**
 * "@" mentions in Ask: the page sends [{ type, id, label }] and the server looks each one up in what this person can
 * already see (the role-filtered workspace context), then adds a short, safe description to that one question.
 * Unknown or hidden objects are dropped silently. People are described by name and role only, never by email.
 */
import { httpError } from './errors.js';
import { redactSecrets } from './attachments.js';

export const MAX_MENTIONS = 8;
export const MENTION_TYPES = ['project', 'output', 'app', 'skill', 'person', 'shortcut', 'catalog'];

const clip = (v, n = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** Validate the request's mention list (shape only). */
export function cleanMentions(raw) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw httpError(400, 'mentions must be a list.');
  return raw
    .filter((m) => m && MENTION_TYPES.includes(m.type) && typeof m.id === 'string' && m.id.trim())
    .slice(0, MAX_MENTIONS)
    .map((m) => ({ type: m.type, id: m.id.trim().slice(0, 300), label: clip(m.label, 80) }));
}

/**
 * Describe each mention from `ctx` (gatherAgentContext for this person) and `members` (the team list). Returns
 * { resolved: [{ type, label }], block } where block is the text added to the question ('' when nothing resolved).
 */
export function resolveMentions(mentions, { ctx = {}, members = [], admin = false } = {}) {
  const cfg = ctx.consoleConfig || {};
  const projects = Array.isArray(ctx.projects) ? ctx.projects : [];
  const lines = [];
  const resolved = [];
  const add = (type, label, text) => {
    resolved.push({ type, label });
    lines.push(`- ${text}`);
  };
  for (const m of mentions) {
    if (m.type === 'project') {
      const p = projects.find((x) => x.id === m.id);
      if (p) add('project', p.name, `Project ${clip(p.name, 80)}: ${[p.region, p.statusLabel || p.status].filter(Boolean).join(', ')}${p.configCount ? `, ${p.configCount} configuration(s)` : ''}.`);
    } else if (m.type === 'output') {
      const cut = m.id.indexOf(':');
      const p = projects.find((x) => x.id === m.id.slice(0, cut));
      const o = p && (p.outputs || []).find((x) => x.key === m.id.slice(cut + 1));
      if (o && !o.sensitive) add('output', o.key, `Output ${clip(o.key, 80)} of project ${clip(p.name, 80)}: ${clip(o.value, 300)}`);
    } else if (m.type === 'app') {
      const a = (cfg.apps || []).find((x) => x.id === m.id && (admin || x.visibility !== 'excluded'));
      if (a) add('app', a.name, `App ${clip(a.name, 80)}: ${clip(a.url, 200)}${a.description ? ` (${clip(a.description)})` : ''}`);
    } else if (m.type === 'skill') {
      const s = (ctx.skills || []).find((x) => x.name === m.id && (admin || x.visibility !== 'admin'));
      if (s) add('skill', s.name, `Team skill /${s.name}${s.summary ? `: ${clip(s.summary)}` : ''}`);
    } else if (m.type === 'person') {
      const p = (members || []).find((x) => String(x.email || '').toLowerCase() === m.id.toLowerCase());
      const name = clip(p?.name || '', 80);
      if (p && name) add('person', name, `Teammate ${name} (${p.role === 'admin' ? 'Admin' : 'Member'} in this Teamspace).`);
    } else if (m.type === 'shortcut') {
      const sc = (cfg.shortcuts || []).find((x) => (x.id || x.url) === m.id && (admin || !x.adminOnly));
      if (sc) add('shortcut', sc.label, `Shortcut ${clip(sc.label, 80)}: ${clip(sc.url, 200)}`);
    } else if (m.type === 'catalog') {
      const cat = ctx.catalog || {};
      const o = [...(cat.privateOfferings || []), ...(cat.curatedOfferings || [])].find((x) => (x.id || x.name) === m.id);
      if (o) {
        const flavors = (o.flavors || o.variations || []).map((f) => f.label || f.name).filter(Boolean).slice(0, 5);
        add('catalog', o.label || o.name, `Team catalog item ${clip(o.label || o.name, 80)}${o.shortDescription || o.description ? `: ${clip(o.shortDescription || o.description)}` : ''}${flavors.length ? ` Variations: ${flavors.join(', ')}.` : ''}`);
      }
    }
  }
  if (!lines.length) return { resolved, block: '' };
  const block = `\n\nThe person mentioned these in the question (details from this Teamspace):\n${lines.join('\n')}`;
  return { resolved, block: redactSecrets(block).text };
}
