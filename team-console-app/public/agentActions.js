// Governed agent write actions: Customize settings, the approval queue drawer, Activity badge and write keys.
// app.js passes its helpers in with initAgentUi(), so this module adds no globals of its own.

export const AGENT_ACTION_LABELS = {
  extend_self_destruct: 'Extend a self-destruct timer',
  start_project_from_team_catalog: 'Start a project from the team catalog',
  add_team_note: 'Add to team notes',
  propose_skill: 'Propose a team skill (always reviewed)',
  pin_project_output: 'Pin or unpin a project output',
  reorder_apps: "Reorder the owner's own apps",
  post_broadcast: 'Post a broadcast banner (Admin-owned keys only)',
  clear_broadcast: 'Clear the broadcast banner (Admin-owned keys only)'
};
// How the settings list them: short groups, in the order people meet them.
export const AGENT_ACTION_GROUPS = [
  ['Projects', ['start_project_from_team_catalog', 'extend_self_destruct', 'pin_project_output']],
  ['Notes and skills', ['add_team_note', 'propose_skill']],
  ['Apps and broadcasts', ['reorder_apps', 'post_broadcast', 'clear_broadcast']]
];
const MODES = [
  ['allowed', 'Allowed'],
  ['approval', 'Needs approval'],
  ['off', 'Off']
];

let h = null;
export function initAgentUi(helpers) {
  h = helpers;
}

// Actions that create real IBM Cloud resources or post to everyone: worth "Needs approval" while a team tests.
export const HIGH_IMPACT_ACTIONS = ['start_project_from_team_catalog', 'post_broadcast', 'clear_broadcast'];

// Set by the Customize next-steps button: the Connect your agent view opens with a write key selected.
let preferWriteKey = false;

/** "Agent" badge for an Activity entry made by an agent (with its label and trace ids in the tooltip). */
export function agentBadge(agent) {
  if (!agent) return null;
  const tip = [agent.label, agent.clientName, agent.agentId ? `agent ${agent.agentId}` : '', agent.traceparent ? `traceparent ${agent.traceparent}` : '', agent.approvedBy ? `approved by ${agent.approvedBy}` : '']
    .filter(Boolean)
    .join(' · ');
  // The client (Claude Code, Cursor, IBM Bob, ...) as a Carbon icon; the label stays in text.
  const client = h.agentClientFor(agent.clientName, agent.label);
  return h.agentClientTag(client, { name: `Agent: ${agent.label || 'agent'}`, title: tip, className: 'tc-tag tc-tag-blue' });
}

/** Customize → AI: master switch, kill switch and a mode per action (each lockable by fleet_policy). */
export function agentActionsSettings(cfg, { settingsAccordion }) {
  const { el, ui, saveConfigPatch, policyLocked, policyLockBadge, repoReadOnly } = h;
  const a = cfg.agents || {};
  const enabledRow = ui.switchField({
    label: 'Allow agent actions (write keys)',
    help: 'An agent never does more than its owner could in Workplane. Write keys last 1 or 7 days. Needs approval sends the action to an Admin first; every action shows in Activity with an Agent badge.',
    checked: a.writeEnabled === true,
    disabled: policyLocked('agents.writeEnabled') || repoReadOnly(),
    badge: policyLockBadge('agents.writeEnabled')
  });
  const readOnlyRow = ui.switchField({
    label: 'All agents read-only (kill switch)',
    checked: a.readOnly === true,
    disabled: policyLocked('agents.readOnly') || repoReadOnly(),
    badge: policyLockBadge('agents.readOnly')
  });
  const enabledChk = enabledRow.input;
  const readOnlyChk = readOnlyRow.input;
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
  // One grid for every group: text left, equal selects in one column on the right. What a label adds in brackets, and the
  // lock, sit under the text, so nothing ever moves a select.
  const rows = el('div', { class: 'tc-agent-modes', hidden: !enabledChk.checked }, AGENT_ACTION_GROUPS.map(([title, keys]) =>
    el('div', { class: 'tc-agent-mode-group', role: 'group', 'aria-label': title }, [
      el('div', { class: 'tc-agent-mode-title', text: title }),
      ...keys.map((k) => {
        const [, name, note] = AGENT_ACTION_LABELS[k].match(/^(.*?)(?: \((.+)\))?$/);
        const lock = policyLockBadge(`agents.actions.${k}`);
        return el('div', { class: 'tc-agent-mode' }, [
          el('div', { class: 'tc-agent-mode-text' }, [
            el('span', { text: name }),
            note ? el('span', { class: 'tc-muted-sm', text: note.charAt(0).toUpperCase() + note.slice(1) }) : null,
            lock ? el('span', { class: 'tc-agent-mode-lock' }, [lock]) : null
          ]),
          selects[k]
        ]);
      })
    ])
  ));
  enabledChk.addEventListener('change', () => { rows.hidden = !enabledChk.checked; });

  // Next steps: shown when an Admin turns writes on or changes a mode; dismissible, back on the next change.
  const nextSteps = el('div', { class: 'tc-agent-next', 'aria-live': 'polite' });
  const keyStatus = el('div', { class: 'tc-muted-sm tc-agent-key-status', hidden: true });
  let writeKeys = null;
  function paintKeyStatus() {
    keyStatus.hidden = !(enabledChk.checked && writeKeys === 0);
    keyStatus.textContent = 'No write keys yet';
  }
  if (h.api) {
    h.api('/api/mcp-tokens')
      .then((r) => { writeKeys = (r.tokens || []).filter((t) => t.active && t.access === 'write').length; paintKeyStatus(); })
      .catch(() => {});
  }
  function drawNextSteps() {
    nextSteps.textContent = '';
    paintKeyStatus();
    if (!enabledChk.checked) return;
    const dismiss = () => el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: 'Dismiss', onClick: (e) => e.currentTarget.closest('.tc-info-callout')?.remove() });
    nextSteps.append(ui.notice({
      title: 'Next: give an agent a write key',
      text: 'Agents still use read-only keys. Create a write key in Work with AI → Connect (1 or 7 days) and give it to your agent.',
      children: [el('div', { class: 'tc-btn-group' }, [
        el('button', {
          type: 'button',
          class: 'tc-pill-cta tc-btn-xs',
          text: 'Create a write key',
          onClick: () => { preferWriteKey = true; h.openConnectAiDrawer?.('connect'); }
        }),
        dismiss()
      ])]
    }));
    const risky = HIGH_IMPACT_ACTIONS.filter((k) => selects[k]?.value === 'allowed' && !selects[k].disabled);
    if (risky.length) {
      nextSteps.append(ui.notice({
        tone: 'warning',
        title: 'Test with approvals first',
        text: "Consider 'Needs approval' for actions that create IBM Cloud resources or post to everyone while you test.",
        children: [el('div', { class: 'tc-btn-group' }, [
          el('button', {
            type: 'button',
            class: 'tc-btn-subtle tc-btn-xs',
            text: 'Use Needs approval',
            onClick: () => {
              for (const k of risky) selects[k].value = 'approval';
              drawNextSteps();
            }
          }),
          dismiss()
        ])]
      }));
    }
  }
  enabledChk.addEventListener('change', drawNextSteps);
  for (const sel of Object.values(selects)) sel.addEventListener('change', drawNextSteps);
  paintKeyStatus();

  return settingsAccordion('Agent actions', 'Let agents with a write key act for their owner, within the owner’s own rights', [
    enabledRow,
    keyStatus,
    readOnlyRow,
    rows,
    nextSteps,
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
      wrap.replaceChildren(ui.skeletonList({ rows: 3 }));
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
            // Why it expired (timed out, or the key that asked was revoked or expired) or why it failed.
            r.statusMessage || r.error ? el('div', { class: 'tc-muted-sm', text: r.statusMessage || r.error }) : null,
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
let keyFieldSeq = 0;
export function keyAccessField() {
  const { el } = h;
  const write = preferWriteKey;
  preferWriteKey = false;
  const sel = el('select', { class: 'tc-select', id: `tc-key-type-${++keyFieldSeq}` }, [
    el('option', { value: 'read', text: 'Read-only', selected: !write }),
    el('option', { value: 'write', text: 'Write: agent actions (1 or 7 days)', selected: write })
  ]);
  const field = el('div', { class: 'tc-field' }, [el('label', { class: 'tc-label', for: sel.id, text: 'Key type' }), sel]);
  return { field, sel };
}
