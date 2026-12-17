import { phraseParts } from '../../public/cardPhrases.js';
import { CARD_SOURCES, fieldsOf, stateFor } from '../../public/cardTypes.js';

const DAY = 86_400_000;
const same = (a, b) => (typeof a === 'string' && typeof b === 'string' ? a.trim().toLowerCase() === b.trim().toLowerCase() : a === b);

function inWindow(card, row, now) {
  const { time, ahead } = CARD_SOURCES[card.source];
  if (!card.within?.days || !time) return true;
  const at = Date.parse(row[time] || '');
  const reach = card.within.days * DAY;
  return Number.isFinite(at) && (ahead ? at >= now && at <= now + reach : at <= now && at >= now - reach);
}

function compare(by, kind) {
  return (a, b) => {
    const [x, y] = [a[by], b[by]];
    if (x == null || y == null) return x == null && y == null ? 0 : x == null ? 1 : -1; // missing values go last
    return kind === 'number' ? x - y : kind === 'time' ? Date.parse(x) - Date.parse(y) : String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' });
  };
}

/** Counts per group for a chart: dates by day with the empty days filled in, fixed values in their own order. */
function series(card, rows, now) {
  const field = fieldsOf(card.source)[card.group];
  const counts = new Map();
  const add = (k, n = 1) => counts.set(k, (counts.get(k) || 0) + n);
  if (field.kind === 'time') {
    const { ahead } = CARD_SOURCES[card.source];
    const days = Math.min(card.within?.days || 14, 31);
    for (let i = 0; i < days; i += 1) add(new Date(now + (ahead ? i : i - days + 1) * DAY).toISOString().slice(0, 10), 0);
    for (const r of rows) {
      const day = String(r[card.group] || '').slice(0, 10);
      if (counts.has(day)) add(day);
    }
    return [...counts].map(([label, value]) => ({ label, value }));
  }
  for (const r of rows) add(r[card.group] === true ? 'Yes' : r[card.group] === false ? 'No' : String(r[card.group] ?? 'Unknown'));
  const out = [...counts].map(([label, value]) => ({ label, value }));
  if (field.kind === 'enum') return out.sort((a, b) => field.values.indexOf(a.label) - field.values.indexOf(b.label));
  const top = out.sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
  return top.length <= 10 ? top : [...top.slice(0, 9), { label: 'Other', value: top.slice(9).reduce((n, g) => n + g.value, 0) }];
}

/**
 * A card's result from its source's rows. `data` is { rows, asOf, partial?, since?, unavailable? }: `partial` means some of it
 * couldn't be read, so a reassuring answer isn't safe and a good or neutral state becomes unknown.
 * `extra` are the filters a pin or a question added, for the chip's own words. Numbers are counted here, from Workplane's own data; nothing a model wrote gets in.
 */
export function runCard(card, data, { now = Date.now(), full = false, extra = null } = {}) {
  const base = { type: card.type, title: card.title, source: card.source, asOf: data.asOf || new Date(now).toISOString(), opens: { to: CARD_SOURCES[card.source].opens } };
  const isMicro = card.type === 'micro' && !full;
  const form = { showLabel: (card.fields || []).includes('label'), showValue: (card.fields || []).includes('value') };
  if (data.unavailable) return { ...base, unavailable: String(data.unavailable), ...(isMicro ? { ...form, state: 'unknown', word: 'Unknown', value: null } : {}) };
  const fields = fieldsOf(card.source);
  let rows = data.rows.filter((r) => Object.entries(card.where || {}).every(([k, v]) => (Array.isArray(v) ? v.some((x) => same(r[k], x)) : same(r[k], v))) && inWindow(card, r, now));
  const total = rows.length;
  const ids = [...new Set(rows.map((r) => r.projectId).filter(Boolean))];
  if (base.opens.to === 'projects') base.opens = ids.length === 1 ? { to: 'project', id: ids[0] } : { to: 'card' };
  // `since`: the source only reaches back that far, so an earlier window (or none) isn't fully covered.
  const partial = Boolean(data.partial || (data.since && (!card.within?.days || now - card.within.days * DAY < Date.parse(data.since))));
  if (partial) base.partial = true;
  if (data.missing) base.missing = data.missing;

  if ((card.type === 'number' || card.type === 'micro') && !full) {
    const measure = card.measure || 'count';
    const values = measure === 'count' ? null : rows.map((r) => r[measure]).filter((v) => typeof v === 'number' && Number.isFinite(v));
    const value = values === null ? total : values.length ? values.reduce((a, b) => a + b, 0) : null;
    const unit = fields[measure]?.unit || '';
    if (!isMicro) return { ...base, value, unit, caption: measure === 'count' ? '' : fields[measure].label };
    let found = stateFor(card, value);
    if (partial && (found.state === 'good' || found.state === 'neutral')) found = { state: 'unknown', word: 'Unknown' };
    const phrase = found.state !== 'unknown' && (form.showValue || card.phrase) ? phraseParts(card, value, extra) : null;
    return { ...base, ...form, value, unit, ...found, ...(phrase ? { phrase } : {}) };
  }
  if (card.type === 'chart' && !full) {
    const points = series(card, rows, now);
    return { ...base, style: card.style || 'bar', dates: fields[card.group].kind === 'time', groupLabel: fields[card.group].label, points: points.some((p) => p.value > 0) ? points : [], empty: card.empty || 'Nothing to show yet.' };
  }
  if (card.sort) rows = [...rows].sort((a, b) => compare(card.sort.by, fields[card.sort.by].kind)(a, b) * (card.sort.direction === 'desc' && a[card.sort.by] != null && b[card.sort.by] != null ? -1 : 1));
  // The full card behind a micro, number or chart: every field of its rows, as a table.
  const shown = full && !['list', 'table'].includes(card.type) ? Object.keys(fields) : card.fields;
  const limit = full ? 50 : card.limit || 5;
  return {
    ...base,
    type: full && card.type !== 'list' ? 'table' : card.type,
    columns: shown.map((k) => ({ key: k, label: fields[k].label, kind: fields[k].kind, ...(fields[k].unit ? { unit: fields[k].unit } : {}) })),
    rows: rows.slice(0, limit).map((r) => ({ cells: shown.map((k) => r[k] ?? null), ...(r.projectId ? { projectId: r.projectId } : {}) })),
    total,
    empty: card.empty || 'Nothing matches right now.'
  };
}
