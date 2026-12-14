// Governed agent write actions: Customize settings, the approval queue drawer, Activity badge and write keys.
// app.js passes its helpers in with initAgentUi(), so this module adds no globals of its own.

export const AGENT_ACTION_LABELS = {
  extend_self_destruct: 'Extend a self-destruct timer',
  start_project_from_team_catalog: 'Start a project from the Team Catalog',
  add_team_note: 'Add to Team Notes',
  propose_skill: 'Propose a Team Skill (always reviewed)',
  pin_project_output: 'Pin or unpin a project output',
  reorder_apps: "Reorder the owner's own apps",
  post_broadcast: 'Post a broadcast banner (Admin-owned keys only)',
  clear_broadcast: 'Clear the broadcast banner (Admin-owned keys only)'
};
const MODES = [
  ['allowed', 'Allowed'],
  ['approval', 'Needs approval'],
  ['off', 'Off']
];

let h = null;
export function initAgentUi(helpers) {
  h = helpers;
}

/** "Agent" badge for an Activity entry made by an agent (with its label and trace ids in the tooltip). */
export function agentBadge(agent) {
  if (!agent) return null;
  const tip = [agent.label, agent.clientName, agent.agentId ? `agent ${agent.agentId}` : '', agent.traceparent ? `traceparent ${agent.traceparent}` : '', agent.approvedBy ? `approved by ${agent.approvedBy}` : '']
    .filter(Boolean)
    .join(' · ');
  return h.el('span', { class: 'tc-tag tc-tag-blue', title: tip, text: `Agent: ${agent.label || 'agent'}` });
}

/** Customize → AI: master switch, kill switch and a mode per action (each lockable by fleet_policy). */
export function agentActionsSettings(cfg, { settingsAccordion }) {
  const { el, ui, saveConfigPatch, policyLocked, policyLockBadge, repoReadOnly } = h;
  const a = cfg.agents || {};
  const enabledChk = el('input', { type: 'checkbox', checked: a.writeEnabled === true, disabled: policyLocked('agents.writeEnabled') || repoReadOnly() });
  const readOnlyChk = el('input', { type: 'checkbox', checked: a.readOnly === true, disabled: policyLocked('agents.readOnly') || repoReadOnly() });
  const selects = Object.fromEntries(
    Object.keys(AGENT_ACTION_LABELS).map((k) => [
      k,
      el(
        'select',
        { class: 'tc-select', 'aria-label': AGENT_ACTION_LABELS[k], disabled: policyLocked(`agents.actions.${k}`) || repoReadOnly() },
        MODES.map(([v, label]) => el('option', { value: v, text: label, selected: (a.actions?.[k] || '') === v }))
      )
    ])
  );
  const rows = el('div', { style: 'display:flex;flex-direction:column;gap:0.4rem;', hidden: !enabledChk.checked }, [
    ...Object.entries(AGENT_ACTION_LABELS).map(([k, label]) =>
      el('div', { style: 'display:flex;align-items:center;justify-content:space-between;gap:0.5rem;flex-wrap:wrap;' }, [
        el('span', { style: 'font-size:0.84rem;', text: label }),
        el('span', { style: 'display:flex;align-items:center;gap:0.35rem;' }, [selects[k], policyLockBadge(`agents.actions.${k}`)])
      ])
    )
  ]);
  enabledChk.addEventListener('change', () => { rows.hidden = !enabledChk.checked; });
  return settingsAccordion('Agent actions', 'Let agents with a write key act for their owner, within the owner’s own rights', [
    el('label', { class: 'tc-layout-show' }, [enabledChk, el('span', { text: 'Allow agent actions (write keys)' }), policyLockBadge('agents.writeEnabled')]),
    el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'An agent never does more than its owner could in Teamspace. Write keys last 1 or 7 days. Needs approval sends the action to an Admin first; every action shows in Activity with an Agent badge.' }),
    el('label', { class: 'tc-layout-show' }, [readOnlyChk, el('span', { text: 'All agents read-only (kill switch)' }), policyLockBadge('agents.readOnly')]),
    rows,
    el('div', { class: 'tc-btn-group' }, [
      el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: 'Agent requests', onClick: () => openAgentRequestsDrawer() }),
      el('button', {
        type: 'button',
        class: 'tc-pill-cta tc-btn-sm',
        text: 'Save agent actions',
        disabled: repoReadOnly(),
        onClick: (ev) =>
          saveConfigPatch(
            { agents: { writeEnabled: enabledChk.checked, readOnly: readOnlyChk.checked, actions: Object.fromEntries(Object.entries(selects).map(([k, s]) => [k, s.value])) } },
            { control: ev.currentTarget, saved: readOnlyChk.checked ? 'All agents are read-only' : 'Agent actions saved' }
          )
      })
    ])
  ], { open: false });
}

/** Approval queue and recent agent actions: Admins see all and approve or deny; others see their own keys'. */
export function openAgentRequestsDrawer() {
  const { el, ui, emptyView, api, showToast, openDrawer, formatRelativeTime, isAdmin } = h;
  openDrawer('agent-requests', 'Agent requests', 'Agent actions waiting for approval, and what agents did', 460, async (body) => {
    const wrap = el('div', { class: 'tc-activity-list', 'aria-busy': 'true' });
    body.append(wrap);
    async function load() {
      let data;
      try {
        data = await api('/api/agent-requests');
      } catch (err) {
        wrap.replaceChildren(ui.errorState({ compact: true, title: 'Couldn’t load agent requests', text: err.message, onRetry: load }));
        return;
      }
      wrap.textContent = '';
      wrap.removeAttribute('aria-busy');
      const admin = isAdmin();
      const act = (label, fn, cls = 'tc-btn-subtle tc-btn-xs') =>
        el('button', {
          type: 'button',
          class: cls,
          text: label,
          onClick: async (ev) => {
            const btn = ev.currentTarget;
            btn.disabled = true;
            try {
              await fn();
              await load();
            } catch (err) {
              showToast(err.message);
              btn.disabled = false;
            }
          }
        });
      const pending = data.requests.filter((r) => r.status === 'pending');
      wrap.append(el('h3', { class: 'tc-settings-section-title', text: `Waiting (${pending.length})` }));
      if (!pending.length) wrap.append(emptyView('agentRequestsPending'));
      for (const r of pending) {
        wrap.append(
          el('div', { class: 'tc-activity-row' }, [
            el('strong', { style: 'font-size:0.85rem;', text: r.describe }),
            el('div', { class: 'tc-muted-sm', text: [r.agent?.label, r.ownerName || r.ownerEmail, `expires ${new Date(r.expiresAt).toLocaleDateString()}`].filter(Boolean).join(' · ') }),
            admin
              ? el('div', { class: 'tc-btn-group' }, [
                  act('Approve', () => api(`/api/agent-requests/${encodeURIComponent(r.id)}/approve`, { method: 'POST', body: '{}' }).then(() => showToast('Approved and applied')), 'tc-pill-cta tc-btn-xs'),
                  act('Deny', () => api(`/api/agent-requests/${encodeURIComponent(r.id)}/deny`, { method: 'POST', body: '{}' }).then(() => showToast('Denied')))
                ])
              : null
          ])
        );
      }
      const decided = data.requests.filter((r) => r.status !== 'pending').slice(0, 15);
      if (decided.length) {
        wrap.append(el('h3', { class: 'tc-settings-section-title', text: 'Decided' }));
        for (const r of decided) {
          wrap.append(el('div', { class: 'tc-activity-row' }, [
            el('span', { style: 'font-size:0.84rem;', text: `${r.describe}: ${r.status}` }),
            el('div', { class: 'tc-muted-sm', text: [r.agent?.label, r.decidedBy ? `by ${r.decidedBy}` : '', r.decidedAt ? formatRelativeTime(r.decidedAt) : ''].filter(Boolean).join(' · ') })
          ]));
        }
      }
      wrap.append(el('h3', { class: 'tc-settings-section-title', text: 'Recent agent actions' }));
      if (!data.actions.length) wrap.append(emptyView('agentActions'));
      for (const a of data.actions) {
        const note = a.undoneAt ? ' (undone)' : a.outcome === 'failed' ? ' (failed)' : a.outcome === 'pending-review' ? ' (pull request)' : '';
        wrap.append(el('div', { class: 'tc-activity-row' }, [
          el('span', { style: 'font-size:0.84rem;', text: `${a.describe}${note}` }),
          el('div', { class: 'tc-muted-sm', text: [a.agent?.label, a.ownerName || a.ownerEmail, formatRelativeTime(a.at)].filter(Boolean).join(' · ') }),
          a.undoable ? act('Undo', () => api(`/api/agent-actions/${encodeURIComponent(a.id)}/undo`, { method: 'POST', body: '{}' }).then(() => showToast('Undone'))) : null
        ]));
      }
    }
    await load();
  });
}

/** Key type picker for the MCP key form: read-only (default) or write (agent actions, 1 or 7 days). */
export function keyAccessField() {
  const { el } = h;
  const sel = el('select', { class: 'tc-select', 'aria-label': 'Key type' }, [
    el('option', { value: 'read', text: 'Read-only', selected: true }),
    el('option', { value: 'write', text: 'Write: agent actions (1 or 7 days)' })
  ]);
  const field = el('div', { class: 'tc-field' }, [el('label', { class: 'tc-label', text: 'Key type' }), sel]);
  return { field, sel };
}
