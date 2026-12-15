/**
 * An in-memory stand-in for the parts of the GitHub REST API that Teamspace uses. It backs the tests and
 * the optional demo repo (DEMO_MODE=true with DEMO_REPO=true). It is never used against a real deployment.
 */
import crypto from 'node:crypto';

function sha1(text) {
  return crypto.createHash('sha1').update(text).digest('hex');
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

export function createFakeGithub({
  repo = 'acme/teamspace-config',
  branch = 'main',
  files = {},
  token = 'ghp_fake_token_for_tests', // pragma: allowlist secret
  private: isPrivate = false,
  writable = true,
  otherRepos = {},
  hooks = [],
  hooksForbidden = false
} = {}) {
  const blobs = new Map();
  const trees = new Map();
  const commits = new Map();
  const branches = new Map();
  const pulls = [];
  const requests = [];
  let clock = Date.parse('2026-12-01T10:00:00Z');

  function putTree(fileMap) {
    const entries = [...fileMap.entries()].sort(([a], [b]) => a.localeCompare(b));
    for (const [, content] of entries) blobs.set(sha1(`blob:${content}`), content);
    const treeSha = sha1(`tree:${JSON.stringify(entries)}`);
    trees.set(treeSha, new Map(entries));
    return treeSha;
  }

  function putCommit({ fileMap, parents, message, author = 'teamspace-bot' }) {
    const treeSha = putTree(fileMap);
    clock += 60_000;
    const date = new Date(clock).toISOString();
    const sha = sha1(`commit:${treeSha}:${parents.join(',')}:${message}:${date}`);
    commits.set(sha, { sha, treeSha, parents, message, author, date });
    return sha;
  }

  branches.set(branch, putCommit({ fileMap: new Map(Object.entries(files)), parents: [], message: 'Initial commit', author: 'octo-admin' }));

  function filesAt(sha) {
    return new Map(trees.get(commits.get(sha).treeSha));
  }

  function resolveRef(ref) {
    if (branches.has(ref)) return branches.get(ref);
    if (commits.has(ref)) return ref;
    return null;
  }

  function commitJson(sha) {
    const c = commits.get(sha);
    return {
      sha,
      html_url: `https://github.com/${repo}/commit/${sha}`,
      author: { login: c.author },
      commit: { message: c.message, tree: { sha: c.treeSha }, author: { name: c.author, date: c.date } }
    };
  }

  /** Apply `{ path: content|null }` to the branch as one commit (simulates someone pushing). */
  function pushFiles(changes, { message = 'Update Teamspace config', author = 'octo-admin', to = branch } = {}) {
    const head = branches.get(to);
    const next = filesAt(head);
    for (const [p, content] of Object.entries(changes)) {
      if (content === null) next.delete(p);
      else next.set(p, content);
    }
    const sha = putCommit({ fileMap: next, parents: [head], message, author });
    branches.set(to, sha);
    return sha;
  }

  /** Merge an open pull request: its changes are replayed onto the base branch. */
  function merge(number, { author = 'octo-reviewer' } = {}) {
    const pr = pulls.find((p) => p.number === Number(number));
    if (!pr || pr.state !== 'open') throw new Error(`No open PR #${number}`);
    const prHead = branches.get(pr.head);
    const prCommit = commits.get(prHead);
    const before = filesAt(prCommit.parents[0]);
    const after = filesAt(prHead);
    const changes = {};
    for (const [p, c] of after) if (before.get(p) !== c) changes[p] = c;
    for (const p of before.keys()) if (!after.has(p)) changes[p] = null;
    const sha = pushFiles(changes, { message: `Merge pull request #${pr.number}: ${pr.title}`, author, to: pr.base });
    pr.state = 'closed';
    pr.merged = true;
    return sha;
  }

  function auth(req, { write = false } = {}) {
    const header = String(req.headers?.Authorization || req.headers?.authorization || '');
    const given = header.replace(/^Bearer\s+/i, '');
    if (given && given !== token) return json({ message: 'Bad credentials' }, 401);
    if (!given && isPrivate) return json({ message: 'Not Found' }, 404);
    if (write && (!given || !writable)) return json({ message: 'Resource not accessible by personal access token' }, 403);
    return null;
  }

  async function fetchImpl(url, init = {}) {
    const method = String(init.method || 'GET').toUpperCase();
    requests.push({ method, url: String(url) });
    const u = new URL(url);
    if (u.origin !== 'https://api.github.com') return new Response('wrong host', { status: 599 });
    const body = init.body ? JSON.parse(init.body) : {};
    const prefix = `/repos/${repo}`;
    const path = decodeURIComponent(u.pathname);

    for (const [other, info] of Object.entries(otherRepos)) {
      if (path.startsWith(`/repos/${other}`)) {
        const rest = path.slice(`/repos/${other}`.length);
        if (rest === '') return json({ full_name: other, private: false, default_branch: info.defaultBranch || 'main' });
        if (rest === '/releases/latest') return info.release ? json({ tag_name: info.release, name: info.release, html_url: `https://github.com/${other}/releases/tag/${info.release}` }) : json({ message: 'Not Found' }, 404);
        if (rest === '/actions/runs') {
          return json({ workflow_runs: info.ci ? [{ status: 'completed', conclusion: info.ci, name: 'CI', html_url: `https://github.com/${other}/actions/runs/1`, updated_at: '2026-12-01T10:00:00Z' }] : [] });
        }
        return json({ message: 'Not Found' }, 404);
      }
    }

    if (!path.startsWith(prefix)) return json({ message: 'Not Found' }, 404);
    const rest = path.slice(prefix.length);
    const isWrite = method !== 'GET';
    const denied = auth(init, { write: isWrite });
    if (denied) return denied;

    if (rest === '' && method === 'GET') {
      return json({
        full_name: repo,
        private: isPrivate,
        default_branch: branch,
        html_url: `https://github.com/${repo}`,
        ...(init.headers?.Authorization ? { permissions: { admin: false, push: writable, pull: true } } : {})
      });
    }
    let m;
    if ((m = rest.match(/^\/commits\/(.+)$/)) && method === 'GET') {
      const sha = resolveRef(m[1]);
      return sha ? json(commitJson(sha)) : json({ message: 'No commit found' }, 404);
    }
    if (rest === '/commits' && method === 'GET') {
      let sha = resolveRef(u.searchParams.get('sha') || branch);
      const folder = u.searchParams.get('path') || '';
      const perPage = Number(u.searchParams.get('per_page') || 30);
      const out = [];
      while (sha && out.length < perPage) {
        const c = commits.get(sha);
        const parent = c.parents[0];
        const now = filesAt(sha);
        const prev = parent ? filesAt(parent) : new Map();
        const touches = [...new Set([...now.keys(), ...prev.keys()])].some(
          (p) => (!folder || p === folder || p.startsWith(`${folder}/`)) && now.get(p) !== prev.get(p)
        );
        if (touches) out.push(commitJson(sha));
        sha = parent;
      }
      return json(out);
    }
    if ((m = rest.match(/^\/git\/trees\/([^/]+)$/)) && method === 'GET') {
      const tree = trees.get(m[1]);
      if (!tree) return json({ message: 'Not Found' }, 404);
      return json({
        sha: m[1],
        truncated: false,
        tree: [...tree.entries()].map(([p, content]) => ({ path: p, type: 'blob', sha: sha1(`blob:${content}`), size: Buffer.byteLength(content) }))
      });
    }
    if ((m = rest.match(/^\/git\/blobs\/([^/]+)$/)) && method === 'GET') {
      if (!blobs.has(m[1])) return json({ message: 'Not Found' }, 404);
      return json({ sha: m[1], encoding: 'base64', content: Buffer.from(blobs.get(m[1])).toString('base64') });
    }
    if (rest === '/git/trees' && method === 'POST') {
      const baseFiles = body.base_tree ? new Map(trees.get(body.base_tree) || []) : new Map();
      for (const e of body.tree || []) {
        if (e.sha === null) baseFiles.delete(e.path);
        else baseFiles.set(e.path, e.content ?? blobs.get(e.sha) ?? '');
      }
      return json({ sha: putTree(baseFiles) }, 201);
    }
    if (rest === '/git/commits' && method === 'POST') {
      const fileMap = new Map(trees.get(body.tree));
      const sha = putCommit({ fileMap, parents: body.parents || [], message: body.message, author: 'teamspace-bot' });
      return json({ sha }, 201);
    }
    if ((m = rest.match(/^\/git\/refs\/heads\/(.+)$/)) && method === 'PATCH') {
      const current = branches.get(m[1]);
      if (!current) return json({ message: 'Reference does not exist' }, 422);
      if (!body.force && commits.get(body.sha)?.parents[0] !== current) return json({ message: 'Update is not a fast forward' }, 422);
      branches.set(m[1], body.sha);
      return json({ ref: `refs/heads/${m[1]}`, object: { sha: body.sha } });
    }
    if (rest === '/git/refs' && method === 'POST') {
      const name = String(body.ref || '').replace(/^refs\/heads\//, '');
      if (branches.has(name)) return json({ message: 'Reference already exists' }, 422);
      branches.set(name, body.sha);
      return json({ ref: body.ref, object: { sha: body.sha } }, 201);
    }
    if (rest === '/pulls' && method === 'POST') {
      const pr = { number: pulls.length + 1, title: body.title, body: body.body, head: body.head, base: body.base, state: 'open', merged: false };
      pulls.push(pr);
      return json({ number: pr.number, title: pr.title, html_url: `https://github.com/${repo}/pull/${pr.number}`, state: 'open' }, 201);
    }
    if ((m = rest.match(/^\/pulls\/(\d+)$/)) && method === 'GET') {
      const pr = pulls.find((p) => p.number === Number(m[1]));
      if (!pr) return json({ message: 'Not Found' }, 404);
      return json({ number: pr.number, state: pr.state, merged: pr.merged, html_url: `https://github.com/${repo}/pull/${pr.number}` });
    }
    if (rest === '/hooks' && method === 'GET') {
      if (hooksForbidden) return json({ message: 'Resource not accessible by personal access token' }, 403);
      return json(hooks.map((h) => ({ id: h.id, active: h.active !== false, events: h.events, config: { url: h.url, content_type: h.contentType || 'json', ...(h.secret ? { secret: '********' } : {}) } }))); // pragma: allowlist secret
    }
    if ((m = rest.match(/^\/hooks\/(\d+)\/deliveries$/)) && method === 'GET') {
      const hook = hooks.find((h) => h.id === Number(m[1]));
      if (!hook) return json({ message: 'Not Found' }, 404);
      return json(hook.deliveries || []);
    }
    if (rest === '/releases/latest') return json({ message: 'Not Found' }, 404);
    if (rest === '/actions/runs') return json({ workflow_runs: [] });
    return json({ message: `Fake GitHub has no route for ${method} ${rest}` }, 404);
  }

  return {
    repo,
    branch,
    token,
    fetch: fetchImpl,
    requests,
    pulls,
    hooks,
    branches,
    pushFiles,
    merge,
    filesAt,
    head: () => branches.get(branch),
    headFiles: () => filesAt(branches.get(branch)),
    commit: (sha) => commits.get(sha)
  };
}
