/*
 * Agent clients: maps an MCP clientInfo.name, an OAuth client_name or a key label to a known agent product, so the
 * UI can show the product name and an icon (Connect your agent, Connected agents, MCP keys, Activity).
 *
 * Brand marks: none are shipped. Each vendor's guidelines were checked on 2026-12-14 and none allows a third party
 * to show its mark as "works with" in a product UI without prior approval, or allows the tinting we'd need (see
 * icons/NOTICE.md, "Agent client marks"). So every client shows its product name in text with a Carbon icon (Apache-2.0):
 * IBM Bob and watsonx Orchestrate keep Teamspace's tinted Carbon icons, coding tools a neutral terminal or code icon.
 * To add a mark later: get written approval, self-host the vendor's unaltered single-colour SVG, set `mark` below and
 * record the approval and guideline URL in icons/NOTICE.md.
 */

/** Known clients. `icon` names a Carbon icon in icons.js (app.js draws it); `mark` stays null until a vendor approves its use. */
export const AGENT_CLIENTS = [
  { id: 'bob', name: 'IBM Bob', icon: 'bot', tone: 'blue', mark: null },
  { id: 'claude-code', name: 'Claude Code', icon: 'terminal', tone: 'neutral', mark: null },
  { id: 'claude', name: 'Claude', icon: 'terminal', tone: 'neutral', mark: null },
  { id: 'cursor', name: 'Cursor', icon: 'code', tone: 'neutral', mark: null },
  { id: 'copilot', name: 'GitHub Copilot', icon: 'code', tone: 'neutral', mark: null },
  { id: 'vscode', name: 'Visual Studio Code', icon: 'code', tone: 'neutral', mark: null },
  { id: 'codex', name: 'Codex', icon: 'terminal', tone: 'neutral', mark: null },
  { id: 'orchestrate', name: 'watsonx Orchestrate', icon: 'orchestrate', tone: 'purple', mark: null }
];

/** Clients offered in the Connect your agent picker, in order (Other last). */
export const PICKER_CLIENTS = ['claude-code', 'cursor', 'vscode', 'bob', 'codex', 'orchestrate'];

export const OTHER_CLIENT = Object.freeze({ id: 'other', name: 'Other MCP client', icon: 'connect', tone: 'neutral', mark: null });

const BY_ID = new Map(AGENT_CLIENTS.map((c) => [c.id, c]));

// Checked in order on the normalised name ("claude-code", "Claude Code" and "claude_code" all read "claude code").
const RULES = [
  [/\bclaude ?code\b/, 'claude-code'],
  [/\bcopilot\b/, 'copilot'],
  [/\bcursor\b/, 'cursor'],
  [/\bcodex\b/, 'codex'],
  [/\b(visual studio code|vs ?code|code oss|vscode insiders)\b/, 'vscode'],
  [/\b(ibm )?bob\b/, 'bob'],
  [/\b(watsonx )?orchestrate\b|\bwxo\b/, 'orchestrate'],
  [/\bclaude\b/, 'claude']
];

/** "Claude-Code/1.2" → "claude code 1 2": lowercase, separators to single spaces. */
export function normalizeClientName(raw) {
  return String(raw ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 80);
}

/** The known client id for a name, or '' when it isn't one we recognise. */
export function agentClientId(raw) {
  const n = normalizeClientName(raw);
  if (!n) return '';
  for (const [re, id] of RULES) if (re.test(n)) return id;
  return '';
}

export function agentClientById(id) {
  return BY_ID.get(id) || OTHER_CLIENT;
}

/**
 * The client to show for an agent: the first name that maps to a known client wins, so pass the most specific first
 * (clientInfo.name, then the OAuth client_name, then the key label). Unknown clients keep their own name in text.
 */
export function agentClientFor(...names) {
  for (const raw of names) {
    const id = agentClientId(raw);
    if (id) return BY_ID.get(id);
  }
  const own = names.map((v) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()).find((v) => v && normalizeClientName(v) !== 'mcp');
  return own ? { ...OTHER_CLIENT, name: own.slice(0, 64) } : OTHER_CLIENT;
}

