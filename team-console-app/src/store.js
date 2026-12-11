import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { buildDefaultConfig, buildDefaultNotes, DEFAULT_DESIGN_TOKENS, resolveDefaultLinks } from './defaults.js';
import { httpError, logError } from './errors.js';
import { createMutex } from './mutex.js';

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
    const target = this._resolve(key);
    if (ifMatch || ifNoneMatch) {
      const current = await this.getObjectWithEtag(key);
      if (ifNoneMatch === '*' && current) throw conflictError();
      if (ifMatch && (!current || current.etag !== ifMatch)) throw conflictError();
    }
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

  async putObject(key, buffer, contentType = 'application/octet-stream', { ifMatch, ifNoneMatch } = {}) {
    const extra = { 'Content-Type': contentType };
    const conditional = this.supportsConditionalWrites && (ifMatch || ifNoneMatch);
    if (conditional && ifMatch) extra['If-Match'] = ifMatch;
    if (conditional && ifNoneMatch) extra['If-None-Match'] = ifNoneMatch;
    const res = await this.fetchImpl(this._objectUrl(key), {
      method: 'PUT',
      headers: await this._headers(extra),
      body: buffer
    });
    if (res.status === 412 && conditional) throw conflictError();
    if (res.status === 501 && conditional) {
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

export function sanitizeConsoleConfig(incoming, base, { strictUrls = false } = {}) {
  const next = structuredClone(base);
  if (!incoming || typeof incoming !== 'object') return next;

  if (typeof incoming.title === 'string') {
    const t = incoming.title.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60);
    if (t) next.title = t;
  }
  if (typeof incoming.brandIcon === 'string' && ['grid', 'compass', 'shield', 'spark', 'custom'].includes(incoming.brandIcon)) {
    next.brandIcon = incoming.brandIcon;
  }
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
    next.apps = incoming.apps
      .slice(0, 40)
      .filter((a) => a && typeof a.name === 'string' && typeof a.url === 'string')
      .map((a, idx) => {
        const name = String(a.name).trim().slice(0, 60);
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
        return {
          id: String(a.id || `app-${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || `app-${idx + 1}`,
          name,
          description: String(a.description || '').trim().slice(0, 100),
          url,
          icon: String(a.icon || 'paver').replace(/[^a-z0-9-]/gi, '').slice(0, 32) || 'paver',
          badge: String(a.badge || '').trim().slice(0, 20),
          visibility: ['required', 'optional', 'hidden'].includes(String(a.visibility || '').trim().toLowerCase())
            ? String(a.visibility).trim().toLowerCase()
            : 'required'
        };
      })
      .filter((a) => a.name);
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
          adminOnly: Boolean(s.adminOnly)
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

  return next;
}

const CONFIG_KEY = 'console-config.json';
const NOTES_KEY = 'team-notes.json';
const SKILLS_PREFIX = 'skills/';
const TOKEN_USAGE_KEY = '_meta/token-usage.json';
const SESSION_EPOCH_KEY = '_meta/session-epoch.json';
const BOOTSTRAP_KEY = '_meta/bootstrap.json';
const MCP_TOKENS_KEY = '_meta/mcp-tokens.json';
const USER_PREFS_KEY = '_meta/user-prefs.json';

export function createStore(config, { iamClient, fetchImpl = globalThis.fetch, backend: injectedBackend } = {}) {
  const backend =
    injectedBackend ||
    (config.storageMode === 'cos'
      ? new CosBackend(config, iamClient, fetchImpl)
      : new LocalBackend(config.dataDir));

  const writeLock = createMutex();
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
    return sanitizeConsoleConfig(saved, fallback);
  }

  async function updateConfig(patch) {
    await ensureInitialized();
    const linksManifest = await getResolvedLinks();
    return writeLock.run(async () => {
      const current = await getConfig();
      const updated = sanitizeConsoleConfig({ ...current, ...patch }, buildDefaultConfig(config, linksManifest), { strictUrls: true });
      await writeJson(CONFIG_KEY, updated);
      return updated;
    });
  }

  async function getRecommendedSaas() {
    const linksManifest = await getResolvedLinks();
    return linksManifest.recommendedSaas || [];
  }

  async function updatePinnedOutputs(projectId, outputKey, pinned) {
    await ensureInitialized();
    const projId = String(projectId || '').trim().slice(0, 80);
    const keyName = String(outputKey || '').trim().slice(0, 120);
    if (!projId || !keyName) throw httpError(400, 'projectId and outputKey are required');
    return writeLock.run(async () => {
      const current = await getConfig();
      const pins = { ...(current.pinnedOutputs || {}) };
      const list = Array.isArray(pins[projId]) ? [...pins[projId]] : [];
      const exists = list.includes(keyName);
      const shouldPin = pinned === undefined ? !exists : Boolean(pinned);
      if (shouldPin && !exists) {
        list.unshift(keyName);
      } else if (!shouldPin && exists) {
        pins[projId] = list.filter((k) => k !== keyName);
      }
      if (shouldPin) pins[projId] = list.slice(0, 30);
      const updated = sanitizeConsoleConfig({ ...current, pinnedOutputs: pins }, buildDefaultConfig(config));
      await writeJson(CONFIG_KEY, updated);
      return updated.pinnedOutputs;
    });
  }

  async function getNotes() {
    await ensureInitialized();
    const fallback = buildDefaultNotes(config);
    const saved = await readJson(NOTES_KEY, fallback);
    return {
      title: String(saved?.title || fallback.title).slice(0, 120),
      markdown: String(saved?.markdown ?? fallback.markdown),
      updatedBy: String(saved?.updatedBy || 'Team'),
      updatedAt: String(saved?.updatedAt || new Date().toISOString())
    };
  }

  async function saveNotes({ title, markdown }, actorName = 'Team member') {
    await ensureInitialized();
    return writeLock.run(async () => {
      const current = await getNotes();
      const next = {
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

    const out = [];
    for (const name of skillNames) {
      const buf = await backend.getObject(`${SKILLS_PREFIX}${name}/SKILL.md`);
      const content = buf ? buf.toString('utf8') : '';
      out.push({
        name,
        summary: extractSkillSummary(content),
        bytes: buf ? buf.length : 0,
        enabled: enabledSet.has(name)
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
      enabled: enabledSet.has(name)
    };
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

  async function getTokenUsage(monthKey = currentMonthKey()) {
    const rec = await readJson(TOKEN_USAGE_KEY, null);
    if (!rec || rec.month !== monthKey) {
      return { month: monthKey, inputTokens: 0, outputTokens: 0, totalTokens: 0, requests: 0 };
    }
    return rec;
  }

  async function addTokenUsage(inputTokens, outputTokens, monthKey = currentMonthKey()) {
    return writeLock.run(async () => {
      const current = await getTokenUsage(monthKey);
      const next = {
        month: monthKey,
        inputTokens: current.inputTokens + Math.max(0, Number(inputTokens) || 0),
        outputTokens: current.outputTokens + Math.max(0, Number(outputTokens) || 0),
        totalTokens: current.totalTokens + Math.max(0, Number(inputTokens) || 0) + Math.max(0, Number(outputTokens) || 0),
        requests: current.requests + 1
      };
      await writeJson(TOKEN_USAGE_KEY, next);
      return next;
    });
  }

  async function getSessionEpoch() {
    const rec = await readJson(SESSION_EPOCH_KEY, null);
    return Number.isInteger(rec?.epoch) ? rec.epoch : 0;
  }

  async function bumpSessionEpoch() {
    return writeLock.run(async () => {
      const next = (await getSessionEpoch()) + 1;
      await writeJson(SESSION_EPOCH_KEY, { epoch: next, updatedAt: new Date().toISOString() });
      return next;
    });
  }

  async function isBootstrapConsumed(tokenHash) {
    const rec = await readJson(BOOTSTRAP_KEY, null);
    if (!rec) return false;
    if (tokenHash && rec.tokenHash) return rec.tokenHash === tokenHash;
    return true;
  }

  async function consumeBootstrap(actor, tokenHash) {
    return writeLock.run(async () => {
      if (await isBootstrapConsumed(tokenHash)) return false;
      await writeJson(BOOTSTRAP_KEY, {
        consumedAt: new Date().toISOString(),
        actor: String(actor || 'admin'),
        tokenHash: tokenHash || ''
      });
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

  async function getUserPrefs(email) {
    const key = String(email || '').trim().toLowerCase();
    if (!key) return { optionalAppIds: [], appOrder: [], projectOrder: [] };
    const rec = await readJson(USER_PREFS_KEY, {});
    const entry = rec?.[key];
    return {
      optionalAppIds: Array.isArray(entry?.optionalAppIds) ? entry.optionalAppIds.filter((x) => typeof x === 'string' && x) : [],
      appOrder: Array.isArray(entry?.appOrder) ? entry.appOrder.filter((x) => typeof x === 'string' && x) : [],
      projectOrder: Array.isArray(entry?.projectOrder) ? entry.projectOrder.filter((x) => typeof x === 'string' && x) : []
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
      const nextEntry = {
        optionalAppIds: patch.optionalAppIds !== undefined ? cleanList(patch.optionalAppIds) : cleanList(prev.optionalAppIds),
        appOrder: patch.appOrder !== undefined ? cleanList(patch.appOrder) : cleanList(prev.appOrder),
        projectOrder: patch.projectOrder !== undefined ? cleanList(patch.projectOrder) : cleanList(prev.projectOrder),
        updatedAt: new Date().toISOString()
      };
      const next = { ...(rec && typeof rec === 'object' ? rec : {}), [key]: nextEntry };
      await writeJson(USER_PREFS_KEY, next);
      return {
        optionalAppIds: nextEntry.optionalAppIds,
        appOrder: nextEntry.appOrder,
        projectOrder: nextEntry.projectOrder
      };
    });
  }

  async function getUserAppPrefs(email) {
    return (await getUserPrefs(email)).optionalAppIds;
  }

  async function setUserAppPrefs(email, optionalAppIds) {
    return (await updateUserPrefs(email, { optionalAppIds })).optionalAppIds;
  }

  return {
    backend,
    ensureInitialized,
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
    putSkill,
    deleteSkill,
    getAllSkillFiles,
    getTokenUsage,
    addTokenUsage,
    getSessionEpoch,
    bumpSessionEpoch,
    isBootstrapConsumed,
    consumeBootstrap,
    getMcpTokens,
    updateMcpTokens,
    getUserPrefs,
    updateUserPrefs,
    getUserAppPrefs,
    setUserAppPrefs
  };
}
