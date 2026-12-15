import { httpError } from './errors.js';
import { friendlyIbmError } from './platformLimits.js';
import { EN_PREFIX } from '../public/notificationEvents.js';

/**
 * IBM Cloud Event Notifications, through its public REST API (cloud.ibm.com/apidocs/event-notifications), with the
 * app's trusted profile. Optional (DA input event_notifications_mode).
 *
 * - Publish: Workplane is registered as an API source at deploy time (ibm_en_source, EVENT_NOTIFICATIONS_SOURCE_ID)
 *   and sends each event as a CloudEvent to POST /v1/instances/{id}/notifications. That needs only the Event
 *   Notifications Publisher role, which is all an adopted instance grants unless the Platform Team turns on
 *   notifications.manageDestinations (fleet policy or the event_notifications_manage_destinations input).
 * - Manage (only then, with Manager on that one instance): list, add and remove destinations, and create topics
 *   lazily, one per event group, the first time a route to Event Notifications is turned on. No topic is created
 *   up front. Every object Workplane creates is named workplane-…, and only those are ever listed or changed.
 */
export function parseEnCrn(crn) {
  const parts = String(crn || '').trim().split(':');
  if (parts.length < 8 || parts[0] !== 'crn' || parts[4] !== 'event-notifications' || !parts[5] || !parts[7]) return null;
  return { region: parts[5], guid: parts[7] };
}

export function enBaseUrl(config) {
  const p = parseEnCrn(config.enInstanceCrn);
  if (!p) return '';
  return `https://${p.region}.event-notifications.cloud.ibm.com/event-notifications/v1/instances/${encodeURIComponent(p.guid)}`;
}

const isOurs = (o) => typeof o?.name === 'string' && o.name.startsWith(EN_PREFIX);
const topicName = (group) => `${EN_PREFIX}${String(group).toLowerCase().replace(/[^a-z0-9-]/g, '')}`;
const EN_TYPES = { slack: 'slack', teams: 'msteams', webhook: 'webhook' };

export function createEventNotifications({ config, iamClient, fetchImpl = globalThis.fetch }) {
  const base = enBaseUrl(config);
  const sourceId = String(config.enSourceId || '').trim();
  const enabled = Boolean(base && sourceId);
  const manage = enabled && config.enManageDestinations === true;

  async function call(method, path, body) {
    if (!enabled) throw httpError(404, 'Event Notifications is not set up for this Workplane.');
    const token = await iamClient.getAccessToken();
    const res = await fetchImpl(`${base}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    const text = await res.text().catch(() => '');
    if (!res.ok) {
      // A plan cap (Lite: topics, destinations, subscriptions, webhooks) or rate limit: plain words, from one helper.
      const friendly = friendlyIbmError({ status: res.status, text, service: 'Event Notifications' });
      const err = friendly
        ? httpError(res.status === 429 ? 429 : 409, friendly.message)
        : httpError(res.status === 403 || res.status === 401 ? 403 : 502, `Event Notifications answered ${res.status}${res.status === 403 ? ' (Workplane does not have that permission on this instance)' : ''}.`);
      err.enStatus = res.status;
      if (friendly) err.friendly = friendly;
      throw err;
    }
    try {
      return text ? JSON.parse(text) : {};
    } catch {
      return {};
    }
  }
  const requireManage = () => {
    if (!manage) throw httpError(403, 'Workplane can only publish to this Event Notifications instance. The Platform Team can turn on notifications.manageDestinations to manage destinations here.');
  };

  /** Send one event (CloudEvents 1.0 with the Event Notifications fields). */
  async function publish(ev, { teamName = 'Workplane' } = {}) {
    const body = {
      specversion: '1.0',
      id: ev.deliveryId,
      source: `workplane/${String(teamName).toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 60) || 'workplane'}`,
      type: `workplane.${ev.type}`,
      time: ev.time,
      ibmensourceid: sourceId,
      ibmenseverity: ev.severity || 'LOW',
      ibmendefaultshort: ev.summary.slice(0, 200),
      ibmendefaultlong: ev.url ? `${ev.summary}\n${ev.url}` : ev.summary,
      datacontenttype: 'application/json',
      data: { group: ev.group, event: ev.type, summary: ev.summary, url: ev.url || '' }
    };
    await call('POST', '/notifications', body);
  }

  async function listDestinations() {
    requireManage();
    const out = await call('GET', '/destinations?limit=100');
    return (out.destinations || []).filter(isOurs).map((d) => ({ id: d.id, name: d.name, type: d.type }));
  }

  async function createDestination(kind, label, url) {
    requireManage();
    const type = EN_TYPES[kind];
    if (!type) throw httpError(400, 'Choose Slack, Microsoft Teams or webhook.');
    const name = `${EN_PREFIX}${String(label || kind).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || kind}`;
    const params = type === 'slack' ? { type: 'incoming_webhook', url } : type === 'webhook' ? { verb: 'POST', url } : { url };
    const d = await call('POST', '/destinations', { name, description: 'Created by Workplane', type, config: { params } });
    return { id: d.id, name: d.name || name, type };
  }

  async function deleteDestination(id) {
    requireManage();
    const ours = (await listDestinations()).find((d) => d.id === id);
    if (!ours) throw httpError(404, 'Workplane only removes the workplane- destinations it created.');
    await call('DELETE', `/destinations/${encodeURIComponent(id)}`);
  }

  /**
   * Lazily make sure the group's topic exists (filtered to this source and group) and every workplane- destination
   * is subscribed to it. Called when an Admin turns on a route to Event Notifications. Lite allows 10 topics and
   * 10 subscriptions per instance; the four groups and five destinations fit, and Workplane stops before the caps.
   */
  async function ensureGroupRoute(group) {
    requireManage();
    const name = topicName(group);
    const topics = ((await call('GET', '/topics?limit=100')).topics || []).filter(isOurs);
    let topic = topics.find((t) => t.name === name);
    if (!topic) {
      topic = await call('POST', '/topics', {
        name,
        description: `Workplane ${group} events`,
        sources: [{ id: sourceId, rules: [{ enabled: true, event_type_filter: '$.*', notification_filter: `$.data.group == '${group}'` }] }]
      });
    }
    const subs = (await call('GET', '/subscriptions?limit=100')).subscriptions || [];
    const created = [];
    for (const d of await listDestinations()) {
      if (subs.some((s) => s.topic_id === topic.id && s.destination_id === d.id)) continue;
      const sub = await call('POST', '/subscriptions', {
        name: `${name}-${String(d.id).slice(0, 8)}`,
        description: 'Created by Workplane',
        topic_id: topic.id,
        destination_id: d.id,
        attributes: d.type === 'webhook' ? { signing_enabled: true } : {}
      });
      created.push(sub.id);
    }
    return { topicId: topic.id, topicName: name, subscriptionsCreated: created.length };
  }

  return { enabled, manage, sourceId, publish, listDestinations, createDestination, deleteDestination, ensureGroupRoute, topicName };
}
