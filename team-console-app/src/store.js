import crypto from 'node:crypto';
import { sanitizeNotifications } from '../public/notificationEvents.js';
import { cleanActivityTypes } from '../public/activityTypes.js';
import { CARD_LIMITS, chipOf, cleanPins, isCardName, NO_CHIP, pinsWithoutChip } from '../public/cardTypes.js';
import { STARTER_CARDS } from './cards/starters.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ICON_PACK_IDS, ICON_PACKS } from '../public/iconPacks.js';
import { DEFAULT_ASK_SUBTITLE, FONT_ROLES, FONTS, fontsForRole, normalizeFonts, THEME_IDS, THEMES, themeShared, themeTokens } from '../public/themes.js';
import { buildDefaultConfig, buildDefaultNotes, DEFAULT_DESIGN_TOKENS, migrateDefaultShortcuts, resolveDefaultLinks, SIGN_IN_FOOTNOTES } from './defaults.js';
import { httpError, logError } from './errors.js';
import { applyLocks, assertNotLocked, parseFleetPolicy } from './policy.js';
import { ephemeralPolicy } from './ephemeral.js';
import { cleanGroupList } from './resourceGroups.js';
import { createMutex } from './mutex.js';
import { outageError } from './outage.js';
import { sniffImage } from './urlPreview.js';
import { agentContext, agentMeta, sanitizeAgentsPolicy } from './agentActions.js';
import { hasTeamSettings, normalizeCatalogConfigVars, sanitizeTeamSettings } from './services/ibmCatalog.js';
import { APP_CATEGORIES, cardErrors, MCP_SCOPES, MODEL_ID_PATTERN, REPO_NAME_RE, skillUiMeta } from './repo/schemas.js';
import { SIGN_IN_ACTIONS } from '../public/activityTypes.js';
import { ACCENT_TOKEN, fitsConsoleLogo, isValidHexColor, sanitizeLoginUi } from './services/ibmAppId.js';

const IMPORT_STATES = new Set(['importing', 'ready', 'failed', 'local']);
const IMPORT_STEPS = new Set(['finding', 'copying', 'reading']);
const SYNC_STATES = new Set(['synced', 'pending', 'failed', 'local']);
const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const cleanVersion = (v) => {
  const s = String(v || '').trim().replace(/^v/i, '').slice(0, 40);
  return VERSION_RE.test(s) ? s : '';
};
const cleanIso = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : '');
const cleanText = (v, max) => String(v || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);

/** The team catalog import's fields on an entry (src/catalogImport.js): state, upstream, versions, team settings, sync. */
function cleanImportFields(d) {
  const out = {};
  if (d.upstream && typeof d.upstream === 'object') {
    const u = d.upstream;
    const catalogId = String(u.catalogId || '').replace(/[^a-zA-Z0-9-]/g, '').slice(0, 60);
    const offeringId = String(u.offeringId || '').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 80);
    if (catalogId && offeringId) {
      out.upstream = { catalogId, offeringId, source: u.source === 'community' ? 'community' : 'ibm', ...(u.label ? { label: cleanText(u.label, 90) } : {}), ...(typeof u.url === 'string' && u.url.startsWith('https://') ? { url: u.url.slice(0, 500) } : {}) };
    }
  }
  if (IMPORT_STATES.has(d.importState)) out.importState = d.importState;
  if (IMPORT_STEPS.has(d.importStep) && (d.importState === 'importing' || d.updating)) out.importStep = d.importStep;
  // Where the entry's inputs came from: the imported version's configuration, or unknown (resource group checks).
  if (d.inputsSource === 'catalog' || d.inputsSource === 'unknown') out.inputsSource = d.inputsSource;
  if (d.importError) out.importError = cleanText(d.importError, 300);
  for (const k of ['importStartedAt', 'importedAt']) if (cleanIso(d[k])) out[k] = cleanIso(d[k]);
  for (const k of ['version', 'targetVersion', 'updateDismissed']) if (cleanVersion(d[k])) out[k] = cleanVersion(d[k]);
  if (Array.isArray(d.privateVersions)) {
    out.privateVersions = d.privateVersions.slice(0, 10).map((v) => ({
      flavor: cleanText(v?.flavor, 48),
      label: cleanText(v?.label, 60),
      locator: String(v?.locator || '').replace(/[^\w.-]/g, '').slice(0, 160),
      // What the publisher's own record said about this version when it was copied (src/catalogImport.js).
      ...(v?.publisher && typeof v.publisher === 'object' ? { publisher: { validated: v.publisher.validated === true, ...(Number(v.publisher.estimateMs) > 0 ? { estimateMs: Math.round(Number(v.publisher.estimateMs)) } : {}) } } : {})
    })).filter((v) => v.locator);
  }
  if (d.updateAvailable && cleanVersion(d.updateAvailable.version)) {
    out.updateAvailable = { version: cleanVersion(d.updateAvailable.version), ...(cleanIso(d.updateAvailable.checkedAt) ? { checkedAt: cleanIso(d.updateAvailable.checkedAt) } : {}) };
  }
  if (d.updating && cleanVersion(d.updating.version)) {
    out.updating = { version: cleanVersion(d.updating.version), ...(d.updating.error ? { error: cleanText(d.updating.error, 300) } : {}) };
  }
  if (d.team && typeof d.team === 'object') {
    const team = sanitizeTeamSettings(d.team);
    if (hasTeamSettings(team)) out.team = team;
  }
  if (d.sync && SYNC_STATES.has(d.sync.state)) {
    const original = d.sync.original && typeof d.sync.original === 'object' ? d.sync.original : null;
    out.sync = {
      state: d.sync.state,
      ...(cleanIso(d.sync.at) ? { at: cleanIso(d.sync.at) } : {}),
      ...(d.sync.error ? { error: cleanText(d.sync.error, 300) } : {}),
      ...(original ? { original: { defaults: sanitizeTeamSettings({ defaults: original.defaults }).defaults, hidden: Object.fromEntries(Object.entries(original.hidden || {}).filter(([k]) => /^[a-zA-Z0-9_-]{1,64}$/.test(k)).slice(0, 100).map(([k, v]) => [k, v === true])) } } : {})
    };
  }
  return out;
}

const SKILL_NAME_RE = /^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]?$/;

function decodeXmlEntities(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function parseListObjectsXml(xml) {
  const keys = [];
  const keyRe = /<Key>([\s\S]*?)<\/Key>/g;
  let m;
  while ((m = keyRe.exec(xml)) !== null) {
    keys.push(decodeXmlEntities(m[1]));
  }
  const truncated = /<IsTruncated>\s*true\s*<\/IsTruncated>/i.test(xml);
  const nextMatch = xml.match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/);
  const nextContinuationToken = nextMatch ? decodeXmlEntities(nextMatch[1]) : null;
  return { keys, truncated, nextContinuationToken };
}

function conflictError() {
  return httpError(409, 'Concurrent update conflict — please retry.');
}

function md5Etag(buf) {
  return `"${crypto.createHash('md5').update(buf).digest('hex')}"`;
}

// Local files have no conditional write, so check-then-write runs one at a time for every store in this process.
const localConditionalWrites = createMutex();

class LocalBackend {
  constructor(baseDir) {
    this.baseDir = baseDir;
    this.supportsConditionalWrites = true;
  }

  _resolve(key) {
    const clean = key.replace(/^\/+/, '');
    const resolved = path.resolve(this.baseDir, clean);
    if (!resolved.startsWith(this.baseDir + path.sep) && resolved !== this.baseDir) {
      throw new Error(`Unsafe storage key: ${key}`);
    }
    return resolved;
  }

  async getObject(key) {
    const res = await this.getObjectWithEtag(key);
    return res ? res.body : null;
  }

  async getObjectWithEtag(key) {
    try {
      const body = await fs.readFile(this._resolve(key));
      return { body, etag: md5Etag(body) };
    } catch (err) {
      if (err.code === 'ENOENT' || err.code === 'EISDIR') return null;
      throw err;
    }
  }

  async putObject(key, buffer, _contentType, { ifMatch, ifNoneMatch } = {}) {
    if (!ifMatch && !ifNoneMatch) return this._write(key, buffer);
    return localConditionalWrites.run(async () => {
      const current = await this.getObjectWithEtag(key);
      if (ifNoneMatch === '*' && current) throw conflictError();
      if (ifMatch && (!current || current.etag !== ifMatch)) throw conflictError();
      await this._write(key, buffer);
    });
  }

  async _write(key, buffer) {
    const target = this._resolve(key);
    await fs.mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fs.writeFile(tmp, buffer);
    await fs.rename(tmp, target);
  }

  async deleteObject(key) {
    try {
      await fs.unlink(this._resolve(key));
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }

  async listKeys(prefix) {
    const cleanPrefix = prefix.replace(/^\/+/, '');
    const results = [];
    const baseDir = this.baseDir;

    async function walk(dir) {
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch (err) {
        if (err.code === 'ENOENT') return;
        throw err;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
        } else if (entry.isFile() && !entry.name.endsWith('.tmp')) {
          const rel = path.relative(baseDir, full).split(path.sep).join('/');
          if (rel.startsWith(cleanPrefix)) {
            results.push(rel);
          }
        }
      }
    }

    await walk(baseDir);
    return results.sort();
  }
}

class CosBackend {
  constructor(config, iamClient, fetchImpl = globalThis.fetch) {
    this.endpoint = config.cosEndpoint;
    this.bucket = config.cosBucket;
    this.instanceId = config.cosInstanceId;
    this.iamClient = iamClient;
    this.fetchImpl = fetchImpl;
    this.supportsConditionalWrites = true;
  }

  _objectUrl(key) {
    const encodedKey = key
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    return `${this.endpoint}/${encodeURIComponent(this.bucket)}/${encodedKey}`;
  }

  async _headers(extra = {}) {
    const token = await this.iamClient.getAccessToken();
    const headers = {
      Authorization: `Bearer ${token}`,
      ...extra
    };
    if (this.instanceId) {
      headers['ibm-service-instance-id'] = this.instanceId;
    }
    return headers;
  }

  async _fail(op, key, res) {
    let detail = '';
    try {
      detail = (await res.text()).slice(0, 300);
    } catch {
      // ignore
    }
    logError(`COS ${op} ${key} failed (${res.status})`, new Error(detail));
    throw new Error(`COS ${op} failed (${res.status})`);
  }

  async getObject(key) {
    const res = await this.getObjectWithEtag(key);
    return res ? res.body : null;
  }

  async getObjectWithEtag(key) {
    const res = await this.fetchImpl(this._objectUrl(key), {
      method: 'GET',
      headers: await this._headers()
    });
    if (res.status === 404) return null;
    if (!res.ok) await this._fail('GET', key, res);
    const arr = await res.arrayBuffer();
    return { body: Buffer.from(arr), etag: res.headers?.get?.('etag') || null };
  }

  /** `must`: the conditions decide who gets in, so never save without them, whatever the bucket supports. */
  async putObject(key, buffer, contentType = 'application/octet-stream', { ifMatch, ifNoneMatch, must = false } = {}) {
    const extra = { 'Content-Type': contentType };
    const conditional = (must || this.supportsConditionalWrites) && (ifMatch || ifNoneMatch);
    if (conditional && ifMatch) extra['If-Match'] = ifMatch;
    if (conditional && ifNoneMatch) extra['If-None-Match'] = ifNoneMatch;
    const res = await this.fetchImpl(this._objectUrl(key), {
      method: 'PUT',
      headers: await this._headers(extra),
      body: buffer
    });
    if (res.status === 412 && conditional) throw conflictError();
    if (res.status === 501 && conditional && !must) {
      this.supportsConditionalWrites = false;
      return this.putObject(key, buffer, contentType);
    }
    if (!res.ok) await this._fail('PUT', key, res);
  }

  async deleteObject(key) {
    const res = await this.fetchImpl(this._objectUrl(key), {
      method: 'DELETE',
      headers: await this._headers()
    });
    if (!res.ok && res.status !== 404) await this._fail('DELETE', key, res);
  }

  async listKeys(prefix) {
    const keys = [];
    let continuationToken = null;
    do {
      const qs = new URLSearchParams({
        'list-type': '2',
        prefix
      });
      if (continuationToken) {
        qs.set('continuation-token', continuationToken);
      }
      const res = await this.fetchImpl(`${this.endpoint}/${encodeURIComponent(this.bucket)}?${qs.toString()}`, {
        method: 'GET',
        headers: await this._headers()
      });
      if (!res.ok) await this._fail('LIST', prefix, res);
      const xml = await res.text();
      const parsed = parseListObjectsXml(xml);
      keys.push(...parsed.keys);
      continuationToken = parsed.truncated ? parsed.nextContinuationToken : null;
    } while (continuationToken);
    return keys.sort();
  }
}

/** Sort skill names in place by the team's order (Work with AI → Skills); unlisted names keep their order after them. */
export function sortBySkillOrder(names, order) {
  const rank = new Map((Array.isArray(order) ? order : []).map((n, i) => [n, i]));
  const at = new Map(names.map((n, i) => [n, i]));
  return names.sort((a, b) => (rank.get(a) ?? 1e6 + at.get(a)) - (rank.get(b) ?? 1e6 + at.get(b)));
}

export function sanitizeSkillName(raw) {
  const name = String(raw || '').trim().toLowerCase();
  if (!SKILL_NAME_RE.test(name)) {
    throw httpError(400, 'Skill name must be 1–64 lowercase letters, digits, or hyphens.');
  }
  return name;
}

export function extractSkillSummary(content) {
  const text = String(content || '');
  const fmMatch = text.match(/^---\s*\n([\s\S]*?)\n---/);
  if (fmMatch) {
    const descMatch = fmMatch[1].match(/^description\s*:\s*(.+)$/m);
    if (descMatch) return descMatch[1].trim().replace(/^["']|["']$/g, '').slice(0, 220);
  }
  const firstPara = text
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith('#') && !l.startsWith('---'));
  return (firstPara || 'Team skill instructions').slice(0, 220);
}

export function requireHttpsUrl(raw, label = 'URL') {
  const trimmed = String(raw || '').trim();
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw httpError(400, `${label} must be a valid https:// URL.`);
  }
  if (parsed.protocol !== 'https:') {
    throw httpError(400, `${label} must use https:// (got ${parsed.protocol}).`);
  }
  return parsed.toString();
}

function sanitizeColorOrToken(val, fallback) {
  const s = String(val ?? '').trim();
  if (!s || s.length > 120 || /[;{}<>]/.test(s)) return fallback;
  return s;
}

/**
 * A sign-in page change names only what changes (`{ tabTitle }`, say): the rest of the stored page stays. Without this
 * the merge in updateConfig took the defaults for the rest, and the header color went back to Carbon blue.
 */
function withLoginUi(patch, current) {
  if (!patch?.loginUi || typeof patch.loginUi !== 'object' || Array.isArray(patch.loginUi)) return patch;
  return { ...patch, loginUi: sanitizeLoginUi(patch.loginUi, current?.loginUi || {}, { strict: true }) };
}

/**
 * A patch that switches theme without colors of its own (fleet_policy defaults, workplane_config, the API) takes the
 * new theme's colors. Customize sends the theme with its colors (and any tweaks), which are kept as sent.
 */
export function withThemeTokens(patch, current) {
  if (!patch || typeof patch.theme !== 'string' || !THEMES[patch.theme] || patch.tokens || patch.theme === current?.theme) return patch;
  return { ...patch, tokens: { ...themeTokens(patch.theme), shared: { ...(current?.tokens?.shared || {}), ...themeShared(patch.theme) } } };
}

/** Home page sections an admin can reorder or hide. */
export const HOME_SECTIONS = ['ask', 'cards', 'glance', 'apps', 'projects', 'shortcuts'];

/** { order, hidden } with known section ids only; missing sections keep their default place at the end. */
export function sanitizeHomeLayout(raw = {}) {
  const known = (list) => [...new Set((Array.isArray(list) ? list : []).map((s) => String(s || '').trim()))].filter((s) => HOME_SECTIONS.includes(s));
  const order = known(raw.order);
  // A layout saved before cards existed keeps its order and gets them in their usual place, under Ask.
  if (order.includes('ask') && !order.includes('cards')) order.splice(order.indexOf('ask') + 1, 0, 'cards');
  for (const id of HOME_SECTIONS) if (!order.includes(id)) order.push(id);
  return { order, hidden: known(raw.hidden) };
}

export function sanitizeConsoleConfig(incoming, base, { strictUrls = false } = {}) {
  const next = structuredClone(base);
  if (!incoming || typeof incoming !== 'object') return next;

  if (typeof incoming.title === 'string') {
    const t = incoming.title.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60);
    if (t) next.title = t;
  }
  if (typeof incoming.brandIcon === 'string' && (['team', 'grid', 'compass', 'shield', 'spark', 'custom'].includes(incoming.brandIcon) || /^c-[a-z0-9-]{1,40}$/.test(incoming.brandIcon))) {
    next.brandIcon = incoming.brandIcon;
  }
  if (incoming.brandIconChosen === true) next.brandIconChosen = true;
  if (typeof incoming.customBrandIconUrl === 'string') {
    const raw = incoming.customBrandIconUrl.trim();
    if (!raw) {
      next.customBrandIconUrl = '';
    } else if (/^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]{1,65536}$/i.test(raw) || /^https:\/\/[^\s<>"]{1,300}$/i.test(raw)) {
      next.customBrandIconUrl = raw;
    } else if (strictUrls) {
      throw httpError(400, 'Custom icon URL must use https:// or an uploaded PNG/JPEG/WEBP/SVG image.');
    }
  }

  if (typeof incoming.aiEnabled === 'boolean') {
    next.aiEnabled = incoming.aiEnabled;
  }
  if (typeof incoming.sampleData === 'boolean') next.sampleData = incoming.sampleData;
  if (typeof incoming.aiAllowanceRequests === 'boolean') next.aiAllowanceRequests = incoming.aiAllowanceRequests;
  if (typeof incoming.aiAttachments === 'boolean') next.aiAttachments = incoming.aiAttachments;
  if (typeof incoming.broadcastsEnabled === 'boolean') next.broadcastsEnabled = incoming.broadcastsEnabled;
  if (typeof incoming.activityAdminsOnly === 'boolean') next.activityAdminsOnly = incoming.activityAdminsOnly;
  if (Array.isArray(incoming.activityHiddenTypes)) next.activityHiddenTypes = cleanActivityTypes(incoming.activityHiddenTypes);
  if (incoming.cards && typeof incoming.cards === 'object' && !Array.isArray(incoming.cards)) {
    const c = incoming.cards;
    next.cards = {
      enabled: typeof c.enabled === 'boolean' ? c.enabled : next.cards?.enabled !== false,
      teamPins: c.teamPins === undefined ? next.cards?.teamPins || [] : cleanPins(c.teamPins)
    };
  }
  if (incoming.notesMode === 'everyone' || incoming.notesMode === 'admins') next.notesMode = incoming.notesMode;
  if (typeof incoming.mcpEnabled === 'boolean') next.mcpEnabled = incoming.mcpEnabled;
  if (typeof incoming.mcpUserTokensEnabled === 'boolean') next.mcpUserTokensEnabled = incoming.mcpUserTokensEnabled;
  if (typeof incoming.mcpOauthEnabled === 'boolean') next.mcpOauthEnabled = incoming.mcpOauthEnabled;
  if (incoming.mcpOauthMaxSessionDays !== undefined) {
    const days = Number(incoming.mcpOauthMaxSessionDays);
    if (Number.isInteger(days) && days >= 1 && days <= 90) next.mcpOauthMaxSessionDays = days;
    else if (strictUrls) throw httpError(400, 'OAuth sign-in length must be a whole number of days from 1 to 90.');
  }
  if (incoming.agents !== undefined) next.agents = sanitizeAgentsPolicy(incoming.agents, base.agents);
  if (incoming.notifications !== undefined) next.notifications = sanitizeNotifications(incoming.notifications, base.notifications);
  if (incoming.mcpScope && typeof incoming.mcpScope === 'object' && !Array.isArray(incoming.mcpScope)) {
    next.mcpScope = Object.fromEntries(MCP_SCOPES.map((k) => [k, incoming.mcpScope[k] !== false]));
  }
  if (typeof incoming.aiModelId === 'string') {
    const id = incoming.aiModelId.trim();
    if (!id || new RegExp(MODEL_ID_PATTERN).test(id)) next.aiModelId = id;
    else if (strictUrls) throw httpError(400, 'Ask model must be a watsonx.ai model id such as ibm/granite-4-h-small.');
  }
  if (Array.isArray(incoming.importedProjects)) {
    next.importedProjects = [...new Set(incoming.importedProjects.map(String).filter((id) => /^[A-Za-z0-9-]{8,64}$/.test(id)))].slice(0, 200);
  }
  if (incoming.aiMonthlyTokensPerPerson !== undefined && incoming.aiMonthlyTokensPerPerson !== null && incoming.aiMonthlyTokensPerPerson !== '') {
    const cap = Number(incoming.aiMonthlyTokensPerPerson);
    if (Number.isInteger(cap) && cap >= 0 && cap <= 10_000_000) {
      next.aiMonthlyTokensPerPerson = cap;
    } else if (strictUrls) {
      throw httpError(400, 'AI tokens per person must be a whole number from 0 (no cap) to 10,000,000.');
    }
  }
  if (typeof incoming.assistantSubtitle === 'string') {
    const sub = incoming.assistantSubtitle.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80);
    next.assistantSubtitle = sub || DEFAULT_ASK_SUBTITLE;
  }
  if (typeof incoming.assistantName === 'string') {
    const aName = incoming.assistantName.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60);
    if (aName) next.assistantName = aName;
  }
  if (typeof incoming.assistantIcon === 'string' && ['spark', 'bot', 'brain', 'orbit', 'compass', 'custom'].includes(incoming.assistantIcon)) {
    next.assistantIcon = incoming.assistantIcon;
  }
  if (typeof incoming.customAssistantIconUrl === 'string') {
    const raw = incoming.customAssistantIconUrl.trim();
    if (!raw) {
      next.customAssistantIconUrl = '';
    } else if (/^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]{1,65536}$/i.test(raw) || /^https:\/\/[^\s<>"]{1,300}$/i.test(raw)) {
      next.customAssistantIconUrl = raw;
    } else if (strictUrls) {
      throw httpError(400, 'Custom AI icon URL must use https:// or an uploaded PNG/JPEG/WEBP/SVG image.');
    }
  }

  if (Array.isArray(incoming.enabledSkills)) {
    next.enabledSkills = Array.from(
      new Set(
        incoming.enabledSkills
          .map((s) => String(s || '').trim().toLowerCase())
          .filter((s) => SKILL_NAME_RE.test(s))
      )
    ).slice(0, 100);
  }

  if (typeof incoming.theme === 'string' && THEMES[incoming.theme]) next.theme = incoming.theme;
  else if (incoming.theme !== undefined && strictUrls) throw httpError(400, `Theme must be one of: ${THEME_IDS.join(', ')}.`);
  if (typeof incoming.iconPack === 'string' && Object.hasOwn(ICON_PACKS, incoming.iconPack)) next.iconPack = incoming.iconPack;
  else if (incoming.iconPack !== undefined && strictUrls) throw httpError(400, `Icon pack must be one of: ${ICON_PACK_IDS.join(', ')}.`);
  if (incoming.fonts && typeof incoming.fonts === 'object' && !Array.isArray(incoming.fonts)) {
    if (strictUrls) {
      for (const role of FONT_ROLES) {
        const id = incoming.fonts[role];
        if (id !== undefined && !FONTS[id]?.roles.includes(role)) throw httpError(400, `The ${role} font must be one of: ${fontsForRole(role).join(', ')}.`);
      }
    }
    next.fonts = normalizeFonts({ ...next.fonts, ...incoming.fonts });
  }

  if (incoming.tokens && typeof incoming.tokens === 'object') {
    for (const mode of ['light', 'dark', 'shared']) {
      if (incoming.tokens[mode] && typeof incoming.tokens[mode] === 'object') {
        for (const [k, defVal] of Object.entries(DEFAULT_DESIGN_TOKENS[mode])) {
          if (incoming.tokens[mode][k] !== undefined) {
            next.tokens[mode][k] = sanitizeColorOrToken(incoming.tokens[mode][k], next.tokens[mode][k] ?? defVal);
          }
        }
      }
    }
  }

  if (Array.isArray(incoming.apps)) {
    const normalizeVis = (raw) => {
      const v = String(raw || '').trim().toLowerCase();
      if (v === 'available' || v === 'optional') return 'available';
      if (v === 'excluded' || v === 'hidden') return 'excluded';
      return 'included';
    };
    const normalizeAppUrl = (rawUrl) => {
      try {
        const u = new URL(rawUrl);
        const cleanPath = u.pathname.replace(/\/+$/, '') || '/';
        return `${u.origin.toLowerCase()}${cleanPath.toLowerCase()}${u.search}`;
      } catch {
        return String(rawUrl || '').trim().toLowerCase();
      }
    };
    const seenIds = new Set();
    const seenUrls = new Set();
    const cleanedApps = [];
    for (const [idx, a] of incoming.apps.slice(0, 60).entries()) {
      if (!a || typeof a.name !== 'string' || typeof a.url !== 'string') continue;
      const name = String(a.name).trim().slice(0, 60);
      if (!name) continue;
      let url;
      if (strictUrls) {
        url = requireHttpsUrl(a.url, `App "${name || idx + 1}" URL`);
      } else {
        try {
          url = requireHttpsUrl(a.url);
        } catch {
          url = 'https://cloud.ibm.com';
        }
      }
      const id = String(a.id || `app-${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || `app-${idx + 1}`;
      const idKey = id.toLowerCase();
      const urlKey = normalizeAppUrl(url);
      if (seenIds.has(idKey) || seenUrls.has(urlKey)) {
        if (strictUrls) {
          throw httpError(400, `Duplicate app is not allowed: "${name}" matches an existing app.`);
        }
        continue;
      }
      seenIds.add(idKey);
      seenUrls.add(urlKey);
      // Custom app status feeds were removed (CHANGELOG): a stored statusUrl is ignored and dropped on save.
      const statusComponent = typeof a.statusComponent === 'string' ? a.statusComponent.trim().slice(0, 80) : '';
      const statusKeywords = Array.isArray(a.statusKeywords)
        ? a.statusKeywords.map((kw) => String(kw || '').trim().toLowerCase().slice(0, 48)).filter(Boolean).slice(0, 10)
        : [];
      // Use-case tags: known values only; a default app saved before tags existed takes the default's.
      const fallbackCats = (base?.apps || []).find((d) => d.id === id)?.categories;
      const rawCats = Array.isArray(a.categories) ? a.categories : Array.isArray(fallbackCats) ? fallbackCats : [];
      const categories = [...new Set(rawCats.map((c) => String(c || '').trim()))].filter((c) => APP_CATEGORIES.includes(c));
      cleanedApps.push({
        id,
        name,
        description: String(a.description || '').trim().slice(0, 100),
        url,
        icon: String(a.icon || 'paver').replace(/[^a-z0-9-]/gi, '').slice(0, 32) || 'paver',
        badge: String(a.badge || '').trim().slice(0, 20),
        visibility: normalizeVis(a.visibility),
        ...(/^[a-f0-9]{32}$/.test(String(a.iconId || '')) ? { iconId: a.iconId } : {}),
        ...(statusComponent ? { statusComponent } : {}),
        ...(statusKeywords.length ? { statusKeywords } : {}),
        ...(categories.length ? { categories } : {})
      });
    }
    next.apps = cleanedApps;
  }

  if (Array.isArray(incoming.shortcuts)) {
    next.shortcuts = incoming.shortcuts
      .slice(0, 24)
      .filter((s) => s && typeof s.label === 'string' && typeof s.url === 'string')
      .map((s, idx) => {
        const label = String(s.label).trim().slice(0, 50);
        let url;
        if (strictUrls) {
          url = requireHttpsUrl(s.url, `Shortcut "${label || idx + 1}" URL`);
        } else {
          try {
            url = requireHttpsUrl(s.url);
          } catch {
            url = 'https://cloud.ibm.com';
          }
        }
        return {
          id: String(s.id || `sc-${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || `sc-${idx + 1}`,
          label,
          url,
          adminOnly: Boolean(s.adminOnly),
          ...(/^[a-f0-9]{32}$/.test(String(s.iconId || '')) ? { iconId: s.iconId } : {})
        };
      })
      .filter((s) => s.label);
  }

  if (incoming.pinnedOutputs && typeof incoming.pinnedOutputs === 'object' && !Array.isArray(incoming.pinnedOutputs)) {
    const cleaned = {};
    for (const [projId, keys] of Object.entries(incoming.pinnedOutputs)) {
      if (!projId || !Array.isArray(keys)) continue;
      cleaned[String(projId).slice(0, 80)] = Array.from(
        new Set(keys.map((k) => String(k || '').trim().slice(0, 120)).filter(Boolean))
      ).slice(0, 30);
    }
    next.pinnedOutputs = cleaned;
  }

  if (incoming.loginUi && typeof incoming.loginUi === 'object' && !Array.isArray(incoming.loginUi)) {
    next.loginUi = sanitizeLoginUi(incoming.loginUi, next.loginUi || {}, { strict: strictUrls });
  }

  if (Array.isArray(incoming.teamCatalogDAs)) {
    const seenDaIds = new Set();
    const cleanedDAs = [];
    for (const [idx, d] of incoming.teamCatalogDAs.slice(0, 60).entries()) {
      if (!d || typeof d !== 'object') continue;
      const id = String(d.id || d.name || `da-${idx + 1}`).replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 80);
      if (!id || seenDaIds.has(id.toLowerCase())) continue;
      seenDaIds.add(id.toLowerCase());
      let consoleUrl = 'https://cloud.ibm.com/catalog/architecture/deployable-architectures';
      if (d.consoleUrl) {
        if (strictUrls) {
          consoleUrl = requireHttpsUrl(d.consoleUrl, `Catalog DA "${d.label || d.name || id}" URL`);
        } else {
          try {
            consoleUrl = requireHttpsUrl(d.consoleUrl);
          } catch {
            consoleUrl = 'https://cloud.ibm.com/catalog/architecture/deployable-architectures';
          }
        }
      }
      cleanedDAs.push({
        id,
        catalogId: String(d.catalogId || 'ibm-cloud-public').slice(0, 80),
        name: String(d.name || id).trim().slice(0, 80),
        label: String(d.label || d.name || id).trim().slice(0, 90),
        description: String(d.description || d.summary || '').trim().slice(0, 220),
        category: String(d.category || 'Architecture').trim().slice(0, 48),
        // Flavor labels never carry pricing ("Quickstart ($0)" is stored as "Quickstart"; older entries too).
        flavor: String(d.flavor || 'Standard').replace(/\s*\((?:\$[\d.,]+|free|paid|no cost)\)\s*/gi, ' ').replace(/\s+/g, ' ').trim().slice(0, 48) || 'Standard',
        region: String(d.region || 'us-south').trim().slice(0, 32),
        costTier: String(d.costTier || 'Usage-based').trim().slice(0, 40),
        consoleUrl,
        addedBy: String(d.addedBy || '').trim().slice(0, 120),
        addedAt: String(d.addedAt || '').trim().slice(0, 40),
        privateOfferingId: String(d.privateOfferingId || '').trim().slice(0, 100),
        ...(d.ephemeral === true ? { ephemeral: true } : {}),
        ...(d.source === 'community' ? { source: 'community' } : {}),
        // One variation per entry (entries from before keep every imported flavor and have none).
        ...(d.variation && typeof d.variation === 'object' && String(d.variation.name || '').trim()
          ? { variation: { name: String(d.variation.name).trim().slice(0, 48), label: String(d.variation.label || d.variation.name).trim().slice(0, 48) }, ...(d.templateLabel ? { templateLabel: String(d.templateLabel).trim().slice(0, 60) } : {}) }
          : {}),
        ...cleanImportFields(d),
        // The same normalized input model as the catalog service (sensitive inputs never keep a value).
        variables: normalizeCatalogConfigVars(Array.isArray(d.variables) ? d.variables : [{ key: 'prefix', label: 'Prefix', default: 'team', required: false, hidden: false }])
      });
    }
    next.teamCatalogDAs = cleanedDAs;
  }

  if (incoming.skillLabels && typeof incoming.skillLabels === 'object' && !Array.isArray(incoming.skillLabels)) {
    // Button text for a skill's pill in Ask; the skill keeps its slash name.
    const labels = {};
    for (const [rawName, rawLabel] of Object.entries(incoming.skillLabels).slice(0, 100)) {
      const name = String(rawName || '').trim().toLowerCase();
      const label = String(rawLabel || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40);
      if (SKILL_NAME_RE.test(name) && label) labels[name] = label;
    }
    next.skillLabels = labels;
  }

  if (Array.isArray(incoming.skillOrder)) {
    // The team's skill order (names; skills not listed follow alphabetically). Names of deleted skills are harmless.
    next.skillOrder = [...new Set(incoming.skillOrder.map((n) => String(n || '').trim().toLowerCase()).filter((n) => SKILL_NAME_RE.test(n)))].slice(0, 100);
  }

  if (incoming.homeLayout && typeof incoming.homeLayout === 'object' && !Array.isArray(incoming.homeLayout)) {
    next.homeLayout = sanitizeHomeLayout(incoming.homeLayout);
  }

  if (incoming.statusPulse && typeof incoming.statusPulse === 'object' && !Array.isArray(incoming.statusPulse)) {
    next.statusPulse = {
      ciAlerts: incoming.statusPulse.ciAlerts !== false,
      repoAlerts: incoming.statusPulse.repoAlerts !== false
    };
  }

  if (incoming.ephemeral && typeof incoming.ephemeral === 'object' && !Array.isArray(incoming.ephemeral)) {
    // Out-of-range values are clamped, and the default never exceeds the maximum.
    next.ephemeral = ephemeralPolicy({ ephemeral: { ...(base?.ephemeral || {}), ...incoming.ephemeral } });
  }

  if (incoming.deploy && typeof incoming.deploy === 'object' && !Array.isArray(incoming.deploy)) {
    // Names only (checked against the groups the deploy profile can reach when an Admin saves, and again on use).
    const list = Array.isArray(incoming.deploy.allowedResourceGroups) ? incoming.deploy.allowedResourceGroups : base?.deploy?.allowedResourceGroups;
    next.deploy = { allowedResourceGroups: cleanGroupList(list) };
  }

  if (incoming.projectRepos && typeof incoming.projectRepos === 'object' && !Array.isArray(incoming.projectRepos)) {
    const cleaned = {};
    for (const [key, repo] of Object.entries(incoming.projectRepos).slice(0, 100)) {
      const k = String(key || '').trim().slice(0, 80);
      const r = String(repo || '').trim();
      if (k && REPO_NAME_RE.test(r)) {
        cleaned[k] = r;
      } else if (strictUrls && k) {
        throw httpError(400, `Project repo for "${k}" must look like "owner/name".`);
      }
    }
    next.projectRepos = cleaned;
  }

  return next;
}

/** Pure helper: pin or unpin one output key for a project. */
export function togglePinnedOutput(pinnedOutputs, projectId, outputKey, pinned) {
  const projId = String(projectId || '').trim().slice(0, 80);
  const keyName = String(outputKey || '').trim().slice(0, 120);
  if (!projId || !keyName) throw httpError(400, 'projectId and outputKey are required');
  const pins = { ...(pinnedOutputs || {}) };
  const list = Array.isArray(pins[projId]) ? [...pins[projId]] : [];
  const exists = list.includes(keyName);
  const shouldPin = pinned === undefined ? !exists : Boolean(pinned);
  if (shouldPin && !exists) {
    list.unshift(keyName);
  } else if (!shouldPin && exists) {
    pins[projId] = list.filter((k) => k !== keyName);
  }
  if (shouldPin) pins[projId] = list.slice(0, 30);
  return pins;
}

const CONFIG_KEY = 'console-config.json';
const NOTES_KEY = 'team-notes.json';
const SKILLS_PREFIX = 'skills/';
const TOKEN_USAGE_KEY = '_meta/token-usage.json';
const SESSION_EPOCH_KEY = '_meta/session-epoch.json';
const BOOTSTRAP_KEY = '_meta/bootstrap.json';
const MCP_TOKENS_KEY = '_meta/mcp-tokens.json';
const OAUTH_KEY = '_meta/oauth.json';
const USER_PREFS_KEY = '_meta/user-prefs.json';
const CARDS_KEY = 'cards.json';
/** Cards one person keeps on their own Home (never in the repo): valid ones with a chip only, up to 6. */
const cleanOwnCards = (list) => (Array.isArray(list) ? list : []).filter((c) => !cardErrors(c).length && chipOf(c)).slice(0, CARD_LIMITS.own);
/** A copy with object keys in order, so two cards compare equal whatever order their files use. */
const sortKeys = (v) => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v);
const CATALOG_SPEC_KEY = 'team-catalog-spec.json';
const REPO_STATE_KEY = '_meta/repo-state.json';
const AUDIT_LOG_KEY = '_meta/audit-log.json';
const SNAPSHOTS_KEY = '_meta/snapshots.json';
const LAST_SEEN_KEY = '_meta/last-seen.json';
const BROADCAST_KEY = '_meta/broadcast.json';
// Admin and member entries are kept separately, so member activity never pushes Admin actions out of the log.
const MAX_AUDIT_ENTRIES_PER_KIND = 200;
const PASSKEYS_KEY = '_meta/passkeys.json';
const MAX_CONFLICT_RETRIES = 6;
const REVOKED_SESSIONS_KEY = '_meta/revoked-sessions.json';
const MAX_REVOKED_SESSIONS = 2000;
const ROLE_CACHE_KEY = '_meta/verified-roles.json';
// Per-call MCP audit (agents such as watsonx Orchestrate): its own file and retention, so busy agents never push
// Admin changes out of Activity.
const MCP_AUDIT_KEY = '_meta/mcp-audit.json';
const MAX_MCP_AUDIT_ENTRIES = 500;
const MCP_AUDIT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_SNAPSHOTS = 20;
// Governed agent writes: approval requests and the per-action record (before/after, undo data).
const AGENT_REQUESTS_KEY = '_meta/agent-requests.json';
/** Project owners Workplane resolved or an Admin set: { [projectId]: { source, iamId, email, name, at, setBy } }. */
const PROJECT_OWNERS_KEY = '_meta/project-owners.json';
/** One click deploys in flight or just finished (src/services/deployPipeline.js), by project ID. */
const DEPLOYMENTS_KEY = '_meta/deployments.json';
const MAX_DEPLOYMENTS = 50;
// Projects Workplane couldn't add to its deploy profile's trust: { [projectId]: { reason, at } }, shown on the tile.
const WATSONX_PROJECT_KEY = '_meta/watsonx-project.json';
const DEPLOY_TRUST_KEY = '_meta/deploy-trust.json';
const MAX_DEPLOY_TRUST = 50;
const AGENT_ACTIONS_KEY = '_meta/agent-actions.json';
const MAX_AGENT_ACTIONS = 300;

const LEGACY_DEFAULT_NAME = 'Team Console';

export function createStore(config, { iamClient, fetchImpl = globalThis.fetch, backend: injectedBackend } = {}) {
  const backend =
    injectedBackend ||
    (config.storageMode === 'cos'
      ? new CosBackend(config, iamClient, fetchImpl)
      : new LocalBackend(config.dataDir));

  const writeLock = createMutex();
  // The Platform Team's locks (fleet_policy) are applied over the stored config on every read.
  const fleetPolicy = parseFleetPolicy(config.fleetPolicyRaw);
  let initialized = false;
  let initPromise = null;
  let resolvedLinks = null;

  async function getResolvedLinks() {
    if (!resolvedLinks) {
      resolvedLinks = await resolveDefaultLinks(config, { fetchImpl });
    }
    return resolvedLinks;
  }

  async function readJson(key, fallback = null) {
    const buf = await backend.getObject(key);
    if (!buf) return fallback;
    try {
      return JSON.parse(buf.toString('utf8'));
    } catch {
      return fallback;
    }
  }

  async function writeJson(key, obj, conditions) {
    await backend.putObject(key, Buffer.from(JSON.stringify(obj, null, 2), 'utf8'), 'application/json; charset=utf-8', conditions);
  }

  async function seedDefaultsIfNeeded() {
    const linksManifest = await getResolvedLinks();
    const existingCfg = await backend.getObject(CONFIG_KEY);
    if (!existingCfg) {
      await writeJson(CONFIG_KEY, buildDefaultConfig(config, linksManifest));
    }

    const existingNotes = await backend.getObject(NOTES_KEY);
    if (!existingNotes) {
      await writeJson(NOTES_KEY, buildDefaultNotes(config));
    }

    const existingSkills = await backend.listKeys(SKILLS_PREFIX);
    if (existingSkills.length === 0 && config.defaultSkillsDir) {
      try {
        const entries = await fs.readdir(config.defaultSkillsDir, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isDirectory()) continue;
          const safeName = sanitizeSkillName(entry.name);
          const skillPath = path.join(config.defaultSkillsDir, entry.name, 'SKILL.md');
          try {
            const content = await fs.readFile(skillPath, 'utf8');
            await backend.putObject(`${SKILLS_PREFIX}${safeName}/SKILL.md`, Buffer.from(content, 'utf8'), 'text/markdown; charset=utf-8');
          } catch {
            // skip missing SKILL.md
          }
        }
      } catch {
        // ignore missing default-skills dir
      }
    }
  }

  async function ensureInitialized() {
    if (initialized) return;
    if (!initPromise) {
      initPromise = writeLock
        .run(async () => {
          if (initialized) return;
          await seedDefaultsIfNeeded();
          initialized = true;
        })
        .finally(() => {
          initPromise = null;
        });
    }
    return initPromise;
  }

  async function getConfig() {
    await ensureInitialized();
    const linksManifest = await getResolvedLinks();
    const fallback = buildDefaultConfig(config, linksManifest);
    const saved = await readJson(CONFIG_KEY, fallback);
    // 'grid' was the default logo before v2.2.4; anyone who never picked a logo gets the new team mark.
    if (saved && saved.brandIcon === 'grid' && !saved.brandIconChosen) saved.brandIcon = 'team';
    // cloud.ibm.com/admin/catalogs/private stopped working; saved shortcuts move to Catalog Management.
    if (saved && Array.isArray(saved.shortcuts)) {
      for (const sc of saved.shortcuts) {
        if (sc && typeof sc.url === 'string' && /^https:\/\/cloud\.ibm\.com\/admin\/catalogs\/private\/?$/.test(sc.url)) {
          sc.url = config.teamCatalogId ? `https://cloud.ibm.com/content-mgmt/catalogs/${encodeURIComponent(config.teamCatalogId)}` : 'https://cloud.ibm.com/content-mgmt/catalogs';
        }
      }
    }
    // Shortcuts that duplicate App tiles (billing, IAM, account…) retire when the team never changed them.
    if (saved && Array.isArray(saved.shortcuts)) saved.shortcuts = migrateDefaultShortcuts(saved.shortcuts, fallback.shortcuts);
    // Legacy default: "Team Console" was the original default name, before the renames. A title, assistant name or sign-in
    // tab title still equal to that old default was never changed, so it follows the new default, unless
    // the deployment's team_name is still that legacy name on purpose. Any other value is kept.
    if (saved && config.teamName !== LEGACY_DEFAULT_NAME) {
      if (saved.title === LEGACY_DEFAULT_NAME) saved.title = fallback.title;
      if (saved.assistantName === LEGACY_DEFAULT_NAME) saved.assistantName = fallback.assistantName;
      if (saved.loginUi && typeof saved.loginUi === 'object' && saved.loginUi.tabTitle === LEGACY_DEFAULT_NAME) {
        saved.loginUi.tabTitle = fallback.loginUi.tabTitle;
      }
    }
    // Team catalog flavor labels never carry pricing: older entries saved "Quickstart ($0)" and read as "Quickstart".
    if (saved && Array.isArray(saved.teamCatalogDAs)) {
      for (const d of saved.teamCatalogDAs) if (d && typeof d.flavor === 'string') d.flavor = d.flavor.replace(/\s*\((?:\$[\d.,]+|free|paid|no cost)\)\s*/gi, ' ').replace(/\s+/g, ' ').trim() || 'Standard';
    }
    // One logo and one accent color since Customize: the console's values win; the older, separate
    // sign-in logo and header color fill in only where the console has none set.
    const oldLogin = saved?.loginUi;
    if (oldLogin && typeof oldLogin === 'object') {
      if (Object.values(SIGN_IN_FOOTNOTES).includes(oldLogin.footnote)) oldLogin.footnote = fallback.loginUi.footnote;
      if (!saved.brandIconChosen && !saved.customBrandIconUrl && fitsConsoleLogo(oldLogin.logoDataUrl)) {
        saved.brandIcon = 'custom';
        saved.customBrandIconUrl = oldLogin.logoDataUrl;
      }
      if (saved.tokens?.light && !saved.tokens.light[ACCENT_TOKEN] && isValidHexColor(oldLogin.headerColor)) {
        saved.tokens.light[ACCENT_TOKEN] = oldLogin.headerColor.trim().toLowerCase();
      }
    }
    return applyLocks(sanitizeConsoleConfig(saved, fallback), fleetPolicy);
  }

  /** Everyone's Home holds chips only: refuse a new team pin to a card that has none. */
  async function assertTeamPins(patch, current) {
    if (!Array.isArray(patch?.cards?.teamPins) || JSON.stringify(patch.cards.teamPins) === JSON.stringify(current.cards?.teamPins)) return;
    const cards = await getAllCards();
    const [bad] = pinsWithoutChip(patch.cards.teamPins, cards);
    if (bad) throw httpError(400, `${cards[bad.card].card.title} ${NO_CHIP}.`);
  }

  /** Throws when the fleet policy locks something `patch` would change. */
  const assertUnlocked = (patch, current) => assertNotLocked(patch, current, fleetPolicy);

  async function updateConfig(patch) {
    await ensureInitialized();
    const linksManifest = await getResolvedLinks();
    return writeLock.run(async () => {
      const current = await getConfig();
      patch = withLoginUi(withThemeTokens(patch, current), current);
      assertNotLocked(patch, current, fleetPolicy);
      await assertTeamPins(patch, current);
      const chosen = typeof patch?.brandIcon === 'string' ? { brandIconChosen: true } : {};
      const updated = sanitizeConsoleConfig({ ...current, ...patch, ...chosen }, buildDefaultConfig(config, linksManifest), { strictUrls: true });
      await writeJson(CONFIG_KEY, updated);
      return applyLocks(updated, fleetPolicy);
    });
  }

  async function getRecommendedSaas() {
    const linksManifest = await getResolvedLinks();
    return linksManifest.recommendedSaas || [];
  }

  async function updatePinnedOutputs(projectId, outputKey, pinned) {
    await ensureInitialized();
    togglePinnedOutput({}, projectId, outputKey, true); // validates the arguments
    return writeLock.run(async () => {
      const current = await getConfig();
      const pins = togglePinnedOutput(current.pinnedOutputs, projectId, outputKey, pinned);
      const updated = sanitizeConsoleConfig({ ...current, pinnedOutputs: pins }, buildDefaultConfig(config));
      await writeJson(CONFIG_KEY, updated);
      return updated.pinnedOutputs;
    });
  }

  /** What the config would be after `patch`, without saving it (validates like updateConfig). */
  async function previewConfig(patch) {
    await ensureInitialized();
    const linksManifest = await getResolvedLinks();
    const current = await getConfig();
    patch = withLoginUi(withThemeTokens(patch, current), current);
    assertNotLocked(patch, current, fleetPolicy);
    await assertTeamPins(patch, current);
    const chosen = typeof patch?.brandIcon === 'string' ? { brandIconChosen: true } : {};
    return sanitizeConsoleConfig({ ...current, ...patch, ...chosen }, buildDefaultConfig(config, linksManifest), { strictUrls: true });
  }

  async function getNotes() {
    await ensureInitialized();
    const fallback = buildDefaultNotes(config);
    const saved = await readJson(NOTES_KEY, fallback);
    return {
      heading: String(saved?.heading || 'Team notes').slice(0, 60),
      title: String(saved?.title || fallback.title).slice(0, 120),
      markdown: String(saved?.markdown ?? fallback.markdown),
      updatedBy: String(saved?.updatedBy || (saved?.markdown ? 'Team' : '')),
      updatedAt: String(saved?.updatedAt || '')
    };
  }

  async function saveNotes({ heading, title, markdown }, actorName = 'Team member') {
    await ensureInitialized();
    return writeLock.run(async () => {
      const current = await getNotes();
      const next = {
        heading: typeof heading === 'string' && heading.trim() ? heading.trim().slice(0, 60) : current.heading || 'Team notes',
        title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : current.title,
        markdown: typeof markdown === 'string' ? markdown.slice(0, 50_000) : current.markdown,
        updatedBy: String(actorName || 'Team member').slice(0, 80),
        updatedAt: new Date().toISOString()
      };
      await writeJson(NOTES_KEY, next);
      return next;
    });
  }

  async function listSkills() {
    await ensureInitialized();
    const [keys, cfg] = await Promise.all([backend.listKeys(SKILLS_PREFIX), getConfig()]);
    const enabledSet = new Set(Array.isArray(cfg.enabledSkills) ? cfg.enabledSkills : []);
    const skillNames = Array.from(
      new Set(
        keys
          .map((k) => k.slice(SKILLS_PREFIX.length))
          .map((rest) => rest.split('/')[0])
          .filter((n) => SKILL_NAME_RE.test(n))
      )
    ).sort();
    sortBySkillOrder(skillNames, cfg.skillOrder);

    const out = [];
    for (const name of skillNames) {
      const buf = await backend.getObject(`${SKILLS_PREFIX}${name}/SKILL.md`);
      const content = buf ? buf.toString('utf8') : '';
      out.push({
        name,
        summary: extractSkillSummary(content),
        bytes: buf ? buf.length : 0,
        enabled: enabledSet.has(name),
        ...skillUiMeta(content)
      });
    }
    return out;
  }

  async function listEnabledSkills() {
    const skills = await listSkills();
    const out = [];
    for (const s of skills) {
      if (!s.enabled) continue;
      const buf = await backend.getObject(`${SKILLS_PREFIX}${s.name}/SKILL.md`);
      out.push({
        ...s,
        content: buf ? buf.toString('utf8') : ''
      });
    }
    return out;
  }

  async function setSkillEnabled(rawName, enabled) {
    await ensureInitialized();
    const name = sanitizeSkillName(rawName);
    const existing = await backend.getObject(`${SKILLS_PREFIX}${name}/SKILL.md`);
    if (!existing) throw httpError(404, `Skill not found: ${name}`);
    const cfg = await getConfig();
    const nextSet = new Set(Array.isArray(cfg.enabledSkills) ? cfg.enabledSkills : []);
    if (enabled) nextSet.add(name);
    else nextSet.delete(name);
    await updateConfig({ enabledSkills: Array.from(nextSet).sort() });
    return { name, enabled: Boolean(enabled) };
  }

  async function getSkill(rawName) {
    await ensureInitialized();
    const name = sanitizeSkillName(rawName);
    const [buf, cfg] = await Promise.all([
      backend.getObject(`${SKILLS_PREFIX}${name}/SKILL.md`),
      getConfig()
    ]);
    if (!buf) throw httpError(404, `Skill not found: ${name}`);
    const content = buf.toString('utf8');
    const enabledSet = new Set(Array.isArray(cfg.enabledSkills) ? cfg.enabledSkills : []);
    return {
      name,
      summary: extractSkillSummary(content),
      content,
      enabled: enabledSet.has(name),
      ...skillUiMeta(content)
    };
  }

  /** Starter skills: the built-in templates shipped in default-skills/, read-only. */
  async function listStarterSkills() {
    if (!config.defaultSkillsDir) return [];
    let entries = [];
    try {
      entries = await fs.readdir(config.defaultSkillsDir, { withFileTypes: true });
    } catch {
      return [];
    }
    const out = [];
    for (const entry of entries.filter((e) => e.isDirectory() && SKILL_NAME_RE.test(e.name)).sort((a, b) => a.name.localeCompare(b.name))) {
      try {
        const content = await fs.readFile(path.join(config.defaultSkillsDir, entry.name, 'SKILL.md'), 'utf8');
        out.push({ name: entry.name, summary: extractSkillSummary(content), content, ...skillUiMeta(content) });
      } catch {
        // skip a folder without SKILL.md
      }
    }
    return out;
  }

  async function getStarterSkill(rawName) {
    const name = sanitizeSkillName(rawName);
    const found = (await listStarterSkills()).find((s) => s.name === name);
    if (!found) throw httpError(404, `Starter skill not found: ${name}`);
    return found;
  }

  /** When each person last caught up (catch-me-up). Set only on dismiss, after a brief, or after minutes of activity. */
  async function getLastSeen(email) {
    const key = String(email || '').trim().toLowerCase();
    const rec = await readJson(LAST_SEEN_KEY, {});
    const at = rec?.[key];
    return typeof at === 'string' && Number.isFinite(Date.parse(at)) ? at : null;
  }

  async function markSeen(email, at = new Date().toISOString()) {
    const key = String(email || '').trim().toLowerCase();
    if (!key) throw httpError(400, 'User email is required.');
    return writeLock.run(async () => {
      const rec = (await readJson(LAST_SEEN_KEY, {})) || {};
      rec[key] = at;
      const entries = Object.entries(rec).sort((a, b) => String(b[1]).localeCompare(String(a[1]))).slice(0, 2000);
      await writeJson(LAST_SEEN_KEY, Object.fromEntries(entries));
      return at;
    });
  }

  async function putSkill(rawName, content, { enableIfNew = true } = {}) {
    await ensureInitialized();
    const name = sanitizeSkillName(rawName);
    const body = String(content ?? '');
    if (!body.trim()) throw httpError(400, 'Skill content cannot be empty.');
    if (Buffer.byteLength(body, 'utf8') > 256 * 1024) {
      throw httpError(400, 'Skill file is too large (max 256 KB).');
    }
    const existed = Boolean(await backend.getObject(`${SKILLS_PREFIX}${name}/SKILL.md`));
    await backend.putObject(`${SKILLS_PREFIX}${name}/SKILL.md`, Buffer.from(body, 'utf8'), 'text/markdown; charset=utf-8');
    let enabled = true;
    const cfg = await getConfig();
    const currentSet = new Set(Array.isArray(cfg.enabledSkills) ? cfg.enabledSkills : []);
    if (!existed && enableIfNew) {
      currentSet.add(name);
      await updateConfig({ enabledSkills: Array.from(currentSet).sort() });
      enabled = true;
    } else {
      enabled = currentSet.has(name);
    }
    return {
      name,
      summary: extractSkillSummary(body),
      content: body,
      enabled
    };
  }

  async function deleteSkill(rawName) {
    await ensureInitialized();
    const name = sanitizeSkillName(rawName);
    await backend.deleteObject(`${SKILLS_PREFIX}${name}/SKILL.md`);
    const cfg = await getConfig();
    if (Array.isArray(cfg.enabledSkills) && cfg.enabledSkills.includes(name)) {
      await updateConfig({ enabledSkills: cfg.enabledSkills.filter((s) => s !== name) });
    }
    return { ok: true, name };
  }

  async function getAllSkillFiles() {
    await ensureInitialized();
    const skills = await listEnabledSkills();
    const map = new Map();
    for (const s of skills) {
      map.set(`${s.name}/SKILL.md`, Buffer.from(s.content || '', 'utf8'));
    }
    return map;
  }

  function currentMonthKey() {
    const d = new Date();
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  }

  function emptyUsage() {
    return { inputTokens: 0, outputTokens: 0, totalTokens: 0, requests: 0 };
  }

  function cleanUsage(raw) {
    const n = (v) => Math.max(0, Math.floor(Number(v) || 0));
    return {
      inputTokens: n(raw?.inputTokens),
      outputTokens: n(raw?.outputTokens),
      totalTokens: n(raw?.totalTokens),
      requests: n(raw?.requests)
    };
  }

  /** Team-wide watsonx.ai usage for a calendar month (UTC), with a per-person breakdown in `byUser`. */
  async function getTokenUsage(monthKey = currentMonthKey()) {
    const rec = await readJson(TOKEN_USAGE_KEY, null);
    if (!rec || rec.month !== monthKey) {
      return { month: monthKey, ...emptyUsage(), byUser: {} };
    }
    const byUser = {};
    if (rec.byUser && typeof rec.byUser === 'object' && !Array.isArray(rec.byUser)) {
      for (const [email, usage] of Object.entries(rec.byUser)) {
        byUser[String(email).toLowerCase()] = cleanUsage(usage);
      }
    }
    const att = rec.attachments;
    // Ask attachments: only how many and how big, never names or content.
    const attachments = att && typeof att === 'object' ? { count: Math.max(0, Math.floor(Number(att.count) || 0)), bytes: Math.max(0, Math.floor(Number(att.bytes) || 0)) } : undefined;
    return { month: monthKey, ...cleanUsage(rec), byUser, ...(attachments ? { attachments } : {}) };
  }

  /** One person's usage this month. */
  async function getUserTokenUsage(email, monthKey = currentMonthKey()) {
    const usage = await getTokenUsage(monthKey);
    return usage.byUser[String(email || '').trim().toLowerCase()] || emptyUsage();
  }

  /**
   * Record tokens for the team and, when given, for one person.
   * The third argument is either a month key (legacy) or { email, monthKey }.
   */
  async function addTokenUsage(inputTokens, outputTokens, opts = {}) {
    const { email = '', monthKey = currentMonthKey(), attachments = null } = typeof opts === 'string' ? { monthKey: opts } : opts || {};
    const inTok = Math.max(0, Math.floor(Number(inputTokens) || 0));
    const outTok = Math.max(0, Math.floor(Number(outputTokens) || 0));
    const who = String(email || '').trim().toLowerCase().slice(0, 200);
    return writeLock.run(async () => {
      const current = await getTokenUsage(monthKey);
      const byUser = { ...current.byUser };
      if (who) {
        const prev = byUser[who] || emptyUsage();
        byUser[who] = {
          inputTokens: prev.inputTokens + inTok,
          outputTokens: prev.outputTokens + outTok,
          totalTokens: prev.totalTokens + inTok + outTok,
          requests: prev.requests + 1
        };
      }
      const next = {
        month: monthKey,
        inputTokens: current.inputTokens + inTok,
        outputTokens: current.outputTokens + outTok,
        totalTokens: current.totalTokens + inTok + outTok,
        requests: current.requests + 1,
        byUser
      };
      const prevAtt = current.attachments || { count: 0, bytes: 0 };
      if (attachments?.count) next.attachments = { count: prevAtt.count + Math.floor(attachments.count), bytes: prevAtt.bytes + Math.max(0, Math.floor(Number(attachments.bytes) || 0)) };
      else if (current.attachments) next.attachments = prevAtt;
      await writeJson(TOKEN_USAGE_KEY, next);
      return next;
    });
  }

  const isEpoch = (n) => Number.isInteger(n) && n >= 0;

  /** With passkeys a damaged file throws (readStrict): read as 0 it would bring back sessions that were signed out. */
  async function getSessionEpoch() {
    if (config.passkeyMode) return (await readStrict(SESSION_EPOCH_KEY, { epoch: 0 }, (d) => isEpoch(d.epoch))).doc.epoch;
    const rec = await readJson(SESSION_EPOCH_KEY, null);
    return Number.isInteger(rec?.epoch) ? rec.epoch : 0;
  }

  /** Starts a new epoch, which ends every session. With `from`, only if that is still the current one: else null. */
  async function bumpSessionEpoch({ from } = {}) {
    if (config.passkeyMode) {
      const { epoch } = await updateStrict(SESSION_EPOCH_KEY, { epoch: 0 }, (d) => isEpoch(d.epoch), (d) => (from !== undefined && d.epoch !== from ? null : { epoch: d.epoch + 1 })) || {};
      return epoch ?? null;
    }
    return writeLock.run(async () => {
      const current = await getSessionEpoch();
      if (from !== undefined && current !== from) return null;
      const next = current + 1;
      await writeJson(SESSION_EPOCH_KEY, { epoch: next, updatedAt: new Date().toISOString() });
      return next;
    });
  }

  /* What passkey sign-in rests on (passkeys, invite links, used launch links, ended sessions; src/passkeys.js). Unlike
     the other files here, reading is strict and saving is always conditional: an unreadable file, or a write that may not
     have been saved, lets nobody in. Never part of the team repo, snapshots, AI context or MCP. */
  function signInUnavailable(key, cause) {
    logError(`Sign-in records (${key})`, cause);
    return outageError('cos', cause?.upstream || {}, 'Workplane');
  }

  async function readStrict(key, empty, valid) {
    let current;
    let doc;
    try {
      current = await backend.getObjectWithEtag(key);
      doc = current ? JSON.parse(current.body.toString('utf8')) : structuredClone(empty);
    } catch (err) {
      throw signInUnavailable(key, err);
    }
    if (!doc || !valid(doc)) throw signInUnavailable(key, new Error('The file is damaged'));
    return { doc, current };
  }

  /**
   * One conditional write: what `mutator(doc)` checked still holds when it's saved, on every instance, so saving a
   * passkey and using up its link are one change. The mutator throws to refuse (or returns null to leave it), and may
   * run again.
   */
  async function updateStrict(key, empty, valid, mutator) {
    return writeLock.run(async () => {
      for (let attempt = 0; attempt < MAX_CONFLICT_RETRIES; attempt += 1) {
        const { doc, current } = await readStrict(key, empty, valid);
        if (current && !current.etag) throw signInUnavailable(key, new Error('The file came without an ETag'));
        const changed = await mutator(doc);
        if (!changed) return null;
        const next = { ...changed, updatedAt: new Date().toISOString() };
        try {
          await writeJson(key, next, { ...(current ? { ifMatch: current.etag } : { ifNoneMatch: '*' }), must: true });
          return next;
        } catch (err) {
          if (err.statusCode !== 409) throw signInUnavailable(key, err);
        }
      }
      throw signInUnavailable(key, new Error('The file kept changing'));
    });
  }

  const NO_PASSKEYS = { version: 1, accounts: [], invites: [], launchUsed: [], answered: [] };
  const isPasskeyDoc = (doc) => ['accounts', 'invites', 'launchUsed', 'answered'].every((k) => Array.isArray(doc[k]));

  const getPasskeys = async () => (await readStrict(PASSKEYS_KEY, NO_PASSKEYS, isPasskeyDoc)).doc;
  const updatePasskeys = (mutator) => updateStrict(PASSKEYS_KEY, NO_PASSKEYS, isPasskeyDoc, mutator);

  const currentRevocations = (rec) => (Array.isArray(rec?.entries) ? rec.entries : []).filter((r) => r && typeof r.sid === 'string' && Number(r.exp) > Date.now());

  /** Session ids signed out before they expired (pruned as they expire). */
  async function getRevokedSessions() {
    if (config.passkeyMode) return currentRevocations((await readStrict(REVOKED_SESSIONS_KEY, { entries: [] }, (d) => Array.isArray(d.entries))).doc);
    return currentRevocations(await readJson(REVOKED_SESSIONS_KEY, null));
  }

  async function revokeSession(sid, exp) {
    const cleanSid = String(sid || '').slice(0, 64);
    if (!cleanSid) return;
    const expMs = Number(exp) > Date.now() ? Number(exp) : Date.now() + 12 * 60 * 60 * 1000;
    const add = (rec) => ({ entries: [{ sid: cleanSid, exp: expMs }, ...currentRevocations(rec).filter((r) => r.sid !== cleanSid)].slice(0, MAX_REVOKED_SESSIONS) });
    if (config.passkeyMode) {
      await updateStrict(REVOKED_SESSIONS_KEY, { entries: [] }, (d) => Array.isArray(d.entries), add);
      return;
    }
    await writeLock.run(async () => writeJson(REVOKED_SESSIONS_KEY, add(await readJson(REVOKED_SESSIONS_KEY, null))));
  }

  /** Last successfully verified role per IAM id ({ iamId, email, role, verifiedAt }), for the IAM outage grace window. */
  async function getVerifiedRoles() {
    const rec = await readJson(ROLE_CACHE_KEY, null);
    return Array.isArray(rec?.entries) ? rec.entries.filter((e) => e && typeof e.iamId === 'string' && typeof e.verifiedAt === 'number') : [];
  }

  async function saveVerifiedRoles(entries) {
    return writeLock.run(() => writeJson(ROLE_CACHE_KEY, { entries: (Array.isArray(entries) ? entries : []).slice(0, 2000) }));
  }

  function bootstrapConsumedFor(rec, tokenHash) {
    if (!rec) return false;
    if (tokenHash && rec.tokenHash) return rec.tokenHash === tokenHash;
    return true;
  }

  async function isBootstrapConsumed(tokenHash) {
    return bootstrapConsumedFor(await readJson(BOOTSTRAP_KEY, null), tokenHash);
  }

  /**
   * Uses up the launch link. True for exactly one caller, even across app instances: the write is conditional on the
   * marker this caller read, and losing that race counts as used.
   */
  async function consumeBootstrap(actor, tokenHash) {
    return writeLock.run(async () => {
      const current = await backend.getObjectWithEtag(BOOTSTRAP_KEY);
      let rec = null;
      try {
        rec = current ? JSON.parse(current.body.toString('utf8')) : null;
      } catch {
        // An unreadable marker names no token; replace it.
      }
      if (bootstrapConsumedFor(rec, tokenHash)) return false;
      const marker = { consumedAt: new Date().toISOString(), actor: String(actor || 'admin'), tokenHash: tokenHash || '' };
      try {
        await writeJson(BOOTSTRAP_KEY, marker, current ? (current.etag ? { ifMatch: current.etag } : undefined) : { ifNoneMatch: '*' });
      } catch (err) {
        if (err.statusCode === 409) return false;
        throw err;
      }
      return true;
    });
  }

  async function getMcpTokens() {
    const rec = await readJson(MCP_TOKENS_KEY, null);
    return Array.isArray(rec?.tokens) ? rec.tokens : [];
  }

  async function updateMcpTokens(mutator) {
    return writeLock.run(async () => {
      const current = await getMcpTokens();
      const next = await mutator([...current]);
      if (!next) return current;
      await writeJson(MCP_TOKENS_KEY, { tokens: next });
      return next;
    });
  }

  /** MCP OAuth: registered clients and pending authorization codes (hashes only). Grants live with the MCP keys. */
  async function getOauthState() {
    const rec = await readJson(OAUTH_KEY, null);
    return { clients: Array.isArray(rec?.clients) ? rec.clients : [], codes: Array.isArray(rec?.codes) ? rec.codes : [] };
  }

  async function updateOauthState(mutator) {
    return writeLock.run(async () => {
      const current = await getOauthState();
      const next = await mutator({ clients: [...current.clients], codes: [...current.codes] });
      if (!next) return current;
      await writeJson(OAUTH_KEY, { clients: next.clients || [], codes: next.codes || [] });
      return next;
    });
  }

  function sanitizeAvatarDataUrl(raw) {
    const val = String(raw || '').trim();
    if (!val) return '';
    const m = val.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!m) {
      throw httpError(400, 'Avatar image must be a PNG, JPEG, or WebP data URL.');
    }
    const approxBytes = Math.ceil((m[2].length * 3) / 4);
    if (approxBytes > 150 * 1024) {
      throw httpError(400, 'Avatar image must be 150 KB or smaller.');
    }
    return val;
  }

  async function getUserPrefs(email) {
    const key = String(email || '').trim().toLowerCase();
    if (!key) return { optionalAppIds: [], appOrder: [], projectOrder: [], avatarDataUrl: '' };
    const rec = await readJson(USER_PREFS_KEY, {});
    const entry = rec?.[key];
    return {
      optionalAppIds: Array.isArray(entry?.optionalAppIds) ? entry.optionalAppIds.filter((x) => typeof x === 'string' && x) : [],
      appOrder: Array.isArray(entry?.appOrder) ? entry.appOrder.filter((x) => typeof x === 'string' && x) : [],
      projectOrder: Array.isArray(entry?.projectOrder) ? entry.projectOrder.filter((x) => typeof x === 'string' && x) : [],
      avatarDataUrl: typeof entry?.avatarDataUrl === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(entry.avatarDataUrl) ? entry.avatarDataUrl : '',
      dismissedBroadcast: typeof entry?.dismissedBroadcast === 'string' ? entry.dismissedBroadcast : '',
      cardPins: cleanPins(entry?.cardPins),
      ownCards: cleanOwnCards(entry?.ownCards)
    };
  }

  async function updateUserPrefs(email, patchOrIds) {
    const key = String(email || '').trim().toLowerCase();
    if (!key) throw httpError(400, 'User email is required.');
    const cleanList = (arr) =>
      Array.from(new Set((Array.isArray(arr) ? arr : []).map((x) => String(x || '').trim().slice(0, 80)).filter(Boolean))).slice(0, 60);
    const patch = Array.isArray(patchOrIds) ? { optionalAppIds: patchOrIds } : patchOrIds && typeof patchOrIds === 'object' ? patchOrIds : {};
    return writeLock.run(async () => {
      const rec = await readJson(USER_PREFS_KEY, {});
      const prev = rec?.[key] && typeof rec[key] === 'object' ? rec[key] : {};
      const nextAvatar =
        patch.avatarDataUrl !== undefined
          ? sanitizeAvatarDataUrl(patch.avatarDataUrl)
          : (typeof prev.avatarDataUrl === 'string' ? prev.avatarDataUrl : '');
      const nextEntry = {
        optionalAppIds: patch.optionalAppIds !== undefined ? cleanList(patch.optionalAppIds) : cleanList(prev.optionalAppIds),
        appOrder: patch.appOrder !== undefined ? cleanList(patch.appOrder) : cleanList(prev.appOrder),
        projectOrder: patch.projectOrder !== undefined ? cleanList(patch.projectOrder) : cleanList(prev.projectOrder),
        avatarDataUrl: nextAvatar,
        cardPins: cleanPins(patch.cardPins !== undefined ? patch.cardPins : prev.cardPins),
        ownCards: cleanOwnCards(patch.ownCards !== undefined ? patch.ownCards : prev.ownCards),
        dismissedBroadcast: String(patch.dismissedBroadcast ?? prev.dismissedBroadcast ?? '').slice(0, 120),
        updatedAt: new Date().toISOString()
      };
      const next = { ...(rec && typeof rec === 'object' ? rec : {}), [key]: nextEntry };
      await writeJson(USER_PREFS_KEY, next);
      return {
        optionalAppIds: nextEntry.optionalAppIds,
        appOrder: nextEntry.appOrder,
        projectOrder: nextEntry.projectOrder,
        avatarDataUrl: nextEntry.avatarDataUrl,
        cardPins: nextEntry.cardPins,
        ownCards: nextEntry.ownCards
      };
    });
  }

  async function setUserAvatar(email, avatarDataUrl) {
    return (await updateUserPrefs(email, { avatarDataUrl })).avatarDataUrl;
  }

  async function getAllUserAvatars() {
    const rec = await readJson(USER_PREFS_KEY, {});
    const map = {};
    if (rec && typeof rec === 'object') {
      for (const [emailKey, entry] of Object.entries(rec)) {
        if (typeof entry?.avatarDataUrl === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(entry.avatarDataUrl)) {
          map[emailKey.toLowerCase()] = entry.avatarDataUrl;
        }
      }
    }
    return map;
  }

  async function getUserAppPrefs(email) {
    return (await getUserPrefs(email)).optionalAppIds;
  }

  async function setUserAppPrefs(email, optionalAppIds) {
    return (await updateUserPrefs(email, { optionalAppIds })).optionalAppIds;
  }

  /** Every skill (enabled or not) with its full content, for the repo export. */
  async function getAllSkillsForRepo() {
    const skills = await listSkills();
    const out = {};
    for (const s of skills) {
      const buf = await backend.getObject(`${SKILLS_PREFIX}${s.name}/SKILL.md`);
      out[s.name] = { content: buf ? buf.toString('utf8') : '', enabled: Boolean(s.enabled) };
    }
    return out;
  }

  /* ---------- Cards: the starters in code, plus the team's own files and switches (src/cards/) ---------- */

  /** What's stored: { [name]: { card?, enabled } }. A starter that was only switched keeps following the code. */
  async function storedCards() {
    const rec = await readJson(CARDS_KEY, null);
    return Object.fromEntries(Object.entries(rec?.cards && typeof rec.cards === 'object' ? rec.cards : {}).filter(([name]) => isCardName(name)));
  }

  /** Every card by name: { card, enabled, starter }. `starter` means its content is the one Workplane ships. */
  async function getAllCards() {
    const stored = await storedCards();
    const out = {};
    for (const [name, card] of Object.entries(STARTER_CARDS)) {
      const mine = stored[name];
      out[name] = { card: structuredClone(mine?.card || card), enabled: mine ? mine.enabled !== false : true, starter: !mine?.card };
    }
    for (const [name, c] of Object.entries(stored)) if (!out[name] && c?.card) out[name] = { card: c.card, enabled: c.enabled !== false, starter: false };
    return out;
  }

  async function changeCards(mutate) {
    return writeLock.run(async () => {
      const cards = await storedCards();
      mutate(cards);
      await writeJson(CARDS_KEY, { cards });
    });
  }
  async function putCard(name, card) {
    await changeCards((cards) => {
      if (!cards[name] && !STARTER_CARDS[name] && Object.keys(cards).length >= CARD_LIMITS.cards) throw httpError(400, `A team can have up to ${CARD_LIMITS.cards} cards. Delete one you don't use first.`);
      cards[name] = { card, enabled: cards[name]?.enabled !== false };
    });
    return { name, ...(await getAllCards())[name] };
  }
  async function setCardEnabled(name, enabled) {
    if (!(await getAllCards())[name]) throw httpError(404, `Card not found: ${name}`);
    await changeCards((cards) => { cards[name] = { ...(cards[name]?.card ? { card: cards[name].card } : {}), enabled: Boolean(enabled) }; });
    return { name, enabled: Boolean(enabled) };
  }
  /** Delete a team card. For a starter's name that means going back to the one Workplane ships. */
  async function deleteCard(name) {
    await changeCards((cards) => { delete cards[name]; });
    return { ok: true, name };
  }
  /** Take the repo's cards: team cards that aren't in it go; a starter with no file there keeps its default. */
  async function replaceCards(model) {
    const same = (name, card) => JSON.stringify(sortKeys(STARTER_CARDS[name])) === JSON.stringify(sortKeys(card));
    await changeCards((cards) => {
      for (const name of Object.keys(cards)) delete cards[name];
      for (const [name, c] of Object.entries(model)) {
        const shipped = STARTER_CARDS[name] && same(name, c.card);
        if (shipped && c.enabled) continue;
        cards[name] = { ...(shipped ? {} : { card: c.card }), enabled: Boolean(c.enabled) };
      }
    });
  }

  /** Team catalog offerings declared in the repo's catalog.json (tarball sources). */
  async function getCatalogSpec() {
    const rec = await readJson(CATALOG_SPEC_KEY, null);
    return {
      prune: Boolean(rec?.prune),
      offerings: Array.isArray(rec?.offerings) ? rec.offerings : [],
      lastSync: rec?.lastSync && typeof rec.lastSync === 'object' ? rec.lastSync : null
    };
  }

  async function saveCatalogSpec(spec) {
    return writeLock.run(async () => {
      const current = await getCatalogSpec();
      const next = {
        prune: spec.prune !== undefined ? Boolean(spec.prune) : current.prune,
        offerings: Array.isArray(spec.offerings) ? spec.offerings : current.offerings,
        lastSync: spec.lastSync !== undefined ? spec.lastSync : current.lastSync
      };
      await writeJson(CATALOG_SPEC_KEY, next);
      return next;
    });
  }

  /**
   * Replace the repo-managed parts of the console (config fields, notes, skills, catalog spec) in one go.
   * Anything not in the repo (login view, uploaded images, per-person preferences) is kept.
   */
  async function applyRepoModel({ configPatch, notes, skills, catalogSpec, notesAuthor = 'GitHub', appliedAt = new Date().toISOString() }) {
    await ensureInitialized();
    const linksManifest = await getResolvedLinks();
    return writeLock.run(async () => {
      const keys = await backend.listKeys(SKILLS_PREFIX);
      const existingNames = new Set(keys.map((k) => k.slice(SKILLS_PREFIX.length).split('/')[0]).filter((n) => SKILL_NAME_RE.test(n)));
      for (const [name, s] of Object.entries(skills)) {
        await backend.putObject(`${SKILLS_PREFIX}${name}/SKILL.md`, Buffer.from(s.content, 'utf8'), 'text/markdown; charset=utf-8');
      }
      for (const name of existingNames) {
        if (!(name in skills)) await backend.deleteObject(`${SKILLS_PREFIX}${name}/SKILL.md`);
      }
      const current = await getConfig();
      const enabledSkills = Object.entries(skills).filter(([, s]) => s.enabled).map(([n]) => n).sort();
      // A repo import can't change a locked setting: the locked value is stored and read back.
      const updated = applyLocks(sanitizeConsoleConfig({ ...current, ...configPatch, enabledSkills }, buildDefaultConfig(config, linksManifest)), fleetPolicy);
      delete updated.fleetPolicy;
      await writeJson(CONFIG_KEY, updated);

      const currentNotes = await getNotes();
      if (currentNotes.title !== notes.title || currentNotes.markdown !== notes.markdown) {
        await writeJson(NOTES_KEY, {
          title: String(notes.title || 'Team notes').slice(0, 120),
          markdown: String(notes.markdown || '').slice(0, 50_000),
          updatedBy: String(notesAuthor).slice(0, 80),
          updatedAt: appliedAt
        });
      }
      const prevSpec = await readJson(CATALOG_SPEC_KEY, null);
      await writeJson(CATALOG_SPEC_KEY, { prune: Boolean(catalogSpec.prune), offerings: catalogSpec.offerings || [], lastSync: prevSpec?.lastSync || null });
      return updated;
    });
  }

  async function getRepoState() {
    const rec = await readJson(REPO_STATE_KEY, null);
    return rec && typeof rec === 'object' ? rec : {};
  }

  async function updateRepoState(mutator) {
    return writeLock.run(async () => {
      const current = await getRepoState();
      const next = (await mutator(structuredClone(current))) || current;
      await writeJson(REPO_STATE_KEY, next);
      return next;
    });
  }

  /** The console's own audit log of repo applies, exports and rollbacks (newest first). */
  /** What the deployment's config inputs last applied: a fingerprint, so a redeploy with the same inputs changes nothing. */
  async function getDaConfigState() {
    const rec = await readJson('_meta/da-config-state.json', null);
    return rec && typeof rec === 'object' ? rec : {};
  }
  async function saveDaConfigState(state) {
    return writeJson('_meta/da-config-state.json', state);
  }

  /** The team's broadcast banner, stored directly (never through the repo or a pull request). */
  async function getBroadcast() {
    const rec = await readJson(BROADCAST_KEY, null);
    return rec && typeof rec === 'object' && rec.id ? rec : null;
  }
  async function saveBroadcast(b) {
    if (!b) return backend.deleteObject(BROADCAST_KEY);
    return writeJson(BROADCAST_KEY, b);
  }

  /** Icons fetched by URL previews, by content id (served from /app-icons/<id>, never hot-linked). */
  const ICON_ID_RE = /^[a-f0-9]{32}$/;
  const ICON_TYPES = ['image/png', 'image/x-icon', 'image/webp'];
  async function putAppIcon(id, { type, data }) {
    if (!ICON_ID_RE.test(id) || !ICON_TYPES.includes(type) || !Buffer.isBuffer(data)) throw httpError(400, 'Invalid icon.');
    await backend.putObject(`_meta/app-icons/${id}`, data, type);
    return id;
  }
  async function getAppIcon(id) {
    if (!ICON_ID_RE.test(String(id || ''))) return null;
    const data = await backend.getObject(`_meta/app-icons/${id}`);
    const type = data && sniffImage(data);
    return type ? { type, data } : null;
  }

  async function getFleetPolicyState() {
    const rec = await readJson('_meta/fleet-policy-state.json', null);
    return rec && typeof rec === 'object' ? rec : {};
  }
  async function saveFleetPolicyState(state) {
    return writeJson('_meta/fleet-policy-state.json', state);
  }

  /** External AI key bookkeeping: an HMAC fingerprint and when it first appeared, never the key. */
  async function getAiProviderState() {
    const rec = await readJson('_meta/ai-provider-state.json', null);
    return rec && typeof rec === 'object' ? rec : {};
  }
  async function saveAiProviderState(state) {
    return writeJson('_meta/ai-provider-state.json', { fingerprint: String(state.fingerprint || ''), keySetAt: String(state.keySetAt || '') });
  }

  /** Newest first. `signIns` (Activity for Admins only): also who got which passkey and invite link. */
  async function getAuditLog(limit = 50, { signIns = false } = {}) {
    const rec = await readJson(AUDIT_LOG_KEY, null);
    const entries = (Array.isArray(rec?.entries) ? rec.entries : []).filter((e) => signIns || !SIGN_IN_ACTIONS.includes(e?.action));
    return entries.slice(0, limit);
  }

  async function appendAudit(entry) {
    // Entries written while an agent action runs carry the agent badge (and the action id for undo).
    const agentCtx = agentContext.getStore();
    const agent = agentMeta(entry.agent || agentCtx?.agent);
    const agentActionId = String(entry.agentActionId || agentCtx?.actionId || '').slice(0, 64);
    const undoable = entry.undoable === true || Boolean(agentCtx?.undoable && !entry.agentActionId);
    return writeLock.run(async () => {
      const rec = await readJson(AUDIT_LOG_KEY, null);
      const entries = Array.isArray(rec?.entries) ? rec.entries : [];
      const clean = {
        ...(agent ? { agent } : {}),
        ...(agent && agentActionId ? { agentActionId } : {}),
        ...(agent && agentActionId && undoable ? { undoable: true } : {}),
        ...(agent && entry.outcome ? { outcome: String(entry.outcome).slice(0, 20) } : {}),
        at: new Date().toISOString(),
        action: String(entry.action || 'event').slice(0, 40),
        actor: String(entry.actor || 'Workplane').slice(0, 120),
        ...(entry.actorEmail ? { actorEmail: String(entry.actorEmail).trim().toLowerCase().slice(0, 160) } : {}),
        commitSha: String(entry.commitSha || '').slice(0, 64),
        ...(entry.pr ? { pr: Number(entry.pr) } : {}),
        ...(entry.snapshotId ? { snapshotId: String(entry.snapshotId).slice(0, 64) } : {}),
        ...(entry.kind === 'member' ? { kind: 'member' } : {}),
        detail: String(entry.detail || '').slice(0, 300)
      };
      const counts = { admin: 0, member: 0 };
      const kept = [clean, ...entries].filter((e) => {
        const k = e.kind === 'member' ? 'member' : 'admin';
        counts[k] += 1;
        return counts[k] <= MAX_AUDIT_ENTRIES_PER_KIND;
      });
      await writeJson(AUDIT_LOG_KEY, { entries: kept });
      if (agentCtx && agent) agentCtx.written.push(clean);
      return clean;
    });
  }

  async function getMcpAuditLog(limit = 100) {
    const rec = await readJson(MCP_AUDIT_KEY, null);
    const cutoff = Date.now() - MCP_AUDIT_RETENTION_MS;
    const entries = Array.isArray(rec?.entries) ? rec.entries : [];
    return entries.filter((e) => Date.parse(e.at) >= cutoff).slice(0, limit);
  }

  async function appendMcpAudit(list) {
    const items = (Array.isArray(list) ? list : [list]).filter(Boolean);
    if (!items.length) return [];
    const str = (v, n) => String(v || '').slice(0, n);
    const at = new Date().toISOString();
    const clean = items.map((e) => ({
      at,
      tool: str(e.tool, 64),
      ok: e.ok !== false,
      ...(e.tokenId ? { tokenId: str(e.tokenId, 64) } : {}),
      ...(e.owner ? { owner: str(e.owner, 160).toLowerCase() } : {}),
      ...(e.tokenLabel ? { tokenLabel: str(e.tokenLabel, 80) } : {}),
      ...(e.clientName ? { clientName: str(e.clientName, 64) } : {}),
      ...(e.traceparent ? { traceparent: str(e.traceparent, 55) } : {}),
      ...(e.agentId ? { agentId: str(e.agentId, 80) } : {}),
      ...(e.tenantId ? { tenantId: str(e.tenantId, 80) } : {})
    }));
    return writeLock.run(async () => {
      const rec = await readJson(MCP_AUDIT_KEY, null);
      const cutoff = Date.now() - MCP_AUDIT_RETENTION_MS;
      const entries = (Array.isArray(rec?.entries) ? rec.entries : []).filter((e) => Date.parse(e.at) >= cutoff);
      await writeJson(MCP_AUDIT_KEY, { entries: [...clean.reverse(), ...entries].slice(0, MAX_MCP_AUDIT_ENTRIES) });
      return clean;
    });
  }

  async function getAgentRequests() {
    const rec = await readJson(AGENT_REQUESTS_KEY, null);
    return Array.isArray(rec?.requests) ? rec.requests : [];
  }
  async function updateAgentRequests(mutator) {
    return writeLock.run(async () => {
      const next = await mutator(await getAgentRequests());
      if (Array.isArray(next)) await writeJson(AGENT_REQUESTS_KEY, { requests: next });
      return next;
    });
  }
  async function getProjectOwners() {
    const rec = await readJson(PROJECT_OWNERS_KEY, null);
    return rec?.owners && typeof rec.owners === 'object' ? rec.owners : {};
  }
  async function updateProjectOwners(mutator) {
    return writeLock.run(async () => {
      const next = await mutator(await getProjectOwners());
      if (next && typeof next === 'object') await writeJson(PROJECT_OWNERS_KEY, { owners: next });
      return next;
    });
  }
  async function getDeployments() {
    const rec = await readJson(DEPLOYMENTS_KEY, null);
    return rec?.deployments && typeof rec.deployments === 'object' ? rec.deployments : {};
  }
  async function updateDeployments(mutator) {
    return writeLock.run(async () => {
      const next = await mutator(await getDeployments());
      if (!next || typeof next !== 'object') return next;
      // Keep the newest records only, so the file never grows without bound.
      const kept = Object.fromEntries(Object.entries(next).sort((a, b) => String(b[1]?.updatedAt || '').localeCompare(String(a[1]?.updatedAt || ''))).slice(0, MAX_DEPLOYMENTS));
      await writeJson(DEPLOYMENTS_KEY, { deployments: kept });
      return kept;
    });
  }
  // The watsonx.ai project this deployment made (src/watsonxProject.js): its ID, and which Admin was last offered to it.
  const getWatsonxProject = () => readJson(WATSONX_PROJECT_KEY, null);
  const saveWatsonxProject = (value) => writeLock.run(() => writeJson(WATSONX_PROJECT_KEY, value));
  async function getDeployTrust() {
    const rec = await readJson(DEPLOY_TRUST_KEY, null);
    return rec?.issues && typeof rec.issues === 'object' ? rec.issues : {};
  }
  async function updateDeployTrust(mutator) {
    return writeLock.run(async () => {
      const next = await mutator(await getDeployTrust());
      if (!next || typeof next !== 'object') return next;
      const kept = Object.fromEntries(Object.entries(next).filter(([, v]) => v && typeof v === 'object').sort((a, b) => String(b[1]?.at || '').localeCompare(String(a[1]?.at || ''))).slice(0, MAX_DEPLOY_TRUST));
      await writeJson(DEPLOY_TRUST_KEY, { issues: kept });
      return kept;
    });
  }
  async function getAgentActions() {
    const rec = await readJson(AGENT_ACTIONS_KEY, null);
    return Array.isArray(rec?.actions) ? rec.actions : [];
  }
  async function appendAgentAction(record) {
    const at = new Date().toISOString();
    // before/after are short text views (notes, pins, broadcast), never secrets.
    const view = (v) => (v === null || v === undefined ? null : JSON.parse(JSON.stringify(v, (k, x) => (typeof x === 'string' ? x.slice(0, 4000) : x))));
    const clean = { ...record, at, before: view(record.before), after: view(record.after) };
    return writeLock.run(async () => {
      await writeJson(AGENT_ACTIONS_KEY, { actions: [clean, ...(await getAgentActions())].slice(0, MAX_AGENT_ACTIONS) });
      return clean;
    });
  }
  async function updateAgentAction(id, patch) {
    return writeLock.run(async () => {
      const list = await getAgentActions();
      await writeJson(AGENT_ACTIONS_KEY, { actions: list.map((a) => (a.id === id ? { ...a, ...patch } : a)) });
    });
  }

  async function saveSnapshot({ label = '', actor = 'Admin' } = {}) {
    await ensureInitialized();
    const [cfg, notes] = await Promise.all([readJson(CONFIG_KEY, buildDefaultConfig(config)), getNotes()]);
    return writeLock.run(async () => {
      const rec = await readJson(SNAPSHOTS_KEY, null);
      const list = Array.isArray(rec?.snapshots) ? rec.snapshots : [];
      const snap = {
        id: crypto.randomUUID(),
        at: new Date().toISOString(),
        actor: String(actor || 'Admin').slice(0, 120),
        label: String(label || 'Workspace change').slice(0, 160),
        config: cfg,
        notes
      };
      await writeJson(SNAPSHOTS_KEY, { snapshots: [snap, ...list].slice(0, MAX_SNAPSHOTS) });
      return snap.id;
    });
  }

  /* Live architecture snapshots: SVG + JSON per deploy, under _meta/architecture/<project>/, newest 10 kept. */
  const archPrefix = (projectId) => `_meta/architecture/${String(projectId || '').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 100)}/`;
  async function listArchitectureSnapshots(projectId) {
    const keys = await backend.listKeys(archPrefix(projectId));
    const ids = [...new Set(keys.map((k) => k.slice(archPrefix(projectId).length).replace(/\.(json|svg)$/, '')).filter((id) => /^[0-9TZ-]{10,40}$/.test(id)))].sort().reverse();
    return ids.map((id) => ({ id, at: id.replace(/^(\d{4}-\d{2}-\d{2}T\d{2})-(\d{2})-(\d{2})-\d+Z$/, '$1:$2:$3Z') }));
  }
  async function saveArchitectureSnapshot(projectId, { at = new Date().toISOString(), json, svg } = {}) {
    const id = String(at).replace(/[:.]/g, '-').replace(/[^0-9TZ-]/g, '');
    const base = `${archPrefix(projectId)}${id}`;
    await backend.putObject(`${base}.json`, Buffer.from(String(json || '{}'), 'utf8'), 'application/json; charset=utf-8');
    await backend.putObject(`${base}.svg`, Buffer.from(String(svg || ''), 'utf8'), 'image/svg+xml');
    const all = await listArchitectureSnapshots(projectId);
    for (const old of all.slice(10)) {
      await backend.deleteObject(`${archPrefix(projectId)}${old.id}.json`).catch(() => {});
      await backend.deleteObject(`${archPrefix(projectId)}${old.id}.svg`).catch(() => {});
    }
    return id;
  }
  async function getArchitectureSnapshot(projectId, id, kind = 'json') {
    if (!/^[0-9TZ-]{10,40}$/.test(String(id || '')) || !['json', 'svg'].includes(kind)) return null;
    return backend.getObject(`${archPrefix(projectId)}${id}.${kind}`);
  }

  async function listSnapshots() {
    const rec = await readJson(SNAPSHOTS_KEY, null);
    return (Array.isArray(rec?.snapshots) ? rec.snapshots : []).map(({ id, at, actor, label }) => ({ id, at, actor, label }));
  }

  async function getSnapshot(id) {
    const rec = await readJson(SNAPSHOTS_KEY, null);
    return (Array.isArray(rec?.snapshots) ? rec.snapshots : []).find((s) => s.id === id) || null;
  }

  async function snapshotTarget(id) {
    await ensureInitialized();
    const target = await getSnapshot(id);
    if (!target) throw httpError(404, 'Rollback snapshot is no longer available (only the most recent 20 changes are kept).');
    const linksManifest = await getResolvedLinks();
    // applyLocks keeps every fleet_policy-locked field at its enforced value.
    const restoredCfg = applyLocks(sanitizeConsoleConfig(target.config || {}, buildDefaultConfig(config, linksManifest), { strictUrls: false }), fleetPolicy);
    return { target, restoredCfg };
  }

  /** What a rollback would restore (config and notes), without saving it: for a governed rollback's pull request. */
  async function previewSnapshot(id) {
    const { target, restoredCfg } = await snapshotTarget(id);
    const currentNotes = await getNotes();
    return {
      config: restoredCfg,
      notes: target.notes ? { heading: target.notes.heading || currentNotes.heading, title: target.notes.title || currentNotes.title, markdown: String(target.notes.markdown ?? '') } : currentNotes,
      restoredFrom: { id: target.id, at: target.at, label: target.label }
    };
  }

  async function restoreSnapshot(id, actor = 'Admin') {
    const { target, restoredCfg } = await snapshotTarget(id);
    return writeLock.run(async () => {
      await writeJson(CONFIG_KEY, restoredCfg);
      const currentNotes = await getNotes();
      const nextNotes = target.notes
        ? {
            heading: String(target.notes.heading || currentNotes.heading || 'Team notes').slice(0, 60),
            title: String(target.notes.title || currentNotes.title).slice(0, 120),
            markdown: String(target.notes.markdown ?? ''),
            updatedBy: String(actor || 'Admin').slice(0, 80),
            updatedAt: new Date().toISOString()
          }
        : currentNotes;
      await writeJson(NOTES_KEY, nextNotes);
      return { config: applyLocks(restoredCfg, fleetPolicy), notes: nextNotes, restoredFrom: { id: target.id, at: target.at, label: target.label } };
    });
  }

  return {
    backend,
    getOauthState,
    updateOauthState,
    fleetPolicy,
    getBroadcast,
    putAppIcon,
    getAppIcon,
    saveBroadcast,
    getFleetPolicyState,
    saveFleetPolicyState,
    getAiProviderState,
    saveAiProviderState,
    ensureInitialized,
    previewConfig,
    assertUnlocked,
    getAllSkillsForRepo,
    getAllCards,
    putCard,
    setCardEnabled,
    deleteCard,
    replaceCards,
    getCatalogSpec,
    saveCatalogSpec,
    applyRepoModel,
    getRepoState,
    updateRepoState,
    getAuditLog,
    getRevokedSessions,
    revokeSession,
    getVerifiedRoles,
    saveVerifiedRoles,
    previewSnapshot,
    saveSnapshot,
    listSnapshots,
    getSnapshot,
    listArchitectureSnapshots,
    saveArchitectureSnapshot,
    getArchitectureSnapshot,
    restoreSnapshot,
    getDaConfigState,
    saveDaConfigState,
    appendAudit,
    getMcpAuditLog,
    appendMcpAudit,
    getAgentRequests,
    getProjectOwners,
    updateProjectOwners,
    getDeployments,
    updateDeployments,
    getDeployTrust,
    getWatsonxProject,
    saveWatsonxProject,
    updateDeployTrust,
    updateAgentRequests,
    getAgentActions,
    appendAgentAction,
    updateAgentAction,
    getConfig,
    updateConfig,
    getRecommendedSaas,
    updatePinnedOutputs,
    getNotes,
    saveNotes,
    listSkills,
    listEnabledSkills,
    setSkillEnabled,
    getSkill,
    listStarterSkills,
    getStarterSkill,
    getLastSeen,
    markSeen,
    putSkill,
    deleteSkill,
    getAllSkillFiles,
    getTokenUsage,
    getUserTokenUsage,
    addTokenUsage,
    getSessionEpoch,
    bumpSessionEpoch,
    getPasskeys,
    updatePasskeys,
    isBootstrapConsumed,
    consumeBootstrap,
    getMcpTokens,
    updateMcpTokens,
    getUserPrefs,
    updateUserPrefs,
    setUserAvatar,
    getAllUserAvatars,
    getUserAppPrefs,
    setUserAppPrefs
  };
}
