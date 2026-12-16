// The Connections view: what a deployment is set up to connect to, and why we say so. It shows the setup, never
// traffic that was measured, so every text here says "set up to" and never "data flow".
import { nodeTitle } from './architectureLayout.js';

const SERVER = { tcp: 'TCP', udp: 'UDP', http: 'HTTP', https: 'HTTPS' };
const portText = (w) => (w.port ? ` on port ${w.port}${w.protocol ? ` (${SERVER[w.protocol]})` : ''}` : '');

/** Why a connection is drawn, in words: the setting that names the other side. */
export function whyText(why) {
  // Names repeat across kinds ("logs" the bucket, "logs" the service), so each says what it is.
  const called = (x) => (x?.what ? `${x.name} (${x.what})` : x?.name || 'A resource');
  const w = { ...why, from: called(why.from), to: called(why.to) };
  return {
    setting: `A setting of ${w.from} names ${w.to}.`,
    credentials: `${w.from} gets a secret made from credentials for ${w.to}.`,
    'cluster-secret': `The cluster holds ${w.from}, a secret made from credentials for ${w.to}. Any app in it could use them.`,
    address: `${w.from} sends visitors to ${w.to}.`,
    'load-balancer': `${w.from} passes requests to ${w.to}${portText(w)}.`,
    logs: `${w.from} writes logs or events to ${w.to}.`,
    storage: `${w.from} is set to keep its data in ${w.to}.`,
    endpoint: `${w.from} has a private endpoint for ${w.to}.`,
    transit: `${w.from} links ${w.to} to the other networks on it.`,
    key: `${w.from} is encrypted with ${w.to}.`,
    permission: `A service authorization lets ${w.from} call ${w.to}.`,
    profile: `${w.from} can use a trusted profile with access to ${w.to}.`
  }[w.how] || `${w.from} names ${w.to}.`;
}

const RANK = { uses: 4, logs: 3, network: 2, allowed: 1 };
/** The strongest reason for a connection: uses, then logs, then a network path, then a permission or key only. */
export const connectionKind = (c) => (c.why || []).reduce((a, w) => (RANK[w.kind] > RANK[a] ? w.kind : a), 'allowed');

export const CONNECTIONS_NOTE = 'Set up to connect, read from the deployment’s settings. It doesn’t show real traffic, and connections made only inside an app’s code don’t appear.';

/** Resources that run or hold something; the rest (keys, rules, identities, folders) isn’t missed without a line. */
const TALKERS = /^ibm_(code_engine_(app|job|function)|is_(instance|bare_metal_server)|pi_instance|container_(vpc_)?cluster|database|cloudant|cos_bucket|resource_instance|event_streams|function_action)$/;
const TALKER_LANES = ['Compute', 'AI', 'Integration', 'Storage'];

/**
 * The graph the Connections view draws: only resources with a connection. It starts with apps and data; `everything`
 * adds logs, network paths, permissions and shared keys. `unconnected` lists apps, data and AI resources nothing at all
 * was found for, and `hidden` counts the pairs left out.
 */
export function connectionsGraph(data, { everything = false } = {}) {
  // A picture saved earlier may name resources it doesn't hold.
  const held = new Set((data?.nodes || []).map((n) => n.id));
  const all = (data?.connections || []).filter((c) => held.has(c.from) && held.has(c.to)).map((c) => ({ ...c, kind: connectionKind(c) }));
  const shown = all.filter((c) => everything || c.kind === 'uses').map((c) => (everything ? c : { ...c, why: c.why.filter((w) => w.kind === 'uses') }));
  const ids = new Set(shown.flatMap((c) => [c.from, c.to]));
  const found = new Set(all.flatMap((c) => [c.from, c.to]));
  return {
    ...data,
    nodes: (data?.nodes || []).filter((n) => ids.has(n.id)),
    edges: shown.map((c) => ({
      from: c.from,
      to: c.to,
      kind: c.kind === 'allowed' ? 'access' : 'depends',
      ...(c.why.some((w) => w.how === 'transit') ? { plain: true } : {})
    })),
    connections: shown,
    hidden: all.length - shown.length,
    unconnected: (data?.nodes || []).filter((n) => !found.has(n.id) && TALKERS.test(n.type) && TALKER_LANES.includes(n.lane)),
    plumbing: null,
    apart: true,
    notes: [CONNECTIONS_NOTE],
    lineWords: {
      depends: 'Set up to connect (arrow points to what is called)',
      plain: 'Networks linked (either side can call)',
      access: 'Allowed, or shares a key; may not be in use (dashed)'
    }
  };
}

/** The view in words, one connection a line. */
export function connectionsText(graph, name = '') {
  const title = new Map((graph.nodes || []).map((n) => [n.id, n.product ? `${nodeTitle(n)} (${n.product})` : nodeTitle(n)]));
  const n = graph.connections.length;
  return [
    `${name ? `${name}: ` : ''}${n} connection${n === 1 ? '' : 's'} between ${graph.nodes.length} resources.`,
    CONNECTIONS_NOTE,
    ...graph.connections.map((c) => `- ${title.get(c.from)} ${c.why.some((w) => w.how === 'transit') ? 'linked with' : '→'} ${title.get(c.to)}: ${c.why.map(whyText).join(' ')}`),
    graph.hidden ? `${graph.hidden} more connect only through logs, networks, permissions or shared keys.` : '',
    graph.unconnected.length ? `No connection found for: ${graph.unconnected.map(nodeTitle).join(', ')}.` : ''
  ].filter(Boolean).join('\n');
}
