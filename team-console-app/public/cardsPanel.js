// The Cards panel: pick cards for Home, and, for Admins, switch them on or off, add the team's own and see their JSON.
// It opens from the / menu in Ask, and from Home while there are chips. Members can use it, and it works with AI turned off.
import { alarmsOnAny, builtPhrase, PHRASE_FORMS, phraseProblems } from './cardPhrases.js';
import { CARD_LIMITS, CARD_SOURCES, CARD_STATES, CARD_TYPES, chipOf, cardNameFrom, cardProblems, fieldsOf, RULE_OPS } from './cardTypes.js';
import { afterTeamSave, cardState, cardView, isPinned, isTeamPinned, loadCardList, loadHomeCards, onTeamHome, setPin, setTeamPin } from './cards.js';

let h = null;
export function initCardsPanel(helpers) {
  h = helpers;
}

const CLEAN = (card) => JSON.parse(JSON.stringify(card)); // drops undefined keys
export const cardJson = (card) => JSON.stringify(CLEAN(card), null, 2);

/** Ask the server for a card's { result, chip } without saving it. Throws with its plain-words problem. */
export const previewCard = (card) => h.api('/api/cards/preview', { method: 'POST', body: JSON.stringify({ card: CLEAN(card) }) });

/** What Home would show of a card in a preview: its chip, or why there's none. A micro card is its own chip. */
const homePreview = (card, chip) => (card.type === 'micro' ? null : h.el('div', {}, [h.el('p', { class: 'tc-muted-sm', text: chip ? 'On Home it’s this chip:' : 'For Ask only: without state rules it has no chip for Home.' }), chip ? cardView(chip, { still: true }) : null]));

/** Who can keep a new card where: Admins for the team (a pull request when cards-content is governed), everyone for themselves. */
export const canSaveForTeam = () => h.isAdmin() && !h.repoReadOnly();
/** Why this card's chip can't go on everyone's Home with the save, or '' when it can. */
function noTeamPin(card) {
  if (!chipOf(card)) return 'It has no chip, so it’s saved to Ask and Choose cards only.';
  if (h.policyLocked('cards.teamPins')) return 'The platform team sets everyone’s Home, so this is saved to Ask and Choose cards only.';
  const pins = cardState.list?.pins.team || [];
  return pins.length >= CARD_LIMITS.pins && !pins.some((p) => p.card === cardNameFrom(card.title)) ? `Everyone’s Home has its ${CARD_LIMITS.pins} chips, so this is saved to Ask and Choose cards only.` : '';
}
/** Save a card for the team and put its chip on everyone's Home, as one change: both now, or both in one pull request. */
export async function saveForTeam(card, { replaces = '' } = {}) {
  const name = replaces || cardNameFrom(card.title);
  if (!name) throw new Error('Give the card a title with at least one letter or digit.');
  const pin = !noTeamPin(card);
  const r = await h.api(`/api/cards/${name}`, { method: 'PUT', body: JSON.stringify({ card: CLEAN(card), pin, ...(replaces ? { replace: true } : {}) }) });
  await h.afterRepoEdit(r);
  await afterTeamSave();
  return { name, pin, pending: r.pendingReview || null };
}
export async function keepForMe(card) {
  const own = cardState.list?.own || [];
  const r = await h.api('/api/me/cards', { method: 'PUT', body: JSON.stringify({ cards: [...own, CLEAN(card)] }) });
  if (cardState.list) cardState.list.own = r.cards;
  await loadHomeCards();
}
export async function dropOwn(index) {
  const own = (cardState.list?.own || []).filter((_, i) => i !== index);
  const r = await h.api('/api/me/cards', { method: 'PUT', body: JSON.stringify({ cards: own }) });
  if (cardState.list) cardState.list.own = r.cards;
  await loadHomeCards();
}

/** "Save for the team" and, when it has a chip, "Keep chip on my Home" for a card that isn't saved yet (the form, and a draft in Ask). */
export function saveButtons(getCard, { onSaved = null, replaces = '' } = {}) {
  const { el } = h;
  const run = async (btn, fn) => {
    btn.disabled = true;
    try {
      await fn();
    } catch (err) {
      h.showError(err);
    }
    btn.disabled = false;
  };
  const team = canSaveForTeam() ? el('button', { type: 'button', class: 'tc-pill-cta tc-btn-sm', text: 'Save for the team', onClick: (e) => run(e.currentTarget, async () => {
    const admins = getCard().visibility === 'admins';
    const { name, pin, pending } = await saveForTeam(getCard(), { replaces });
    const home = admins ? 'every Admin’s Home' : 'everyone’s Home';
    const said = pending ? `Pull request #${pending.number} saves this card. ${pin ? `It’s on ${home} once that’s merged.` : 'It’s in Ask once that’s merged.'}` : pin ? (admins ? `On ${home}` : onTeamHome()) : 'Saved to Ask and Choose cards';
    h.showToast(said, pin && !pending ? { action: { label: 'Undo', onClick: () => setTeamPin({ card: name }, false).catch(h.showError) } } : {});
    onSaved?.({ name, pending, said });
  }) }) : null;
  const mine = !chipOf(getCard()) ? null : el('button', { type: 'button', class: `${team ? 'tc-btn-subtle' : 'tc-pill-cta'} tc-btn-sm`, text: 'Keep chip on my Home', onClick: (e) => run(e.currentTarget, async () => {
    await keepForMe(getCard());
    h.showToast('Its chip is on your Home. Only you see it.');
    onSaved?.({ own: true, said: 'Kept on your Home.' });
  }) });
  if (!team && !mine) return el('p', { class: 'tc-muted-sm', text: 'Give it a chip to keep it on your Home. Only Admins save cards for the team.' });
  const note = team ? noTeamPin(getCard()) || `Saving it for the team puts its chip on ${getCard().visibility === 'admins' ? 'every Admin’s' : 'everyone’s'} Home, yours included.` : '';
  return el('div', {}, [el('div', { class: 'tc-cards-acts' }, [team, mine]), note ? el('p', { class: 'tc-muted-sm', text: note }) : null]);
}

export function openCardsPanel({ add = false, draft = null, name = '' } = {}) {
  const { el, ui } = h;
  h.openDrawer('cards', 'Cards', 'Small views of your team’s work. Ask shows them in full; Home shows their chips.', 460, async (body) => {
    const panel = el('div', { class: 'tc-cards-panel', 'aria-busy': 'true' }, [ui.skeletonList({ rows: 4 })]);
    body.append(panel);
    await loadCardList();
    panel.removeAttribute('aria-busy');
    if (!cardState.list) {
      panel.replaceChildren(ui.errorState({ compact: true, title: 'Couldn’t load cards', onRetry: () => openCardsPanel({ add, draft, name }) }));
      return;
    }
    const showList = () => drawList(panel, () => showForm());
    const showForm = (start = null) => drawForm(panel, start, showList, start === draft ? name : '');
    if (add || draft) showForm(draft);
    else showList();
  });
}

function drawList(panel, onAdd) {
  const { el, ui } = h;
  const admin = h.isAdmin();
  const list = cardState.list;
  const locked = h.policyLocked('cards.enabled');
  const pinsLocked = h.policyLocked('cards.teamPins');
  const readOnly = h.repoReadOnly();
  const redraw = async () => {
    await loadCardList();
    ui.keepView(panel, () => drawList(panel, onAdd));
  };
  const addBtn = list.enabled ? el('button', { type: 'button', class: 'tc-pill-cta tc-btn-sm', text: 'Add a card', onClick: onAdd }) : null;
  const master = admin ? ui.switchField({
    label: 'Show cards in Ask and chips on Home',
    checked: list.enabled,
    disabled: locked || readOnly,
    badge: h.policyLockBadge('cards.enabled'),
    onChange: async (on) => {
      await h.saveConfigPatch({ cards: { ...(h.state.config?.cards || {}), enabled: on } }, { key: 'cards', saved: on ? 'Cards are on' : 'Cards are off' });
      await loadHomeCards();
      await redraw();
    }
  }) : null;

  const item = (c) => {
    const pin = { card: c.name };
    const mine = isPinned(pin);
    const team = isTeamPinned(pin);
    const type = CARD_TYPES.find((t) => t.id === c.card.type)?.label || c.card.type;
    const jsonBox = el('div', { hidden: true }, [ui.codeBlock(cardJson({ ...c.card, enabled: c.enabled }))]);
    const act = (fn) => async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        await fn();
        await redraw();
      } catch (err) {
        h.showError(err);
        btn.disabled = false;
      }
    };
    return el('li', { class: 'tc-cards-item' }, [
      el('div', { class: 'tc-cards-item-head' }, [
        el('strong', { text: c.card.title }),
        el('span', { class: 'tc-muted-sm', text: [type, CARD_SOURCES[c.card.source].label, c.card.visibility === 'admins' ? 'Admins only' : '', c.starter ? '' : 'Your team’s'].filter(Boolean).join(' · ') })
      ]),
      admin ? ui.switchField({
        label: 'On',
        checked: c.enabled,
        disabled: readOnly || !list.enabled,
        onChange: async (on) => {
          try {
            h.afterRepoEdit(await h.api(`/api/cards/${c.name}/enabled`, { method: 'PUT', body: JSON.stringify({ enabled: on }) }));
            await loadHomeCards();
          } catch (err) {
            h.showError(err);
          }
          await redraw();
        }
      }) : null,
      el('div', { class: 'tc-cards-acts' }, [
        c.enabled && !c.pinnable ? el('span', { class: 'tc-muted-sm', text: 'For Ask only: no state rules, so no chip for Home' }) : null,
        c.enabled && c.pinnable && (mine || !team) ? el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', 'aria-label': `${mine ? 'Unpin chip from' : 'Pin chip to'} my Home: ${c.card.title}`, text: mine ? 'Unpin chip from my Home' : 'Pin chip to my Home', onClick: act(() => setPin(pin, !mine)) }) : null,
        team && !admin ? el('span', { class: 'tc-muted-sm', text: 'On everyone’s Home' }) : null,
        admin && c.enabled && c.pinnable ? el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', disabled: pinsLocked || readOnly, 'aria-label': `${team ? 'Take chip off' : 'Put chip on'} everyone’s Home: ${c.card.title}`, text: team ? 'Take chip off everyone’s Home' : 'Put chip on everyone’s Home', onClick: act(() => setTeamPin(pin, !team)) }) : null,
        admin ? ui.toggleButton({ labels: ['See JSON', 'Hide JSON'], className: 'tc-btn-subtle tc-btn-xs', onToggle: (open) => { jsonBox.hidden = !open; } }) : null,
        admin && !c.starter ? ui.confirmButton({ text: c.replaces ? 'Go back to Workplane’s' : 'Delete', confirmText: 'Click again to confirm', ariaLabel: `Delete ${c.card.title}`, disabled: readOnly, onConfirm: async () => {
          try {
            h.afterRepoEdit(await h.api(`/api/cards/${c.name}`, { method: 'DELETE' }));
            await loadHomeCards();
            await redraw();
          } catch (err) {
            h.showError(err);
          }
        } }) : null
      ]),
      jsonBox
    ]);
  };

  const own = list.own || [];
  panel.replaceChildren(
    ...[
      admin ? h.repoReadOnlyNotice() : null,
      master,
      addBtn ? el('div', {}, [addBtn]) : null,
      pinsLocked && admin ? el('p', { class: 'tc-muted-sm' }, ['Chips on everyone’s Home ', h.policyLockBadge('cards.teamPins')]) : null,
      list.cards.length ? el('ul', { style: 'margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:0.65rem;' }, list.cards.map(item)) : ui.emptyState({ compact: true, text: list.enabled ? 'Every card is switched off here. Admins turn them on.' : 'Cards are turned off in this Workplane.' }),
      own.length ? el('div', {}, [
        el('h3', { class: 'tc-settings-section-title', text: 'Chips only on my Home' }),
        el('ul', { style: 'margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:0.65rem;' }, own.map((card, i) => el('li', { class: 'tc-cards-item' }, [
          el('div', { class: 'tc-cards-item-head' }, [el('strong', { text: card.title }), el('span', { class: 'tc-muted-sm', text: CARD_TYPES.find((t) => t.id === card.type)?.label || '' })]),
          el('div', { class: 'tc-cards-acts' }, [ui.confirmButton({ text: 'Remove', confirmText: 'Click again to remove', ariaLabel: `Remove ${card.title}`, onConfirm: async () => { await dropOwn(i).catch(h.showError); await redraw(); } })])
        ])))
      ]) : null
    ].filter(Boolean)
  );
}

/** A drafted card in Ask: its live preview and the buttons that save it. Nothing is saved until one is pressed. */
export function chatDraft(draft) {
  const { el, ui } = h;
  const jsonBox = el('div', { hidden: true }, [ui.codeBlock(cardJson(draft.card))]);
  const acts = el('div', {}, [draft.saved ? el('p', { class: 'tc-muted-sm', text: draft.saved }) : saveButtons(() => draft.card, { onSaved: ({ said }) => {
    draft.saved = said;
    acts.replaceChildren(el('p', { class: 'tc-muted-sm', role: 'status', text: draft.saved }));
  } })]);
  return el('div', { class: 'tc-cards-preview', role: 'region', 'aria-label': `Draft card: ${draft.card.title}` }, [
    cardView(draft.result, { still: true }),
    homePreview(draft.card, draft.chip),
    acts,
    el('div', {}, [ui.toggleButton({ labels: ['See JSON', 'Hide JSON'], className: 'tc-btn-subtle tc-btn-xs', onToggle: (open) => { jsonBox.hidden = !open; } })]),
    jsonBox
  ]);
}

/** Add a card: every choice comes from the fixed types, sources and fields, with a live preview from real data. */
function drawForm(panel, start, onBack, name = '') {
  const { el, ui } = h;
  const d = {
    title: '', type: 'micro', source: 'projects', where: {}, days: 0, fields: [], measure: 'count', group: '', style: 'bar', sort: '', direction: 'asc', limit: 5,
    show: 'value', rules: [{ op: 'gte', n: '', state: 'bad', word: '' }, { op: 'gte', n: '', state: 'warning', word: '' }], otherState: 'neutral', otherWord: '', phrase: {}, empty: '', visibility: 'everyone', chip: false
  };
  if (start) Object.assign(d, fromCard(start, d));
  const root = el('form', { class: 'tc-cards-form', novalidate: '' });
  const preview = el('div', { class: 'tc-cards-preview', role: 'region', 'aria-label': 'Preview' });
  const jsonBox = el('div', { hidden: true });
  const dyn = el('div', { class: 'tc-cards-form' });
  let seq = 0;
  let timer = null;
  let good = null;
  const actions = el('div');
  // Only an Admin can change the team's card itself; anyone else's words make a card of their own.
  const replaces = name && canSaveForTeam() && cardState.list?.cards.some((c) => c.name === name) ? name : '';

  const card = () => toCard(d);
  const field = (label, control, help = '') => {
    const id = `tc-card-f${++seq}`;
    control.id = id;
    return el('div', { class: 'tc-field' }, [el('label', { class: 'tc-label', for: id, text: label }), control, help ? el('span', { class: 'tc-muted-sm', text: help }) : null]);
  };
  const select = (value, options, onChange) => {
    const s = el('select', { class: 'tc-select', onChange: (e) => { onChange(e.target.value); changed(); } }, options.map(([v, t]) => el('option', { value: v, text: t, selected: v === value ? 'selected' : null })));
    s.value = value;
    return s;
  };
  const input = (value, onInput, attrs = {}) => el('input', { class: 'tc-input', type: 'text', value, ...attrs, onInput: (e) => { onInput(e.target.value); changed(); } });
  const check = (label, on, onToggle, name = null) => el('label', { class: 'tc-layout-show' }, [el('input', { type: name ? 'radio' : 'checkbox', name, checked: on, onChange: (e) => { onToggle(e.target.checked); changed(); } }), el('span', { text: label })]);

  function changed() {
    drawPlaceholders();
    jsonBox.replaceChildren(ui.codeBlock(cardJson(card())));
    clearTimeout(timer);
    timer = setTimeout(run, 350);
  }
  /** The words Workplane uses where a phrase is left empty follow the filters. */
  const phraseInputs = {};
  function drawPlaceholders() {
    const c = card();
    if (!CARD_SOURCES[c.source]) return;
    for (const [form, box] of Object.entries(phraseInputs)) box.setAttribute('placeholder', builtPhrase(c)[form]);
  }
  async function run() {
    const c = card();
    const mine = JSON.stringify(c);
    good = null;
    const say = (text) => preview.replaceChildren(el('strong', { class: 'tc-label', text: 'Preview' }), el('p', { class: 'tc-cards-problem', role: 'status', text }));
    const problem = !c.title ? 'Give the card a title to see it.' : [...cardProblems(c), ...phraseProblems(c)][0];
    if (problem) {
      actions.replaceChildren();
      return say(typeof problem === 'string' ? problem : `Not ready yet: ${problem.path.slice(1).replace(/\//g, ' → ')} ${problem.message}.`);
    }
    try {
      const { result, chip } = await previewCard(c);
      if (JSON.stringify(card()) !== mine) return; // a newer edit is on its way
      good = c;
      preview.replaceChildren(el('strong', { class: 'tc-label', text: 'Preview, from your team’s data' }), cardView(result, { still: true }), ...[homePreview(c, chip), alarmsOnAny(c) ? el('p', { class: 'tc-cards-problem', text: 'This turns yellow or red as soon as there is one, and nothing narrows it to problems. Choose what to count above, or make that state neutral.' }) : null].filter(Boolean));
      actions.replaceChildren(saveButtons(() => good, { onSaved: onBack, replaces }));
    } catch (err) {
      if (JSON.stringify(card()) !== mine) return;
      actions.replaceChildren();
      say(err.message);
    }
  }

  function drawDynamic() {
    const fields = fieldsOf(d.source);
    const src = CARD_SOURCES[d.source];
    const filters = Object.entries(fields).filter(([, f]) => f.kind === 'enum' || f.kind === 'boolean');
    const numbers = Object.entries(fields).filter(([, f]) => f.kind === 'number');
    const parts = [];
    for (const [k, f] of filters) {
      if (f.kind === 'enum') {
        // One or more values; none ticked means anything.
        const has = () => [d.where[k] ?? []].flat();
        parts.push(el('fieldset', {}, [el('legend', { text: `Only where ${f.label.toLowerCase()} is` }), el('div', { class: 'tc-cards-checks' }, f.values.map((v) => check(v, has().includes(v), (on) => {
          const next = f.values.filter((x) => (x === v ? on : has().includes(x)));
          if (next.length) d.where[k] = next.length > 1 ? next : next[0];
          else delete d.where[k];
        })))]));
        continue;
      }
      parts.push(field(`Only where ${f.label.toLowerCase()} is`, select(d.where[k] === undefined ? '' : String(d.where[k]), [['', 'Anything'], ['true', 'Yes'], ['false', 'No']], (v) => {
        if (v === '') delete d.where[k];
        else d.where[k] = v === 'true';
      })));
    }
    // Text filters a draft came with, such as its region.
    for (const k of Object.keys(d.where).filter((x) => fields[x]?.kind === 'text')) parts.push(field(`Only where ${fields[k].label.toLowerCase()} is`, input(d.where[k], (v) => { if (v.trim()) d.where[k] = v.trim(); else delete d.where[k]; }, { maxlength: CARD_LIMITS.value })));
    if (src.time) parts.push(field(src.ahead ? 'In the next (days)' : 'From the last (days)', input(d.days || '', (v) => { d.days = Number(v) || 0; }, { type: 'number', min: 1, max: CARD_LIMITS.days, inputmode: 'numeric' }), 'Leave empty for all of them.'));
    if (d.type === 'micro' || d.type === 'number') parts.push(field('Figure', select(d.measure, [['count', 'How many there are'], ...numbers.map(([k, f]) => [k, `${f.label}${f.unit ? ` (${f.unit})` : ''}`])], (v) => { d.measure = v; })));
    if (d.type === 'list' || d.type === 'table') {
      parts.push(el('fieldset', {}, [el('legend', { text: 'Show' }), el('div', { class: 'tc-cards-checks' }, Object.entries(fields).map(([k, f]) => check(f.label, d.fields.includes(k), (on) => { d.fields = Object.keys(fields).filter((x) => (x === k ? on : d.fields.includes(x))); })))]));
      parts.push(field('Sort by', select(d.sort, [['', 'As it comes'], ...Object.entries(fields).map(([k, f]) => [k, f.label])], (v) => { d.sort = v; })));
      parts.push(field('Order', select(d.direction, [['asc', 'First to last'], ['desc', 'Last to first']], (v) => { d.direction = v; })));
      parts.push(field('Rows at most', input(d.limit, (v) => { d.limit = Number(v) || 0; }, { type: 'number', min: 1, max: CARD_LIMITS.rows })));
    }
    if (d.type === 'chart') {
      parts.push(field('Group by', select(d.group, [['', 'Choose one'], ...Object.entries(fields).filter(([, f]) => f.kind !== 'number').map(([k, f]) => [k, f.label])], (v) => { d.group = v; drawDynamic(); })));
      if (fields[d.group]?.kind === 'time') parts.push(field('Drawn as', select(d.style, [['bar', 'Bars'], ['line', 'A line']], (v) => { d.style = v; })));
    }
    const micro = d.type === 'micro';
    if (!micro) {
      if (d.type !== 'number') parts.push(field('When there’s nothing to show', input(d.empty, (v) => { d.empty = v; }, { maxlength: CARD_LIMITS.empty, placeholder: 'Nothing matches right now.' })));
      const toggle = check(d.type === 'number' ? 'Give it a chip for Home: its figure and a state' : 'Give it a chip for Home: how many there are, and a state', d.chip, (on) => { d.chip = on; drawDynamic(); });
      toggle.querySelector('input').id = 'tc-card-chip';
      parts.push(toggle);
    }
    if (micro) parts.push(el('fieldset', {}, [el('legend', { text: 'Show' }), ...[['state', 'The state only'], ['label', 'Title and state'], ['value', 'Title, figure and state']].map(([v, t]) => check(t, d.show === v, () => { d.show = v; }, 'tc-card-show'))]));
    if (micro || d.chip) {
      const states = Object.entries(CARD_STATES).map(([k, w]) => [k, `${k.charAt(0).toUpperCase()}${k.slice(1)} (${w})`]);
      parts.push(el('fieldset', {}, [
        el('legend', { text: 'States, checked in this order' }),
        ...d.rules.map((r, i) => el('div', { class: 'tc-cards-rule', role: 'group', 'aria-label': `Rule ${i + 1}` }, [
          field('When the figure is', select(r.op, Object.entries(RULE_OPS), (v) => { r.op = v; })),
          field('Number', input(r.n, (v) => { r.n = v; }, { type: 'number', step: 'any' })),
          field('show', select(r.state, states, (v) => { r.state = v; })),
          el('div'),
          field('with the word', input(r.word, (v) => { r.word = v; }, { maxlength: CARD_LIMITS.word, placeholder: CARD_STATES[r.state] }))
        ])),
        el('div', { class: 'tc-cards-rule', role: 'group', 'aria-label': 'Otherwise' }, [
          field('Otherwise show', select(d.otherState, states, (v) => { d.otherState = v; })),
          el('div'),
          field('with the word', input(d.otherWord, (v) => { d.otherWord = v; }, { maxlength: CARD_LIMITS.word, placeholder: CARD_STATES[d.otherState] }))
        ]),
        el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'A rule with no number is left out. When the data can’t be read, the card says Unknown.' })
      ]));
    }
    for (const form of PHRASE_FORMS) delete phraseInputs[form];
    if (micro || d.chip) {
      const box = (form, label) => {
        phraseInputs[form] = input(d.phrase[form] || '', (v) => { d.phrase[form] = v; }, { maxlength: CARD_LIMITS.phrase, autocomplete: 'off' });
        return field(label, phraseInputs[form]);
      };
      parts.push(el('fieldset', {}, [
        el('legend', { text: 'The words on its chip' }),
        box('one', 'For one'), box('many', 'For more'), box('none', 'For none'),
        el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'Write {n} where the number goes. Leave a box empty to use the words shown in it.' })
      ]));
    }
    if (canSaveForTeam()) parts.push(field('Who sees it', select(d.visibility, [['everyone', 'Everyone'], ['admins', 'Admins only']], (v) => { d.visibility = v; })));
    dyn.replaceChildren(...parts);
  }

  const resetFor = () => { d.where = {}; d.days = 0; d.fields = Object.keys(fieldsOf(d.source)).slice(0, 2); d.measure = 'count'; d.group = ''; d.sort = ''; };
  if (!start) resetFor();
  root.append(
    ui.backHeader({ title: replaces ? 'Edit the card' : 'Add a card', onBack }),
    field('Title', input(d.title, (v) => { d.title = v; }, { maxlength: CARD_LIMITS.title, autocomplete: 'off' })),
    field('Type', select(d.type, CARD_TYPES.map((t) => [t.id, `${t.label}: ${t.help}`]), (v) => { d.type = v; drawDynamic(); })),
    field('About', select(d.source, Object.entries(CARD_SOURCES).map(([k, s]) => [k, s.label]), (v) => { d.source = v; resetFor(); drawDynamic(); })),
    dyn,
    preview,
    actions,
    el('div', { class: 'tc-cards-acts' }, [ui.toggleButton({ labels: ['See JSON', 'Hide JSON'], className: 'tc-btn-subtle tc-btn-xs', onToggle: (open) => { jsonBox.hidden = !open; } })]),
    jsonBox
  );
  root.addEventListener('submit', (e) => e.preventDefault());
  drawDynamic();
  panel.replaceChildren(root);
  changed();
  root.querySelector('input')?.focus();
}

/** The form's choices as a card: only the keys that type uses. */
export function toCard(d) {
  const measured = d.type === 'micro' || d.type === 'number';
  const rows = d.type === 'list' || d.type === 'table';
  return CLEAN({
    title: d.title.trim(),
    type: d.type,
    source: d.source,
    where: Object.keys(d.where).length ? d.where : undefined,
    within: d.days > 0 && CARD_SOURCES[d.source].time ? { days: d.days } : undefined,
    measure: measured ? d.measure : undefined,
    fields: rows ? d.fields : d.type === 'micro' && d.show !== 'state' ? (d.show === 'value' ? ['label', 'value'] : ['label']) : undefined,
    group: d.type === 'chart' ? d.group : undefined,
    style: d.type === 'chart' ? (fieldsOf(d.source)[d.group]?.kind === 'time' ? d.style : 'bar') : undefined,
    sort: rows && d.sort ? { by: d.sort, direction: d.direction } : undefined,
    limit: rows && d.limit ? d.limit : undefined,
    states: d.type === 'micro' || d.chip ? d.rules.filter((r) => r.n !== '' && Number.isFinite(Number(r.n))).map((r) => ({ when: { [r.op]: Number(r.n) }, state: r.state, word: r.word.trim() || undefined })) : undefined,
    otherwise: d.type === 'micro' || d.chip ? { state: d.otherState, word: d.otherWord.trim() || undefined } : undefined,
    phrase: (d.type === 'micro' || d.chip) && PHRASE_FORMS.some((f) => d.phrase?.[f]?.trim()) ? Object.fromEntries(PHRASE_FORMS.filter((f) => d.phrase[f]?.trim()).map((f) => [f, d.phrase[f].trim()])) : undefined,
    empty: d.type !== 'micro' && d.type !== 'number' && d.empty.trim() ? d.empty.trim() : undefined,
    visibility: d.visibility === 'admins' ? 'admins' : undefined
  });
}

/** A card back into the form (a draft from Ask). What the form can't show is dropped; the JSON shows what's kept. */
export function fromCard(card, defaults) {
  const rules = (card.states || []).slice(0, 2).map((r) => { const [op, n] = Object.entries(r.when || {})[0] || ['gte', '']; return { op, n: String(n), state: r.state, word: r.word || '' }; });
  return {
    title: card.title || '', type: card.type || defaults.type, source: card.source || defaults.source, where: structuredClone(card.where || {}), phrase: { ...(card.phrase || {}) }, days: card.within?.days || 0,
    fields: card.type === 'micro' ? [] : [...(card.fields || [])], measure: card.measure || 'count', group: card.group || '', style: card.style || 'bar', sort: card.sort?.by || '', direction: card.sort?.direction || 'asc', limit: card.limit || 5,
    show: (card.fields || []).includes('value') ? 'value' : (card.fields || []).includes('label') ? 'label' : 'state',
    rules: [...rules, ...defaults.rules.slice(rules.length).map((r) => ({ ...r, n: '' }))],
    otherState: card.otherwise?.state || 'good', otherWord: card.otherwise?.word || '', empty: card.empty || '', visibility: card.visibility || 'everyone', chip: card.type !== 'micro' && Boolean(card.otherwise)
  };
}
