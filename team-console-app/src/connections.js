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
const step = (s) => (s && typeof s === 'object' ? s.value : s);
const pathsOf = (inst) => (Array.isArray(inst?.sensitive_attributes) ? inst.sensitive_attributes : []).map((p) => (Array.isArray(p) ? p : p?.path || [p])).map((p) => p.map(step));

/** An attribute, or undefined when any part of it is marked sensitive. */
function attr(inst, name) {
  return pathsOf(inst).some((p) => p[0] === name) ? undefined : inst?.attributes?.[name];
}

/** Environment variables with what may be read of each: a value is dropped when Terraform marks it sensitive. */
function envOf(inst) {
  const marks = pathsOf(inst).filter((p) => p[0] === 'run_env_variables');
  if (marks.some((p) => p.length === 1)) return [];
  return arr(inst?.attributes?.run_env_variables).map((e, i) => ({
    type: str(e?.type),
    reference: str(e?.reference),
    value: marks.some((p) => typeof p[1] !== 'number' || p[1] === i) ? '' : str(e?.value)
  }));
}

/** host from "https://host:443/path" or "host". */
function hostOf(v) {
  const m = /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^/@\s]*@)?([a-z0-9.-]+\.[a-z0-9-]+)\.?(?::\d+)?(?:[/?#]|$)/i.exec(str(v));
  return m ? m[1].toLowerCase() : '';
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
  const list = (resources || []).filter((r) => r?.address);
  const byAddress = new Map(list.map((r) => [r.address, r]));
  // Identifiers → the one resource they name. `strong` ones are unique anywhere; `ids` only answer a field that asks for an ID.
  const strong = new Map();
  const ids = new Map();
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
  const secrets = new Map();
  const of = (re) => list.filter((r) => re.test(r.type));
  const each = (re, fn) => of(re).forEach((r) => (r.instances || []).forEach((i) => fn(r, i, (name) => attr(i, name))));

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
    if (r.type === 'ibm_cos_bucket' && str(get('bucket_name')).length >= 6) put(strong, get('bucket_name'), r.address);
    for (const h of HOSTS) if (hostOf(get(h))) put(strong, hostOf(get(h)), r.address);
    if (r.type === 'ibm_code_engine_domain_mapping' && hostOf(get('name'))) put(strong, hostOf(get('name')), r.address);
    if (r.type === 'ibm_code_engine_secret') put(secrets, `${str(get('project_id'))}/${str(get('name'))}`, r.address);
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

  /** Everything a setting's text names: whole value, hosts, CRNs, GUIDs and bucket names inside it. */
  const namesIn = (value) => {
    const found = new Set();
    for (const t of [value, ...str(value).slice(0, 4000).split(/[\s"',;|<>{}[\]()]+/)]) {
      const bare = t.replace(/^[A-Za-z_][\w.-]*=/, '');
      for (const k of [bare, hostOf(bare), ...(/:\/\//.test(bare) ? bare.split(/[/?#&=@]+/) : [])]) {
        const hit = k && one(strong, k);
        if (hit) found.add(hit);
      }
      // A service host can start with its instance's GUID (Cloudant).
      for (const guid of bare.match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi) || []) if (one(strong, guid)) found.add(one(strong, guid));
    }
    return [...found];
  };

  /**
   * Services whose credentials went into a secret. State dependencies include indirect ones, so one that another
   * dependency already explains is left out: rather a missing line than a wrong one.
   */
  const instanceOfKey = (r) => {
    const hits = new Set((r?.instances || []).map((i) => named(attr(i, 'source_crn')) || named(attr(i, 'resource_instance_id'))).filter(Boolean));
    return hits.size === 1 ? [...hits][0] : '';
  };
  const credentialsIn = (secret) => {
    const deps = (secret?.deps || []).filter((d) => byAddress.has(d));
    const indirect = new Set(deps.flatMap((d) => byAddress.get(d).deps || []));
    return deps.filter((d) => byAddress.get(d).type === 'ibm_resource_key' && !indirect.has(d)).map((d) => instanceOfKey(byAddress.get(d))).filter(Boolean);
  };

  // Code Engine: settings, secrets (as settings or files) and service bindings.
  each(/^ibm_code_engine_(app|job|function)$/, (r, inst, get) => {
    const refs = [];
    for (const e of envOf(inst)) {
      if (/secret/.test(e.type) && e.reference) refs.push(e.reference);
      // A setting that names the app's own project or VPC says where it runs, not what it calls.
      if (e.value) for (const to of namesIn(e.value)) if (!/^ibm_(code_engine_project|is_vpc)$/.test(byAddress.get(to).type)) add(r.address, to, 'uses', 'setting');
    }
    for (const m of arr(get('run_volume_mounts'))) if (str(m?.type) === 'secret') refs.push(str(m?.reference));
    for (const ref of refs) for (const to of credentialsIn(byAddress.get(one(secrets, `${str(get('project_id'))}/${ref}`)))) add(r.address, to, 'uses', 'credentials');
  });
  const components = new Map();
  each(/^ibm_code_engine_(app|job|function)$/, (r, inst, get) => put(components, `${str(get('project_id'))}/${str(get('name'))}`, r.address));
  const componentOf = (get) => one(components, `${str(get('project_id'))}/${str(arr(get('component'))[0]?.name)}`);
  each(/^ibm_code_engine_binding$/, (r, inst, get) => {
    const keys = of(/^ibm_resource_key$/).filter((k) => r.deps.includes(k.address));
    for (const k of keys) add(componentOf(get), instanceOfKey(k), 'uses', 'credentials');
  });
  each(/^ibm_code_engine_domain_mapping$/, (r, inst, get) => add(r.address, componentOf(get), 'uses', 'address'));
  // A secret in a cluster made from a service's credentials: something in that cluster can use it.
  for (const r of of(/^kubernetes_secret/)) for (const to of credentialsIn(r)) add(r.address, to, 'uses', 'cluster-secret');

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
  each(/^ibm_is_flow_log$/, (r, inst, get) => add(r.address, one(strong, get('storage_bucket')), 'uses', 'logs'));
  each(/^ibm_atracker_target$/, (r, inst, get) => {
    const cos = arr(get('cos_endpoint'))[0];
    if (cos) add(r.address, one(strong, cos.bucket) || named(cos.target_crn), 'uses', 'logs');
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
  const party = (instance, service) => (str(instance) ? [named(instance)].filter(Boolean) : [...(services.get(str(service)) || [])]);
  each(/^ibm_iam_authorization_policy$/, (r, inst, get) => {
    // A policy for part of a service (a flow log collector, a share) can't be pinned on one resource.
    if (str(get('source_resource_type')) || str(get('target_resource_type'))) return;
    for (const from of party(get('source_resource_instance_id'), get('source_service_name'))) {
      for (const to of party(get('target_resource_instance_id'), get('target_service_name'))) add(from, to, 'allowed', 'permission');
    }
  });
  const profiles = new Map();
  each(/^ibm_iam_trusted_profile$/, (r, inst, get) => ['id', 'profile_id', 'iam_id'].forEach((k) => put(profiles, get(k), r.address)));
  const wearers = new Map();
  const wear = (profile, crn) => {
    const p = one(profiles, profile);
    const who = named(crn);
    if (p && who) wearers.set(p, new Set([...(wearers.get(p) || []), who]));
  };
  each(/^ibm_iam_trusted_profile_link$/, (r, inst, get) => wear(get('profile_id'), arr(get('link'))[0]?.crn));
  each(/^ibm_iam_trusted_profile_identity$/, (r, inst, get) => str(get('identity_type')) === 'crn' && wear(get('profile_id'), get('identifier')));
  each(/^ibm_iam_trusted_profile_policy$/, (r, inst, get) => {
    const p = one(profiles, get('profile_id')) || one(profiles, get('iam_id'));
    for (const who of wearers.get(p) || []) {
      for (const res of arr(get('resources'))) for (const to of party(res?.resource_instance_id, res?.service)) add(who, to, 'allowed', 'profile');
    }
  });

  return [...out.values()].sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
}
