// A fake IBM Cloud for the start-a-project pipeline that enforces the documented rules instead of saying yes: required
// fields, enum values, the resource group by NAME, unique names, state order, response shapes (a config list is a
// summary with no outputs), 401/403 by role, the IAM 409 on quick updates, and Schematics state only at the documented
// path on the workspace's own regional endpoint. Sources: the Projects, IAM Identity and Schematics API references
// (cloud.ibm.com/apidocs), IBM/project-go-sdk, and ibm-cloud-docs (secure-enterprise, schematics).
const ACCOUNT = '0123456789abcdef0123456789abcdef'; // pragma: allowlist secret
const LOCATIONS = ['us-south', 'us-east', 'eu-gb', 'eu-de', 'ca-tor'];

/**
 * What Workplane's own profile needs: in its resource group, what IBM documents for creating a project (Projects Editor,
 * Schematics Editor and Manager, Viewer on the group), and for the create alone the custom role
 * with resource-controller.instance.create on Projects for the whole account (`project-account`). IBM's documentation
 * doesn't say that last part; a live create without it answered 401, and with it 201.
 */
export const CREATE_ROLE = 'Workplane Project Creator';
export const CONSOLE_ACCESS = { 'project-account': [CREATE_ROLE], project: ['Viewer', 'Editor'], 'resource-group': ['Viewer'], schematics: ['Editor', 'Manager', 'Reader'], 'deploy-profile': ['Editor'], catalog: ['Editor'] };
/** What the deploy profile needs to run a team catalog template. */
export const DEPLOY_ACCESS = { 'iam-identity': ['Service ID creator', 'User API key creator', 'Administrator'], 'iam-groups': ['Administrator'], 'resource-group': ['Viewer'], 'all-services': ['Administrator', 'Manager'], catalog: ['Viewer'] };
/** IBM's one-time service-to-service authorizations for Projects. */
export const PROJECTS_AUTHORIZATIONS = ['schematics', 'resource-group', 'globalcatalog-collection', 'secrets-manager'];

export function createFakeIbmCloud({
  access = CONSOLE_ACCESS,
  deployAccess = DEPLOY_ACCESS,
  authorizations = PROJECTS_AUTHORIZATIONS,
  groups = { 'team-rg': 'a1b2c3d4e5f60718293a4b5c6d7e8f90' }, // pragma: allowlist secret
  deployProfileId = 'Profile-deploy',
  // version locator → { inputs: [declared keys], required: [keys], planError, applyError, outputs, declared, state }
  versions = { 'cat-1.ver-1': { inputs: ['prefix', 'region', 'resource_group_name'] } },
  settleReads = 1,
  newProjectNotFound = 0,
  patchDrops = '', // an input the PATCH loses, as a replace-not-merge surprise would
  trustConflicts = 0
} = {}) {
  const projects = new Map();
  const trust = new Set();
  const trustNotes = new Map(); // CRN → the description it was added with
  const calls = [];
  const hooks = {};
  let seq = 0;
  let conflicts = trustConflicts;

  const reply = (status, body, headers = {}) => new Response([204, 304].includes(status) ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'transaction-id': `txn-${calls.length}`, ...headers } });
  const problem = (status, code, message) => reply(status, { errors: [{ code, message }], trace: `trace-${calls.length}`, status_code: status });
  const can = (who, service, ...roles) => roles.some((r) => (who[service] || []).includes(r));
  // The real answer to a create without access: 401, and not the documented errors array.
  const refused = (what) => reply(401, { code: 'ISB022E', message: `Failed to ${what}. User not authorized` });

  const summary = (c) => ({
    id: c.id, version: c.version, state: c.state, ...(c.stateCode ? { state_code: c.stateCode } : {}), created_at: c.at, modified_at: c.at, href: 'https://projects.api.cloud.ibm.com/x', deployment_model: 'project_deployed',
    definition: { name: c.definition.name, description: '', locator_id: c.definition.locator_id }, project: { id: c.projectId },
    ...(c.deployed ? { deployed_version: { state: c.state === 'undeploying_failed' ? c.state : 'deployed', version: c.version, definition: {}, href: 'x' } } : {})
  });
  const full = (c) => ({
    ...summary(c), is_draft: c.state === 'draft', references: {}, definition: structuredClone(c.definition),
    needs_attention_state: c.attention.map((event, i) => ({ event_id: `6f1c0000-0000-4000-8000-00000000000${i}`, event, severity: 'ERROR', timestamp: c.at })),
    // As seen live: the outputs are still listed after an undeploy.
    outputs: c.holds !== undefined ? versions[c.definition.locator_id].outputs || [{ name: 'app_url', value: 'https://app.workplane.example', sensitive: false }] : [],
    ...(c.workspace ? { schematics: { workspace_crn: c.workspace } } : {}), ...(c.validated ? { last_validated: c.validated } : {}), ...(c.applied ? { last_deployed: c.applied } : {}), ...(c.destroyed ? { last_undeployed: c.destroyed } : {}), ...(c.configError ? { config_error: { message: c.configError } } : {})
  });
  const run = (result, messages, error) => ({ href: 'x', result, job: { id: `us-south.JOB.${(seq += 1)}`, summary: { version: '1', [messages]: error ? { error_messages: [{ message: error }] } : {} } } });

  /** Why the deploy profile can't run this configuration, or ''. */
  function profileProblem(c) {
    const a = c.definition.authorizations || {};
    if (!a.method) return 'The authorization method is not set.';
    if (a.method !== 'trusted_profile' || a.trusted_profile_id !== deployProfileId) return 'The trusted profile could not be found.';
    if (!trust.has(projects.get(c.projectId).crn)) return 'The project is not trusted by the trusted profile.';
    const need = [['iam-identity', 'Administrator'], ['iam-identity', 'Service ID creator'], ['iam-identity', 'User API key creator'], ['iam-groups', 'Administrator'], ['resource-group', 'Viewer'], ['all-services', 'Administrator'], ['catalog', 'Viewer', 'Editor']];
    const miss = need.find(([svc, ...roles]) => !can(deployAccess, svc, ...roles));
    // A draft version is for catalog editors only (docs: secure-enterprise "Stacking deployable architectures").
    if (!miss && versions[c.definition.locator_id].state === 'new' && !can(deployAccess, 'catalog', 'Editor')) return 'You are not authorized to view this offering version.';
    return miss ? `The trusted profile is missing the ${miss[1]} role on ${miss[0]}.` : '';
  }

  /** A run moves on after `settleReads` reads, like an asynchronous job. */
  function settle(c) {
    if (!c.pending || (c.pending.reads -= 1) > 0) return;
    const { kind } = c.pending;
    c.pending = null;
    const v = versions[c.definition.locator_id];
    if (kind === 'validate') {
      const missing = (v.required || []).find((k) => c.definition.inputs?.[k] === undefined);
      const error = v.planError || (missing ? `No value for required variable "${missing}".` : '') || profileProblem(c);
      if (authorizations.length < PROJECTS_AUTHORIZATIONS.length) c.configError = 'Failed to create the Schematics cart order: status code 403';
      const ok = !error && !c.configError;
      c.validated = run(ok ? 'succeeded' : 'failed', 'plan_messages', error);
      c.state = ok ? 'validated' : 'validating_failed';
      c.attention = ok ? ['check.pipeline.ready'] : ['check.pipeline.failed'];
    } else if (kind === 'deploy') {
      c.applied = run(v.applyError ? 'failed' : 'succeeded', 'apply_messages', v.applyError);
      c.state = v.applyError ? 'deploying_failed' : 'deployed';
      c.deployed = !v.applyError;
      c.holds = true; // a failed deploy leaves what it made
      c.attention = v.applyError ? ['config.install-job.failed'] : [];
    } else {
      // As seen live (December 2026). Failed: state and deployed_version say undeploying_failed, last_deployed stays.
      // Succeeded: state "approved", no deployed_version, and last_deployed is gone. The undeploy's job ID looks unlike
      // the others, and differs from run to run.
      c.destroyed = run(v.destroyError ? 'failed' : 'succeeded', 'destroy_messages', v.destroyError);
      c.destroyed.job.id = `.ACTIVITY.${(seq += 1).toString(16).padStart(8, '0')}`;
      c.state = v.destroyError ? 'undeploying_failed' : 'approved';
      if (!v.destroyError) {
        c.deployed = c.holds = false;
        c.applied = null;
      }
    }
  }

  function projectsApi(method, path, query, body) {
    if (path === '/v1/projects' && method === 'POST') {
      if (!can(access, 'project-account', CREATE_ROLE, 'Editor', 'Administrator')) return refused('create the project');
      if (!body?.definition?.name || !body.location || !body.resource_group) return problem(400, 'bad_request', 'definition.name, location and resource_group are required.');
      if (!LOCATIONS.includes(body.location)) return problem(400, 'invalid_location', `location must be one of: ${LOCATIONS.join(', ')}.`);
      // A name, not an ID; and the caller must see the group and be able to set up Schematics in it.
      if (!groups[body.resource_group] || !can(access, 'resource-group', 'Viewer', 'Administrator')) return refused(`use the resource group ${body.resource_group}`);
      if (!can(access, 'schematics', 'Manager') || !can(access, 'schematics', 'Editor', 'Administrator')) return refused('set up the project tooling');
      if ([...projects.values()].some((p) => p.definition.name === body.definition.name)) return problem(409, 'conflict', 'A project with this name already exists in the account.');
      const id = `${String((seq += 1)).padStart(8, '0')}-ab8e-4c97-b01b-ab5af830be8a`;
      const p = { id, crn: `crn:v1:bluemix:public:project:${body.location}:a/${ACCOUNT}:${id}::`, location: body.location, resource_group: body.resource_group, resource_group_id: groups[body.resource_group], state: 'ready', created_at: 'x', href: 'x', cumulative_needs_attention_view: [], definition: { destroy_on_delete: true, ...body.definition }, configs: new Map(), hidden: newProjectNotFound };
      projects.set(id, p);
      return reply(201, { ...p, configs: [], environments: [], hidden: undefined });
    }
    if (!can(access, 'project', 'Viewer', 'Editor', 'Administrator')) return refused('view projects');
    if (path === '/v1/projects') {
      if (Number(query.get('limit')) > 100) return problem(400, 'bad_request', 'limit is at most 100.');
      const size = Number(query.get('limit')) || 10;
      const at = Number(query.get('token')) || 0;
      const all = [...projects.values()];
      const next = at + size < all.length ? { next: { href: `https://projects.api.cloud.ibm.com/v1/projects?limit=${size}&token=${at + size}` } } : {};
      return reply(200, { limit: size, first: { href: 'x' }, ...next, projects: all.slice(at, at + size).map(({ configs: _c, hidden: _h, resource_group: _r, ...p }) => p) });
    }
    const m = path.match(/^\/v1\/projects\/([^/]+)(?:\/configs(?:\/([^/]+)(?:\/([a-z_]+))?)?)?$/);
    const p = m && projects.get(m[1]);
    if (!p) return problem(404, 'not_found', 'The project cannot be found.');
    if (p.hidden > 0 && path.endsWith('/configs')) {
      p.hidden -= 1;
      return problem(404, 'not_found', 'The project cannot be found.');
    }
    const edits = method !== 'GET';
    if (edits && !can(access, 'project', 'Editor', 'Administrator')) return refused('change the project');
    if (!path.includes('/configs')) {
      if (method === 'DELETE') {
        if ([...p.configs.values()].some((c) => c.deployed)) return problem(400, 'has_resources', 'A project can be deleted only after deleting all of its resources.');
        projects.delete(p.id);
        return reply(202, { id: p.id });
      }
      const { configs, hidden: _h, ...rest } = p;
      return reply(200, { ...rest, environments: [], configs: [...configs.values()].map(summary) });
    }
    if (!m[2] && method === 'GET') return reply(200, { limit: 10, first: { href: 'x' }, configs: [...p.configs.values()].map(summary) });
    if (!m[2]) {
      const d = body?.definition;
      if (!d?.name || !d.locator_id) return problem(400, 'bad_request', 'definition.name and definition.locator_id are required.');
      if (!versions[d.locator_id]) return problem(400, 'invalid_locator', 'The locator_id must be a catalog ID and version ID.');
      if (!can(access, 'catalog', 'Editor', 'Viewer')) return refused('read the catalog version');
      const extra = Object.keys(d.inputs || {}).find((k) => !versions[d.locator_id].inputs.includes(k));
      if (extra) return problem(400, 'invalid_input', `${extra} is not an input of this deployable architecture.`);
      if (d.authorizations && !['trusted_profile', 'api_key'].includes(d.authorizations.method)) return problem(400, 'invalid_method', 'authorizations.method must be trusted_profile or api_key.');
      if ([...projects.values()].some((x) => [...x.configs.values()].some((c) => c.definition.name === d.name))) return problem(409, 'conflict', 'A configuration with this name already exists in the account.');
      const c = { id: `cfg-${(seq += 1)}`, projectId: p.id, version: 1, state: 'draft', stateCode: 'awaiting_validation', at: '2026-12-15T10:00:00Z', definition: structuredClone(d), attention: [], pending: null };
      p.configs.set(c.id, c);
      return reply(201, full(c));
    }
    const c = p.configs.get(m[2]);
    if (!c) return problem(404, 'not_found', 'The config cannot be found.');
    const start = (kind, state) => {
      c.pending = { kind, reads: settleReads + 1 };
      c.state = state;
      c.stateCode = '';
      c.attention = [];
      return reply(202, full(c));
    };
    switch (`${method} ${m[3] || ''}`) {
      case 'GET ':
        settle(c);
        return reply(200, full(c));
      case 'PATCH ': {
        if (!body?.definition) return problem(400, 'bad_request', 'definition is required.');
        const { inputs, ...rest } = body.definition;
        // IBM doesn't say whether inputs merge or replace: take the stricter reading.
        Object.assign(c.definition, rest, inputs ? { inputs: structuredClone(inputs) } : {});
        if (patchDrops) delete c.definition.inputs[patchDrops];
        c.state = 'draft';
        return reply(200, full(c));
      }
      case 'GET resources':
        return reply(200, { resources_count: 0, resources: [] });
      case 'POST validate':
        if (c.pending) return problem(409, 'conflict', 'The entity is already in the requested state.');
        c.configError = '';
        c.workspace = `crn:v1:bluemix:public:schematics:${p.location}:a/${ACCOUNT}:guid:workspace:${p.location}.workspace.${p.definition.name}.1a2b3c4d`;
        return start('validate', 'validating');
      case 'POST approve':
        if (c.state !== 'validated') return problem(400, 'not_validated', 'Only a validated configuration can be approved.');
        if (typeof body?.comment !== 'string' || !body.comment.trim()) return problem(400, 'bad_request', 'comment must not be empty.');
        c.state = 'approved';
        return reply(200, full(c));
      case 'POST deploy':
        if (c.state !== 'approved') return problem(400, 'not_approved', 'Only an approved configuration can be deployed.');
        return start('deploy', 'deploying');
      case 'POST undeploy':
        // Also seen live: 409 while a Schematics action is still running, whatever the configuration's state says.
        if (c.pending || c.schematicsBusy) return problem(409, 'conflict', 'The config is already in the requested state.');
        if (!c.holds) return reply(304, null);
        return start('undeploy', 'undeploying');
      default:
        return problem(405, 'method_not_allowed', 'Method not allowed.');
    }
  }

  function iamApi(method, path, body) {
    if (method === 'GET' && path === `/v1/profiles/${deployProfileId}/identities`) return reply(200, { entity_tag: '1', identities: [...trust].map((identifier) => ({ iam_id: `crn-${identifier}`, identifier, type: 'crn', ...(trustNotes.has(identifier) ? { description: trustNotes.get(identifier) } : {}) })) });
    const m = path.match(/^\/v1\/profiles\/([^/]+)\/identities\/crn(?:\/(.+))?$/);
    if (!m || m[1] !== deployProfileId) return problem(404, 'not_found', 'Profile not found.');
    if (!can(access, 'deploy-profile', 'Editor', 'Administrator')) return problem(403, 'forbidden', 'You are not allowed to perform the requested action.');
    if (conflicts > 0) {
      conflicts -= 1;
      return problem(409, 'conflict', 'Conflict updating the trusted profile.');
    }
    if (method === 'DELETE') return trust.delete(decodeURIComponent(m[2] || '')) ? reply(204) : problem(404, 'not_found', 'Identity not found.');
    if (body?.type !== 'crn' || !/^crn:v1:bluemix:public:project:[a-z-]+:a\/[0-9a-f]{32}:[0-9a-f-]{36}::$/.test(body?.identifier || '')) return problem(400, 'bad_request', 'identifier must be the CRN of a project instance.');
    trust.add(body.identifier);
    trustNotes.set(body.identifier, body.description || '');
    return reply(200, { iam_id: `crn-${body.identifier}`, identifier: body.identifier, type: 'crn' });
  }

  function schematicsApi(region, method, path) {
    if (!can(access, 'schematics', 'Reader', 'Writer', 'Manager')) return reply(403, { message: 'Unauthorized access.', message_id: 'M1002', status_code: 403 });
    const m = path.match(/^\/v[12]\/workspaces\/([^/]+)(\/runtime_data\/tpl-1\/state_store|\/output_values)?$/);
    const ws = [...projects.values()].flatMap((p) => [...p.configs.values()]).find((c) => c.workspace?.endsWith(`:workspace:${m?.[1]}`));
    if (method !== 'GET' || !ws || !m[1].startsWith(`${region}.`)) return reply(404, { message: 'The specified workspace or template could not be found.', status_code: 404 });
    if (m[2] === '/output_values') {
      const v = versions[ws.definition.locator_id];
      return reply(200, [{ id: 'tpl-1', folder: '.', type: 'terraform_v1.14', output_values: [Object.fromEntries((v.outputs || []).filter((o) => o.name in (v.declared || {})).map((o) => [o.name, { sensitive: v.declared[o.name], type: 'string', value: o.value }]))] }]);
    }
    if (!m[2]) return reply(200, { id: m[1], location: region, template_data: [{ id: 'tpl-1', type: 'terraform_v1.14' }], runtime_data: [{ id: 'tpl-1' }] });
    return reply(200, { version: 4, terraform_version: '1.14.9', serial: 3, lineage: 'x', outputs: {}, resources: ws.deployed ? [{ mode: 'managed', type: 'ibm_cos_bucket', name: 'site', instances: [{ attributes: { id: 'b', crn: 'crn:v1:bluemix:public:cloud-object-storage:global:a/1:x:bucket:b' } }] }] : [] });
  }

  const tags = new Map();
  function tagging(method, path, query, body) {
    if (method === 'GET') return reply(200, { items: (tags.get(query.get('attached_to')) || []).map((name) => ({ name })) });
    if (!can(access, 'project', 'Editor', 'Administrator')) return problem(403, 'forbidden', 'Not allowed.');
    const crn = body.resources[0].resource_id;
    const cur = tags.get(crn) || [];
    tags.set(crn, path.endsWith('/attach') ? [...new Set([...cur, ...body.tag_names.map((t) => t.toLowerCase())])] : cur.filter((t) => !body.tag_names.includes(t)));
    return reply(200, { results: [{ resource_id: crn, is_error: false }] });
  }

  async function fetchImpl(url, opts = {}) {
    const u = new URL(String(url));
    const method = String(opts.method || 'GET').toUpperCase();
    const body = opts.body ? JSON.parse(opts.body) : undefined;
    calls.push({ method, host: u.host, path: u.pathname, body });
    // Tests step in here: something else happens at this moment, or this call fails ('down', or a status).
    const step = await hooks.before?.({ method, host: u.host, path: u.pathname });
    if (step === 'down') return problem(503, 'unavailable', 'The service is temporarily unavailable.');
    if (Number.isInteger(step)) return step === 401 ? refused('view the project') : problem(step, 'refused', 'Refused.');
    if (u.host === 'projects.api.cloud.ibm.com') return projectsApi(method, u.pathname, u.searchParams, body);
    if (u.host === 'iam.cloud.ibm.com') return iamApi(method, u.pathname, body);
    if (u.host === 'tags.global-search-tagging.cloud.ibm.com') return tagging(method, u.pathname, u.searchParams, body);
    const region = u.host.match(/^([a-z-]+)\.schematics\.cloud\.ibm\.com$/)?.[1];
    if (region) return schematicsApi(region, method, u.pathname);
    return problem(404, 'not_found', 'Unknown API.');
  }

  /** An hour passes: every run still going ends. */
  function finish() {
    for (const p of projects.values()) for (const c of p.configs.values()) {
      if (c.pending) c.pending.reads = 1;
      settle(c);
    }
  }
  /** Someone deploys a configuration in IBM Cloud Projects itself: no Workplane call, and no change to its tags. */
  function deployInConsole(c) {
    c.applied = run('succeeded', 'apply_messages');
    Object.assign(c, { state: 'deployed', deployed: true, holds: true, attention: [], pending: null });
  }

  /** An Admin makes an empty project in IBM Cloud Projects itself. */
  function createInConsole(name, group = Object.keys(groups)[0], extra = {}) {
    const id = `${String((seq += 1)).padStart(8, '0')}-ab8e-4c97-b01b-ab5af830be8a`;
    const p = { id, crn: `crn:v1:bluemix:public:project:us-south:a/${ACCOUNT}:${id}::`, location: 'us-south', resource_group: group, resource_group_id: groups[group] || 'another-group', state: 'ready', created_at: 'x', href: 'x', cumulative_needs_attention_view: [], definition: { name, destroy_on_delete: true }, configs: new Map(), hidden: 0, ...extra };
    projects.set(id, p);
    return p;
  }

  return { trustNotes, hooks, finish, deployInConsole, createInConsole, fetch: fetchImpl, calls, projects, trust, tags, groups, iamClient: { isConfigured: () => true, getAccessToken: async () => 'token' } };
}
