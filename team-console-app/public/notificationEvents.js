// Outbound notification events and channels, shared by the server (src/notifications.js) and Customize →
// Notifications. Pure data: no DOM, no network. Event ids are stable: they are console.json keys
// (notifications.routes) and the CloudEvent type suffix sent to Event Notifications (workplane.<id>).

export const NOTIFICATION_GROUPS = [
  { id: 'approvals', label: 'Approvals' },
  { id: 'selfDestruct', label: 'Self-destruct timers' },
  { id: 'project', label: 'Project notices' },
  { id: 'team', label: 'Team' }
];

export const NOTIFICATION_EVENTS = [
  { id: 'approval.pending', group: 'approvals', label: 'Agent request waiting for an Admin', severity: 'MEDIUM' },
  { id: 'approval.approved', group: 'approvals', label: 'Agent request approved', severity: 'LOW' },
  { id: 'approval.denied', group: 'approvals', label: 'Agent request denied', severity: 'LOW' },
  { id: 'selfDestruct.warning', group: 'selfDestruct', label: '2-hour warning', severity: 'MEDIUM' },
  { id: 'selfDestruct.extended', group: 'selfDestruct', label: 'Timer extended', severity: 'LOW' },
  { id: 'selfDestruct.tornDown', group: 'selfDestruct', label: 'Project torn down', severity: 'LOW' },
  { id: 'selfDestruct.failed', group: 'selfDestruct', label: 'Teardown failed', severity: 'HIGH' },
  { id: 'project.deployFailed', group: 'project', label: 'Deploy failed', severity: 'HIGH' },
  { id: 'project.drift', group: 'project', label: 'Drift found', severity: 'MEDIUM' },
  { id: 'project.incident', group: 'project', label: 'IBM Cloud incident affects a project', severity: 'HIGH' },
  { id: 'team.redAlert', group: 'team', label: 'Red Alert broadcast posted', severity: 'HIGH' },
  { id: 'team.memberInvited', group: 'team', label: 'Member invited or added', severity: 'LOW' },
  { id: 'team.memberRemoved', group: 'team', label: 'Member removed', severity: 'LOW' },
  { id: 'team.adminDemoted', group: 'team', label: 'Admin role taken away outside Workplane', severity: 'MEDIUM' }
];
export const NOTIFICATION_EVENT_IDS = NOTIFICATION_EVENTS.map((e) => e.id);
export const NOTIFICATION_EVENT_BY_ID = Object.fromEntries(NOTIFICATION_EVENTS.map((e) => [e.id, e]));

/** Channels: direct Slack and Microsoft Teams (Workflows) webhooks, a signed generic webhook, Event Notifications. */
export const NOTIFICATION_CHANNELS = [
  { id: 'slack', label: 'Slack' },
  { id: 'teams', label: 'Microsoft Teams' },
  { id: 'webhook', label: 'Signed webhook' },
  { id: 'en', label: 'Event Notifications' }
];
export const NOTIFICATION_CHANNEL_IDS = NOTIFICATION_CHANNELS.map((c) => c.id);

/** Prefix for every object Workplane creates in Event Notifications; Workplane only lists or changes these. */
export const EN_PREFIX = 'workplane-';

/** The default routing: approvals, failures and Red Alerts go to every chat channel; nothing goes until one is set up. */
export function defaultRoutes() {
  const loud = new Set(['approval.pending', 'selfDestruct.warning', 'selfDestruct.failed', 'project.deployFailed', 'project.incident', 'team.redAlert', 'team.adminDemoted']);
  return Object.fromEntries(NOTIFICATION_EVENT_IDS.map((id) => [id, loud.has(id) ? ['slack', 'teams', 'webhook', 'en'] : []]));
}

/** A clean { enabled, routes } from any input: unknown events and channels dropped, every event present. */
export function sanitizeNotifications(raw, base = null) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const prev = base && typeof base === 'object' ? base : { enabled: true, routes: defaultRoutes() };
  const enabled = typeof src.enabled === 'boolean' ? src.enabled : prev.enabled !== false;
  const inRoutes = src.routes && typeof src.routes === 'object' && !Array.isArray(src.routes) ? src.routes : null;
  const routes = {};
  for (const id of NOTIFICATION_EVENT_IDS) {
    const list = inRoutes && Array.isArray(inRoutes[id]) ? inRoutes[id] : prev.routes?.[id] || defaultRoutes()[id];
    routes[id] = NOTIFICATION_CHANNEL_IDS.filter((c) => list.includes(c));
  }
  return { enabled, routes };
}

/**
 * Event Notifications Lite plan limits, from IBM Cloud docs (Getting started → Decide on a pricing plan): 10 topics,
 * two filters per topic, five destinations, 10 subscriptions, and 20 outbound webhooks (including Slack); the docs don't give a period for the webhook count.
 */
export const EN_LITE_LIMITS = { topics: 10, filtersPerTopic: 2, destinations: 5, subscriptions: 10, outboundWebhooks: 20 };
