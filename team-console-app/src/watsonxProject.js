// The app's own watsonx.ai project. Every AI call names a project its caller is a member of. The deploy makes it (there is
// none to make if one with its name exists) with the app's trusted profile as Admin, and the app looks after it from then
// on: it finds it among the projects it's a member of, adds the owner, and deletes it when the owner asks.
//
// The same file runs in Enterprise Vibes Clubhouse (app/) and Workplane (team-console-app/): change both (a test compares
// them). Documented API: https://cloud.ibm.com/apidocs/watson-data-api. A project's own record can hold storage keys, so
// nothing from an answer is logged or returned except names, roles and IDs.
import { httpError, logError } from './errors.js';

const READ_MS = 15_000;
const DELETE_MS = 90_000;
const RECHECK_MS = 60_000;
const ADD_AGAIN_MS = 24 * 60 * 60 * 1000;
const MAX_PAGES = 10;
const REAL_EMAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
const same = (a, b) => Boolean(a) && String(a).toLowerCase() === String(b || '').toLowerCase();
const unreadable = (status = 0) => Object.assign(httpError(503, "The AI assistant can't reach its watsonx.ai project right now: watsonx didn't answer as expected. Try again in a few minutes.", { expose: true }), { code: 'watsonx_project_unreadable', watsonxStatus: status });

/**
 * `load` and `save` keep a small record in the app's bucket: { id, deletedAt, ownerTried: { email, at } }.
 * `appName` and `adminName` go into the texts people read.
 */
export function createWatsonxProject(config, { iamClient, load, save, fetchImpl = globalThis.fetch, now = () => Date.now(), appName = 'the studio', deployedIn = 'IBM Cloud Projects' }) {
  const name = config.watsonxProjectName || '';
  const api = config.watsonxProjectsApi || '';
  const ui = config.watsonxProjectsUi || 'https://dataplatform.cloud.ibm.com';
  const profileId = config.trustedProfileId || '';
  /** Made by this deployment, as opposed to one the owner named (existing_watsonx_ai_project_id). */
  const managed = Boolean(config.watsonxEnabled && !config.watsonxMock && !config.watsonxProjectId && name && api);
  let found = ''; // this process's answer, after `load`
  let missingUntil = 0;

  const joinSteps = `Someone with the Manager role on the IBM Cloud Pak for Data service opens ${ui}/projects, shows all active projects, finds ${name} and chooses Join as admin. An account administrator can give a person that role, and take it back afterwards: it covers every watsonx project in the account.`;
  const urlOf = (id) => `${ui}/projects/${encodeURIComponent(id)}?context=wx`;

  async function call(method, path, body, ms = READ_MS) {
    const token = await iamClient.getAccessToken();
    const res = await fetchImpl(`${api}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(ms)
    });
    const trace = ['x-global-transaction-id', 'transaction-id'].map((h) => String(res.headers.get(h) || '').replace(/[^\w.-]/g, '').slice(0, 80)).find(Boolean) || '';
    return { status: res.status, ok: res.ok, trace, data: await res.json().catch(() => null) };
  }
  const read = (path) => call('GET', path).catch((err) => { logError('watsonx project request failed', err); throw unreadable(); });

  /** The project with this deployment's name among those the app is a member of; '' when there is none. Throws when unsure. */
  async function find() {
    let bookmark = '';
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const res = await read(`/v2/projects?limit=100${bookmark ? `&bookmark=${encodeURIComponent(bookmark)}` : ''}`);
      if (!res.ok || !Array.isArray(res.data?.resources)) throw unreadable(res.status);
      const hit = res.data.resources.find((p) => p?.entity?.name === name && p?.metadata?.guid);
      if (hit) return String(hit.metadata.guid);
      const next = res.data.bookmark || '';
      if (!next || next === bookmark || !res.data.resources.length) return '';
      bookmark = next;
    }
    return '';
  }

  const record = async () => (await load().catch(() => null)) || {};
  async function remember(patch) {
    await save({ ...(await record()), ...patch }).catch((err) => logError('Saving the watsonx project record', err));
  }

  function missingText(rec) {
    if (rec.deletedAt) return `The AI project was deleted on ${rec.deletedAt.slice(0, 10)}, so the AI assistant is off. To turn it on again, deploy again in ${deployedIn}: that makes a new one.`;
    return `The AI assistant is off: ${appName} has no watsonx.ai project. Either it was deleted, or the last deploy couldn't make it. Deploy again in ${deployedIn}: that makes a new one and changes nothing else. If that doesn't help, the deploy's log has a WARNING with the reason.`;
  }

  /** The project's ID for an AI call. Looks it up once, then remembers it. Throws what to tell the person. */
  async function id() {
    if (!managed) return config.watsonxProjectId || '';
    if (found) return found;
    const rec = await record();
    if (rec.id) return (found = rec.id);
    if (missingUntil <= now()) {
      const hit = await find();
      if (hit) {
        await remember({ id: hit, deletedAt: '' });
        return (found = hit);
      }
      missingUntil = now() + RECHECK_MS;
    }
    throw Object.assign(httpError(503, missingText(rec), { expose: true }), { code: 'watsonx_project_missing' });
  }

  /** After an AI call was refused: is the project still the app's? Returns a new ID to retry with, or '' to change nothing. */
  async function afterRefusal(status) {
    if (!managed || ![400, 401, 403, 404].includes(status)) return '';
    const before = found;
    const res = await read(`/v2/projects/${encodeURIComponent(before)}/members`).catch(() => null);
    if (!res || ![403, 404].includes(res.status)) return ''; // still there, or can't tell
    const hit = await find().catch(() => null);
    if (hit === null) return '';
    found = '';
    missingUntil = 0;
    await remember({ id: hit });
    const next = await id(); // throws the plain explanation when there is none
    return next === before ? '' : next;
  }

  async function membersOf(projectId) {
    const res = await read(`/v2/projects/${encodeURIComponent(projectId)}/members`);
    if (res.status === 403 || res.status === 404) return null;
    if (!res.ok || !Array.isArray(res.data?.members)) throw unreadable(res.status);
    return res.data.members;
  }

  /**
   * What the owner or an Admin sees. With `person` ({ email, iamId }), also makes them an Admin of the project when the app
   * may, at most once a day: an undeploy leaves the project, and then somebody must be able to open and delete it.
   */
  async function status(person = null) {
    if (!config.watsonxEnabled || config.watsonxMock) return null;
    if (!managed) return config.watsonxProjectId ? { managed: false, state: 'ready', url: urlOf(config.watsonxProjectId), message: 'The AI assistant uses a watsonx.ai project you chose for this deployment. An undeploy leaves it as it is.' } : null;
    const base = { managed: true, name };
    try {
      let projectId = await id();
      let members = await membersOf(projectId);
      if (!members) {
        // Deleted in watsonx, or the app was taken off it.
        projectId = await afterRefusal(404);
        members = projectId ? await membersOf(projectId) : null;
        if (!members) throw unreadable();
      }
      const me = members.find((m) => same(m.id, profileId) || same(m.user_name, profileId) || same(m.id, `iam-${profileId}`));
      const mine = (list) => list.find((m) => (m.type || 'user') === 'user' && (same(m.user_name, person?.email) || same(m.id, person?.iamId)));
      const appIsAdmin = me?.role === 'admin';
      let you = person ? mine(members) : null;
      // Never the placeholder address of a launch-link session ("deployer@ibm-cloud").
      if (REAL_EMAIL.test(person?.email || '') && appIsAdmin && you?.role !== 'admin') {
        const tried = (await record()).ownerTried;
        if (!tried || !same(tried.email, person.email) || now() - Date.parse(tried.at) > ADD_AGAIN_MS) {
          await remember({ ownerTried: { email: person.email, at: new Date(now()).toISOString() } });
          // Without an IAM ID only the PENDING state is possible (the API wants the ID for ACTIVE).
          const member = { user_name: person.email, role: 'admin', type: 'user', ...(person.iamId ? { id: person.iamId, state: 'ACTIVE' } : { state: 'PENDING' }) };
          const res = await call('POST', `/v2/projects/${encodeURIComponent(projectId)}/members`, { members: [member] }).catch(() => ({ ok: false, status: 0 }));
          if (res.ok) you = mine((await membersOf(projectId)) || []);
          else logError(`watsonx didn't add the owner to the AI project (${res.status})`, new Error('member not added'));
        }
      }
      const youAreAdmin = you?.role === 'admin';
      return {
        ...base,
        state: 'ready',
        url: urlOf(projectId),
        youAreAdmin,
        canDelete: appIsAdmin,
        message: `The AI assistant works through this watsonx.ai project. It stays when you undeploy, unless you delete it first. It costs nothing by itself.`,
        ...(youAreAdmin ? {} : { joinSteps: `${person ? "You can't open this project in watsonx yet. " : ''}${joinSteps}` }),
        ...(appIsAdmin ? {} : { deleteNote: `An earlier release made this project, so ${appName} may use it but not delete it. Delete it in watsonx, as an Admin of the project.` })
      };
    } catch (err) {
      if (err.code === 'watsonx_project_missing') {
        const deleted = Boolean((await record()).deletedAt);
        return { ...base, state: deleted ? 'deleted' : 'missing', message: err.message, ...(deleted ? {} : { joinSteps: `If ${name} still exists but ${appName} isn't a member of it: ${joinSteps} Then they add the trusted profile ${profileId} as Admin.` }) };
      }
      if (err.code !== 'watsonx_project_unreadable') logError('watsonx project status', err);
      return { ...base, state: 'unknown', message: "watsonx can't say right now how the AI project is. The AI assistant may still work. Try again in a few minutes." };
    }
  }

  /** Deletes the project, with its bucket and keys. The AI assistant is off until the next deploy. */
  async function remove() {
    if (!managed) throw httpError(409, "This deployment uses a watsonx.ai project you chose, so it isn't deleted here.");
    const projectId = await id();
    const res = await call('DELETE', `/transactional/v2/projects/${encodeURIComponent(projectId)}`, null, DELETE_MS).catch((err) => { logError('Deleting the watsonx project', err); return { ok: false, status: 0 }; });
    // Refused or no answer: look whether it's gone all the same. watsonx has refused deletes it should allow.
    if (!res.ok && res.status !== 404 && (await membersOf(projectId).catch(() => [])) !== null) {
      logError(`watsonx didn't delete the AI project (${res.status}${res.trace ? `, transaction ${res.trace}` : ''})`, new Error('project not deleted'));
      const why = res.status ? `watsonx refused to delete the AI project (status ${res.status}${res.trace ? `, transaction ID ${res.trace}` : ''}), so it's still there.` : "watsonx didn't answer in time, so the AI project may still be there. Look again in a few minutes.";
      throw httpError(502, `${why} You can undeploy all the same: the project just stays, and costs nothing by itself. To delete it, open it in watsonx as an Admin of the project. If you aren't one, use the Join as admin steps shown with the project.`, { expose: true });
    }
    found = '';
    missingUntil = now() + RECHECK_MS;
    await remember({ id: '', deletedAt: new Date(now()).toISOString() });
    return { ok: true };
  }

  return { managed, configured: managed || Boolean(config.watsonxProjectId), id, afterRefusal, status, remove };
}
