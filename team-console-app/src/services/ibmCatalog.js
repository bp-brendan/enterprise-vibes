import { httpError, logError } from '../errors.js';

const CURATED_IBM_ARCHITECTURES = [
  {
    id: 'da-enterprise-vibes',
    catalogId: 'ibm-cloud-curated',
    name: 'enterprise-vibes',
    label: 'Enterprise Vibes Clubhouse',
    category: 'AI & Web Apps',
    description: 'AI-ready static website studio and hosted site on free Code Engine, COS Lite, and watsonx.ai Lite.',
    flavor: 'Quickstart ($0)',
    region: 'us-south',
    costTier: '$0 Lite',
    consoleUrl: 'https://cloud.ibm.com/catalog/architecture/deployable-architectures',
    // From this repo's ibm_catalog.json.
    version: 'v2.1.2',
    variations: ['quickstart', 'carbon', 'internal-tools'],
    diagrams: [
      {
        caption: 'Enterprise Vibes Clubhouse Quickstart: what you get',
        url: 'https://raw.githubusercontent.com/bp-brendan/enterprise-vibes/main/reference-architectures/enterprise-vibes-quickstart.svg',
        description: 'A studio to build in, a site people can visit, every version kept, sign-in only you can use and an AI helper. All on free plans.'
      }
    ],
    variables: [
      { key: 'prefix', label: 'Deployment Prefix', default: 'evibes', required: false },
      { key: 'region', label: 'Region', default: 'us-south', required: false }
    ]
  },
  {
    id: 'da-vpc-landing-zone',
    catalogId: 'ibm-cloud-curated',
    name: 'deploy-arch-ibm-slz-vpc',
    label: 'VPC Landing Zone',
    category: 'Infrastructure',
    description: 'Secure multi-zone IBM Cloud VPC with subnets, security groups, and public gateway defaults.',
    flavor: 'Quickstart',
    region: 'us-south',
    costTier: 'Usage-based',
    consoleUrl: 'https://cloud.ibm.com/catalog/architecture/deploy-arch-ibm-slz-vpc',
    variables: [
      { key: 'prefix', label: 'Resource Prefix', default: 'team-vpc', required: true },
      { key: 'region', label: 'Region', default: 'us-south', required: false }
    ]
  },
  {
    id: 'da-roks-quickstart',
    catalogId: 'ibm-cloud-curated',
    name: 'deploy-arch-ibm-slz-ocp',
    label: 'Red Hat OpenShift Landing Zone',
    category: 'Containers',
    description: 'Managed ROKS cluster foundation configured with IAM policies and VPC networking.',
    flavor: 'Quickstart',
    region: 'us-east',
    costTier: 'Paid cluster',
    consoleUrl: 'https://cloud.ibm.com/catalog/architecture/deploy-arch-ibm-slz-ocp',
    variables: [
      { key: 'prefix', label: 'Cluster Prefix', default: 'team-ocp', required: true },
      { key: 'region', label: 'Region', default: 'us-east', required: false }
    ]
  },
  {
    id: 'da-watsonx-starter',
    catalogId: 'ibm-cloud-curated',
    name: 'deploy-arch-ibm-watsonx-ai',
    label: 'watsonx.ai Studio & Runtime',
    category: 'AI & ML',
    description: 'Deploy watsonx.ai Studio, Runtime, and a backed Cloud Object Storage project.',
    flavor: 'Lite / Free',
    region: 'us-south',
    costTier: '$0 Lite',
    consoleUrl: 'https://cloud.ibm.com/catalog/architecture/deploy-arch-ibm-watsonx-ai',
    variables: [
      { key: 'prefix', label: 'Workspace Prefix', default: 'team-wx', required: true },
      { key: 'region', label: 'Region', default: 'us-south', required: false }
    ]
  },
  {
    id: 'da-cloud-logs',
    catalogId: 'ibm-cloud-curated',
    name: 'deploy-arch-ibm-cloud-logs',
    label: 'IBM Cloud Logs & Observability',
    category: 'Observability',
    description: 'Centralized log routing, COS archiving, and Cloud Monitoring agent foundation.',
    flavor: 'Standard',
    region: 'us-south',
    costTier: 'Usage-based',
    consoleUrl: 'https://cloud.ibm.com/catalog/architecture/deploy-arch-ibm-cloud-logs',
    variables: [
      { key: 'prefix', label: 'Observability Prefix', default: 'team-obs', required: true },
      { key: 'region', label: 'Region', default: 'us-south', required: false }
    ]
  },
  {
    id: 'da-secrets-manager',
    catalogId: 'ibm-cloud-curated',
    name: 'deploy-arch-ibm-secrets-manager',
    label: 'Secrets Manager & Key Protect',
    category: 'Security',
    description: 'KMS root key hierarchy paired with Secrets Manager engines and IAM Trusted Profiles.',
    flavor: 'Standard',
    region: 'us-south',
    costTier: 'Usage-based',
    consoleUrl: 'https://cloud.ibm.com/catalog/architecture/deploy-arch-ibm-secrets-manager',
    variables: [
      { key: 'prefix', label: 'Security Prefix', default: 'team-sec', required: true },
      { key: 'region', label: 'Region', default: 'us-south', required: false }
    ]
  },
  {
    id: 'da-powervs-landing-zone',
    catalogId: 'ibm-cloud-curated',
    name: 'deploy-arch-ibm-pvs-inf',
    label: 'PowerVS Infrastructure Landing Zone',
    category: 'Infrastructure',
    description: 'Full-stack IBM Power Virtual Server workspace with Transit Gateway and FalconStor/network automation.',
    flavor: 'Quickstart',
    region: 'us-south',
    costTier: 'Usage-based',
    consoleUrl: 'https://cloud.ibm.com/catalog/architecture/deploy-arch-ibm-pvs-inf',
    variables: [
      { key: 'prefix', label: 'Power Prefix', default: 'team-pvs', required: true },
      { key: 'region', label: 'Region', default: 'us-south', required: false }
    ]
  },
  {
    id: 'da-code-engine-platform',
    catalogId: 'ibm-cloud-curated',
    name: 'deploy-arch-ibm-code-engine',
    label: 'Code Engine Serverless App Platform',
    category: 'Serverless',
    description: 'Serverless Code Engine project wired with private Container Registry and COS state.',
    flavor: 'Quickstart',
    region: 'us-south',
    costTier: 'Free tier available',
    consoleUrl: 'https://cloud.ibm.com/catalog/architecture/deploy-arch-ibm-code-engine',
    variables: [
      { key: 'prefix', label: 'App Prefix', default: 'team-ce', required: true },
      { key: 'region', label: 'Region', default: 'us-south', required: false }
    ]
  }
];

const ARCH_CACHE_MS = 15 * 60 * 1000;

/** Diagrams (URL, caption, description) from a Catalog Management version or an ibm_catalog.json flavor. */
export function diagramsFrom(holder) {
  const list = holder?.solution_info?.architecture?.diagrams || holder?.architecture?.diagrams || [];
  return (Array.isArray(list) ? list : [])
    .map((d) => ({
      url: String(d?.diagram?.url || d?.diagram?.url_proxy?.url || d?.url || '').trim(),
      caption: String(d?.diagram?.caption || d?.caption || '').trim().slice(0, 200),
      description: String(d?.description || '').trim().slice(0, 400)
    }))
    .filter((d) => /^https:\/\//i.test(d.url))
    .slice(0, 3);
}

/** Name, latest version, variations and diagrams of a Catalog Management offering. */
export function architectureFromOffering(o) {
  const versions = (o?.kinds || []).flatMap((k) => k?.versions || []);
  const latest = versions[versions.length - 1] || null;
  const variations = [...new Set(versions.map((v) => v?.flavor?.label || v?.flavor?.name).filter(Boolean))];
  const diagrams = latest ? diagramsFrom(latest) : [];
  return {
    name: o?.label || o?.name || '',
    version: latest?.version || '',
    variations,
    diagrams
  };
}

/** Diagrams for each product and flavor in an ibm_catalog.json (repo-sourced offerings). */
export function architectureFromIbmCatalogJson(json, productName = '') {
  const products = Array.isArray(json?.products) ? json.products : [];
  const product = products.find((p) => p?.name === productName) || products[0];
  if (!product) return null;
  const flavors = Array.isArray(product.flavors) ? product.flavors : [];
  return {
    name: product.label || product.name,
    variations: flavors.map((f) => f.label || f.name).filter(Boolean),
    diagrams: flavors.flatMap((f) => diagramsFrom(f)).slice(0, 3)
  };
}

export function createCatalogService(config, { iamClient, fetchImpl = globalThis.fetch } = {}) {
  function getTeamCatalogUrl() {
    return config.teamCatalogId
      ? `https://cloud.ibm.com/catalog#private_catalog?catalogId=${encodeURIComponent(config.teamCatalogId)}`
      : 'https://cloud.ibm.com/admin/catalogs/private';
  }

  const archCache = new Map();

  function curatedFor(key) {
    const k = String(key || '').toLowerCase();
    return CURATED_IBM_ARCHITECTURES.find((c) => c.id.toLowerCase() === k || c.name.toLowerCase() === k) || null;
  }

  function curatedArchitecture(c) {
    return c ? { name: c.label, version: c.version || '', variations: c.variations || [], diagrams: c.diagrams || [], catalogUrl: c.consoleUrl } : null;
  }

  /**
   * The deployable architecture behind a project configuration's `locator_id` (`<catalog>.<version>`)
   * or an offering ID: name, version, variations and diagrams. Cached 15 minutes; null when unknown.
   */
  async function getArchitecture(locatorId) {
    const key = String(locatorId || '').trim();
    if (!key) return null;
    const hit = archCache.get(key);
    if (hit && Date.now() - hit.at < ARCH_CACHE_MS) return hit.value;
    let value = null;
    const [catalogPart, ...rest] = key.split('.');
    const curated = curatedFor(rest.join('.')) || curatedFor(key);
    if (curated) {
      value = curatedArchitecture(curated);
    } else if (!config.demoMode && iamClient?.isConfigured?.()) {
      try {
        const token = await iamClient.getAccessToken();
        const res = await fetchImpl(`${config.catalogApiUrl}/api/v1-beta/versions/${encodeURIComponent(key)}`, {
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
        });
        if (res.ok) {
          const offering = await res.json();
          value = {
            ...architectureFromOffering(offering),
            catalogUrl: `https://cloud.ibm.com/catalog/${encodeURIComponent(catalogPart)}/architecture/${encodeURIComponent(offering?.name || '')}`
          };
        }
      } catch (err) {
        logError('Architecture lookup failed', err);
      }
    }
    archCache.set(key, { at: Date.now(), value });
    return value;
  }

  /** Projects with each configuration's deployable architecture (name, version, diagrams) resolved. */
  async function resolveProjectArchitectures(projects = []) {
    const out = [];
    for (const p of projects) {
      const archs = Array.isArray(p.architectures) ? p.architectures : [];
      if (!archs.length) {
        out.push(p);
        continue;
      }
      const resolved = [];
      for (const a of archs.slice(0, 10)) {
        const da = await getArchitecture(a.locatorId).catch(() => null);
        resolved.push(da ? { ...a, da } : a);
      }
      out.push({ ...p, architectures: resolved });
    }
    return out;
  }

  const PRIVATE_CATALOG_UNAVAILABLE = "Can't reach your Team Catalog in IBM Cloud right now.";
  let lastPrivateError = null;

  async function listLivePrivateOfferings() {
    lastPrivateError = null;
    if (config.demoMode || !config.teamCatalogId) return [];
    if (!iamClient?.isConfigured()) {
      lastPrivateError = PRIVATE_CATALOG_UNAVAILABLE;
      return [];
    }
    const teamCatalogUrl = getTeamCatalogUrl();
    try {
      const token = await iamClient.getAccessToken();
      const res = await fetchImpl(
        `${config.catalogApiUrl}/api/v1-beta/catalogs/${encodeURIComponent(config.teamCatalogId)}/offerings`,
        { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } }
      );
      if (!res.ok) {
        lastPrivateError = PRIVATE_CATALOG_UNAVAILABLE;
        return [];
      }
      const data = await res.json();
      const list = Array.isArray(data?.resources) ? data.resources : [];
      return list.map((o) => ({
        id: o.id,
        privateOfferingId: o.id,
        catalogId: config.teamCatalogId,
        name: o.name,
        label: o.label || o.name,
        category: 'Team Private Catalog',
        description: o.short_description || 'Private team catalog offering',
        flavor: o.kinds?.[0]?.flavors?.[0]?.label || 'Default',
        region: config.region,
        consoleUrl: teamCatalogUrl,
        ...(() => {
          const arch = architectureFromOffering(o);
          return { version: arch.version, variations: arch.variations, diagrams: arch.diagrams };
        })(),
        variables: [{ key: 'prefix', label: 'Prefix', default: 'team', required: false }]
      }));
    } catch (err) {
      logError('Private catalog lookup failed', err);
      lastPrivateError = PRIVATE_CATALOG_UNAVAILABLE;
      return [];
    }
  }

  async function listPublicCatalogDAs(consoleConfig = null) {
    const savedList = Array.isArray(consoleConfig?.teamCatalogDAs) ? consoleConfig.teamCatalogDAs : [];
    const savedIds = new Set(savedList.map((d) => String(d.id || d.name || '').toLowerCase()));
    const savedNames = new Set(savedList.map((d) => String(d.name || '').toLowerCase()));

    const byKey = new Map();
    for (const item of CURATED_IBM_ARCHITECTURES) {
      byKey.set(item.name.toLowerCase(), { ...item });
    }

    if (!config.demoMode) {
      try {
        const res = await fetchImpl(
          'https://globalcatalog.cloud.ibm.com/api/v1?q=kind:solution%20active:true&languages=en&limit=24',
          { headers: { Accept: 'application/json' } }
        );
        if (res.ok) {
          const data = await res.json();
          const resources = Array.isArray(data?.resources) ? data.resources : [];
          for (const entry of resources) {
            const name = String(entry?.name || '').trim();
            if (!name || byKey.has(name.toLowerCase())) continue;
            byKey.set(name.toLowerCase(), {
              id: `gc-${String(entry.id || name).replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 60)}`,
              catalogId: 'ibm-cloud-public',
              name,
              label: entry?.overview_ui?.en?.display_name || name,
              category: Array.isArray(entry?.tags) && entry.tags.length ? String(entry.tags[0]) : 'Architecture',
              description: entry?.overview_ui?.en?.description || 'IBM Cloud public Deployable Architecture.',
              flavor: 'Deployable Architecture',
              region: config.region || 'us-south',
              costTier: 'Usage-based',
              consoleUrl: `https://cloud.ibm.com/catalog/architecture/${encodeURIComponent(name)}`,
              variables: [
                { key: 'prefix', label: 'Prefix', default: 'team', required: false },
                { key: 'region', label: 'Region', default: config.region || 'us-south', required: false }
              ]
            });
          }
        }
      } catch (err) {
        logError('Public catalog DA lookup failed', err);
      }
    }

    return Array.from(byKey.values()).map((item) => ({
      ...item,
      inTeamCatalog:
        savedIds.has(String(item.id || '').toLowerCase()) ||
        savedNames.has(String(item.name || '').toLowerCase())
    }));
  }

  async function getTeamCatalog(consoleConfig = null) {
    const teamCatalogUrl = getTeamCatalogUrl();
    const livePrivate = await listLivePrivateOfferings();
    const privateOfferingsError = lastPrivateError;
    const savedTeamDAs = Array.isArray(consoleConfig?.teamCatalogDAs) ? consoleConfig.teamCatalogDAs : [];

    const mergedPrivate = [];
    const seen = new Set();
    for (const item of [...savedTeamDAs, ...livePrivate]) {
      const key = String(item.name || item.id || '').toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const curated = curatedFor(item.id) || curatedFor(item.name);
      mergedPrivate.push({
        ...(curated ? { version: curated.version, variations: curated.variations, diagrams: curated.diagrams } : {}),
        ...item,
        inTeamCatalog: true
      });
    }

    const publicDAs = await listPublicCatalogDAs(consoleConfig);

    return {
      teamCatalogId: config.teamCatalogId || null,
      teamCatalogUrl,
      privateOfferings: mergedPrivate,
      privateOfferingsError,
      curatedOfferings: publicDAs
    };
  }

  async function addDaToTeamCatalog({ da, consoleConfig, actorEmail }) {
    if (!da || (!da.id && !da.name)) {
      throw httpError(400, 'Architecture id or name is required.');
    }
    const existing = Array.isArray(consoleConfig?.teamCatalogDAs) ? consoleConfig.teamCatalogDAs : [];
    const targetId = String(da.id || da.name).trim();
    const match = existing.find(
      (item) =>
        String(item.id || '').toLowerCase() === targetId.toLowerCase() ||
        String(item.name || '').toLowerCase() === String(da.name || '').toLowerCase()
    );
    if (match) {
      return { item: match, alreadyPresent: true, synced: false };
    }

    const curated = CURATED_IBM_ARCHITECTURES.find(
      (c) =>
        c.id.toLowerCase() === targetId.toLowerCase() ||
        c.name.toLowerCase() === String(da.name || '').toLowerCase()
    );
    const source = curated ? { ...curated, ...da } : da;

    let privateOfferingId = '';
    let synced = false;
    if (!config.demoMode && iamClient?.isConfigured() && config.teamCatalogId) {
      try {
        const token = await iamClient.getAccessToken();
        const resp = await fetchImpl(
          `${config.catalogApiUrl}/api/v1-beta/catalogs/${encodeURIComponent(config.teamCatalogId)}/offerings`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
              Accept: 'application/json'
            },
            body: JSON.stringify({
              name: String(source.name || targetId).slice(0, 80),
              label: String(source.label || source.name || targetId).slice(0, 90),
              short_description: String(source.description || '').slice(0, 220),
              catalog_id: config.teamCatalogId,
              metadata: {
                source_url: source.consoleUrl || '',
                source_catalog_id: source.catalogId || 'ibm-cloud-public'
              }
            })
          }
        );
        if (resp.ok) {
          const created = await resp.json();
          privateOfferingId = String(created?.id || '');
          synced = true;
        }
      } catch (err) {
        logError('Team catalog offering creation failed (keeping workspace entry)', err);
      }
    }

    const entry = {
      id: String(source.id || targetId).replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 80),
      catalogId: config.teamCatalogId || source.catalogId || 'ibm-cloud-curated',
      name: String(source.name || targetId).trim().slice(0, 80),
      label: String(source.label || source.name || targetId).trim().slice(0, 90),
      description: String(source.description || '').trim().slice(0, 220),
      category: String(source.category || 'Architecture').trim().slice(0, 48),
      flavor: String(source.flavor || 'Standard').trim().slice(0, 48),
      region: String(source.region || config.region || 'us-south').trim().slice(0, 32),
      costTier: String(source.costTier || 'Usage-based').trim().slice(0, 40),
      consoleUrl: source.consoleUrl || 'https://cloud.ibm.com/catalog/architecture/deployable-architectures',
      addedBy: String(actorEmail || 'Admin').slice(0, 120),
      addedAt: new Date().toISOString(),
      privateOfferingId,
      variables: Array.isArray(source.variables) && source.variables.length
        ? source.variables
        : [{ key: 'prefix', label: 'Prefix', default: 'team', required: false }]
    };

    return { item: entry, alreadyPresent: false, synced };
  }

  async function removeDaFromTeamCatalog({ id, consoleConfig }) {
    const cleanId = String(id || '').trim();
    if (!cleanId) throw httpError(400, 'Architecture ID is required.');
    const existing = Array.isArray(consoleConfig?.teamCatalogDAs) ? consoleConfig.teamCatalogDAs : [];
    const target = existing.find(
      (item) =>
        String(item.id || '').toLowerCase() === cleanId.toLowerCase() ||
        String(item.name || '').toLowerCase() === cleanId.toLowerCase()
    );
    if (!target) {
      throw httpError(404, `Deployable Architecture "${cleanId}" is not in Team Catalog.`);
    }

    let synced = false;
    if (!config.demoMode && iamClient?.isConfigured() && config.teamCatalogId && target.privateOfferingId) {
      try {
        const token = await iamClient.getAccessToken();
        const resp = await fetchImpl(
          `${config.catalogApiUrl}/api/v1-beta/catalogs/${encodeURIComponent(config.teamCatalogId)}/offerings/${encodeURIComponent(target.privateOfferingId)}`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` }
          }
        );
        if (resp.ok || resp.status === 404) synced = true;
      } catch (err) {
        logError('Team catalog offering deletion failed', err);
      }
    }

    const remaining = existing.filter((item) => item.id !== target.id);
    return { removed: target, remaining, synced };
  }

  /**
   * Make the private Team Catalog match the repo's catalog.json offerings, using the trusted profile.
   * Additive by default: an offering missing from the file is only removed when `prune` is true
   * (offerings named in `keepNames`, such as IBM Cloud architectures added in the console, are always kept).
   * Returns { synced, skipped?, results: [{ name, action, error? }] }.
   */
  async function syncRepoOfferings({ offerings = [], prune = false, keepNames = [] } = {}) {
    if (config.demoMode || !config.teamCatalogId || !iamClient?.isConfigured()) {
      return {
        synced: false,
        skipped: config.demoMode ? 'demo' : 'not-configured',
        results: offerings.map((o) => ({ name: o.name, action: 'skipped' }))
      };
    }
    const cid = encodeURIComponent(config.teamCatalogId);
    const root = `${config.catalogApiUrl}/api/v1-beta/catalogs/${cid}`;
    const token = await iamClient.getAccessToken();
    const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
    const listRes = await fetchImpl(`${root}/offerings?limit=200`, { headers });
    if (!listRes.ok) {
      return { synced: false, error: "Can't read the Team Catalog right now.", results: offerings.map((o) => ({ name: o.name, action: 'failed' })) };
    }
    const listData = await listRes.json().catch(() => ({}));
    const existing = Array.isArray(listData?.resources) ? listData.resources : [];
    const byName = new Map(existing.map((o) => [String(o.name || '').toLowerCase(), o]));
    const results = [];

    async function importVersion(offeringId, o, flavor) {
      const qs = new URLSearchParams({ zipurl: o.source, targetVersion: String(o.version).replace(/^v/, '') });
      const body = {
        name: o.name,
        label: o.label,
        product_kind: 'solution',
        format_kind: 'terraform',
        install_type: 'fullstack',
        ...(flavor ? { flavor: { name: flavor, label: flavor } } : {})
      };
      const url = offeringId ? `${root}/offerings/${encodeURIComponent(offeringId)}/version?${qs}` : `${root}/import/offerings?${qs}`;
      const res = await fetchImpl(url, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(`Catalog import returned ${res.status}`);
      return res.json().catch(() => ({}));
    }

    for (const o of offerings) {
      const version = String(o.version).replace(/^v/, '');
      const flavors = Array.isArray(o.flavors) && o.flavors.length ? o.flavors : [null];
      const found = byName.get(o.name.toLowerCase());
      try {
        if (!found) {
          const created = await importVersion(null, o, flavors[0]);
          for (const f of flavors.slice(1)) await importVersion(created?.id, o, f);
          results.push({ name: o.name, action: 'created', version });
          continue;
        }
        const versions = (found.kinds || []).flatMap((k) => (k.versions || []).map((v) => `${v.version}|${v.flavor?.name || ''}`));
        let added = 0;
        for (const f of flavors) {
          const key = `${version}|${f || ''}`;
          const hasIt = versions.includes(key) || (!f && versions.some((v) => v.startsWith(`${version}|`)));
          if (!hasIt) {
            await importVersion(found.id, o, f);
            added += 1;
          }
        }
        results.push({ name: o.name, action: added ? 'version-added' : 'unchanged', version });
      } catch (err) {
        logError(`Team Catalog sync failed for ${o.name}`, err);
        results.push({ name: o.name, action: 'failed', error: "IBM Cloud didn't accept this offering; check its source URL and version." });
      }
    }

    if (prune) {
      const wanted = new Set([...offerings.map((o) => o.name.toLowerCase()), ...keepNames.map((n) => String(n).toLowerCase())]);
      for (const o of existing) {
        if (wanted.has(String(o.name || '').toLowerCase())) continue;
        try {
          const res = await fetchImpl(`${root}/offerings/${encodeURIComponent(o.id)}`, { method: 'DELETE', headers });
          results.push({ name: o.name, action: res.ok || res.status === 404 ? 'removed' : 'failed' });
        } catch (err) {
          logError(`Team Catalog prune failed for ${o.name}`, err);
          results.push({ name: o.name, action: 'failed' });
        }
      }
    }
    return { synced: true, results };
  }

  return {
    getArchitecture,
    resolveProjectArchitectures,
    syncRepoOfferings,
    getTeamCatalog,
    listPublicCatalogDAs,
    addDaToTeamCatalog,
    removeDaFromTeamCatalog
  };
}
