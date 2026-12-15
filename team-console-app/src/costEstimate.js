// The cost estimate a catalog version publishes (`solution_info.cost_estimate`, Infracost-style JSON made from the
// publisher's Terraform plan), reduced to what Workplane shows: services with their plan, monthly cost and cost parts.
//
// It's third-party data, so nothing is trusted: sizes are capped, text is cleaned, and a number that isn't a plain
// amount is dropped. Every resource lands in one of three states, because the raw "0" in these files means several
// things: `priced` (a monthly amount), `usage` (billed by use, so there is no amount) and `none` (no price listed: the
// estimate says 0 for free parts, but also for plans its price list doesn't know). Never shown as "free".
import { classifyResource } from './architecture.js';

export const ESTIMATE_LIMITS = Object.freeze({ bytes: 2 * 1024 * 1024, projects: 60, resources: 600, components: 60, services: 80, parts: 12, amount: 1e9 });

/**
 * Plan resources the estimate only counts (`summary.noPriceResourceCounts`, `unsupportedResourceCounts`) but that a
 * person would miss in "What you'll get": a Code Engine template's estimate has no Code Engine in its priced list.
 * Settings, policies, rules and IAM stay a number.
 */
const COUNTED_TYPES = /^ibm_(is_(vpc|subnet|public_gateway|virtual_endpoint_gateway|network_acl|security_group|lb|instance_group)|code_engine_(project|app|job|function)|container_(vpc_)?cluster|cr_namespace|db2|cloudant|dns_zone|cd_toolchain|pi_network)$/;

const list = (v) => (Array.isArray(v) ? v : []);
/** Plain text: no control or invisible formatting characters (bidi overrides), no angle brackets, one line, capped. */
const clean = (v, max) => String(v ?? '').slice(0, 4000).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
/** A non-negative finite amount, or null. Strings must be plain decimals: Number('') and Number('0x10') aren't amounts. */
function amount(v) {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d{1,15}(\.\d{1,30})?(e-?\d{1,2})?$/i.test(v.trim()) ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 && n <= ESTIMATE_LIMITS.amount ? n : null;
}
const round = (n) => Math.round(n * 1e6) / 1e6;

/** Terraform type and name from a plan address (module.x["k"].ibm_database.db[0]); clusters come as a bare name. */
function addressOf(name) {
  const m = /(?:^|\.)([a-z][a-z0-9]*_[a-z0-9_]{1,80})\.([A-Za-z0-9_-]{1,80})(?:\[[^\]]{0,80}\])?$/.exec(String(name || '').slice(0, 600));
  return m ? { type: m[1], name: m[2] } : { type: '', name: clean(name, 60) };
}

/** "standard-gen2" → "Standard gen2". */
function planWords(v) {
  const t = clean(v, 48).replace(/[-_]+/g, ' ').trim();
  return t ? t[0].toUpperCase() + t.slice(1) : '';
}

/** What a resource is: its lane, icon, product and the plan or size the estimate used. */
function describe(resource) {
  const catalog = resource?.metadata?.catalog && typeof resource.metadata.catalog === 'object' ? resource.metadata.catalog : {};
  const cfg = catalog.configuration && typeof catalog.configuration === 'object' ? catalog.configuration : {};
  const address = addressOf(resource?.name);
  const service = /^[a-z0-9][a-z0-9-]{0,60}$/.test(String(cfg.service || '')) ? String(cfg.service) : '';
  const cluster = /^containers\.kubernetes\.cluster/.test(String(catalog.serviceId || ''));
  const type = address.type || (cluster ? 'ibm_container_vpc_cluster' : '');
  const cls = classifyResource(type || 'resource', { crn: service ? `crn:v1:bluemix:public:${service}:::::` : '' });
  const unnamed = !cls.product || cls.product === 'Resource instance';
  const product = cluster && /roks|openshift/i.test(`${catalog.serviceId} ${cfg.kube_version || ''}`) ? 'OpenShift cluster' : unnamed && service ? planWords(service) : cls.product;
  const size = [cfg.profile, cfg.flavor, cfg.cpus && cfg.memory ? `${cfg.cpus} ${String(cfg.cpus) === '1' ? 'core' : 'cores'} ${cfg.memory} GB` : ''].map((v) => clean(v, 48)).find((v) => v && v !== 'multitenant') || '';
  return {
    lane: cls.lane,
    icon: cls.icon,
    product: clean(product, 60) || 'Other resource',
    plan: planWords(cfg.plan) || size,
    ...(cfg.plan && size ? { size } : {}),
    name: address.name,
    location: clean(cfg.location || cfg.region, 24)
  };
}

/** A resource's cost parts and its state (see the top of this file). */
function pricing(resource) {
  const parts = [];
  let unknownPlan = false;
  for (const c of list(resource?.costComponents).slice(0, ESTIMATE_LIMITS.components)) {
    const name = clean(c?.name, 140);
    if (/\bnot found$/i.test(name)) {
      unknownPlan = true;
      continue;
    }
    parts.push({ name: name || 'Cost', unit: clean(c?.unit, 40), quantity: amount(c?.monthlyQuantity), price: amount(c?.price), monthly: amount(c?.monthlyCost) });
  }
  const monthly = amount(resource?.monthlyCost);
  // A part with a price but no quantity is billed by what you use.
  const byUse = parts.some((p) => p.price > 0 && p.quantity === null);
  if (monthly > 0) return { state: 'priced', monthly, parts, alsoUsage: byUse };
  return { state: byUse && !unknownPlan ? 'usage' : 'none', monthly: null, parts };
}

/** The date the estimate was made, as an ISO string, or '' when it's missing or can't be right. */
function madeAt(v, now) {
  const t = typeof v === 'string' ? Date.parse(v.replace(/(\.\d{3})\d+/, '$1')) : NaN;
  return Number.isFinite(t) && t > Date.UTC(2019, 0, 1) && t < now + 86_400_000 ? new Date(t).toISOString() : '';
}

/**
 * A published cost estimate as { currency, madeAt, total, plusUsage, services, locations, usageCount, noPriceCount, unlisted,
 * publisherTotal? }, or null when there's none or it lists no resources. Identical services (same product, plan, size,
 * place and state) are one entry with a count. `total` is the sum of the amounts shown; when the publisher's own total is
 * different, `publisherTotal` says so.
 */
export function parseCostEstimate(raw, { now = Date.now() } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  try {
    if (Buffer.byteLength(JSON.stringify(raw), 'utf8') > ESTIMATE_LIMITS.bytes) return null;
  } catch {
    return null;
  }
  const currency = /^[A-Z]{3}$/.test(String(raw.currency || '')) ? raw.currency : '';
  const groups = new Map();
  let seen = 0;
  let cut = 0;
  for (const p of list(raw.projects).slice(0, ESTIMATE_LIMITS.projects)) {
    for (const r of list(p?.breakdown?.resources)) {
      seen += 1;
      if (seen > ESTIMATE_LIMITS.resources) {
        cut += 1;
        continue;
      }
      const d = describe(r);
      const { state, monthly, parts, alsoUsage } = pricing(r);
      const key = JSON.stringify([d.lane, d.product, d.plan, d.size || '', d.location, state]);
      let g = groups.get(key);
      if (!g) {
        g = { ...d, names: [], count: 0, state, monthly: state === 'priced' ? 0 : null, alsoUsage: false, parts: new Map() };
        delete g.name;
        groups.set(key, g);
      }
      g.count += 1;
      if (d.name && g.names.length < 20 && !g.names.includes(d.name)) g.names.push(d.name);
      if (monthly) g.monthly += monthly;
      if (alsoUsage) g.alsoUsage = true;
      for (const part of parts) {
        const pk = JSON.stringify([part.name, part.unit, part.price]);
        const same = g.parts.get(pk);
        if (!same) g.parts.set(pk, { ...part });
        else for (const f of ['quantity', 'monthly']) if (part[f] !== null) same[f] = (same[f] || 0) + part[f];
      }
    }
  }
  if (!groups.size) return null;
  // The counted ones, with nothing but their type: no plan, place or name.
  let counted = 0;
  for (const counts of [raw.summary?.noPriceResourceCounts, raw.summary?.unsupportedResourceCounts]) {
    for (const [type, value] of Object.entries(counts && typeof counts === 'object' && !Array.isArray(counts) ? counts : {}).slice(0, 300)) {
      const n = Math.round(amount(value) || 0);
      if (!n || n > 10_000 || !COUNTED_TYPES.test(type)) continue;
      const cls = classifyResource(type);
      const key = JSON.stringify(['counted', type]);
      const was = groups.get(key);
      if (was) was.count += n;
      else groups.set(key, { lane: cls.lane, icon: cls.icon, product: clean(cls.product, 60), plan: '', location: '', names: [], count: n, state: 'none', monthly: null, alsoUsage: false, counted: true, parts: new Map() });
      counted += n;
    }
  }
  const order = { priced: 0, usage: 1, none: 2 };
  const all = [...groups.values()].sort((a, b) => order[a.state] - order[b.state] || (b.monthly || 0) - (a.monthly || 0) || (a.product < b.product ? -1 : a.product > b.product ? 1 : 0) || (a.plan < b.plan ? -1 : 1));
  const total = round(all.reduce((s, g) => s + (g.monthly || 0), 0));
  const services = all.slice(0, ESTIMATE_LIMITS.services).map((g) => {
    const parts = [...g.parts.values()].sort((a, b) => (b.monthly || 0) - (a.monthly || 0));
    return {
      ...g,
      monthly: g.monthly === null ? null : round(g.monthly),
      parts: parts.slice(0, ESTIMATE_LIMITS.parts).map((p) => ({ ...p, quantity: p.quantity === null ? null : round(p.quantity), monthly: p.monthly === null ? null : round(p.monthly) })),
      ...(parts.length > ESTIMATE_LIMITS.parts ? { moreParts: parts.length - ESTIMATE_LIMITS.parts } : {})
    };
  });
  const count = (state) => all.filter((g) => g.state === state).reduce((s, g) => s + g.count, 0);
  const given = amount(raw.totalMonthlyCost);
  const unlisted = Math.max(0, Math.min(99_999, Math.round(amount(raw.summary?.totalNoPriceResources) || 0) + Math.round(amount(raw.summary?.totalUnsupportedResources) || 0)) - counted);
  const more = cut + all.slice(ESTIMATE_LIMITS.services).reduce((s, g) => s + g.count, 0);
  return {
    currency,
    madeAt: madeAt(raw.timeGenerated, now),
    total,
    ...(given !== null && Math.abs(given - total) > Math.max(1, total * 0.01) ? { publisherTotal: given } : {}),
    locations: [...new Set(all.map((g) => g.location).filter((l) => l && l !== 'global'))].slice(0, 5),
    // `plusUsage`: something is billed by use on top of the total, whether a whole service or part of a priced one.
    plusUsage: all.some((g) => g.state === 'usage' || g.alsoUsage),
    usageCount: count('usage'),
    noPriceCount: count('none'),
    unlisted,
    ...(more ? { more } : {}),
    services
  };
}
