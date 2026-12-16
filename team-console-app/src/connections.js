// What a deployment is set up to connect to, read from its Terraform state. Every connection needs a setting that names
// the other side (an app setting, a secret made from its credentials, a load balancer target, a DNS record, a service
// authorization…); a dependency alone is never enough, and two possible answers give none. Values are only compared
// inside this module: what leaves is the two resource addresses, a code for the reason, and a port and protocol.

const MAX_CONNECTIONS = 600;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_SERVICES = /^(kms|hs-crypto)$/;
const WATCHING = /^(logs|sysdig-monitor|sysdig-secure|atracker|logdna|logdnaat)$/;
const PROTOCOLS = /^(tcp|udp|http|https)$/;

const arr = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? [v] : []);
const str = (v) => (typeof v === 'string' ? v.trim() : '');
/** One step of a sensitive path: an attribute name, or an index, which Terraform writes as { value: 1, type: 'number' }. */
function step(s) {
  const v = s && typeof s === 'object' ? s.value : s;
  if (!v || typeof v !== 'object') return v;
  return v.type === 'number' ? Number(v.value) : v.value;
}
/** The paths Terraform marks sensitive. One that can't be read comes out as [null]: it may mean any attribute. */
function pathsOf(inst) {
  const marks = inst?.sensitive_attributes ?? [];
  if (!Array.isArray(marks)) return [[null]];
  return marks.map((m) => {
    const path = (Array.isArray(m) ? m : Array.isArray(m?.path) ? m.path : [m?.path ?? m]).map(step);
    return typeof path[0] === 'string' ? path : [null];
  });
}
const isHidden = (inst, name) => pathsOf(inst).some((p) => p[0] === name || p[0] === null);

/** An attribute, or undefined when any part of it is marked sensitive. */
function attr(inst, name) {
  return isHidden(inst, name) ? undefined : inst?.attributes?.[name];
}

/** Environment variables with what may be read of each: a field is dropped when Terraform marks it sensitive. */
function envOf(inst) {
  const marks = pathsOf(inst).filter((p) => p[0] === 'run_env_variables' || p[0] === null);
  if (marks.some((p) => !Number.isInteger(p[1]))) return [];
  return arr(inst?.attributes?.run_env_variables).map((e, i) => {
    const read = (field) => (marks.some((p) => p[1] === i && (p.length < 3 || p[2] === field)) ? '' : str(e?.[field]));
    return { type: read('type'), reference: read('reference'), name: read('name'), value: read('value') };
  });
}

/** host from "https://host:443/path" or "host". */
function hostOf(v) {
  const m = /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^/@\s]*@)?([a-z0-9.-]+\.[a-z0-9-]+)\.?(?::\d+)?(?:[/?#]|$)/i.exec(str(v));
  return m && m[1].length <= 253 ? m[1].toLowerCase() : ''; // no host name is longer, and matching a huge one is slow
}

const OTHER_BUCKET = /^(aws|gcs|gcp|google|azure|rate|ratelimit|limit|limiter|token|throttle)$/;
const COS_HOST = /^(?:(.+)\.)?s3(?:-web)?\.(?:[a-z0-9-]+\.)*(?:cloud-object-storage\.appdomain\.cloud|objectstorage\.softlayer\.net)$/;
/**
 * What in a setting's value is a bucket name. Bucket names are ordinary words ("production"), so equal text isn't enough:
 * the value is an Object Storage address, or the setting's own name says bucket and no other cloud or rate limit.
 */
function bucketNamesIn(value, settingName) {
  const host = COS_HOST.exec(hostOf(value));
  if (host) return [host[1] || value.replace(/^[a-z]+:\/\//i, '').split(/[/?#]/)[1] || ''];
  // cos://bucket.service/object or cos://region/bucket/object.
  const cos = /^cos:\/\/([^/?#]+)(?:\/([^/?#]+))?/i.exec(value);
  if (cos) return cos[1].includes('.') ? [cos[1].split('.')[0]] : [cos[1], cos[2] || ''];
  const words = settingName.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/);
  if (words.some((w) => OTHER_BUCKET.test(w))) return [];
  const s3 = /^s3[an]?:\/\/([^/?#]+)/i.exec(value);
  if (s3) return [s3[1]];
  return /bucket/i.test(settingName) && !value.includes('://') ? [value] : [];
}

/** The service and instance GUID of a CRN that names a whole service instance (not a bucket, key or route in it). */
function instanceOf(crn) {
  const p = str(crn).split(':');
  return p[0] === 'crn' && p.length >= 10 ? { service: p[4], guid: p[7], whole: !p[8] && !p[9] } : null;
}

/**
 * Connections in one state. `resources` are its managed resources as { type, module, address, instances, deps },
 * already rewritten to the addresses the diagram uses (deps too). Returns [{ from, to, kind, how, port?, protocol? }]:
 * kind `uses` (set up to call it or keep data in it), `logs` (sends logs, metrics or events for watching), `network` (a
 * network path) or `allowed` (a permission or key only).
 */
export function connectionsFrom(resources) {
  // One entry per address; an instance Terraform has replaced and not yet deleted ("deposed") no longer counts.
  const byAddress = new Map();
  for (const r of (resources || []).filter((x) => x?.address)) {
    const prev = byAddress.get(r.address);
    const instances = [...(prev?.instances || []), ...(r.instances || []).filter((i) => i && !i.deposed)];
    byAddress.set(r.address, { ...r, instances, deps: [...new Set([...(prev?.deps || []), ...(r.deps || [])])] });
  }
  const list = [...byAddress.values()];
  // Identifiers → the one resource they name. `strong` ones are unique anywhere; `ids` only answer a field that asks for an ID.
  const strong = new Map();
  const ids = new Map();
  const buckets = new Map();
  const services = new Map();
  const put = (map, key, address) => {
    const k = str(key).toLowerCase();
    if (k.length < 4) return;
    if (!map.has(k)) map.set(k, new Set());
    map.get(k).add(address);
  };
  const one = (map, key) => {
    const hit = map.get(str(key).toLowerCase());
    return hit?.size === 1 ? [...hit][0] : '';
  };
  const HOSTS = ['endpoint', 'endpoint_internal', 'hostname', 'load_balancer_hostname', 'ingress_hostname'];
  const of = (re) => list.filter((r) => re.test(r.type));
  const each = (re, fn) => of(re).forEach((r) => r.instances.forEach((i) => fn(r, i, (name) => attr(i, name))));

  each(/./, (r, inst, get) => {
    if (/^ibm_(resource_key|iam_)/.test(r.type)) return;
    put(ids, get('id'), r.address);
    const crn = str(get('crn'));
    if (crn) {
      put(strong, crn, r.address);
      const s = instanceOf(crn);
      // A bucket is never the whole service, whatever its CRN looks like.
      if (s?.whole && r.type !== 'ibm_cos_bucket') {
        if (UUID.test(s.guid)) put(strong, s.guid, r.address);
        if (!services.has(s.service)) services.set(s.service, new Set());
        services.get(s.service).add(r.address);
      }
    }
    if (UUID.test(str(get('guid')))) put(strong, get('guid'), r.address);
    if (r.type === 'ibm_cos_bucket') put(buckets, get('bucket_name'), r.address);
    for (const h of HOSTS) if (hostOf(get(h))) put(strong, hostOf(get(h)), r.address);
    if (r.type === 'ibm_code_engine_domain_mapping' && hostOf(get('name'))) put(strong, hostOf(get('name')), r.address);
  });
  const named = (v) => one(strong, v) || one(strong, hostOf(v)) || one(ids, v);

  const serviceOf = (address) => instanceOf(attr(byAddress.get(address)?.instances?.[0], 'crn'))?.service || '';
  const out = new Map();
  const add = (from, to, asked, how, extra = {}) => {
    if (!from || !to || from === to || out.size >= MAX_CONNECTIONS) return;
    const kind = asked === 'uses' && (how === 'logs' || WATCHING.test(serviceOf(to)) || WATCHING.test(serviceOf(from))) ? 'logs' : asked;
    const port = Number.isInteger(extra.port) && extra.port > 0 && extra.port < 65536 ? extra.port : 0;
    const protocol = PROTOCOLS.test(str(extra.protocol).toLowerCase()) ? str(extra.protocol).toLowerCase() : '';
    out.set([from, to, how, port, protocol].join('|'), { from, to, kind, how, ...(port ? { port } : {}), ...(protocol ? { protocol } : {}) });
  };

  // Code Engine apps, jobs and functions by project and name, and the app behind each custom domain.
  const inProject = (get, name) => (str(get('project_id')) && str(name) ? `${str(get('project_id'))}/${str(name)}` : '');
  const components = new Map();
  each(/^ibm_code_engine_(app|job|function)$/, (r, inst, get) => put(components, inProject(get, get('name')), r.address));
  const componentOf = (get) => one(components, inProject(get, arr(get('component'))[0]?.name));
  const domainOwner = new Map();
  each(/^ibm_code_engine_domain_mapping$/, (r, inst, get) => put(domainOwner, hostOf(get('name')), componentOf(get)));

  /** Everything a setting of `self` names: whole value, hosts, CRNs, GUIDs and buckets inside it, but not its own domain. */
  const namesIn = ({ name, value }, self) => {
    const found = new Set();
    for (const t of [value, ...str(value).slice(0, 4000).split(/[\s"',;|<>{}[\]()]+/)]) {
      const bare = t.replace(/^[A-Za-z_][\w.-]*=/, '');
      const inBuckets = new Set(bucketNamesIn(bare, bare === t ? name : t.slice(0, -bare.length)).map((b) => one(buckets, b)).filter(Boolean));
      if (inBuckets.size === 1) found.add([...inBuckets][0]);
      for (const k of [bare, hostOf(bare), ...(/:\/\//.test(bare) ? bare.split(/[/?#&=@]+/) : [])]) {
        const hit = k && one(domainOwner, hostOf(k)) !== self && one(strong, k);
        if (hit) found.add(hit);
      }
      // A service host can start with its instance's GUID (Cloudant).
      for (const guid of bare.match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi) || []) if (one(strong, guid)) found.add(one(strong, guid));
    }
    return [...found];
  };

  // Service credentials: each key instance with the service it opens, and the IDs that name it.
  const keyIds = new Map();
  const serviceOfKey = (inst) => named(attr(inst, 'source_crn')) || named(attr(inst, 'resource_instance_id'));
  each(/^ibm_resource_key$/, (r, inst, get) => serviceOfKey(inst) && ['id', 'crn', 'guid'].forEach((k) => put(keyIds, get(k), serviceOfKey(inst))));

  /**
   * The service whose credentials one instance (of a secret or a binding) holds, or ''. Terraform records dependencies
   * per resource, not per instance, and an order-only depends_on looks the same, so a dependency needs more: the key
   * with the same for_each key. A count index says so only when both have several instances ([0] is just "enabled").
   * A dependency that another one already explains is left out: rather a missing line than a wrong one.
   */
  const sameKey = (r, inst) => {
    const at = inst.index_key;
    if (typeof at !== 'string' && !Number.isInteger(at)) return [];
    const deps = r.deps.map((d) => byAddress.get(d)).filter(Boolean);
    const indirect = new Set(deps.flatMap((d) => d.deps));
    return deps.filter((d) => d.type === 'ibm_resource_key' && !indirect.has(d.address) && (typeof at === 'string' || Math.min(d.instances.length, r.instances.length) > 1))
      .flatMap((d) => d.instances.filter((i) => i.index_key === at).map(serviceOfKey));
  };
  const only = (hits) => (new Set(hits).size === 1 ? hits[0] : '');
  const credentialsIn = (r, inst) => {
    // A service access secret names its key and service instance.
    const access = arr(attr(inst, 'service_access'))[0];
    if (!access) return only(sameKey(r, inst));
    return only([one(keyIds, arr(access?.resource_key)[0]?.id), named(arr(access?.service_instance)[0]?.id)].filter(Boolean));
  };
  // What each Code Engine secret holds, by project and name; a name used twice holds two answers.
  const secrets = new Map();
  each(/^ibm_code_engine_secret$/, (r, inst, get) => {
    const k = inProject(get, get('name'));
    if (k) secrets.set(k, [...(secrets.get(k) || []), credentialsIn(r, inst)]);
  });
  const secretService = (get, name) => only(secrets.get(inProject(get, name)) || []);

  // Code Engine: settings, secrets (as settings or files) and service bindings.
  each(/^ibm_code_engine_(app|job|function)$/, (r, inst, get) => {
    const refs = [];
    for (const e of envOf(inst)) {
      if (/secret/.test(e.type) && e.reference) refs.push(e.reference);
      // A setting that names the app's own project or VPC says where it runs, not what it calls.
      if (e.value) for (const to of namesIn(e, r.address)) if (!/^ibm_(code_engine_project|is_vpc)$/.test(byAddress.get(to).type)) add(r.address, to, 'uses', 'setting');
    }
    for (const m of arr(get('run_volume_mounts'))) if (str(m?.type) === 'secret') refs.push(str(m?.reference));
    for (const ref of refs) add(r.address, secretService(get, ref), 'uses', 'credentials');
  });
  each(/^ibm_code_engine_binding$/, (r, inst, get) => add(componentOf(get), secretService(get, get('secret_name')) || only(sameKey(r, inst)), 'uses', 'credentials'));
  each(/^ibm_code_engine_domain_mapping$/, (r, inst, get) => add(r.address, componentOf(get), 'uses', 'address'));
  // A secret in a cluster made from a service's credentials: something in that cluster can use it.
  each(/^kubernetes_secret/, (r, inst) => add(r.address, credentialsIn(r, inst), 'uses', 'cluster-secret'));

  // Internet Services and DNS: where a name or an origin sends visitors.
  each(/^ibm_(cis_dns_record|dns_resource_record)$/, (r, inst, get) => {
    if (!/^(A|AAAA|CNAME)$/.test(str(get('type')).toUpperCase())) return;
    add(r.address, named(get('content')) || named(get('rdata')), 'uses', 'address');
  });
  each(/^ibm_cis_origin_pool$/, (r, inst, get) => arr(get('origins')).forEach((o) => add(r.address, named(o?.address), 'uses', 'address')));

  // Load balancers: pool members, with the port they're called on.
  const byIp = new Map();
  each(/^ibm_is_instance$/, (r, inst, get) => {
    for (const nic of [...arr(get('primary_network_interface')), ...arr(get('network_interfaces'))]) {
      put(byIp, str(nic?.primary_ipv4_address) || str(arr(nic?.primary_ip)[0]?.address), r.address);
    }
  });
  each(/^ibm_is_lb_pool_member$/, (r, inst, get) => {
    const to = one(ids, get('target_id')) || one(byIp, get('target_address')) || one(strong, hostOf(get('target_fqdn')));
    add(one(ids, get('lb')), to, 'uses', 'load-balancer', { port: get('port') });
  });

  // Logs and events, and a service told which bucket to keep its data in.
  each(/^ibm_is_flow_log$/, (r, inst, get) => add(r.address, one(buckets, get('storage_bucket')), 'uses', 'logs'));
  each(/^ibm_atracker_target$/, (r, inst, get) => {
    const cos = arr(get('cos_endpoint'))[0];
    if (cos) add(r.address, one(buckets, cos.bucket) || named(cos.target_crn), 'uses', 'logs');
    for (const block of ['cloudlogs_endpoint', 'eventstreams_endpoint']) add(r.address, named(arr(get(block))[0]?.target_crn), 'uses', 'logs');
  });
  each(/^ibm_metrics_router_target$/, (r, inst, get) => add(r.address, named(get('destination_crn')), 'uses', 'logs'));
  each(/^ibm_resource_instance$/, (r, inst, get) => {
    const p = get('parameters');
    for (const v of Object.values(p && typeof p === 'object' ? p : {})) {
      if (/^crn:/.test(str(v))) add(r.address, one(strong, v), KEY_SERVICES.test(instanceOf(v)?.service || '') ? 'allowed' : 'uses', KEY_SERVICES.test(instanceOf(v)?.service || '') ? 'key' : 'storage');
    }
  });

  // Network paths: private endpoints (VPC → service) and transit links (no direction).
  each(/^ibm_is_virtual_endpoint_gateway$/, (r, inst, get) => add(one(ids, get('vpc')), named(arr(get('target'))[0]?.crn), 'network', 'endpoint'));
  each(/^ibm_tg_connection$/, (r, inst, get) => add(one(ids, get('gateway')), named(get('network_id')), 'network', 'transit'));

  // Keys: what is encrypted with a key of this deployment.
  const KEY_FIELDS = [[/^ibm_cos_bucket$/, (get) => get('kms_key_crn') || get('key_protect')], [/^ibm_database$/, (get) => get('key_protect_key')], [/^ibm_container_(vpc_)?cluster$/, (get) => arr(get('kms_config'))[0]?.instance_id]];
  for (const [re, read] of KEY_FIELDS) each(re, (r, inst, get) => add(r.address, named(read(get)) || one(strong, instanceOf(read(get))?.guid), 'allowed', 'key'));

  // Permissions: allowed to call it, whether or not anything does.
  // One side of a policy: { service, instance, account, group, part }, from its fields and its { name, value } attributes.
  const SIDE = { serviceName: 'service', serviceInstance: 'instance', accountId: 'account', resourceGroupId: 'group' };
  const sideOf = (fields, attributes) => {
    const side = { ...fields };
    for (const a of arr(attributes)) {
      const k = SIDE[str(a?.name)];
      if (!k || !/^(stringEquals)?$/.test(str(a.operator)) || (str(side[k]) && str(side[k]) !== str(a.value))) side.part = true;
      else side[k] = a.value;
    }
    return side;
  };
  /** The resources one side covers: none when it's limited to an account or resource group that isn't theirs, or may not be. */
  const party = (side) => (str(side.instance) ? [named(side.instance)].filter(Boolean) : side.part ? [] : [...(services.get(str(side.service)) || [])]).filter((address) => byAddress.get(address).instances.every((i) => {
    const account = /^a\/(.+)$/.exec(str(attr(i, 'crn')).split(':')[6] || '')?.[1];
    const group = str(attr(i, 'resource_group_id')) || str(attr(i, 'resource_group'));
    return (!str(side.account) || str(side.account).replace(/^a\//, '') === account) && (!str(side.group) || str(side.group) === group);
  }));
  each(/^ibm_iam_authorization_policy$/, (r, inst, get) => {
    // A policy for part of a service (a flow log collector, a share) can't be pinned on one resource.
    if (str(get('source_resource_type')) || str(get('target_resource_type'))) return;
    const FIELDS = ['source_service_name', 'source_resource_instance_id', 'source_service_account', 'source_resource_group_id', 'subject_attributes', 'target_service_name', 'target_resource_instance_id', 'target_resource_group_id', 'resource_attributes', 'source_resource_type', 'target_resource_type'];
    if (FIELDS.some((f) => isHidden(inst, f))) return;
    const source = sideOf({ service: get('source_service_name'), instance: get('source_resource_instance_id'), account: get('source_service_account'), group: get('source_resource_group_id') }, get('subject_attributes'));
    const target = sideOf({ service: get('target_service_name'), instance: get('target_resource_instance_id'), group: get('target_resource_group_id') }, get('resource_attributes'));
    if (source.part || target.part) return;
    for (const from of party(source)) for (const to of party(target)) add(from, to, 'allowed', 'permission');
  });
  // Trusted profiles, one by one: a for_each profile's links and policies each name the instance they belong to.
  const profiles = new Map();
  each(/^ibm_iam_trusted_profile$/, (r, inst, get) => ['id', 'profile_id', 'iam_id'].forEach((k) => put(profiles, get(k), `${r.address}#${r.instances.indexOf(inst)}`)));
  const wearers = new Map();
  const wear = (profile, crn) => {
    const p = one(profiles, profile);
    const who = named(crn);
    if (p && who) wearers.set(p, new Set([...(wearers.get(p) || []), who]));
  };
  each(/^ibm_iam_trusted_profile_link$/, (r, inst, get) => wear(get('profile_id'), arr(get('link'))[0]?.crn));
  each(/^ibm_iam_trusted_profile_identity$/, (r, inst, get) => str(get('identity_type')) === 'crn' && wear(get('profile_id'), get('identifier')));
  each(/^ibm_iam_trusted_profile_policy$/, (r, inst, get) => {
    if (['resources', 'resource_attributes'].some((f) => isHidden(inst, f))) return;
    const p = one(profiles, get('profile_id')) || one(profiles, get('iam_id'));
    for (const who of wearers.get(p) || []) {
      for (const res of arr(get('resources'))) {
        const part = ['resource_type', 'resource', 'region'].some((f) => str(res?.[f])) || Object.keys(res?.attributes || {}).length > 0;
        for (const to of party({ service: res?.service, instance: res?.resource_instance_id, group: res?.resource_group_id, part })) add(who, to, 'allowed', 'profile');
      }
    }
  });

  return [...out.values()].sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
}
