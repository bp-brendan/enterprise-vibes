// The app's own watsonx.ai project. Every AI call names a project its caller is a member of. The deploy makes it (unless
// there is one already) with the app's trusted profile as Admin, and the app looks after it from then on: it finds it among
// the projects it's a member of, adds the owner when they ask, and deletes it when they ask.
//
// The same file runs in Enterprise Vibes Clubhouse (app/) and Workplane (team-console-app/): change both (a test compares
// them). Documented API: https://cloud.ibm.com/apidocs/watson-data-api. A project's own record can hold storage keys, so
// nothing from an answer is logged or returned except names, roles and IDs.
//
// Only a 404 means a project is gone. A 403 can also mean watsonx won't say, so the app then keeps the ID it has.
import { httpError, logError } from './errors.js';

const READ_MS = 15_000;
const DELETE_MS = 90_000;
const RECHECK_MS = 60_000;
const MAX_PAGES = 10;
const same = (a, b) => Boolean(a) && String(a).toLowerCase() === String(b || '').toLowerCase();
const coded = (status, code, message) => Object.assign(httpError(status, message, { expose: true }), { code });

/**
 * `load` and `save` keep a small record in the app's bucket: { id, goneId, deletedAt }. `appName` goes into the texts
 * people read, and `peopleNote` is for an app whose Admins come and go.
 */
export function createWatsonxProject(config, { iamClient, load, save, fetchImpl = globalThis.fetch, now = () => Date.now(), appName = 'the studio', peopleNote = '' }) {
  const name = config.watsonxProjectName || '';
  const api = config.watsonxProjectsApi || '';
  const ui = config.watsonxProjectsUi || 'https://dataplatform.cloud.ibm.com';
  const profileId = config.trustedProfileId || '';
  /** Made by this deployment, as opposed to one the owner named (existing_watsonx_ai_project_id). */
  const managed = Boolean(config.watsonxEnabled && !config.watsonxMock && !config.watsonxProjectId && name && api);
  let found = ''; // this process's answer, after `load`
  let missingUntil = 0;

  const joinSteps = `Someone with the Manager role on the IBM Cloud Pak for Data service opens ${ui}/projects, shows all active projects, finds ${name} and chooses Join as admin. An account administrator can give a person that role, and take it back afterwards: it covers every watsonx project in the account.`;
  const renew = 'In IBM Cloud Projects, change the hidden input renew_ai_project to any new value and deploy: that makes a new one and changes nothing else.';
  const urlOf = (id) => `${ui}/projects/${encodeURIComponent(id)}?context=wx`;
  const membersPath = (id) => `/v2/projects/${encodeURIComponent(id)}/members`;
  const unreadable = () => coded(503, 'watsonx_project_unreadable', "The AI assistant can't reach its watsonx.ai project right now: watsonx didn't answer as expected. Try again in a few minutes.");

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
  /** Like `call`, but no answer is status 0 instead of an error. */
  const ask = (...args) => call(...args).catch((err) => { logError('watsonx project request failed', err); return { status: 0, ok: false, trace: '', data: null }; });

  const record = async () => (await load().catch(() => null)) || {};
  const remember = async (patch) => save({ ...(await record()), ...patch }).catch((err) => logError('Saving the watsonx project record', err));

  /** Does a project in the list use this deployment's storage and runtime? What the list leaves out can't rule it out. */
  function fits({ entity }) {
    const storage = entity?.storage?.guid;
    const runtimes = (entity?.compute || []).filter((c) => c?.type === 'machine_learning' && c.guid).map((c) => c.guid);
    return (!storage || !config.watsonxStorageGuid || same(storage, config.watsonxStorageGuid)) && (!runtimes.length || !config.watsonxRuntimeGuid || runtimes.some((g) => same(g, config.watsonxRuntimeGuid)));
  }

  /** This deployment's project among those the app is a member of; '' when there is none. Throws when it can't be sure. */
  async function find(goneId = '') {
    const named = [];
    let bookmark = '';
    for (let page = 1; ; page += 1) {
      const res = await ask('GET', `/v2/projects?limit=100${bookmark ? `&bookmark=${encodeURIComponent(bookmark)}` : ''}`);
      if (!res.ok || !Array.isArray(res.data?.resources)) throw unreadable();
      named.push(...res.data.resources.filter((p) => p?.entity?.name === name && p?.metadata?.guid && p.metadata.guid !== goneId));
      const next = res.data.bookmark || '';
      if (!next || next === bookmark || !res.data.resources.length) break;
      if (page === MAX_PAGES) throw unreadable();
      bookmark = next;
    }
    const mine = named.filter(fits);
    if (mine.length === 1) return String(mine[0].metadata.guid);
    if (mine.length) throw coded(503, 'watsonx_project_unclear', `The AI assistant is off: there are ${mine.length} watsonx.ai projects named ${name}, and ${appName} doesn't guess which one is its own. Delete or rename the ones that aren't (${mine.map((p) => p.metadata.guid).join(', ')}).`);
    if (named.length) throw coded(503, 'watsonx_project_unclear', `The AI assistant is off: the watsonx.ai project named ${name} uses other storage or another watsonx.ai Runtime than this deployment, so ${appName} doesn't use it. Rename or delete it. ${renew}`);
    return '';
  }

  function missing(rec) {
    const text = rec.deletedAt
      ? `The AI project was deleted on ${rec.deletedAt.slice(0, 10)}, so the AI assistant is off. To turn it on again: ${renew}`
      : `The AI assistant is off: ${appName} has no watsonx.ai project. Either it was deleted, or the last deploy couldn't make it (its log then has a WARNING with the reason). ${renew}`;
    return coded(503, 'watsonx_project_missing', text);
  }

  async function use(id) {
    found = id;
    await remember({ id, deletedAt: '' });
    return id;
  }

  /** The project's ID for an AI call. Throws what to tell the person when there is none. */
  async function id() {
    if (!managed) return config.watsonxProjectId || '';
    if (found) return found;
    const rec = await record();
    if (rec.id) return (found = rec.id);
    // From before the app looked after it. Needs no lookup, so an update can't turn the AI off. It was the app's first
    // project: once any of them is gone, so is this one.
    if (config.watsonxKnownProjectId && !rec.goneId) return use(config.watsonxKnownProjectId);
    if (missingUntil <= now()) {
      const hit = await find(rec.goneId);
      if (hit) return use(hit);
      missingUntil = now() + RECHECK_MS;
    }
    throw missing(rec);
  }

  /**
   * After a refusal: is there another project to use? Returns its ID, or '' to change nothing. Only when watsonx says the
   * old one doesn't exist (404) is it forgotten; then this throws what to do if there is no other.
   */
  async function afterRefusal(status) {
    if (!managed || !found || ![400, 401, 403, 404].includes(status)) return '';
    const before = found;
    const { status: there } = await ask('GET', membersPath(before));
    if (there !== 403 && there !== 404) return '';
    const gone = there === 404;
    const hit = await find(before).catch((err) => (gone && err.code === 'watsonx_project_unclear' ? err : null));
    if (typeof hit === 'string' && hit) return use(hit);
    if (!gone || hit === null) return '';
    found = '';
    missingUntil = now() + RECHECK_MS;
    await remember({ id: '', goneId: before });
    throw hit || missing(await record());
  }

  async function members(projectId) {
    const res = await ask('GET', membersPath(projectId));
    return { status: res.status, list: res.ok && Array.isArray(res.data?.members) ? res.data.members : null };
  }
  const memberFor = (list, person) => (person ? list.find((m) => (m.type || 'user') === 'user' && (same(m.user_name, person.email) || same(m.id, person.iamId))) : null);
  const appRole = (list) => list.find((m) => same(m.id, profileId) || same(m.user_name, profileId) || same(m.id, `iam-${profileId}`))?.role;

  /**
   * What the owner or an Admin sees; it changes nothing in watsonx. `person` is who's asking ({ email, iamId }), only when
   * they signed in with an address that is really theirs: then they can be offered a place in the project.
   */
  async function status(person = null) {
    if (!config.watsonxEnabled || config.watsonxMock) return null;
    if (!managed) return config.watsonxProjectId ? { managed: false, state: 'ready', url: urlOf(config.watsonxProjectId), message: 'The AI assistant uses a watsonx.ai project you chose for this deployment. An undeploy leaves it as it is.' } : null;
    const base = { managed: true, name };
    try {
      let projectId = await id();
      let m = await members(projectId);
      if (!m.list && [403, 404].includes(m.status)) {
        const other = await afterRefusal(m.status);
        if (other) m = await members((projectId = other));
      }
      if (!m.list) {
        const refused = m.status === 403;
        return { ...base, state: 'unknown', url: urlOf(projectId), message: refused ? `watsonx doesn't let ${appName} see its AI project (status 403). The AI assistant may still work; if it doesn't, the project may be gone or ${appName} may have been taken off it.` : "watsonx can't say right now how the AI project is. The AI assistant may still work. Try again in a few minutes.", ...(refused ? { joinSteps } : {}) };
      }
      const appIsAdmin = appRole(m.list) === 'admin';
      const youAreAdmin = memberFor(m.list, person)?.role === 'admin';
      const canAddYou = Boolean(person?.email) && appIsAdmin && !youAreAdmin;
      return {
        ...base,
        state: 'ready',
        url: urlOf(projectId),
        youAreAdmin,
        canAddYou,
        canDelete: appIsAdmin,
        message: 'The AI assistant works through this watsonx.ai project. An undeploy tries to delete it too, unless it holds work of your own. watsonx may refuse: then it stays, and costs nothing by itself.',
        ...(canAddYou ? { offer: `You aren't an Admin of it. ${appName[0].toUpperCase()}${appName.slice(1)} can add ${person.email}, so you can open and delete it in watsonx.` } : {}),
        ...(youAreAdmin || canAddYou ? {} : { joinSteps: `To open this project in watsonx, be an Admin of it. ${joinSteps}` }),
        ...(appIsAdmin ? {} : { deleteNote: `An earlier release made this project, so ${appName} may use it but not delete it. Delete it in watsonx, as an Admin of the project.` }),
        ...(peopleNote ? { peopleNote } : {})
      };
    } catch (err) {
      if (err.code === 'watsonx_project_missing') {
        const deleted = Boolean((await record()).deletedAt);
        return { ...base, state: deleted ? 'deleted' : 'missing', message: err.message, ...(deleted ? {} : { joinSteps: `If ${name} still exists but ${appName} isn't a member of it: ${joinSteps} Then they add the trusted profile ${profileId} as Admin.` }) };
      }
      if (err.code === 'watsonx_project_unclear') return { ...base, state: 'missing', message: err.message };
      if (err.code !== 'watsonx_project_unreadable') logError('watsonx project status', err);
      return { ...base, state: 'unknown', message: "watsonx can't say right now how the AI project is. The AI assistant may still work. Try again in a few minutes." };
    }
  }

  /** Adds the person who asked as an Admin of the project. */
  async function addMe(person) {
    if (!managed) throw httpError(409, "This deployment uses a watsonx.ai project you chose, so people aren't added here.");
    const projectId = await id();
    const { list } = await members(projectId);
    const you = memberFor(list || [], person);
    if (you?.role === 'admin') return { ok: true };
    // Without an IAM ID only the PENDING state is possible (the API wants the ID for ACTIVE).
    const member = { user_name: person.email, role: 'admin', ...(person.iamId ? { id: person.iamId, state: 'ACTIVE' } : { state: 'PENDING' }) };
    const res = you ? await ask('PATCH', membersPath(projectId), { members: [member] }) : await ask('POST', membersPath(projectId), { members: [{ ...member, type: 'user' }] });
    if (res.ok && memberFor((await members(projectId)).list || [], person)?.role === 'admin') return { ok: true };
    logError(`watsonx didn't add an Admin to the AI project (${res.status}${res.trace ? `, transaction ${res.trace}` : ''})`, new Error('member not added'));
    throw httpError(502, `watsonx didn't add you${res.status ? ` (status ${res.status})` : ''}. You can get in another way: ${joinSteps}`, { expose: true });
  }

  /** Deletes the project, with its bucket and keys. The AI assistant is off until a deploy makes a new one. */
  async function remove() {
    if (!managed) throw httpError(409, "This deployment uses a watsonx.ai project you chose, so it isn't deleted here.");
    const projectId = await id();
    const res = await ask('DELETE', `/transactional/v2/projects/${encodeURIComponent(projectId)}`, null, DELETE_MS);
    // Refused or no answer: it may be gone all the same, but only a 404 says so.
    if (!res.ok && res.status !== 404 && (await members(projectId)).status !== 404) {
      logError(`watsonx didn't delete the AI project (${res.status}${res.trace ? `, transaction ${res.trace}` : ''})`, new Error('project not deleted'));
      const why = res.status ? `watsonx refused to delete the AI project (status ${res.status}${res.trace ? `, transaction ID ${res.trace}` : ''}).` : "watsonx didn't answer in time, so the AI project may still be there. Look again in a few minutes.";
      throw httpError(502, `${why} You can undeploy all the same: the undeploy tries once more, and if watsonx refuses again the project stays and costs nothing by itself. To delete it, open it in watsonx as an Admin of the project. ${joinSteps}`, { expose: true });
    }
    found = '';
    missingUntil = now() + RECHECK_MS;
    await remember({ id: '', goneId: projectId, deletedAt: new Date(now()).toISOString() });
    return { ok: true };
  }

  return { managed, configured: managed || Boolean(config.watsonxProjectId), id, afterRefusal, status, addMe, remove };
}
