// What IBM Cloud Projects reports about a configuration, in plain words. Its needs-attention items carry an event type
// (`event`, e.g. "check.pipeline.failed") and an ID, not a sentence; the reason a run failed is in `config_error` and in
// the Schematics job summary of the last validate, deploy or undeploy.
import { plainText } from '../upstream.js';

/** The documented event types (docs: secure-enterprise "Events for projects"); null = nothing needs attention. */
const EVENTS = {
  'check.pipeline.failed': 'Validation failed',
  'config.install-job.failed': 'Deploy failed',
  'config.uninstall-job.failed': 'Undeploy failed',
  'check.pipeline.ready': null,
  'check.pipeline.succeeded': null,
  'config.version.available': null,
  'config.defn.updated': null,
  'config.install-job.succeeded': null,
  'config.uninstall-job.succeeded': null,
  'project.instance.update': null
};

/** A needs-attention item in words, or '' when it isn't something to act on (a success, an update, an approval). */
export function attentionText(item) {
  const said = plainText(item?.message, 300);
  if (said) return said;
  const event = String(item?.event || item?.event_id || '').trim();
  if (event in EVENTS) return EVENTS[event] || '';
  if (/drift/i.test(event)) return 'Drift detected: something was changed outside IBM Cloud Projects';
  if (String(item?.severity || '').toUpperCase() === 'INFO') return '';
  if (/fail|error/i.test(event)) return /\s/.test(event) ? plainText(event, 300) : 'The last run failed';
  // An event ID alone (a UUID) or an event type added later says nothing a person can use.
  return /\s/.test(event) ? plainText(event, 300) : event && item?.event ? 'Needs attention' : '';
}

/** The words in a Schematics error entry (the API documents no fields for it): its message, else its first text. */
function entryText(entry) {
  if (typeof entry === 'string') return plainText(entry, 300);
  if (!entry || typeof entry !== 'object') return '';
  for (const k of ['message', 'summary', 'detail', 'error', 'error_message', 'description']) {
    const t = typeof entry[k] === 'string' ? plainText(entry[k], 300) : '';
    if (t) return t;
  }
  return plainText(Object.values(entry).find((v) => typeof v === 'string' && /\s/.test(v)) || '', 300);
}

/** Why a configuration's last run failed, in IBM Cloud's words; '' when it doesn't say. */
export function runError(detail) {
  const configError = entryText(detail?.config_error);
  if (configError) return configError;
  const state = String(detail?.state || '').toLowerCase();
  const order = state.startsWith('undeploy')
    ? [['last_undeployed', 'destroy_messages']]
    : state.startsWith('deploy') || state === 'apply_failed'
      ? [['last_deployed', 'apply_messages'], ['last_deployed', 'plan_messages']]
      : [['last_validated', 'plan_messages']];
  for (const [run, messages] of order) {
    const list = detail?.[run]?.job?.summary?.[messages]?.error_messages;
    const text = (Array.isArray(list) ? list : []).map(entryText).find(Boolean);
    if (text) return text;
  }
  return (Array.isArray(detail?.needs_attention_state) ? detail.needs_attention_state : []).map((i) => plainText(i?.message, 300)).find(Boolean) || '';
}
