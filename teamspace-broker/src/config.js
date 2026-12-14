// Broker configuration from Worker env vars. The IDs must equal the ones Partner Center shows for the
// "teamspace" service and its plans (global catalog IDs); the defaults are placeholders for local tests.
export const MEASURE = 'INSTANCE_HOURS';
export const HOUR_MS = 3_600_000;

export function config(env = {}) {
  return {
    serviceId: env.SERVICE_ID || 'teamspace-service-id',
    plans: {
      lite: env.LITE_PLAN_ID || 'teamspace-lite-plan-id',
      standard: env.STANDARD_PLAN_ID || 'teamspace-standard-plan-id',
    },
    publicUrl: (env.PUBLIC_URL || '').replace(/\/+$/, ''),
    meteringUrl: (env.METERING_URL || 'https://billing.cloud.ibm.com').replace(/\/+$/, ''),
    iamUrl: (env.IAM_URL || 'https://iam.cloud.ibm.com').replace(/\/+$/, ''),
    rcUrl: (env.RESOURCE_CONTROLLER_URL || 'https://resource-controller.cloud.ibm.com').replace(/\/+$/, ''),
    // Belt and braces for IBM's own one-Lite-per-account rule; set "false" to rely on IBM alone.
    enforceOneLite: env.ENFORCE_ONE_LITE !== 'false',
    // Free plan: 50 subrequests per invocation. Keep a margin for the alert webhook.
    maxSubrequests: Math.min(Number(env.MAX_SUBREQUESTS) || 45, 48),
    maxBatchesPerRun: Number(env.MAX_METERING_BATCHES) || 10,
    maxCatchUpHours: Number(env.MAX_CATCH_UP_HOURS) || 48,
    maxAttempts: Number(env.MAX_METERING_ATTEMPTS) || 12,
  };
}

export function planName(cfg, planId) {
  return Object.keys(cfg.plans).find((name) => cfg.plans[name] === planId) || null;
}
