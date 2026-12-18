import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { httpError } from './errors.js';

/**
 * Governed agent write actions. Off by default. Each action is one thing a person can already do in the Workplane UI,
 * and the MCP tool calls the same server function that UI route calls (same validation, policy checks, repo
 * governance and audit), acting as the key's owner with the owner's current role. An agent can never do more than its
 * owner could in the UI. Per action an Admin (or the Platform Team's fleet_policy) chooses Allowed, Needs approval or
 * Off; "All agents read-only" turns every write off at once.
 */
export const AGENT_MODES = ['allowed', 'approval', 'off'];
export const AGENT_MODE_LABELS = { allowed: 'Allowed', approval: 'Needs approval', off: 'Off' };

export const AGENT_ACTIONS = {
  extend_self_destruct: { label: 'Extend a self-destruct timer', defaultMode: 'approval', undo: true },
  start_project_from_team_catalog: { label: 'Start a project from the team catalog', defaultMode: 'approval', undo: false },
  add_team_note: { label: 'Add to team notes', defaultMode: 'approval', undo: true },
  propose_skill: { label: 'Propose a team skill (always reviewed)', defaultMode: 'approval', undo: false },
  pin_project_output: { label: 'Pin or unpin a project output', defaultMode: 'allowed', undo: true },
  reorder_apps: { label: "Reorder the owner's own apps", defaultMode: 'allowed', undo: true },
  post_broadcast: { label: 'Post a broadcast banner (Admin-owned keys only)', defaultMode: 'off', undo: true, adminOnly: true },
  clear_broadcast: { label: 'Clear the broadcast banner (Admin-owned keys only)', defaultMode: 'off', undo: true, adminOnly: true }
};
export const AGENT_ACTION_KEYS = Object.keys(AGENT_ACTIONS);

export const DEFAULT_AGENTS_POLICY = Object.freeze({
  writeEnabled: false,
  readOnly: false,
  actions: Object.freeze(Object.fromEntries(AGENT_ACTION_KEYS.map((k) => [k, AGENT_ACTIONS[k].defaultMode])))
});

/** The effective agents policy from a console config (every field defaulted). */
export function agentsPolicyOf(cfg) {
  const a = cfg?.agents && typeof cfg.agents === 'object' ? cfg.agents : {};
  return {
    writeEnabled: a.writeEnabled === true,
    readOnly: a.readOnly === true,
    actions: Object.fromEntries(AGENT_ACTION_KEYS.map((k) => [k, AGENT_MODES.includes(a.actions?.[k]) ? a.actions[k] : AGENT_ACTIONS[k].defaultMode]))
  };
}

/** Merge an incoming `agents` patch into the stored one (store sanitizer). */
export function sanitizeAgentsPolicy(incoming, base) {
  const cur = agentsPolicyOf({ agents: base });
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) return cur;
  if (typeof incoming.writeEnabled === 'boolean') cur.writeEnabled = incoming.writeEnabled;
  if (typeof incoming.readOnly === 'boolean') cur.readOnly = incoming.readOnly;
  if (incoming.actions && typeof incoming.actions === 'object') {
    for (const k of AGENT_ACTION_KEYS) if (AGENT_MODES.includes(incoming.actions[k])) cur.actions[k] = incoming.actions[k];
  }
  return cur;
}

/** The console.json form: written only when something differs from the defaults. */
export function agentsJsonFromConfig(cfg) {
  const p = agentsPolicyOf(cfg);
  return JSON.stringify(p) === JSON.stringify(agentsPolicyOf({})) ? null : p;
}

/** The mode an action runs in right now ('off' when writes are off, read-only is on, or the owner can't do it). */
export function modeFor(policy, action, ownerRole) {
  if (!policy.writeEnabled || policy.readOnly || !AGENT_ACTIONS[action]) return 'off';
  if (AGENT_ACTIONS[action].adminOnly && ownerRole !== 'admin') return 'off';
  return policy.actions[action];
}

/** Why an approved request can't run under the agents policy as it is now, or '' when it can. */
export function policyRefusal(policy, action, ownerRole) {
  if (policy.readOnly) return 'An Admin set all agents to read-only since this request was made.';
  if (!policy.writeEnabled) return 'Agent actions were turned off since this request was made (Customize → AI → Agent actions).';
  if (AGENT_ACTIONS[action]?.adminOnly && ownerRole && ownerRole !== 'admin') return "The key's owner is no longer an Admin, and only Admin-owned keys can do this.";
  if (modeFor(policy, action, ownerRole || 'admin') === 'off') return `An Admin turned off the ${action} action for agents since this request was made.`;
  return '';
}

/** What an expired request says, in the approval queue and over MCP (get_agent_request). */
export const EXPIRED_MESSAGES = {
  timeout: 'Nobody approved it in time. Ask the agent to try again if it is still needed.',
  'key-revoked': 'The key or agent sign-in that asked was revoked or replaced, so the request was cancelled.',
  'key-expired': 'The key or agent sign-in that asked has expired, so the request was cancelled.'
};

/**
 * Every mutating /api route is either the UI side of an agent action (the MCP tool calls the same server function)
 * or people only. test/agent-actions.test.js fails when a new mutating route is in neither list.
 */
export const AGENT_ROUTE_TOOLS = {
  'POST /api/projects/:id/extend': 'extend_self_destruct',
  'POST /api/projects': 'start_project_from_team_catalog',
  'PUT /api/notes': 'add_team_note',
  'PUT /api/skills/:id': 'propose_skill',
  'POST /api/skills/suggest': 'propose_skill',
  'PUT /api/config/pinned-outputs': 'pin_project_output',
  'PUT /api/me/app-prefs': 'reorder_apps',
  'PUT /api/broadcast': 'post_broadcast',
  'DELETE /api/broadcast': 'clear_broadcast'
};

export const PEOPLE_ONLY = new Set([
  // Identity, sessions and keys: never delegated to an agent.
  'POST /api/demo/role',
  'PUT /api/me/avatar',
  'PUT /api/team/avatar',
  'POST /api/me/seen',
  'POST /api/sessions/sign-out-all',
  // Passkeys: someone's own, and an Admin's invite links and resets.
  'PATCH /api/me/passkeys/:id',
  'DELETE /api/me/passkeys/:id',
  'POST /api/me/sign-in-notices/seen',
  'POST /api/team/sign-in-link',
  'POST /api/team/sign-in-links',
  'POST /api/team/reset-sign-in',
  'POST /api/team/reset-invited',
  'POST /api/mcp-tokens',
  'DELETE /api/mcp-tokens/:id',
  'POST /api/mcp-tokens/:id/regenerate',
  'POST /api/mcp/test-connection',
  'POST /api/ai/allowance-request',
  'POST /api/chat',
  'POST /api/chat/attachments',
  // Team membership and roles.
  'POST /api/team/members',
  'PATCH /api/team/members/:id',
  'DELETE /api/team/members/:id',
  // Admin setup: Customize, sign-in page, repo, rollback, catalog and skill switches.
  'POST /api/url-preview',
  'PUT /api/config',
  'POST /api/ai/project',
  'DELETE /api/ai/project',
  'PUT /api/login-ui',
  'PUT /api/repo',
  'POST /api/repo/sync',
  'POST /api/repo/webhook/test',
  'POST /api/repo/export',
  'POST /api/repo/rollback',
  'POST /api/demo/repo/merge',
  'POST /api/activity/rollback',
  'POST /api/catalog/team-das',
  'PATCH /api/catalog/team-das/:id',
  'DELETE /api/catalog/team-das/:id',
  'PUT /api/catalog/team-das/:id/settings',
  'POST /api/catalog/team-das/:id/import',
  'POST /api/catalog/team-das/:id/update',
  'POST /api/catalog/team-das/:id/keep-version',
  'PUT /api/skills/:id/enabled',
  'DELETE /api/skills/:id',
  // Cards: the team's own and their switches (Admins), a person's pins, and trying one out (it only reads). No agent tool yet.
  'PUT /api/cards/:id',
  'PUT /api/cards/:id/enabled',
  'DELETE /api/cards/:id',
  'POST /api/cards/preview',
  'POST /api/cards/keep',
  'PUT /api/me/card-pins',
  'PUT /api/me/cards',
  'POST /api/projects/import',
  // Project owners: an Admin's call, never an agent's.
  'POST /api/projects/:id/owner',
  // Deploying a draft or retrying a failed deploy spends cloud resources: a person's call (owner or Admin).
  'POST /api/projects/:id/deploy',
  // Broadcast housekeeping that only makes sense for a person looking at the banner.
  'POST /api/broadcast/keep',
  'POST /api/broadcast/dismiss',
  // Governing agents themselves.
  'POST /api/agent-requests/:id/approve',
  'POST /api/agent-requests/:id/deny',
  'POST /api/agent-actions/:id/undo',
  // Outbound notification channels and tests: Admin setup with secrets, never an agent's.
  'PUT /api/notifications/channels/:id',
  'DELETE /api/notifications/channels/:id',
  'POST /api/notifications/test',
  'POST /api/notifications/en/destinations',
  'DELETE /api/notifications/en/destinations/:id'
]);

/** Write keys: short-lived, owned by a person, at most this many active per person. */
export const WRITE_KEY_TTLS = [1, 7];
export const MAX_WRITE_KEYS_PER_PERSON = 2;
export const REQUEST_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_REQUESTS = 200;
const MAX_ACTION_RECORDS = 300;

const str = { type: 'string' };
/** MCP tool definitions for write actions (Orchestrate requires a description on every tool and property). */
export const WRITE_TOOL_DEFINITIONS = [
  {
    name: 'extend_self_destruct',
    description: "Extend a project's self-destruct timer by 24 hours (up to the team's maximum). Only the person who started the project, or an Admin, may extend it; the key acts as its owner. May return pending_approval when an Admin must approve first.",
    inputSchema: { type: 'object', properties: { project_id: { ...str, description: 'Project ID.' } }, required: ['project_id'], additionalProperties: false }
  },
  {
    name: 'start_project_from_team_catalog',
    description: "Start a new IBM Cloud project from a team catalog template (list_team_catalog shows them), with the team's self-destruct timer policy applied. It deploys only into a resource group the Admins allow; templates with no team resource group input are Admins only (created as drafts without Workplane's deploy profile). May return pending_approval.",
    inputSchema: {
      type: 'object',
      properties: {
        offering_id: { ...str, description: 'Team catalog item id (or private offering id).' },
        catalog_id: { ...str, description: "Optional: the item's catalog id." },
        flavor_name: { ...str, description: 'Optional flavor name offered by the item.' },
        name: { ...str, description: 'Project name.' },
        description: { ...str, description: 'Optional project description.' },
        region: { ...str, description: 'Optional IBM Cloud region such as us-south.' },
        resource_group: { ...str, description: "Optional: one of the item's allowedResourceGroups (default: the first). Any other group is refused." },
        self_destruct_hours: { type: 'integer', minimum: 1, maximum: 2160, description: "Optional timer length in hours (capped by the team's maximum)." }
      },
      required: ['offering_id', 'name'],
      additionalProperties: false
    }
  },
  {
    name: 'add_team_note',
    description: 'Append a short Markdown entry to the end of team notes. Follows the team rule for who may edit notes and any pull-request review. May return pending_approval.',
    inputSchema: { type: 'object', properties: { text: { ...str, description: 'Markdown to append (at most 4,000 characters).' } }, required: ['text'], additionalProperties: false }
  },
  {
    name: 'propose_skill',
    description: 'Propose a new or changed team skill (SKILL.md). Never applied directly: it opens a pull request when a team repo is linked, otherwise it waits for an Admin to approve it.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { ...str, description: 'Skill name: lowercase letters, numbers and hyphens.' },
        content: { ...str, description: 'Full SKILL.md content with YAML frontmatter (name, description).' }
      },
      required: ['name', 'content'],
      additionalProperties: false
    }
  },
  {
    name: 'pin_project_output',
    description: 'Pin (or unpin) a project output key so it shows on the project card for the team. May return pending_approval.',
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { ...str, description: 'Project ID.' },
        output_key: { ...str, description: 'Output name, as get_project_outputs lists it.' },
        pinned: { type: 'boolean', description: 'true to pin (default), false to unpin.' }
      },
      required: ['project_id', 'output_key'],
      additionalProperties: false
    }
  },
  {
    name: 'reorder_apps',
    description: "Reorder the key owner's own Apps grid (personal; nobody else's view changes). Give app ids in the new order; ids not given keep their place after them.",
    inputSchema: {
      type: 'object',
      properties: { app_ids: { type: 'array', maxItems: 60, items: { ...str, description: 'App id.' }, description: 'App ids in the new order (list_team_apps_and_shortcuts shows ids).' } },
      required: ['app_ids'],
      additionalProperties: false
    }
  },
  {
    name: 'post_broadcast',
    description: 'Post (or replace) the team broadcast banner at the top of Home. Admin-owned keys only. May return pending_approval.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { ...str, description: 'Message, at most 280 characters.' },
        severity: { type: 'string', enum: ['info', 'warning', 'red_alert'], description: 'info, warning or red_alert.' },
        expiry: { type: 'string', enum: ['1h', '4h', '24h', 'none'], description: 'How long it shows (default 4h).' },
        runbook_url: { ...str, description: 'Optional https:// runbook link.' }
      },
      required: ['text', 'severity'],
      additionalProperties: false
    }
  },
  {
    name: 'clear_broadcast',
    description: 'Clear the team broadcast banner. Admin-owned keys only. May return pending_approval.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'get_agent_request',
    description: 'Check an approval request this key created (status pending, approved, denied, expired or failed, and the result once applied).',
    inputSchema: { type: 'object', properties: { request_id: { ...str, description: 'The requestId a write tool returned.' } }, required: ['request_id'], additionalProperties: false }
  }
];
export const WRITE_TOOL_NAMES = new Set(WRITE_TOOL_DEFINITIONS.map((t) => t.name));

/** Per-key rate limit for write tools (in memory, per instance). */
export function createRateLimiter({ perMinute = 6, perHour = 60, now = () => Date.now() } = {}) {
  const hits = new Map();
  return {
    take(key) {
      const t = now();
      const list = (hits.get(key) || []).filter((x) => t - x < 3600_000);
      if (list.filter((x) => t - x < 60_000).length >= perMinute || list.length >= perHour) {
        hits.set(key, list);
        return false;
      }
      list.push(t);
      hits.set(key, list);
      if (hits.size > 1000) hits.delete(hits.keys().next().value);
      return true;
    }
  };
}

/** Agent context for the current action: audit entries written while it runs carry the agent badge. */
export const agentContext = new AsyncLocalStorage();

const clip = (v, n) => String(v ?? '').slice(0, n);
const rpcError = (message, code = -32602) => Object.assign(new Error(message), { rpcCode: code });

/** The agent meta an audit entry keeps (no secrets: token id, label, client and trace ids only). */
export function agentMeta(a) {
  if (!a) return null;
  return {
    label: clip(a.label, 80),
    tokenId: clip(a.tokenId, 64),
    ...(a.clientName ? { clientName: clip(a.clientName, 64) } : {}),
    ...(a.traceparent ? { traceparent: clip(a.traceparent, 55) } : {}),
    ...(a.agentId ? { agentId: clip(a.agentId, 80) } : {}),
    ...(a.tenantId ? { tenantId: clip(a.tenantId, 80) } : {}),
    ...(a.requestId ? { requestId: clip(a.requestId, 64) } : {}),
    ...(a.approvedBy ? { approvedBy: clip(a.approvedBy, 120) } : {})
  };
}

/**
 * Runs write tools for write keys. `actions[key]` = { describe(args), check?(args, owner), apply(args, owner) →
 * { result, before?, after?, undo? }, undo?(undoData, actor) }; every apply calls the UI route's own server function.
 * `ownerSession(session)` resolves the key owner with their current role (null when they left the team).
 */
export function createAgentWriteRunner({ store, actions, ownerSession, limiter = createRateLimiter(), now = () => Date.now(), onEvent = async () => {} }) {
  async function policy() {
    return agentsPolicyOf(await store.getConfig());
  }

  /** Write tools this key may see in tools/list right now. */
  async function toolsFor(session) {
    if (session?.scope !== 'mcp-write') return [];
    const p = await policy();
    if (!p.writeEnabled || p.readOnly) return [];
    const owner = await ownerSession(session).catch(() => null);
    if (!owner) return [];
    return WRITE_TOOL_DEFINITIONS.filter((t) => t.name === 'get_agent_request' || modeFor(p, t.name, owner.role) !== 'off');
  }

  function agentFrom(session, extra = {}) {
    return { label: session.name, tokenId: session.tokenId, clientName: extra.clientName || '', ...(extra.ctx || {}) };
  }

  /** Apply an action as the owner, with the agent context, and keep a record for audit and undo. */
  async function applyAs(owner, action, args, agent) {
    const id = `act_${crypto.randomBytes(6).toString('hex')}`;
    const meta = agentMeta(agent);
    const written = [];
    const ctx = { agent: meta, actionId: id, undoable: Boolean(AGENT_ACTIONS[action].undo), written };
    const who = { ...owner, agent: meta };
    const describe = clip(actions[action].describe(args), 200);
    let outcome;
    try {
      outcome = await agentContext.run(ctx, () => actions[action].apply(args, who));
    } catch (err) {
      await store.appendAudit({ action: 'agent-action', actor: owner.name || owner.email, actorEmail: owner.email, detail: `${meta.label} could not ${describe}: ${clip(err.message, 160)}`, agent: meta, agentActionId: id, outcome: 'failed', ...(owner.role !== 'admin' ? { kind: 'member' } : {}) }).catch(() => {});
      await store.appendAgentAction({ id, action, ownerEmail: owner.email, ownerName: owner.name, agent: meta, describe, outcome: 'failed', error: clip(err.message, 300) }).catch(() => {});
      throw err;
    }
    const pending = Boolean(outcome?.result?.pendingReview);
    const status = pending ? 'pending-review' : 'applied';
    const undo = !pending && outcome?.undo ? outcome.undo : null;
    // One Activity entry per action: the inner route's own entry when it wrote one, otherwise this one.
    if (!written.length) {
      await store.appendAudit({ action: 'agent-action', actor: owner.name || owner.email, actorEmail: owner.email, detail: `${meta.label}: ${describe}${pending ? ' (pull request opened)' : ''}`, agent: meta, agentActionId: id, outcome: status, ...(undo ? { undoable: true } : {}), ...(owner.role !== 'admin' ? { kind: 'member' } : {}) }).catch(() => {});
    }
    await store.appendAgentAction({
      id, action, ownerEmail: owner.email, ownerName: owner.name, agent: meta, describe, outcome: status,
      before: outcome?.before ?? null, after: outcome?.after ?? null, undo
    });
    return { actionId: id, status, ...(undo ? { undoable: true } : {}), result: outcome?.result ?? null };
  }

  /** A request never outlives the key (or OAuth sign-in) that asked: its expiry is capped at the key's. */
  async function createRequest(owner, action, args, agent, { keyExpiresAt = '' } = {}) {
    const id = `req_${crypto.randomBytes(6).toString('hex')}`;
    const t = now();
    const keyEnd = Date.parse(keyExpiresAt || '');
    const end = Number.isFinite(keyEnd) ? Math.min(t + REQUEST_TTL_MS, keyEnd) : t + REQUEST_TTL_MS;
    const describe = clip(actions[action].describe(args), 200);
    const req = {
      id, action, args, describe, status: 'pending',
      ownerEmail: owner.email, ownerName: owner.name, agent: agentMeta(agent),
      createdAt: new Date(t).toISOString(), expiresAt: new Date(end).toISOString()
    };
    await store.updateAgentRequests((list) => [req, ...list].slice(0, MAX_REQUESTS));
    await store.appendAudit({ action: 'agent-request', actor: owner.name || owner.email, actorEmail: owner.email, detail: `${req.agent.label} asks to ${describe}. Waiting for an Admin.`, agent: req.agent, ...(owner.role !== 'admin' ? { kind: 'member' } : {}) }).catch(() => {});
    await onEvent('approval.pending', { key: req.id, summary: `${req.agent.label} asks to ${describe}. Waiting for an Admin.`, path: '/#agent-requests' });
    return req;
  }

  /** Run a write tool for an MCP write key. */
  async function run(name, args, { session, clientName = '', ctx = {} } = {}) {
    if (session?.scope !== 'mcp-write') throw httpError(403, 'This MCP key is read-only. The key owner can create a write key in Work with AI → Connect, if an Admin turned agent actions on.');
    if (name === 'get_agent_request') {
      const reqId = clip(args.request_id, 64);
      const found = (await listRequests()).find((r) => r.id === reqId && r.agent?.tokenId === session.tokenId);
      if (!found) throw rpcError(`No request ${reqId} from this key.`);
      return publicRequest(found);
    }
    const p = await policy();
    if (p.readOnly) throw httpError(403, 'An Admin set all agents to read-only in this Workplane.');
    if (!p.writeEnabled) throw httpError(403, 'Agent actions are turned off in this Workplane (Customize → AI → Agent actions).');
    const owner = await ownerSession(session);
    if (!owner) throw httpError(403, "This key's owner is no longer on the team.");
    const mode = modeFor(p, name, owner.role);
    if (mode === 'off') throw httpError(403, AGENT_ACTIONS[name]?.adminOnly && owner.role !== 'admin' ? 'Only keys owned by an Admin can do this.' : `An Admin turned off the ${name} action for agents.`);
    if (!limiter.take(session.tokenId)) throw httpError(429, 'Too many agent actions from this key. Wait a minute and try again.');
    const agent = agentFrom(session, { clientName, ctx });
    // Refuse up front what the owner could never do in the UI, so nothing waits for approval in vain.
    if (actions[name].check) await actions[name].check(args, owner);
    const alwaysReviewed = name === 'propose_skill' && !(await actions[name].canPullRequest?.(owner));
    if (mode === 'approval' || alwaysReviewed) {
      const req = await createRequest(owner, name, args, agent, { keyExpiresAt: session.expiresAt });
      return { status: 'pending_approval', requestId: req.id, expiresAt: req.expiresAt, message: `Waiting for an Admin to approve: ${req.describe}. Check with get_agent_request.` };
    }
    return applyAs(owner, name, args, agent);
  }

  /**
   * "Suggest a skill" from the UI: the same propose_skill path, always as a request an Admin approves (it opens a pull
   * request on approval when a team repo is linked). Works whatever the agent-write switches say: a person asked.
   */
  async function suggest(owner, args) {
    await actions.propose_skill.check(args, owner);
    const req = await createRequest(owner, 'propose_skill', args, { label: 'Suggested in Workplane', tokenId: 'ui' });
    return { status: 'pending_approval', requestId: req.id, expiresAt: req.expiresAt };
  }

  /**
   * A pending request expires when its time runs out, or at once when the key (or OAuth sign-in) that asked is revoked,
   * replaced or expired: approving it then would act for a key the team already took away. `keys` = the key store.
   */
  function withExpiry(r, keys) {
    if (r.status !== 'pending') return r;
    const tokenId = r.agent?.tokenId;
    if (keys && tokenId && tokenId !== 'ui') {
      const key = keys.get(tokenId);
      if (!key || key.revokedAt) return { ...r, status: 'expired', expiredReason: 'key-revoked', statusMessage: EXPIRED_MESSAGES['key-revoked'] };
      if (key.expiresAt && Date.parse(key.expiresAt) <= now()) return { ...r, status: 'expired', expiredReason: 'key-expired', statusMessage: EXPIRED_MESSAGES['key-expired'] };
    }
    if (Date.parse(r.expiresAt) <= now()) return { ...r, status: 'expired', expiredReason: 'timeout', statusMessage: EXPIRED_MESSAGES.timeout };
    return r;
  }
  async function listRequests() {
    const [list, tokens] = await Promise.all([store.getAgentRequests(), store.getMcpTokens ? store.getMcpTokens().catch(() => null) : null]);
    const keys = Array.isArray(tokens) ? new Map(tokens.map((k) => [k.id, k])) : null;
    return list.map((r) => withExpiry(r, keys));
  }
  function publicRequest(r) {
    const { args: _a, ...rest } = r;
    return rest;
  }

  async function decide(id, admin, approve, reason = '') {
    if (admin?.role !== 'admin') throw httpError(403, 'Only Admins can approve or deny agent requests.');
    const req = (await listRequests()).find((r) => r.id === id);
    if (!req) throw httpError(404, 'That agent request was not found.');
    if (req.status === 'expired') throw httpError(409, `That request expired: ${req.statusMessage || EXPIRED_MESSAGES.timeout}`);
    if (req.status !== 'pending') throw httpError(409, `That request is already ${req.status}.`);
    // Approving runs the action now, so the rules that apply now decide (not the ones when the agent asked).
    let owner = null;
    if (approve) {
      owner = await ownerSession({ ownerEmail: req.ownerEmail, ownerName: req.ownerName, tokenId: req.agent?.tokenId, name: req.agent?.label }).catch(() => null);
      // "Suggest a skill" from the UI is a person's request: it goes ahead whatever the agent switches say.
      if (req.agent?.tokenId !== 'ui') {
        const refusal = policyRefusal(await policy(), req.action, owner?.role);
        if (refusal) throw httpError(409, `${refusal} The request stays waiting: approve it once agents may do this again, or deny it.`);
      }
    }
    // Claim it first so a double click can't apply it twice.
    let claimed = false;
    await store.updateAgentRequests((list) => list.map((r) => (r.id === id && r.status === 'pending' ? ((claimed = true), { ...r, status: 'deciding' }) : r)));
    if (!claimed) throw httpError(409, 'That request is already being decided.');
    const decidedBy = clip(admin.name || admin.email, 120);
    const finish = (patch) => store.updateAgentRequests((list) => list.map((r) => (r.id === id ? { ...r, ...patch, decidedBy, decidedAt: new Date(now()).toISOString() } : r)));
    if (!approve) {
      await finish({ status: 'denied', reason: clip(reason, 200) });
      await store.appendAudit({ action: 'agent-request', actor: decidedBy, actorEmail: admin.email, detail: `Denied ${req.agent?.label || 'an agent'} (${req.ownerName || req.ownerEmail}): ${req.describe}`, agent: req.agent }).catch(() => {});
      await onEvent('approval.denied', { key: req.id, summary: `Denied: ${req.agent?.label || 'an agent'} asked to ${req.describe}.`, path: '/#agent-requests' });
      return { ...publicRequest(req), status: 'denied' };
    }
    // Applied as the owner (their current role), through the same code path as a direct action.
    if (!owner) {
      await finish({ status: 'failed', error: "The key's owner is no longer on the team." });
      throw httpError(409, "The key's owner is no longer on the team, so the request can't be applied.");
    }
    try {
      const out = await applyAs(owner, req.action, req.args, { ...req.agent, requestId: req.id, approvedBy: decidedBy });
      await finish({ status: 'approved', result: { actionId: out.actionId, status: out.status } });
      await onEvent('approval.approved', { key: req.id, summary: `Approved: ${req.agent?.label || 'an agent'} may ${req.describe}.`, path: '/#agent-requests' });
      return { ...publicRequest(req), status: 'approved', result: out };
    } catch (err) {
      await finish({ status: 'failed', error: clip(err.message, 300) });
      throw err;
    }
  }

  /** Undo an agent action through the same server functions, as the person clicking Undo (their own permissions). */
  async function undo(actionId, actor) {
    const rec = (await store.getAgentActions()).find((a) => a.id === actionId);
    if (!rec) throw httpError(404, 'That agent action was not found.');
    if (actor.role !== 'admin' && String(actor.email || '').toLowerCase() !== String(rec.ownerEmail || '').toLowerCase()) throw httpError(403, 'Only an Admin or the key owner can undo this.');
    if (!rec.undo || rec.undoneAt) throw httpError(409, rec.undoneAt ? 'Already undone.' : "This action can't be undone in one click.");
    await actions[rec.action].undo(rec.undo, actor);
    await store.updateAgentAction(actionId, { undoneAt: new Date(now()).toISOString(), undoneBy: clip(actor.name || actor.email, 120) });
    await store.appendAudit({ action: 'agent-undo', actor: actor.name || actor.email, actorEmail: actor.email, detail: `Undid ${rec.agent?.label || 'an agent'}: ${rec.describe}`, agent: rec.agent, ...(actor.role !== 'admin' ? { kind: 'member' } : {}) }).catch(() => {});
    return { ok: true, id: actionId };
  }

  /** What a person sees: Admins every request and action, others their own keys'. */
  async function overview(viewer) {
    const mine = (x) => viewer.role === 'admin' || String(x.ownerEmail || '').toLowerCase() === String(viewer.email || '').toLowerCase();
    const [requests, recent] = await Promise.all([listRequests(), store.getAgentActions()]);
    return {
      requests: requests.filter(mine).slice(0, 50).map(publicRequest),
      actions: recent.filter(mine).slice(0, 30).map(({ undo: u, ...a }) => ({ ...a, undoable: Boolean(u) && !a.undoneAt }))
    };
  }

  /** Status pulse: Admins see requests waiting; an owner sees their agents' requests waiting or decided today. */
  async function pulseBlocks(viewer) {
    if (!viewer?.email) return [];
    const list = await listRequests();
    const blocks = [];
    const pending = list.filter((r) => r.status === 'pending');
    if (viewer.role === 'admin' && pending.length) {
      blocks.push({ id: 'agent-requests', tone: 'yellow', badge: `${pending.length} agent request${pending.length === 1 ? '' : 's'}`, text: 'waiting for an Admin to approve or deny', actionType: 'agent-requests' });
    }
    const me = String(viewer.email).toLowerCase();
    const dayAgo = now() - 24 * 3600_000;
    const own = list.filter((r) => String(r.ownerEmail || '').toLowerCase() === me && (r.status === 'pending' ? viewer.role !== 'admin' : Date.parse(r.decidedAt || 0) > dayAgo));
    for (const r of own.slice(0, 3)) {
      const word = { pending: 'is waiting for an Admin', approved: 'was approved', denied: 'was denied', failed: 'was approved but failed', expired: 'expired' }[r.status] || r.status;
      blocks.push({ id: `agent-request-${r.id}`, tone: r.status === 'denied' || r.status === 'failed' ? 'yellow' : 'neutral', badge: `Your agent ${clip(r.agent?.label, 40)}`, text: `${r.describe}: ${word}.`, actionType: 'agent-requests' });
    }
    return blocks;
  }

  return { toolsFor, run, suggest, decide, undo, overview, pulseBlocks, listRequests };
}

/** Route keys ("METHOD /api/path") for every mutating /api route in server.js source, for the mapping test. */
export function mutatingRoutesFromSource(src) {
  const routes = new Set();
  for (const m of src.matchAll(/pathname === '(\/api\/[^']+)' && method === '(POST|PUT|PATCH|DELETE)'/g)) routes.add(`${m[2]} ${m[1]}`);
  const regexes = {};
  for (const m of src.matchAll(/const (\w+Match) = pathname\.match\(\/\^(.+?)\$\/\)/g)) {
    regexes[m[1]] = m[2].replace(/\\\//g, '/').replace(/\(\[\^\/\]\+\)/g, ':id');
  }
  for (const m of src.matchAll(/(\w+Match) && method === '(POST|PUT|PATCH|DELETE)'/g)) {
    if (regexes[m[1]]) routes.add(`${m[2]} ${regexes[m[1]]}`);
  }
  return [...routes];
}
