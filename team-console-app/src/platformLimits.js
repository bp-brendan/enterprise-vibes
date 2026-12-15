// IBM Cloud platform limits Workplane relies on, and the one place IBM Cloud's limit errors become plain words.
//
// Workplane checks a limit first wherever a cheap public-API check exists (per-person sandboxes, key caps, the Ask
// allowance, allowed resource groups, one click deploy eligibility). Where it can't (a Lite plan already used in the
// account, account quotas, Event Notifications plan caps), `friendlyIbmError` turns IBM Cloud's answer into what
// happened, why, and what to do, so nobody sees a raw error mid-flow. Messages never include IBM's raw text, IDs or
// tokens; Admins still get the upstream status and IDs next to them (see upstream.js errorPayload).
// Event Notifications Lite caps come from one place (public/notificationEvents.js), so Customize and messages agree.
import { EN_LITE_LIMITS } from '../public/notificationEvents.js';

/** Personal (member) MCP keys a person may hold at once, and active keys and agent sign-ins per Workplane. */
export const MEMBER_KEY_LIMIT = 2;
export const MCP_ACTIVE_KEY_LIMIT = 25;
/** OAuth agent sign-ins per person (they count toward MCP_ACTIVE_KEY_LIMIT). */
export const OAUTH_SIGNINS_PER_PERSON = 5;

/**
 * Every limit Workplane depends on: what it is, who sets it (IBM Cloud or your Admins), and what Workplane does
 * about it. docs/team-console.md "Limits and guardrails" lists the same rows (a test keeps them in step).
 */
export const PLATFORM_LIMITS = [
  { id: 'lite-one-per-account', limit: 'One Lite instance per service per account (watsonx.ai, Object Storage, App ID, Event Notifications)', setBy: 'IBM Cloud', does: 'Reuses the account\'s Lite instances. A template that tries to create a second one fails in IBM Cloud; Workplane says the account already has its free instance and to reuse it.' },
  { id: 'watsonx-lite-tokens', limit: 'watsonx.ai Lite: 300,000 tokens a month for the account', setBy: 'IBM Cloud', does: 'Meters Ask per person and for the team and stops before the cap. If other apps in the account use the allowance up first, Ask says so and when it resets.' },
  { id: 'ai-allowance', limit: 'Ask allowance per person each month', setBy: 'Your Admins', does: 'Checked before every Ask; the meter under Ask shows what\'s left and members can ask for more.' },
  { id: 'en-lite-caps', limit: `Event Notifications Lite: ${EN_LITE_LIMITS.topics} topics, ${EN_LITE_LIMITS.destinations} destinations, ${EN_LITE_LIMITS.subscriptions} subscriptions, ${EN_LITE_LIMITS.outboundWebhooks} outbound webhooks`, setBy: 'IBM Cloud', does: 'Creates one topic per event group only when routed, and only workplane- destinations. At a cap it says which one and to remove an unused destination or move to Standard.' },
  { id: 'iam-roles', limit: 'Members are Viewer in IBM Cloud Projects; only Workplane and Admins create, validate, approve and deploy', setBy: 'Your Admins (access groups)', does: 'Members start and deploy approved team catalog templates through Workplane, which acts as its own trusted profile.' },
  { id: 'deploy-profile', limit: 'The one click deploy profile reaches Workplane\'s resource group (plus groups the Platform Team adds); templates that create resource groups, account-level IAM or CBR rules need more', setBy: 'Your Admins', does: 'Refuses other groups before IBM Cloud; an access failure says an Admin can widen the Deploys access group or deploy it with their own access.' },
  { id: 'resource-groups', limit: 'Allowed resource groups for deploys; templates with no team resource group input are Admins only', setBy: 'Your Admins', does: 'Checked from the template\'s real inputs before the project is created (read at start while unknown), and again on Deploy; members see only allowed groups. Admins-only templates are drafts an Admin finishes in IBM Cloud Projects.' },
  { id: 'multi-config', limit: 'Projects with more than one configuration', setBy: 'Workplane', does: 'Admins deploy them in IBM Cloud Projects; Workplane shows the link.' },
  { id: 'sandboxes', limit: 'Projects on a self-destruct timer per person (default 3)', setBy: 'Your Admins', does: 'Shows "2 of 3 sandboxes in use" and disables Create at the limit.' },
  { id: 'projects-quotas', limit: 'IBM Cloud Projects and Schematics quotas and rate limits', setBy: 'IBM Cloud', does: 'Retries with backoff and honours Retry-After; at a quota it says to remove an unused project or ask an Admin.' },
  { id: 'code-engine', limit: 'Code Engine free tier: Workplane scales to zero when idle', setBy: 'IBM Cloud', does: 'The first request after a quiet spell takes 10-30 seconds; MCP clients should retry. console_keep_warm (paid) keeps one instance running.' },
  { id: 'mcp-keys', limit: `${MCP_ACTIVE_KEY_LIMIT} active MCP keys and agent sign-ins per Workplane`, setBy: 'Workplane', does: 'Checked before a key is made; offers to replace your oldest unused key, else an Admin revokes one.' },
  { id: 'member-keys', limit: `${MEMBER_KEY_LIMIT} personal keys per member (7 or 30 days), ${OAUTH_SIGNINS_PER_PERSON} agent sign-ins per person`, setBy: 'Your Admins (on or off)', does: 'Checked before a key is made; off means members ask an Admin.' }
];

const SERVICE_PATTERNS = [
  [/watsonx|machine[ _-]?learning|\bwml\b|pm-20/i, 'watsonx.ai'],
  [/app[ _-]?id|appid/i, 'App ID'],
  [/object[ _-]?storage|\bcos\b|cloud-object-storage/i, 'Object Storage'],
  [/event[ _-]?notifications/i, 'Event Notifications'],
  [/secrets[ _-]?manager/i, 'Secrets Manager'],
  [/code[ _-]?engine/i, 'Code Engine']
];

const LITE_RE = /(only one|one|single) (free |lite )?(service )?(instance|lite plan)[^.]{0,60}\b(per|for|in) (an? |the |each |your )?account|lite plan[^.]{0,80}\b(already|limit|one per|only one)|already (has|have|contains) an? (lite|free) (service )?(instance|plan)|(maximum|limit) (number )?of (lite|free) (service )?(plan |plans |instances?)|(lite|free) (plan |instance )?(limit|quota) (reached|exceeded)/i;
const QUOTA_RE = /quota|limit (exceeded|reached)|exceeds? the (maximum|limit|allowed)|maximum (number )?of [a-z ]{0,30}(reached|exceeded|allowed)|too many (projects|configurations|workspaces|instances|offerings)/i;
const RG_RE = /resource[ _-]?group[^.]{0,60}(not found|does not exist|doesn't exist|is invalid|not valid|not allowed|no access|not authori[sz]ed|forbidden)/i;
const RATE_RE = /rate limit|too many requests|throttl/i;
const EN_CAP_RE = /(topic|destination|subscription|webhook|filter)s?[^.]{0,60}(limit|maximum|exceed|quota|reached)|(limit|maximum|quota)[^.]{0,60}(topic|destination|subscription|webhook|filter)s?/i;
const WX_QUOTA_RE = /token[^.]{0,40}(limit|quota|exceed)|(limit|quota)[^.]{0,40}token|usage limit|monthly limit|exceeded[^.]{0,40}(lite|plan|limit)/i;

/** IBM Cloud's message out of a JSON error body (errors[0].message, message, error), else the text itself. */
function textOf(bodyText) {
  const raw = String(bodyText || '');
  try {
    const body = JSON.parse(raw);
    const parts = [body?.errors?.[0]?.message, body?.errors?.[0]?.code, body?.message, body?.error, body?.description, body?.code].filter((v) => typeof v === 'string');
    if (parts.length) return parts.join(' ');
  } catch {
    // plain text
  }
  return raw;
}

function serviceIn(text, fallback = '') {
  for (const [re, name] of SERVICE_PATTERNS) if (re.test(text)) return name;
  return fallback;
}

const what = (action) => (action ? ` ${action}` : '');

/**
 * A plain-language message for an IBM Cloud limit error, or null when the answer isn't a limit Workplane knows.
 * `status`: IBM Cloud's HTTP status; `text`: its response body or message; `service`: which service answered
 * ('IBM Cloud Projects', 'watsonx.ai', 'Event Notifications', …); `action`: what was being done ("start this project").
 * Returns { code, message } where message says what happened, why, and what to do.
 */
export function friendlyIbmError({ status = 0, text = '', service = '', action = '' } = {}) {
  const said = textOf(text);
  const svcAnswered = String(service || '');
  const haystack = `${said} ${svcAnswered}`;
  if (LITE_RE.test(said)) {
    const svc = serviceIn(said, serviceIn(svcAnswered, ''));
    const name = svc || 'this service';
    const reuse = svc === 'watsonx.ai' ? ' Workplane reuses it for Ask; choose the template variation that uses the existing instance' : ' Choose the template variation that reuses the existing instance';
    return {
      code: 'lite_one_per_account',
      message: `Your account already has its free ${name} instance, and IBM Cloud allows one Lite instance per account.${reuse}, or ask an Admin to remove the unused one or move it to a paid plan.`
    };
  }
  if (/event[ _-]?notifications/i.test(svcAnswered) && EN_CAP_RE.test(said)) {
    const l = EN_LITE_LIMITS;
    return {
      code: 'en_lite_cap',
      message: `Event Notifications is at its plan limit (Lite allows ${l.topics} topics, ${l.destinations} destinations, ${l.subscriptions} subscriptions and ${l.outboundWebhooks} outbound webhooks per instance). Remove a workplane- destination you no longer use, or ask the Platform Team to move the instance to the Standard plan.`
    };
  }
  if (/watsonx/i.test(svcAnswered) && (status === 403 || status === 429 || status === 400) && WX_QUOTA_RE.test(said)) {
    return {
      code: 'watsonx_lite_tokens',
      message: 'The account\'s watsonx.ai Lite allowance (300,000 tokens a month, shared by every app in the account) is used up. Ask works again when IBM Cloud resets it next month; an Admin can move watsonx.ai to a paid plan sooner.'
    };
  }
  if (RG_RE.test(said)) {
    return {
      code: 'resource_group',
      message: `IBM Cloud couldn't use that resource group${action ? ` to${what(action)}` : ''}: it doesn't exist or Workplane isn't allowed to deploy there. Pick one of the team's allowed groups (Manage team → What members can and can't do lists them), or ask an Admin.`
    };
  }
  if (status === 429 || RATE_RE.test(said)) {
    return { code: 'rate_limited', message: `IBM Cloud is busy and asked Workplane to slow down${action ? ` while trying to${what(action)}` : ''}. Nothing was lost; wait a minute and try again.` };
  }
  if (QUOTA_RE.test(said)) {
    const svc = serviceIn(haystack, 'IBM Cloud');
    return {
      code: 'account_quota',
      message: `${svc === 'IBM Cloud' ? 'IBM Cloud' : `IBM Cloud (${svc})`} says the account has reached a limit${action ? `, so Workplane couldn't${what(action)}` : ''}. Remove a project or instance you no longer need (or let its self-destruct timer finish), then try again; an Admin can check the account's quotas in IBM Cloud.`
    };
  }
  return null;
}

/** The friendly mapping for a caught error (its upstream status and body), or null. */
export function friendlyFromError(err, { action = '' } = {}) {
  if (!err) return null;
  if (err.friendly?.code) return err.friendly;
  // Only IBM Cloud's words are mapped: Workplane's own errors (its key caps, sandbox limit) already say what to do.
  if (!err.upstream && !err.ibmMessage && !err.ibmBody) return null;
  return friendlyIbmError({
    status: err.upstream?.status || err.statusCode || 0,
    text: [err.ibmMessage, err.ibmBody, err.upstream ? err.message : ''].filter(Boolean).join(' '),
    service: err.upstream?.service || err.service || '',
    action
  });
}

/** What a person or agent should read for an error: the friendly limit message when there is one, else err.message. */
export function clientMessage(err) {
  return err?.friendly?.message || err?.message || 'Request failed';
}

/* ---------- Limits Workplane checks first: one wording each ---------- */

export const limitMessages = {
  memberKeys: (max = MEMBER_KEY_LIMIT) => `You already have ${max} personal agent keys, the most a member can hold. Revoke one in Work with AI → Access, or ask an Admin for a team key.`,
  writeKeys: (max) => `You already have ${max} active write keys, the most one person can hold. Revoke one in Work with AI → Access first.`,
  teamKeys: (max = MCP_ACTIVE_KEY_LIMIT) => `This Workplane already has ${max} active agent keys and sign-ins, the most it allows. Revoke an unused key in Work with AI → Access (or ask an Admin to).`,
  oauthPerPerson: (max = OAUTH_SIGNINS_PER_PERSON) => `You already have ${max} agents signed in, the most one person can have. Revoke one in Work with AI → Access first.`,
  memberKeysOff: () => 'Your Admin turned off personal agent keys and connections for members. Ask an Admin for access.'
};
