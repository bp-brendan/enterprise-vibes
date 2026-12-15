// Which project outputs people, Ask and agents may see. IBM Cloud Projects marks an output `sensitive: true` or `false`,
// and its API says a missing flag leaves the sensitivity "indeterminate", so an output is hidden unless something says
// it isn't secret: IBM's flag, or the template's own declaration as Schematics reports it (`declared`). Some names and
// values stay hidden whatever anyone declares. Every list of outputs goes through here once, when projects are read.
export const HIDDEN_VALUE = '••••••••';

/** Names that are never shown: one-time sign-in links, passwords, secrets, tokens, keys and credentials. */
const NEVER_SHOW_NAME = /launch_?url|pass(word|wd|phrase|code)|secret|token|api_?key|access_?key|private_?key|credential|connection_?string/i;
/** Values that carry a secret whatever they're called: a link with a token or key in it, or with user:password@. */
const NEVER_SHOW_VALUE = /[?&#](access_?|id_?|refresh_?)?(token|api_?key|key|secret|password|signature|sig|code)=|:\/\/[^/\s:@]+:[^/\s@]+@|-----BEGIN [A-Z ]*PRIVATE KEY/i;

const textOf = (v) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v ?? ''));

/** True when only the template's declaration could show this output: IBM sent no flag and the name isn't a secret's. */
export function needsDeclaration(output) {
  return Boolean(output?.name) && typeof output.sensitive !== 'boolean' && !NEVER_SHOW_NAME.test(normal(output.name));
}
const normal = (name) => String(name).replace(/[-\s.]+/g, '_');

/** An address as written or URL-encoded (once or twice), in part or in full, in any case. */
function addressPattern(email) {
  const one = (ch) => {
    const encoded = [...Buffer.from(ch)].map((b) => `%(?:25)*${b.toString(16).padStart(2, '0')}`).join('');
    return `(?:${ch.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}|${encoded})`;
  };
  // A letter may be encoded in either case.
  return new RegExp([...email].map((ch) => (/[a-z]/i.test(ch) ? `(?:${one(ch.toLowerCase())}|${one(ch.toUpperCase())})` : one(ch))).join(''), 'gi');
}

/**
 * An output as Workplane shows it: { key, value, sensitive }. `declared` is the template's own flag, when known.
 * `ownerEmail` (the configuration's admin_email) is personal: a template that repeats it has it taken out.
 */
export function shownOutput(output, declared, ownerEmail = '') {
  const email = String(ownerEmail || '').trim();
  const raw = textOf(output.value);
  const value = email ? raw.replace(addressPattern(email), "(the owner's email)") : raw;
  const cleared = output.sensitive === false ? declared !== true : output.sensitive === undefined || output.sensitive === null ? declared === false : false;
  const show = cleared && !NEVER_SHOW_NAME.test(normal(output.name)) && !NEVER_SHOW_VALUE.test(value);
  return { key: String(output.name), value: show ? value : HIDDEN_VALUE, sensitive: !show };
}

/** { name: sensitive } from Schematics' workspace output values; names only, the values are dropped here. */
export function declaredSensitivity(body) {
  const out = {};
  for (const t of Array.isArray(body) ? body : [body]) {
    for (const group of Array.isArray(t?.output_values) ? t.output_values : []) {
      for (const [name, o] of Object.entries(group || {})) if (typeof o?.sensitive === 'boolean') out[name] = out[name] === true || o.sensitive;
    }
  }
  return out;
}
