/*
 * Connect an agent: the pure parts of Work with AI → Connect (no DOM), so they can be tested.
 * One action per client, the install deep links, the auto-generated key defaults and the "is it connected yet?" check.
 *
 * Deep link formats (checked 2026-12-14):
 * - Cursor: cursor://anysphere.cursor-deeplink/mcp/install?name=<name>&config=<URL-encoded base64 of the mcp.json server
 *   entry> (Cursor docs, "MCP install links").
 * - VS Code: vscode:mcp/install?<URL-encoded JSON {name, type, url}> (VS Code extension guide, "MCP: URL handler").
 */

/** Clients in the picker, in order. `action` is what the one main step is. */
export const CONNECT_CLIENTS = [
  { id: 'claude-code', action: 'command' },
  { id: 'cursor', action: 'cursor-link' },
  { id: 'vscode', action: 'vscode-link' },
  { id: 'bob', action: 'bob-json' },
  { id: 'orchestrate', action: 'key' },
  { id: 'other', action: 'url' }
];

export const SERVER_NAME = 'teamspace';
/** Live status: check every 3 s for up to 10 minutes while the panel is open. */
export const POLL_INTERVAL_MS = 3000;
export const POLL_MAX_MS = 10 * 60 * 1000;
/** Auto-generated keys: read-only and 7 days unless the person asks for write access (when an Admin allows it). */
export const AUTO_KEY_TTL_DAYS = 7;

const b64 = (s) => (typeof btoa === 'function' ? btoa(s) : Buffer.from(s, 'binary').toString('base64'));

export function claudeCodeCommand(mcpUrl) {
  return `claude mcp add --transport http ${SERVER_NAME} ${mcpUrl}`;
}

export function cursorInstallUrl(mcpUrl) {
  const config = b64(JSON.stringify({ url: mcpUrl }));
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=${encodeURIComponent(SERVER_NAME)}&config=${encodeURIComponent(config)}`;
}

export function vscodeInstallUrl(mcpUrl) {
  return `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: SERVER_NAME, type: 'http', url: mcpUrl }))}`;
}

/** IBM Bob: the project's .bob/mcp.json with Teamspace as a streamable HTTP server. No key: Bob signs in (OAuth). */
export function bobMcpJson(mcpUrl) {
  return JSON.stringify({ mcpServers: { [SERVER_NAME]: { type: 'streamable-http', url: mcpUrl } } }, null, 2);
}

/**
 * The one action for a client. With OAuth sign-in off, every client needs a key, so every client becomes a key action.
 * Returns { kind: 'command' | 'link' | 'json' | 'url' | 'key', text?, href?, label?, file? }.
 */
export function clientAction(id, { mcpUrl, oauth = true } = {}) {
  const c = CONNECT_CLIENTS.find((x) => x.id === id) || CONNECT_CLIENTS[CONNECT_CLIENTS.length - 1];
  if (!oauth || c.action === 'key') return { kind: 'key' };
  if (c.action === 'command') return { kind: 'command', text: claudeCodeCommand(mcpUrl) };
  if (c.action === 'cursor-link') return { kind: 'link', href: cursorInstallUrl(mcpUrl), label: 'Add to Cursor' };
  if (c.action === 'vscode-link') return { kind: 'link', href: vscodeInstallUrl(mcpUrl), label: 'Add to VS Code' };
  if (c.action === 'bob-json') return { kind: 'json', text: bobMcpJson(mcpUrl), file: '.bob/mcp.json' };
  return { kind: 'url', text: mcpUrl };
}

/** "watsonx Orchestrate · 14 Dec 2026": the label of an auto-generated key. */
export function autoKeyLabel(clientName, date = new Date()) {
  const day = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  return `${String(clientName || 'Agent').slice(0, 40)} · ${day}`;
}

/** The POST /api/mcp-tokens body for an auto-generated key. Write only when asked and allowed. */
export function autoKeyRequest(clientName, { write = false, writeAllowed = false, replaceOldestUnused = false, date = new Date() } = {}) {
  const w = Boolean(write && writeAllowed);
  return {
    label: autoKeyLabel(clientName, date),
    ttlDays: AUTO_KEY_TTL_DAYS,
    access: w ? 'write' : 'read',
    ...(replaceOldestUnused ? { replaceOldestUnused: true } : {})
  };
}

/** id → lastUsedAt for this person's active keys and sign-ins: the "before" picture for the live status. */
export function connectionBaseline(tokens = [], email = '') {
  const me = String(email || '').toLowerCase();
  const out = {};
  for (const t of tokens) if (t.active && String(t.ownerEmail || '').toLowerCase() === me) out[t.id] = t.lastUsedAt || '';
  return out;
}

/** The first of this person's keys or sign-ins used since the baseline (new, or used again), or null. */
export function findNewConnection(baseline = {}, tokens = [], email = '') {
  const me = String(email || '').toLowerCase();
  const hits = tokens.filter(
    (t) => t.active && t.lastUsedAt && String(t.ownerEmail || '').toLowerCase() === me && (!(t.id in baseline) || baseline[t.id] !== t.lastUsedAt)
  );
  hits.sort((a, b) => Date.parse(b.lastUsedAt) - Date.parse(a.lastUsedAt));
  return hits[0] || null;
}

/** Whether polling should go on: the panel is still open and the 10 minutes aren't up. */
export function shouldKeepPolling({ startedAt, now = Date.now(), open = true, connected = false }) {
  return Boolean(open && !connected && now - startedAt < POLL_MAX_MS);
}

/**
 * The three Connect steps for one client, honest about what each proves: 1 Teamspace is ready (key made, command or
 * sign-in shown, self-test passed), 2 waiting for the client's own setup, 3 the first real MCP call from it arrived.
 * Returns [{ key, label, state: 'done' | 'current' | 'todo' }].
 */
export function connectSteps(clientName, step = 1, { usedAgo = '' } = {}) {
  const n = Math.min(3, Math.max(1, Number(step) || 1));
  const labels = [
    ['ready', 'Teamspace ready'],
    ['waiting', `Waiting for ${clientName}`],
    ['connected', n === 3 ? `Connected — ${clientName} used Teamspace${usedAgo ? ` ${usedAgo}` : ''}` : 'Connected']
  ];
  return labels.map(([key, label], i) => ({ key, label, state: i + 1 < n || (n === 3 && i === 2) ? 'done' : i + 1 === n ? 'current' : 'todo' }));
}

/**
 * This person's most recent use from a client, or null: one of the keys made for it (`tokenIds`) or a sign-in whose
 * client `matches` (a function of the token). Lets the panel jump straight to step 3 when the client already called.
 */
export function clientConnection(tokens = [], email = '', { tokenIds = [], matches = () => false } = {}) {
  const me = String(email || '').toLowerCase();
  const ids = new Set(tokenIds);
  const hits = tokens.filter((t) => t.active && t.lastUsedAt && String(t.ownerEmail || '').toLowerCase() === me && (ids.has(t.id) || (t.source === 'oauth' && matches(t))));
  hits.sort((a, b) => Date.parse(b.lastUsedAt) - Date.parse(a.lastUsedAt));
  return hits[0] || null;
}
