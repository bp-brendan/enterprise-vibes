// Customize → Notifications (Admins): channels (Slack, Microsoft Teams Workflows, a signed webhook and Event
// Notifications when the deployment has it), the routing grid (events × channels), Send test, recent deliveries and
// plan notes. Webhook URLs and the signing secret are write-only: the server returns only whether a channel is set,
// where it came from and a masked hint, so a saved URL is never shown again.
import { NOTIFICATION_CHANNELS } from './notificationEvents.js';

const SOURCE_TEXT = { customize: 'saved in Customize', deploy: 'set at deploy' };
const URL_HELP = {
  slack: 'Slack: Apps → Incoming Webhooks → Add to a channel, then copy the https://hooks.slack.com/services/… URL.',
  teams: 'Teams: on the channel, Workflows → "Send webhook alerts to a channel", then copy the workflow URL. (Office 365 Connector URLs were retired and are refused.)',
  webhook: 'Any https endpoint. Each POST carries X-Teamspace-Timestamp and X-Teamspace-Signature (sha256= HMAC of "timestamp.body" with your secret).'
};

/**
 * Draw the tab into `panel`. deps: { api, el, ui, settingsAccordion, policyLocked, policyLockBadge, repoReadOnly,
 * saveConfigPatch, showToast, showError, redraw }.
 */
export async function renderNotificationsTab(panel, deps) {
  const { api, el, ui, settingsAccordion, policyLocked, policyLockBadge, repoReadOnly, saveConfigPatch, showToast, showError, redraw } = deps;
  const skel = ui.skeletonForm({ fields: 4 });
  panel.append(skel);
  let data;
  try {
    data = await api('/api/notifications');
  } catch (err) {
    skel.remove();
    panel.append(ui.errorState({ title: "Couldn't load notifications", text: err.message, onRetry: redraw }));
    return;
  }
  skel.remove();
  const channelById = Object.fromEntries(data.channels.map((c) => [c.id, c]));
  const routesLocked = policyLocked('notifications.routes') || repoReadOnly();
  const enabledLocked = policyLocked('notifications.enabled') || repoReadOnly();
  const settings = structuredClone(data.settings);

  const intro = ui.notice({
    title: 'Tell the team where they already are',
    text: 'Send approvals, self-destruct timers, project notices and Red Alerts to Slack, Microsoft Teams or your own endpoint. A direct Slack or Teams webhook costs nothing. Each message is one line and a link back to Teamspace: no secrets and no email addresses.'
  });
  const master = ui.switchField({
    label: 'Send notifications',
    checked: settings.enabled,
    disabled: enabledLocked,
    badge: policyLockBadge('notifications.enabled'),
    onChange: (on) => saveConfigPatch({ notifications: { ...settings, enabled: on } }, { key: 'notifications', saved: on ? 'Notifications on' : 'Notifications paused', redraw })
  });

  // Channels
  async function channelAction(fn, okText) {
    try {
      await fn();
      if (okText) showToast(okText);
      redraw();
    } catch (err) {
      showError(err.message);
    }
  }
  function chatChannel(kind) {
    const c = channelById[kind];
    const status = c.configured ? `Set up · ${SOURCE_TEXT[c.source] || 'saved'}${c.hint ? ` · ${c.hint}` : ''}` : 'Not set up';
    const urlIn = el('input', { type: 'url', class: 'tc-input', autocomplete: 'off', spellcheck: 'false', placeholder: c.configured ? 'Paste a new URL to replace it' : 'https://…', 'aria-label': `${c.label} webhook URL` });
    const secretIn = kind === 'webhook' ? el('input', { type: 'password', class: 'tc-input', autocomplete: 'new-password', placeholder: c.hasSecret ? 'Leave empty to keep the current secret' : 'Signing secret (24+ characters)', 'aria-label': 'Signing secret' }) : null;
    const save = el('button', {
      type: 'button',
      class: 'tc-btn-primary tc-btn-sm',
      text: 'Save',
      onClick: () => {
        const url = urlIn.value.trim();
        if (!url) return showError('Paste the webhook URL first.');
        channelAction(() => api(`/api/notifications/channels/${kind}`, { method: 'PUT', body: JSON.stringify({ url, ...(secretIn && secretIn.value ? { secret: secretIn.value } : {}) }) }), `${c.label} saved`);
      }
    });
    const test = el('button', {
      type: 'button',
      class: 'tc-btn-subtle tc-btn-sm',
      text: 'Send test',
      disabled: !c.configured,
      onClick: async () => {
        test.disabled = true;
        try {
          const r = await api('/api/notifications/test', { method: 'POST', body: JSON.stringify({ channel: kind }) });
          if (r.ok) showToast(`Test sent to ${c.label}`);
          else showError(`${c.label}: ${r.error}`);
        } catch (err) {
          showError(err.message);
        } finally {
          test.disabled = false;
        }
      }
    });
    const remove = c.source === 'customize'
      ? ui.confirmButton({ text: 'Remove', onConfirm: () => channelAction(() => api(`/api/notifications/channels/${kind}`, { method: 'DELETE' }), `${c.label} removed`) })
      : null;
    return el('div', { class: 'tc-notify-channel' }, [
      el('h4', { class: 'tc-settings-subtitle', text: c.label }),
      el('p', { class: 'tc-muted-sm', text: status }),
      el('div', { class: 'tc-field' }, [urlIn]),
      secretIn ? el('div', { class: 'tc-field' }, [secretIn]) : null,
      el('p', { class: 'tc-muted-sm', text: URL_HELP[kind] }),
      ui.actionRow({ start: [save, test], end: remove ? [remove] : [] })
    ]);
  }

  function enChannel() {
    const en = data.eventNotifications;
    if (!en.enabled) {
      return el('div', { class: 'tc-notify-channel' }, [
        el('h4', { class: 'tc-settings-subtitle', text: 'Event Notifications' }),
        el('p', { class: 'tc-muted-sm', text: 'Not set up. For central routing across teams, the Platform Team can set event_notifications_mode to auto or existing in the deployment. Direct Slack and Teams webhooks above need nothing else.' })
      ]);
    }
    const rows = [
      el('h4', { class: 'tc-settings-subtitle', text: 'Event Notifications' }),
      el('p', { class: 'tc-muted-sm', text: en.manage ? 'Teamspace can manage its own teamspace- destinations and topics on this instance.' : 'Teamspace publishes to this instance (Publisher role only). Route its events in Event Notifications: make a topic with Teamspace as the source, filtered on the event types below.' }),
      el('p', { class: 'tc-muted-sm', text: `Source ID: ${en.sourceId}` }),
      ui.disclosure({ head: [el('span', { text: 'Event types' })], body: [el('p', { class: 'tc-muted-sm', text: en.eventTypes.join(', ') })] })
    ];
    if (en.manage) {
      if (en.error) rows.push(el('p', { class: 'tc-muted-sm', text: `Couldn't list destinations: ${en.error}` }));
      for (const d of en.destinations) {
        rows.push(ui.actionRow({
          start: [el('span', { text: `${d.name} (${d.type})` })],
          end: [ui.confirmButton({ text: 'Remove', onConfirm: () => channelAction(() => api(`/api/notifications/en/destinations/${encodeURIComponent(d.id)}`, { method: 'DELETE' }), 'Destination removed') })]
        }));
      }
      const kindSel = el('select', { class: 'tc-select', 'aria-label': 'Destination type' }, [
        el('option', { value: 'slack', text: 'Slack' }),
        el('option', { value: 'teams', text: 'Microsoft Teams' }),
        el('option', { value: 'webhook', text: 'Webhook' })
      ]);
      const label = el('input', { type: 'text', class: 'tc-input', maxlength: 40, placeholder: 'Name (teamspace- is added)', 'aria-label': 'Destination name' });
      const url = el('input', { type: 'url', class: 'tc-input', autocomplete: 'off', placeholder: 'https://…', 'aria-label': 'Destination URL' });
      const add = el('button', {
        type: 'button',
        class: 'tc-btn-subtle tc-btn-sm',
        text: 'Add destination',
        onClick: () => channelAction(() => api('/api/notifications/en/destinations', { method: 'POST', body: JSON.stringify({ kind: kindSel.value, label: label.value, url: url.value.trim() }) }), 'Destination added')
      });
      rows.push(el('div', { class: 'tc-field' }, [kindSel]), el('div', { class: 'tc-field' }, [label]), el('div', { class: 'tc-field' }, [url]), ui.actionRow({ start: [add] }));
    }
    return el('div', { class: 'tc-notify-channel' }, rows);
  }

  // Routing grid: one row per event, one column per channel; channels not set up are shown but can't be ticked.
  const cols = NOTIFICATION_CHANNELS;
  const head = el('tr', {}, [el('th', { scope: 'col', text: 'Event' }), ...cols.map((c) => el('th', { scope: 'col', text: c.label }))]);
  const body = [];
  for (const g of data.groups) {
    body.push(el('tr', { class: 'tc-notify-group' }, [el('th', { scope: 'rowgroup', colspan: String(cols.length + 1), text: g.label })]));
    for (const ev of data.events.filter((e) => e.group === g.id)) {
      body.push(el('tr', {}, [
        el('th', { scope: 'row', text: ev.label }),
        ...cols.map((c) => {
          const box = el('input', {
            type: 'checkbox',
            checked: settings.routes[ev.id].includes(c.id),
            disabled: routesLocked,
            'aria-label': `${ev.label} → ${c.label}`,
            title: channelById[c.id]?.configured ? '' : `${c.label} isn't set up yet: nothing is sent until it is.`
          });
          box.addEventListener('change', () => {
            const list = new Set(settings.routes[ev.id]);
            if (box.checked) list.add(c.id);
            else list.delete(c.id);
            settings.routes[ev.id] = cols.map((x) => x.id).filter((id) => list.has(id));
            saveRoutes.disabled = false;
          });
          return el('td', {}, [box]);
        })
      ]));
    }
  }
  const saveRoutes = el('button', {
    type: 'button',
    class: 'tc-btn-primary tc-btn-sm',
    text: 'Save routing',
    disabled: true,
    onClick: () => saveConfigPatch({ notifications: settings }, { key: 'notifications', saved: 'Routing saved', redraw })
  });
  const grid = el('div', { class: 'tc-table-scroll' }, [el('table', { class: 'tc-notify-grid' }, [el('thead', {}, [head]), el('tbody', {}, body)])]);

  // Recent deliveries (status only) and plan notes.
  const recent = data.recent.length
    ? el('ul', { class: 'tc-notify-recent' }, data.recent.map((d) => el('li', { class: d.ok ? '' : 'is-failed' }, [
      el('span', { text: `${d.ok ? 'Sent' : 'Failed'} · ${channelById[d.channel]?.label || d.channel} · ${new Date(d.at).toLocaleString()}` }),
      el('span', { class: 'tc-muted-sm', text: d.ok ? ` ${d.summary}` : ` ${d.error}` })
    ])))
    : el('p', { class: 'tc-muted-sm', text: 'Nothing sent yet. Use Send test on a channel to check it.' });
  const lim = data.eventNotifications.liteLimits;
  const notes = el('ul', { class: 'tc-muted-sm' }, [
    el('li', { text: 'Slack and Teams webhooks are free and need no IBM Cloud service. Teams Workflows accepts up to 28 KB per message and about four messages a second; Teamspace keeps well under both.' }),
    el('li', { text: `Event Notifications Lite: ${lim.topics} topics, ${lim.filtersPerTopic} filters per topic, ${lim.destinations} destinations, ${lim.subscriptions} subscriptions and ${lim.outboundWebhooks} outbound webhooks (Slack included). Teamspace uses at most one topic per event group, created only when you route a group there.` }),
    el('li', { text: `Signed webhook: reject a delivery whose X-Teamspace-Timestamp is more than ${Math.round(data.replayWindowSeconds / 60)} minutes old, and compare signatures in constant time.` }),
    data.deepLinks ? null : el('li', { text: 'Messages have no "Open in Teamspace" link until the deployment sets its public URL.' })
  ]);

  panel.append(
    intro,
    master,
    settingsAccordion('Channels', 'Slack, Microsoft Teams, signed webhook, Event Notifications', [chatChannel('slack'), chatChannel('teams'), chatChannel('webhook'), enChannel()], { open: true }),
    settingsAccordion('Routing', 'Which events go to which channels', [el('p', { class: 'tc-muted-sm' }, ['Pick where each event goes. ', policyLockBadge('notifications.routes')]), grid, ui.actionRow({ start: [saveRoutes] })]),
    settingsAccordion('Recent deliveries', 'The last 20 sends and their status', [recent]),
    settingsAccordion('Limits and signing', 'Plan limits and how to check signatures', [notes])
  );
}
