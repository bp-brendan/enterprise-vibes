/**
 * Minimal GitHub REST client for Workplane's repo sync. Every call goes to https://api.github.com; the
 * token (when there is one) is only ever sent in the Authorization header and never logged or returned.
 */
import { httpError } from '../errors.js';
import { MAX_REPO_FILE_BYTES, REPO_NAME_RE } from './schemas.js';

export const GITHUB_API = 'https://api.github.com';
const BRANCH_RE = /^(?!\/)(?!.*\.\.)(?!.*\/\/)(?!.*\.lock$)[A-Za-z0-9._/-]{1,200}(?<!\/)$/;
const FOLDER_RE = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;

export function isValidRepoName(raw) {
  return REPO_NAME_RE.test(String(raw || ''));
}

export function isValidBranch(raw) {
  return BRANCH_RE.test(String(raw || ''));
}

export function isValidFolder(raw) {
  const v = String(raw || '');
  return FOLDER_RE.test(v) && !v.split('/').some((seg) => seg === '.' || seg === '..');
}

function encPath(p) {
  return String(p).split('/').map(encodeURIComponent).join('/');
}

function githubFailure(status, apiMessage, what) {
  const detail = String(apiMessage || '').slice(0, 200);
  if (status === 401) return httpError(502, 'GitHub rejected the token. Check the github_token deploy input.', { expose: true });
  if (status === 403 || status === 429) {
    return httpError(502, `GitHub refused ${what}${detail ? `: ${detail}` : ''}. The token may lack permission, or the rate limit was hit.`, { expose: true });
  }
  if (status === 404) return httpError(502, `GitHub could not find ${what}. Check the repo, branch and token access.`, { expose: true });
  if (status === 409 || status === 422) return httpError(502, `GitHub could not complete ${what}${detail ? `: ${detail}` : ''}.`, { expose: true });
  return httpError(502, `GitHub is not responding (${what}, status ${status}).`, { expose: true });
}

export function createGithubClient({ repo, token = '', fetchImpl = globalThis.fetch, timeoutMs = 15000 } = {}) {
  if (!isValidRepoName(repo)) throw httpError(400, 'Repo must look like "owner/name".');
  const [owner, name] = repo.split('/');
  const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;

  async function call(method, apiPath, { query, body, allow404 = false, what = 'the request' } = {}) {
    const url = new URL(`${GITHUB_API}${apiPath}`);
    if (url.origin !== GITHUB_API) throw new Error('Refusing to call a host other than api.github.com');
    for (const [k, v] of Object.entries(query || {})) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    }
    const headers = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'workplane-repo-sync'
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res;
    try {
      res = await fetchImpl(url.toString(), {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal
      });
    } catch {
      throw httpError(502, `GitHub is not reachable right now (${what}).`, { expose: true });
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 404 && allow404) return null;
    const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
    if (!res.ok) throw githubFailure(res.status, data?.message, what);
    return data;
  }

  async function getRepo() {
    const data = await call('GET', base, { what: `the repo ${repo}` });
    return {
      fullName: data.full_name || repo,
      private: Boolean(data.private),
      defaultBranch: data.default_branch || 'main',
      htmlUrl: data.html_url || `https://github.com/${repo}`,
      permissions: data.permissions || null
    };
  }

  /** The head commit of a branch (or any ref/sha), with its tree. */
  async function getCommit(ref) {
    const data = await call('GET', `${base}/commits/${encPath(ref)}`, { what: `the branch or commit "${ref}"` });
    return {
      sha: data.sha,
      treeSha: data.commit?.tree?.sha,
      message: String(data.commit?.message || '').split('\n')[0].slice(0, 200),
      author: data.author?.login || data.commit?.author?.name || 'unknown',
      date: data.commit?.author?.date || data.commit?.committer?.date || '',
      htmlUrl: data.html_url || `https://github.com/${repo}/commit/${data.sha}`
    };
  }

  /**
   * Read every file under `folder` at `ref`. Files over 256 KB are reported, not downloaded.
   * Returns { commit, files: Map(relPath -> text), oversize: [relPath] }.
   */
  async function readFolder(ref, folder) {
    const commit = await getCommit(ref);
    const tree = await call('GET', `${base}/git/trees/${encodeURIComponent(commit.treeSha)}`, { query: { recursive: 1 }, what: 'the repo tree' });
    if (tree.truncated) throw httpError(502, 'The repo tree is too large for GitHub to list in one call.', { expose: true });
    const prefix = `${folder}/`;
    const entries = (tree.tree || []).filter((e) => e.type === 'blob' && e.path.startsWith(prefix));
    const files = new Map();
    const oversize = [];
    if (entries.length > 400) throw httpError(400, `The ${folder}/ folder has more than 400 files.`);
    for (const e of entries) {
      const rel = e.path.slice(prefix.length);
      if (Number(e.size) > MAX_REPO_FILE_BYTES) {
        oversize.push(rel);
        continue;
      }
      const blob = await call('GET', `${base}/git/blobs/${encodeURIComponent(e.sha)}`, { what: `${e.path}` });
      files.set(rel, Buffer.from(String(blob.content || ''), blob.encoding === 'base64' ? 'base64' : 'utf8').toString('utf8'));
    }
    return { commit, files, oversize };
  }

  /** One file's text at `ref`, or null when the repo has no such file (256 KB at most). */
  async function readFile(ref, filePath) {
    const commit = await getCommit(ref);
    const tree = await call('GET', `${base}/git/trees/${encodeURIComponent(commit.treeSha)}`, { query: { recursive: 1 }, what: 'the repo tree' });
    const entry = (tree.tree || []).find((e) => e.type === 'blob' && e.path === filePath);
    if (!entry || Number(entry.size) > MAX_REPO_FILE_BYTES) return null;
    const blob = await call('GET', `${base}/git/blobs/${encodeURIComponent(entry.sha)}`, { what: filePath });
    return Buffer.from(String(blob.content || ''), blob.encoding === 'base64' ? 'base64' : 'utf8').toString('utf8');
  }

  /**
   * Create a commit on top of `parent` that writes/deletes the given files (paths are repo-relative).
   * Returns the new commit sha. Does not move any branch.
   */
  async function createCommit({ parent, changes, message }) {
    const tree = await call('POST', `${base}/git/trees`, {
      what: 'the new tree',
      body: {
        base_tree: parent.treeSha,
        tree: changes.map((c) =>
          c.content === null
            ? { path: c.path, mode: '100644', type: 'blob', sha: null }
            : { path: c.path, mode: '100644', type: 'blob', content: c.content }
        )
      }
    });
    const commit = await call('POST', `${base}/git/commits`, {
      what: 'the commit',
      body: { message, tree: tree.sha, parents: [parent.sha] }
    });
    return commit.sha;
  }

  async function updateBranch(branch, sha) {
    await call('PATCH', `${base}/git/refs/heads/${encPath(branch)}`, { what: `the ${branch} branch`, body: { sha, force: false } });
  }

  async function createBranch(branch, sha) {
    await call('POST', `${base}/git/refs`, { what: `the branch ${branch}`, body: { ref: `refs/heads/${branch}`, sha } });
  }

  async function createPull({ title, body, head, base: baseBranch }) {
    const pr = await call('POST', `${base}/pulls`, { what: 'the pull request', body: { title, body, head, base: baseBranch } });
    return { number: pr.number, url: pr.html_url, title: pr.title, branch: head };
  }

  async function getPull(number) {
    const pr = await call('GET', `${base}/pulls/${encodeURIComponent(number)}`, { allow404: true, what: `pull request #${number}` });
    if (!pr) return null;
    return { number: pr.number, state: pr.state, merged: Boolean(pr.merged || pr.merged_at), url: pr.html_url };
  }

  async function listCommits({ branch, path, perPage = 20 }) {
    const list = await call('GET', `${base}/commits`, { query: { sha: branch, path, per_page: perPage }, what: 'the commit history' });
    return (Array.isArray(list) ? list : []).map((c) => ({
      sha: c.sha,
      shortSha: String(c.sha || '').slice(0, 7),
      message: String(c.commit?.message || '').split('\n')[0].slice(0, 200),
      author: c.author?.login || c.commit?.author?.name || 'unknown',
      date: c.commit?.author?.date || '',
      url: c.html_url || `https://github.com/${repo}/commit/${c.sha}`
    }));
  }

  async function latestRelease() {
    const rel = await call('GET', `${base}/releases/latest`, { allow404: true, what: 'the latest release' });
    if (!rel) return null;
    return { tag: rel.tag_name, name: rel.name || rel.tag_name, url: rel.html_url, publishedAt: rel.published_at || '' };
  }

  /** The newest GitHub Actions run on a branch. */
  async function latestRun(branch) {
    const data = await call('GET', `${base}/actions/runs`, { query: { branch, per_page: 1 }, allow404: true, what: 'the CI runs' });
    const run = data?.workflow_runs?.[0];
    if (!run) return null;
    return {
      status: run.status,
      conclusion: run.conclusion,
      name: run.name || 'CI',
      url: run.html_url,
      branch,
      updatedAt: run.updated_at || ''
    };
  }

  /** The repo's webhooks (needs the token's Webhooks read permission; admin:repo_hook for classic tokens). */
  async function listHooks() {
    const data = await call('GET', `${base}/hooks`, { query: { per_page: 100 }, what: `the webhooks of ${repo}` });
    return (Array.isArray(data) ? data : []).map((h) => ({
      id: Number(h.id),
      active: h.active !== false,
      events: Array.isArray(h.events) ? h.events.map(String) : [],
      url: String(h.config?.url || ''),
      contentType: String(h.config?.content_type || ''),
      secretSet: Boolean(h.config?.secret),
      lastResponse: h.last_response ? { code: h.last_response.code ?? null, status: String(h.last_response.status || ''), message: String(h.last_response.message || '').slice(0, 200) } : null
    }));
  }

  /** The most recent deliveries of one webhook (newest first). */
  async function listHookDeliveries(hookId, perPage = 5) {
    const data = await call('GET', `${base}/hooks/${encodeURIComponent(hookId)}/deliveries`, { query: { per_page: perPage }, what: 'the webhook deliveries' });
    return (Array.isArray(data) ? data : []).slice(0, perPage).map((d) => ({
      id: Number(d.id),
      guid: String(d.guid || ''),
      at: String(d.delivered_at || ''),
      event: String(d.event || ''),
      action: d.action ? String(d.action) : '',
      status: String(d.status || ''),
      statusCode: Number(d.status_code) || 0,
      redelivery: Boolean(d.redelivery),
      durationSec: Number(d.duration) || 0
    }));
  }

  return {
    repo,
    listHooks,
    listHookDeliveries,
    getRepo,
    getCommit,
    readFolder,
    readFile,
    createCommit,
    updateBranch,
    createBranch,
    createPull,
    getPull,
    listCommits,
    latestRelease,
    latestRun
  };
}
