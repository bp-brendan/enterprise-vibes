import crypto from 'node:crypto';
import { catalogJsonFromState, consoleJsonFromConfig, configPatchFromConsoleJson, modelFromFiles } from './repo/export.js';
import { reconcileTeamCatalogDAs } from './repo/sync.js';

/**
 * Workplane settings from the deployable architecture's inputs (workplane_config, team_notes, team_catalog,
 * team_skills). Terraform passes them as one base64 JSON value in WORKPLANE_DA_CONFIG.
 *
 * "Apply when changed": Workplane keeps a fingerprint of what it last applied. A deploy whose inputs changed applies
 * them, touching only what they set; a deploy with the same inputs leaves the Admins' Customize edits alone.
 * The inputs use the team repo's file formats (console.json, notes.md, catalog.json, skills/<name>/SKILL.md) and are
 * checked by the same validator. When a team repo is connected, the repo is the source of truth and these are skipped.
 */
export function parseDaConfig(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  let value;
  try {
    value = JSON.parse(Buffer.from(text, 'base64').toString('utf8'));
  } catch {
    throw new Error('WORKPLANE_DA_CONFIG is not base64-encoded JSON');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('WORKPLANE_DA_CONFIG must be a JSON object');
  const out = {
    console: value.console && typeof value.console === 'object' && !Array.isArray(value.console) ? value.console : null,
    notes: typeof value.notes === 'string' && value.notes.trim() ? value.notes : null,
    catalog: value.catalog && typeof value.catalog === 'object' && !Array.isArray(value.catalog) ? value.catalog : null,
    skills: value.skills && typeof value.skills === 'object' && !Array.isArray(value.skills) ? value.skills : {}
  };
  const empty = !out.console && !out.notes && !out.catalog && !Object.keys(out.skills).length;
  if (empty) return null;
  out.hash = crypto.createHash('sha256').update(text).digest('hex');
  return out;
}

/** What the inputs set, in words, for the activity log. */
function describe(da) {
  const parts = [];
  if (da.console) parts.push(`settings (${Object.keys(da.console).join(', ')})`);
  if (da.notes) parts.push('team notes');
  const n = Object.keys(da.skills).length;
  if (n) parts.push(`${n} team skill${n === 1 ? '' : 's'}`);
  if (da.catalog) parts.push('team catalog');
  return parts.join(', ');
}

export async function applyDaConfig({ raw, config, store, catalogService, now = () => new Date() }) {
  const da = parseDaConfig(raw);
  if (!da) return { applied: false, reason: 'none' };
  const state = await store.getDaConfigState();
  if (state.hash === da.hash) return { applied: false, reason: 'unchanged' };

  if (config.teamRepo) {
    await store.saveDaConfigState({ hash: da.hash, at: now().toISOString(), skipped: 'team-repo' });
    await store.appendAudit({
      action: 'deploy-config',
      actor: 'Deployment',
      detail: `Skipped: a team repo is connected, so the repo is the source of truth. Put these settings in ${config.teamRepo} instead.`
    });
    return { applied: false, reason: 'team-repo' };
  }

  const [cfg, notes, skills, spec] = await Promise.all([store.getConfig(), store.getNotes(), store.getAllSkillsForRepo(), store.getCatalogSpec()]);
  const files = new Map();
  files.set('console.json', JSON.stringify({ ...consoleJsonFromConfig(cfg), ...(da.console || {}) }));
  if (da.notes) files.set('notes.md', da.notes);
  if (da.catalog) files.set('catalog.json', JSON.stringify(da.catalog));
  for (const [name, content] of Object.entries(da.skills)) files.set(`skills/${name}/SKILL.md`, String(content));

  const { model, errors } = modelFromFiles(files);
  if (!model) {
    const detail = errors.slice(0, 4).map((e) => `${e.file}${e.path && e.path !== '/' ? ` ${e.path}` : ''} ${e.message}`).join('; ');
    await store.saveDaConfigState({ hash: da.hash, at: now().toISOString(), error: detail });
    await store.appendAudit({ action: 'deploy-config', actor: 'Deployment', detail: `Not applied: ${detail}` });
    return { applied: false, reason: 'invalid', errors };
  }

  const configPatch = configPatchFromConsoleJson(model.console, cfg);
  const catalog = model.catalog || catalogJsonFromState(spec, cfg.teamCatalogDAs);
  if (model.catalog) {
    configPatch.teamCatalogDAs = await reconcileTeamCatalogDAs({
      catalogService,
      current: cfg.teamCatalogDAs,
      wanted: model.catalog.ibmArchitectures || [],
      actor: 'Deployment'
    });
  }
  await store.applyRepoModel({
    configPatch,
    notes: model.notes || { title: notes.title, markdown: notes.markdown },
    skills: { ...skills, ...model.skills },
    catalogSpec: catalog,
    notesAuthor: 'Deployment',
    appliedAt: now().toISOString()
  });
  if (model.catalog) {
    await catalogService.syncRepoOfferings({
      offerings: model.catalog.offerings || [],
      prune: Boolean(model.catalog.prune),
      keepNames: (configPatch.teamCatalogDAs || []).map((d) => d.name)
    });
  }
  const detail = describe(da);
  await store.saveDaConfigState({ hash: da.hash, at: now().toISOString(), applied: detail });
  await store.appendAudit({ action: 'deploy-config', actor: 'Deployment', detail: `Applied ${detail}` });
  return { applied: true, detail };
}
