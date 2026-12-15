// A template's published cost estimate in words and as a diagram. Pure: the browser and the server (MCP) share it.
// src/costEstimate.js makes the estimate; here it is only worded. Amounts are never called "free", and every total
// says what it leaves out.

/** 1353.498 USD → "$1,353"; small amounts keep their cents ("$49.87"). `compact` keeps very large ones short ("$1.2M"). */
export function formatMoney(n, currency = '', { compact = false } = {}) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '';
  if (n > 0 && n < 0.01) return `under ${formatMoney(0.01, currency)}`;
  const digits = n >= 1000 || Number.isInteger(n) ? 0 : 2;
  const opts = compact && n >= 100_000 ? { notation: 'compact', maximumFractionDigits: 1 } : { minimumFractionDigits: digits, maximumFractionDigits: digits };
  try {
    return new Intl.NumberFormat('en-US', currency ? { style: 'currency', currency, ...opts } : opts).format(n);
  } catch {
    return `${n.toFixed(digits)} ${currency}`.trim();
  }
}
/** A unit price, which can be far under a cent: up to four significant digits. */
export function formatPrice(n, currency = '') {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '';
  if (n === 0 || n >= 1) return formatMoney(n, currency);
  try {
    return new Intl.NumberFormat('en-US', { ...(currency ? { style: 'currency', currency } : {}), minimumFractionDigits: 2, maximumSignificantDigits: 4 }).format(n);
  } catch {
    return `${n} ${currency}`.trim();
  }
}

/** A unit after "per": "Hours" → "hour", "Key Versions" → "key version"; counted units ("1k API calls") stay. */
export function unitWords(unit) {
  const u = String(unit || '').trim();
  if (!u || /^\d/.test(u) || /\bIOPS$/.test(u)) return u;
  const one = u.replace(/ies$/, 'y').replace(/([a-z])s+$/i, (m, c) => (/(series)$/i.test(u) ? m : c));
  return one.replace(/\b([A-Z])([a-z]+)/g, (m, a, b) => a.toLowerCase() + b);
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A service's cost for its box: "$655.38/mo", "by usage" or "no price". */
export function costShort(s, currency) {
  return s.state === 'priced' ? `${formatMoney(s.monthly, currency, { compact: true }).replace(/^under /, '<')}/mo` : s.state === 'usage' ? 'by usage' : 'no price';
}
/** The same in words. */
export function costWords(s, currency) {
  if (s.state === 'priced') return `${formatMoney(s.monthly, currency)} a month${s.alsoUsage ? ', plus usage' : ''}`;
  return s.state === 'usage' ? 'Billed by usage, so not in the total' : 'No price listed (it may cost money or be free)';
}

/** A total under a cent is what's left when the prices are missing, not a price. */
const hasTotal = (e) => e.total >= 0.01;
/** The total in one line: what is counted, then what isn't. Never "free" or "$0". */
export function estimateHeadline(e) {
  return hasTotal(e) ? `${formatMoney(e.total, e.currency)} a month${e.plusUsage ? ' plus usage' : ''}` : 'No fixed monthly price listed';
}
export function estimateGaps(e) {
  return [
    e.usageCount ? `${plural(e.usageCount, 'service')} billed by usage` : '',
    e.noPriceCount ? `${plural(e.noPriceCount, 'item')} with no price listed` : ''
  ].filter(Boolean).join(' · ');
}

const YEAR_MS = 365 * 86_400_000;
/** What to know before trusting the numbers, as short sentences. */
export function estimateNotes(e, { now = Date.now() } = {}) {
  const made = e.madeAt ? new Date(e.madeAt) : null;
  const day = made ? made.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '';
  const out = [`The publisher’s estimate for one set of inputs${e.locations?.length ? ` in ${e.locations.join(', ')}` : ''}${day ? `, made ${day}` : '; it doesn’t say when it was made'}.${made && now - made > YEAR_MS ? ' That’s over a year ago, so prices may have changed.' : ''} Your inputs, region, usage and discounts change it.`];
  out.push(`Free services and settings may be missing.${e.unlisted ? ` ${plural(e.unlisted, 'more resource')} ${e.unlisted === 1 ? 'has' : 'have'} no price here; some may cost money.` : ''}${e.more ? ` ${plural(e.more, 'more service')} not shown.` : ''}`);
  if (e.publisherTotal !== undefined) out.push(`The publisher’s own total is ${formatMoney(e.publisherTotal, e.currency)} a month; this adds up the services listed here.`);
  if (!e.currency) out.push('It doesn’t say which currency.');
  return out;
}
/** Said beside every total. */
export const NOT_A_QUOTE = 'An estimate, not a quote';
export const NO_LINES_NOTE = 'No lines: the estimate doesn’t say how these services connect.';

/** The estimate as a graph for the architecture renderer: one box per service, no connectors. */
export function estimateGraph(e, { name = 'Template' } = {}) {
  return {
    project: { name },
    nodes: e.services.map((s, i) => ({
      id: `service-${String(i + 1).padStart(3, '0')}`,
      type: 'service',
      name: s.product,
      // The plan with the cost after it; with no plan, the cost alone.
      ...(s.plan ? { product: s.plan, qualifier: costShort(s, e.currency) } : { product: s.state === 'priced' ? costShort(s, e.currency) : s.state === 'usage' ? 'Billed by usage' : 'No price listed' }),
      service: s.product,
      lane: s.lane,
      icon: s.icon,
      count: s.count,
      region: s.location || '',
      status: 'active',
      cost: s
    })),
    edges: [],
    notes: [`Estimated: ${estimateHeadline(e)}${estimateGaps(e) ? ` (${estimateGaps(e)})` : ''}. ${NOT_A_QUOTE}.`, ...estimateNotes(e), NO_LINES_NOTE]
  };
}

/** The estimate as plain text: the text alternative and the download. */
export function estimateText(e, { name = 'Template' } = {}) {
  return [
    `${name}: what you’ll get`,
    `Estimated: ${estimateHeadline(e)}${estimateGaps(e) ? ` (${estimateGaps(e)})` : ''}. ${NOT_A_QUOTE}.`,
    '',
    ...e.services.map((s) => `- ${s.product}${s.count > 1 ? ` ×${s.count}` : ''}${s.plan ? `, ${s.plan}` : ''}${s.location ? `, ${s.location}` : ''}: ${costWords(s, e.currency)}`),
    '',
    ...estimateNotes(e),
    NO_LINES_NOTE
  ].join('\n');
}

/** A small summary for agents, clearly an estimate. */
export function estimateForAgents(e, { version = '', flavor = '' } = {}) {
  return {
    note: "The publisher's estimate for one set of inputs, not a quote. Amounts leave out usage-billed services, services with no listed price and free ones. Never call a service or the template free because of it.",
    ...(version ? { version } : {}),
    ...(flavor ? { variation: flavor } : {}),
    currency: e.currency || null,
    fixedMonthlyTotal: hasTotal(e) ? Math.round(e.total * 100) / 100 : null,
    plusUsage: e.plusUsage,
    servicesBilledByUsage: e.usageCount,
    servicesWithNoPriceListed: e.noPriceCount,
    madeAt: e.madeAt || null,
    regions: e.locations,
    services: e.services.slice(0, 15).map((s) => `${s.product}${s.count > 1 ? ` x${s.count}` : ''}${s.plan ? ` (${s.plan})` : ''}: ${s.state === 'priced' ? `${formatMoney(s.monthly, e.currency)}/month` : s.state === 'usage' ? 'billed by usage' : 'no price listed'}`),
    ...(e.services.length > 15 ? { moreServices: e.services.length - 15 } : {})
  };
}
