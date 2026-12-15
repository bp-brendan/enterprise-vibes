// Broker configuration from Worker env vars. The IDs must equal the ones Partner Center shows for the
// "teamspace" service and its plans (global catalog IDs); the defaults are placeholders for local tests.
export const HOUR_MS = 3_600_000;

// IBM rejects usage records submitted more than two days after the measurement ended ("expired_usage",
// https://cloud.ibm.com/apidocs/usage-metering). Not configurable: it is IBM's limit, not ours.
export const SUBMIT_WINDOW_MS = 48 * HOUR_MS;

// The measure submitted for Standard: IBM's "Instance" metric, metering model monthlyproration. It must equal the
// metric ID Partner Center shows on the plan; "INSTANCE" is our assumption until IBM confirms it (METERING_MEASURE).
export const MEASURE = 'INSTANCE';

// Standard time that ends this soon after the instance was created is never reported. A platform that gives up waiting for our answer
// to a provision sends a DELETE (OSB "orphan mitigation"), which IBM may turn into a disable first (reclamation), and nobody should pay for that instance. The OSB spec puts the
// platform's timeout at "typically 60 seconds"; IBM documents none, so five minutes leaves room for its DELETE to be
// late or retried. Nothing is reported before this age either, or the DELETE could come too late.
export const PROVISION_GRACE_MS = 5 * 60_000;

// Our choice, not an IBM rule: a stretch of Standard time that began last month is charged for the new month only once
// it has lasted an hour. Otherwise 23:58 to 00:04 would cost a prorated day plus a full month.
export const TURN_GRACE_MS = HOUR_MS;

export function config(env = {}) {
  return {
    serviceId: env.SERVICE_ID || 'teamspace-service-id',
    plans: {
      // The ID string predates the plan's rename from Lite to Free. IDs never change once IBM has them.
      free: env.FREE_PLAN_ID || 'teamspace-lite-plan-id',
      standard: env.STANDARD_PLAN_ID || 'teamspace-standard-plan-id',
    },
    publicUrl: (env.PUBLIC_URL || '').replace(/\/+$/, ''),
    meteringUrl: (env.METERING_URL || 'https://billing.cloud.ibm.com').replace(/\/+$/, ''),
    iamUrl: (env.IAM_URL || 'https://iam.cloud.ibm.com').replace(/\/+$/, ''),
    rcUrl: (env.RESOURCE_CONTROLLER_URL || 'https://resource-controller.cloud.ibm.com').replace(/\/+$/, ''),
    // One Free Workplane per account is OUR rule and only this broker enforces it: IBM blocks a second instance only
    // on Lite plans, which Partner Center doesn't offer for new products. "false" turns the limit off altogether.
    // (The variable keeps its name from when the plan was called Lite.)
    enforceOneFree: env.ENFORCE_ONE_LITE !== 'false',
    measure: env.METERING_MEASURE || MEASURE,
    // Free plan: 50 subrequests per invocation. Keep a margin for the alert webhook.
    maxSubrequests: Math.min(Number(env.MAX_SUBREQUESTS) || 45, 48),
    maxBatchesPerRun: Number(env.MAX_METERING_BATCHES) || 10,
    // Alert when a record is still unsent this many hours after its timestamp (IBM's limit is 48).
    warnAfterMs: Math.min(Number(env.METERING_WARN_HOURS) || 12, 36) * HOUR_MS,
    // Bearer CRN: IAM's keyset and the issuer(s) IAM puts in broker tokens. BROKER_TOKEN_AUDIENCE is only checked
    // when set (IBM's CRN tokens carry no aud claim today).
    jwksUrl: env.IAM_JWKS_URL || `${(env.IAM_URL || 'https://iam.cloud.ibm.com').replace(/\/+$/, '')}/identity/keys`,
    tokenIssuers: (env.BROKER_TOKEN_ISSUERS || 'https://iam.cloud.ibm.com/identity').split(/[\s,]+/).filter(Boolean),
    tokenAudience: env.BROKER_TOKEN_AUDIENCE || null,
    // Global catalog locations this broker serves; provisions elsewhere are refused.
    locations: (env.SUPPORTED_LOCATIONS || 'us-south').split(/[\s,]+/).map((s) => s.trim()).filter(Boolean),
    // Optional IBM Cloud SSO on the dashboard (needs a client ID from Partner Center first). Off by default.
    sso: {
      enabled: env.DASHBOARD_SSO_ENABLED === 'true' && !!env.DASHBOARD_CLIENT_ID && !!env.DASHBOARD_CLIENT_SECRET,
      clientId: env.DASHBOARD_CLIENT_ID || null,
      redirectUri: env.DASHBOARD_REDIRECT_URI || `${(env.PUBLIC_URL || '').replace(/\/+$/, '')}/dashboard/callback`,
    },
  };
}

export function planName(cfg, planId) {
  return Object.keys(cfg.plans).find((name) => cfg.plans[name] === planId) || null;
}
