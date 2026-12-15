// What a private catalog offering is, and which of its versions Workplane may deploy.
//
// Workplane deploys through IBM Cloud Projects, so only Terraform deployable architectures can be started from it.
// Everything here reads fields the Catalog Management API documents: the offering's `product_kind` (module, solution,
// or empty: software, the default on import), each kind's `format_kind`, `install_kind` and `target_kind`, and each
// version's `state.current`, `deprecated` and `version_locator`. A type the fields don't settle is "unknown" and
// never deployable: better a link to the IBM Cloud catalog than a Deploy that can't work.
import { compareVersions, flavorMatches, isReadyVersion } from './services/ibmCatalog.js';

export const DEPLOYABLE_TYPE = 'deployable-architecture';

const TYPE_LABELS = {
  [DEPLOYABLE_TYPE]: 'Deployable architecture',
  stack: 'Deployable architecture stack',
  module: 'Terraform module',
  'terraform-software': 'Terraform software',
  helm: 'Helm chart',
  operator: 'Operator',
  'vsi-image': 'Virtual server image',
  ova: 'VMware image (OVA)',
  'professional-service': 'Professional service',
  other: 'Other software',
  unknown: 'Type not known'
};
const FORMAT_TYPES = { helm: 'helm', operator: 'operator', 'operator-bundle': 'operator', 'vsi-image': 'vsi-image', ova: 'ova', stack: 'stack', 'professional-service': 'professional-service' };

const lower = (v) => String(v || '').trim().toLowerCase();
const listOf = (v) => (Array.isArray(v) ? v : []);

/** The type of one of an offering's kinds (a kind is one delivery format, with its own versions). */
function kindType(offering, kind) {
  const product = lower(offering?.product_kind);
  const productLabel = lower(offering?.product_kind_label);
  const format = lower(kind?.format_kind);
  const install = lower(kind?.install_kind);
  if (FORMAT_TYPES[format]) return FORMAT_TYPES[format];
  if (product === 'module') return 'module';
  if (format && format !== 'terraform') return 'other';
  if (!format && FORMAT_TYPES[install]) return FORMAT_TYPES[install];
  // Flavors and solution_info exist only on versions of product kind "solution", so they stand in for a missing one.
  const solution = product
    ? product === 'solution'
    : productLabel
      ? productLabel === 'deployable architecture'
      : listOf(kind?.versions).some((v) => v?.solution_info || v?.flavor?.name);
  // Without a format, a solution that installs with Terraform counts unless it's a stack (those install with it too).
  const terraform = format === 'terraform' || ((install === 'terraform' || lower(kind?.target_kind) === 'terraform') && !listOf(kind?.versions).some((v) => v?.stack_definition));
  if (terraform && solution) return DEPLOYABLE_TYPE;
  return format === 'terraform' ? 'terraform-software' : 'unknown';
}

/**
 * An offering's type: a stack when any of its kinds is one (IBM's that have both moved from plain Terraform to a
 * stack), a deployable architecture when any kind is one, else its first known type.
 */
export function offeringType(offering) {
  const kinds = listOf(offering?.kinds);
  const types = kinds.map((k) => kindType(offering, k));
  const type = types.includes('stack') ? 'stack' : types.includes(DEPLOYABLE_TYPE) ? DEPLOYABLE_TYPE : types.find((t) => t !== 'unknown') || (lower(offering?.product_kind) === 'module' ? 'module' : 'unknown');
  const given = type === 'other' ? String(kinds[types.indexOf('other')]?.format_kind_label || '').trim().slice(0, 40) : '';
  return { type, label: given || TYPE_LABELS[type] };
}

/** A version's locator: the API's `version_locator`, documented as `<catalog ID>.<version ID>`. */
const locatorOf = (v) => (/^[\w-]+\.[\w.-]+$/.test(String(v?.version_locator || '')) ? String(v.version_locator) : '');
const flavorKey = (v) => lower(v?.flavor?.name || v?.flavor?.label);
export const versionFlavorLabel = (v) => String(v?.flavor?.label || v?.flavor?.name || 'Default').trim();

/**
 * True for a version Workplane itself imported from the team's catalog.json: Workplane makes it a
 * pre-release there (never validated), and it was approved when the file was. Only the exact version and flavors the file
 * declares count. With no flavors declared, that's the version without one, or the only flavor there is at that version.
 */
function importedByWorkplane(offering, v, imported) {
  const spec = listOf(imported).find((o) => o?.name && lower(o.name) === lower(offering?.name));
  if (!spec?.version || !v.version || compareVersions(v.version, spec.version) !== 0) return false;
  if (listOf(spec.flavors).length) return spec.flavors.some((f) => flavorMatches(v, f));
  const atVersion = listOf(offering.kinds).flatMap((k) => listOf(k?.versions)).filter((x) => x?.version && compareVersions(x.version, spec.version) === 0);
  return !flavorKey(v) || new Set(atVersion.map(flavorKey)).size === 1;
}

/** `ready` (validated or consumable), `deprecated` or `draft` (new or prerelease). */
function versionStatus(offering, v, imported) {
  if (v.deprecated === true) return 'deprecated';
  return isReadyVersion(v) || importedByWorkplane(offering, v, imported) ? 'ready' : 'draft';
}

/**
 * What Workplane may do with a private offering: its type, the newest ready version of each flavor (`versions`, in
 * catalog order), flavors with none (`notReady`), and why it can't be deployed, in plain words (`reason`).
 * `imported` is the team's catalog.json offerings.
 */
export function classifyOffering(offering, { imported = [] } = {}) {
  const { type, label } = offeringType(offering);
  const out = { type, label, deployable: false, reason: '', versions: [], notReady: [], statuses: new Map() };
  const flavors = new Map();
  for (const kind of listOf(offering?.kinds)) {
    const deployableKind = kindType(offering, kind) === DEPLOYABLE_TYPE;
    for (const v of listOf(kind?.versions)) {
      if (!v) continue;
      const status = versionStatus(offering, v, imported);
      const locator = locatorOf(v);
      if (locator) out.statuses.set(locator, { deployableType: deployableKind, label: deployableKind ? label : TYPE_LABELS[kindType(offering, kind)], known: kindType(offering, kind) !== 'unknown' });
      if (!deployableKind || !v.version) continue;
      const seen = flavors.get(flavorKey(v)) || { label: versionFlavorLabel(v), best: null, statuses: [] };
      seen.statuses.push(status);
      if (status === 'ready' && locator && (!seen.best || compareVersions(v.version, seen.best.version) > 0)) seen.best = v;
      flavors.set(flavorKey(v), seen);
    }
  }
  if (type !== DEPLOYABLE_TYPE) {
    out.reason = type === 'unknown'
      ? "Workplane can't tell what this is, so it can't deploy it."
      : 'Workplane deploys Terraform deployable architectures only.';
    return out;
  }
  for (const f of flavors.values()) {
    if (f.best) out.versions.push(f.best);
    else out.notReady.push(f.label);
  }
  out.deployable = out.versions.length > 0;
  if (!out.deployable) {
    const all = [...flavors.values()].flatMap((f) => f.statuses);
    out.reason = !all.length
      ? 'No versions yet. An Admin adds one in Catalog Management.'
      : all.every((s) => s === 'deprecated')
        ? 'Every version is deprecated. An Admin adds a newer version in Catalog Management.'
        : 'No version is ready yet. An Admin validates one in Catalog Management and chooses Ready to share (it stays inside the account).';
  }
  return out;
}
