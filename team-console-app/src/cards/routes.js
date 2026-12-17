import { cardKey } from '../../public/cardPhrases.js';
import { cardNameFrom, chipOf, cleanPins, CARD_LIMITS, contradicts, filterProblems, filterText, isCardName, NO_CHIP, pinKey, pinsWithoutChip, withFilters } from '../../public/cardTypes.js';
import { httpError } from '../errors.js';
import { cardErrors } from '../repo/schemas.js';
import { cardsPrompt, DRAFT_PROMPT, readCards, readDraft, savable, skillCardsPrompt, tidyCard, wordsAround } from './ask.js';
import { mockAnswer, mockDraft } from './demo.js';
import { answerInWords, fits, isStub, MAX_QUESTION, projectsInWords, readQuestion, TEXT_ONLY, wordsPrompt } from './question.js';
import { sureCard, sureWords } from './rules.js';
import { runCard } from './run.js';
import { createCardSources } from './sources.js';
import { STARTER_CARDS } from './starters.js';

/**
 * Cards over HTTP, and the one place that decides who sees which card. server.js hands every /api/cards* and
 * /api/me/card-pins request to `handle` and passes in the services it already has.
 */
export function createCards({ store, sources, managedEdit, withRepo, requireAdmin, requireFreshAdmin, now = () => Date.now() }) {
  const forViewer = createCardSources({ ...sources, now });
  const isAdmin = (session) => session?.role === 'admin';
  const featureOn = (cfg) => cfg.cards?.enabled !== false;
  const chipKey = (card) => cardKey(card) + JSON.stringify(card.phrase || '');
  const visible = (entry, session) => entry.card.visibility !== 'admins' || isAdmin(session);

  /** Cards this person can use now: switched on and meant for them. */
  async function usable(session, cfg) {
    if (!featureOn(cfg)) return {};
    return Object.fromEntries(Object.entries(await store.getAllCards()).filter(([, e]) => e.enabled && visible(e, session)));
  }

  const asProblem = (errors) => {
    const [e] = errors;
    return Object.assign(httpError(400, `This card doesn't work yet: ${e.path === '/' ? '' : `${e.path.slice(1).replace(/\//g, ' → ')} `}${e.message}.`), { errors });
  };

  /** One result for a card, with a pin's or a question's extra filters. */
  async function result(reader, name, card, filters = {}, opts = {}) {
    const narrowed = withFilters(card, filters);
    const extra = filterText(card.source, filters);
    const data = await reader(card.source);
    const at = { now: now(), ...(extra ? { extra: filters } : {}) };
    return {
      ...runCard(narrowed, data, { ...at, ...opts }),
      name,
      pinnable: Boolean(chipOf(card)),
      // The full card of a number or chart: the card itself, above the rows behind it.
      ...(opts.full && (card.type === 'number' || card.type === 'chart') ? { view: runCard(narrowed, data, at) } : {}),
      ...(extra ? { filters: extra } : {})
    };
  }
  /** What Home shows of a card: its chip, or null when it has none. */
  const chip = async (reader, name, card, filters) => (chipOf(card) ? result(reader, name, chipOf(card), filters) : null);

  /** Filters from a URL, a pin or the assistant, checked against the card; null when they don't fit it. */
  function filtersFor(card, { where, within } = {}) {
    const f = { ...(where && Object.keys(where).length ? { where } : {}), ...(within ? { within } : {}) };
    return filterProblems(card.source, f).length || contradicts(card, f.where) ? null : f;
  }

  /** Results for a list of { card, where, within }, skipping what's gone, switched off, or not for this person. */
  async function resultsFor(pins, cards, reader, show = result) {
    const out = await Promise.all(cleanPins(pins).map(async (pin) => {
      const entry = cards[pin.card];
      const filters = entry && filtersFor(entry.card, pin);
      return { pin, result: filters ? await show(reader, pin.card, entry.card, filters) : null };
    }));
    return out.filter((r) => r.result);
  }

  /** Home: chips only, whatever the pins say (a team file, an old pin or the fleet policy can't put a full card there). */
  async function home(session, cfg) {
    const [cards, prefs] = await Promise.all([usable(session, cfg), store.getUserPrefs(session.email)]);
    const reader = forViewer({ session, cfg });
    const team = await resultsFor(cfg.cards?.teamPins, cards, reader, chip);
    const keys = new Set(team.map((t) => pinKey(t.pin)));
    const mine = (await resultsFor(prefs.cardPins, cards, reader, chip)).filter((m) => !keys.has(pinKey(m.pin)));
    // Cards a person made for themselves: only ever read as them.
    // Once each: a card someone kept, and one of theirs the team later put on everyone's Home with the same words.
    const shown = new Set([...team, ...mine].map((t) => chipKey(withFilters(cards[t.pin.card].card, t.pin))));
    const kept = featureOn(cfg) ? prefs.ownCards.map((card, i) => ({ own: i, card })).filter(({ card }) => (card.visibility !== 'admins' || isAdmin(session)) && !shown.has(chipKey(card))) : [];
    const own = await Promise.all(kept.map(async (k) => ({ ...k, pin: { card: '' }, result: await chip(reader, '', k.card, {}) })));
    return { enabled: featureOn(cfg), cards: [...team.map((t) => ({ ...t, team: true })), ...mine, ...own] };
  }

  /** The team's chips this person may know of: a member never sees the names of cards for Admins, or of ones switched off. */
  async function teamPinsFor(session, cfg) {
    const pins = cleanPins(cfg.cards?.teamPins);
    if (isAdmin(session) || !pins.length) return pins;
    const mine = await usable(session, cfg);
    return pins.filter((p) => mine[p.card]);
  }
  /** The settings as a member gets them: without what those pins, or the Platform Team's defaults, would give away. */
  async function configForMember(cfg, session) {
    const { defaults: _defaults, ...fleetPolicy } = cfg.fleetPolicy || {};
    return { ...cfg, ...(cfg.cards ? { cards: { ...cfg.cards, teamPins: await teamPinsFor(session, cfg) } } : {}), ...(cfg.fleetPolicy ? { fleetPolicy } : {}) };
  }

  async function list(session, cfg) {
    const [all, prefs] = await Promise.all([store.getAllCards(), store.getUserPrefs(session.email)]);
    const shown = featureOn(cfg) || isAdmin(session) ? Object.entries(all).filter(([, e]) => visible(e, session) && (e.enabled || isAdmin(session))) : [];
    return {
      enabled: featureOn(cfg),
      cards: shown.map(([name, e]) => ({ name, card: e.card, pinnable: Boolean(chipOf(e.card)), enabled: e.enabled, starter: e.starter, replaces: !e.starter && Boolean(STARTER_CARDS[name]) })),
      pins: { mine: prefs.cardPins, team: await teamPinsFor(session, cfg) },
      own: prefs.ownCards
    };
  }

  function cardFrom(body) {
    const card = body?.card;
    const errors = cardErrors(card);
    if (errors.length) throw asProblem(errors);
    const { enabled: _enabled, $schema: _schema, ...rest } = card;
    return rest;
  }
  const nameFrom = (raw) => {
    const name = decodeURIComponent(raw);
    if (!isCardName(name)) throw httpError(400, 'A card name is 1 to 48 lowercase letters, digits or hyphens.');
    return name;
  };
  /** A card on everyone's Home keeps its chip: without one the team's pins would point at nothing to show. */
  function assertKeepsChip(name, before, after, cfg) {
    if ((before && !chipOf(before)) || (after && chipOf(after))) return;
    if (after && pinsWithoutChip(cfg.cards?.teamPins, { [name]: { card: after } }).length) throw httpError(400, `${after.title} is on everyone’s Home as a chip. Keep its state rules, or take it off everyone’s Home first.`);
  }
  const editAnswer = async (name, session) => {
    const e = (await store.getAllCards())[name];
    return { name, ...(e && visible(e, session) ? { card: e.card, enabled: e.enabled, starter: e.starter } : {}) };
  };

  /**
   * Save a team card, put its chip on everyone's Home, or both as one change: one save here, one commit or one pull
   * request in the team repo. Everything is checked first, so it never applies half.
   */
  async function saveForTeam({ session, cfg, name, card = null, pin = null }) {
    const before = cleanPins(cfg.cards?.teamPins);
    const adds = pin && !before.some((p) => pinKey(p) === pinKey(pin));
    const teamPins = adds ? [...before, pin] : before;
    const existing = (await store.getAllCards())[name];
    if (pin) {
      if (!chipOf(card || existing.card)) throw httpError(400, `${(card || existing.card).title} ${NO_CHIP}.`);
      if (existing && !existing.enabled) throw httpError(400, `${existing.card.title} is switched off. Turn it on first.`);
      if (teamPins.length > CARD_LIMITS.pins) throw httpError(400, `Everyone’s Home can have up to ${CARD_LIMITS.pins} chips. Take one off first.`);
    }
    const settings = { cards: { ...(cfg.cards || {}), teamPins } };
    // The platform team may have locked these (fleet_policy). Pins to the card being saved are checked above.
    if (adds) store.assertUnlocked(settings, cfg);
    if (!card && !adds) return { name, pinned: Boolean(pin), already: true };
    const edit = await managedEdit({
      session,
      what: adds ? `${card ? 'update' : 'show'} the ${name} card on everyone’s Home` : `update the ${name} card`,
      buildNext: async (model) => {
        if (card) model.cards[name] = { card, enabled: existing ? existing.enabled : true };
        if (adds) model.console = { ...model.console, cards: { ...(model.console.cards || {}), teamPins: cleanPins([...(model.console.cards?.teamPins || []), pin]) } };
        return model;
      },
      applyLocally: async () => {
        const saved = card ? await store.putCard(name, card) : { name, card: existing.card, enabled: existing.enabled };
        if (!adds) return saved;
        try {
          await store.updateConfig(settings);
        } catch (err) {
          if (card) await (existing && !existing.starter ? store.putCard(name, existing.card) : store.deleteCard(name));
          throw err;
        }
        return saved;
      },
      unchanged: async () => ({ name })
    });
    return withRepo({ ...edit.result, pinned: Boolean(pin) }, edit);
  }

  /** The pin that shows this card with one that's saved: itself, or another that counts the same. Null when there's none. */
  function pinFor(mine, { name = '', filters = {}, card }, team = false) {
    if (name && chipOf(mine[name].card)) return { card: name, ...filters };
    const key = cardKey(card);
    const same = Object.keys(mine).find((n) => chipOf(mine[n].card) && cardKey(mine[n].card) === key && (!team || mine[n].card.visibility !== 'admins'));
    return same ? { card: same } : null;
  }

  /** Where this card is on this person's Home already: 'team', 'mine' or ''. */
  async function placeOf(session, cfg, mine, card) {
    const key = cardKey(card);
    const prefs = await store.getUserPrefs(session.email);
    const at = (pins) => cleanPins(pins).some((p) => mine[p.card] && chipOf(mine[p.card].card) && filtersFor(mine[p.card].card, p) && cardKey(withFilters(mine[p.card].card, p)) === key);
    return at(cfg.cards?.teamPins) ? 'team' : at(prefs.cardPins) || prefs.ownCards.some((c) => cardKey(c) === key) ? 'mine' : '';
  }

  /**
   * One press in Ask: the card shown goes on this person's Home, or on everyone's. A saved card that counts the same thing
   * is used instead of making another, and a card with no chip gets one that counts it.
   */
  async function keep(session, cfg, body) {
    if (!featureOn(cfg)) throw httpError(403, 'Cards are turned off in this Workplane.');
    const team = body?.for === 'team';
    if (team) requireAdmin(session);
    const mine = await usable(session, cfg);
    const shown = cardAsked(body, mine);
    if (!shown) throw httpError(400, "That card isn't available any more. Ask again.");
    const card = cardFrom({ card: shown.card });
    const place = await placeOf(session, cfg, mine, card);
    if (place === 'team' || (place === 'mine' && !team)) return { on: place, already: true, title: card.title };
    const pin = pinFor(mine, shown, team);
    if (team) {
      if (pin) {
        if (mine[pin.card].card.visibility === 'admins') throw httpError(400, `${mine[pin.card].card.title} is for Admins only, so it can’t be on everyone’s Home.`);
        return { ...(await saveForTeam({ session, cfg, name: pin.card, pin })), on: 'team', title: mine[pin.card].card.title, pin };
      }
      const all = await store.getAllCards();
      const base = cardNameFrom(card.title) || card.source;
      let name = base;
      for (let n = 2; all[name] || !isCardName(name); n += 1) name = `${base.slice(0, 44).replace(/-+$/, '')}-${n}`;
      return { ...(await saveForTeam({ session, cfg, name, card, pin: { card: name } })), on: 'team', title: card.title, pin: { card: name } };
    }
    const prefs = await store.getUserPrefs(session.email);
    if (pin) {
      if (prefs.cardPins.length >= CARD_LIMITS.pins) throw httpError(400, `You can pin up to ${CARD_LIMITS.pins} cards. Unpin one first.`);
      await store.updateUserPrefs(session.email, { cardPins: [...prefs.cardPins, pin] });
      return { on: 'mine', title: mine[pin.card].card.title, pin };
    } else {
      if (prefs.ownCards.length >= CARD_LIMITS.own) throw httpError(400, `You can keep up to ${CARD_LIMITS.own} cards of your own. Remove one first, in Choose cards.`);
      await store.updateUserPrefs(session.email, { ownCards: [...prefs.ownCards, card] });
    }
    return { on: 'mine', title: card.title, own: prefs.ownCards.length };
  }

  /** The card a page says it's showing, checked again: { card } for a new one, with { name, filters } for a saved one. Null when it doesn't hold up. */
  function cardAsked(asked, mine) {
    if (asked?.name) {
      const entry = Object.hasOwn(mine, asked.name) ? mine[asked.name] : null;
      const filters = entry && filtersFor(entry.card, asked.filters || {});
      return filters ? { name: asked.name, filters, card: savable(entry.card, filters) } : null;
    }
    return asked?.card && !cardErrors(asked.card).length ? { card: savable(asked.card) } : null;
  }

  /** Returns the JSON to send, or undefined when the request isn't about cards. */
  async function handle({ pathname, method, url, session, readBody }) {
    if (!/^\/api\/(?:cards(?:\/|$)|me\/(?:card-pins|cards)$)/.test(pathname)) return undefined;
    const cfg = await store.getConfig();

    if (pathname === '/api/cards' && method === 'GET') return list(session, cfg);
    if (pathname === '/api/cards/home' && method === 'GET') return home(session, cfg);

    // Try a card that isn't saved. It reads only what this person may see, so members can try one too.
    if (pathname === '/api/cards/preview' && method === 'POST') {
      if (!featureOn(cfg)) throw httpError(403, 'Cards are turned off in this Workplane.');
      const body = await readBody();
      const card = cardFrom(body);
      const reader = forViewer({ session, cfg });
      return { result: await result(reader, '', card, {}, { full: body.full === true }), chip: await chip(reader, '', card, {}) };
    }

    if (pathname === '/api/cards/keep' && method === 'POST') return keep(session, cfg, await readBody());

    // A person's own pins: their Home only, never the repo.
    if (pathname === '/api/me/card-pins' && method === 'PUT') {
      const asked = (await readBody())?.pins;
      if (!Array.isArray(asked)) throw httpError(400, 'pins must be a list.');
      if (asked.length > CARD_LIMITS.pins) throw httpError(400, `You can pin up to ${CARD_LIMITS.pins} cards. Unpin one first.`);
      const cards = await usable(session, cfg);
      const before = new Set((await store.getUserPrefs(session.email)).cardPins.map((p) => JSON.stringify(p)));
      for (const p of cleanPins(asked)) {
        // A pin kept from before may be for a card that's off right now; a new one must work.
        if (before.has(JSON.stringify(p))) continue;
        if (!cards[p.card] || !filtersFor(cards[p.card].card, p)) throw httpError(400, "That card can't be pinned: it isn't available to you, or its filters don't fit it.");
        if (!chipOf(cards[p.card].card)) throw httpError(400, `${cards[p.card].card.title} ${NO_CHIP}.`);
      }
      return { pins: (await store.updateUserPrefs(session.email, { cardPins: asked })).cardPins };
    }

    if (pathname === '/api/me/cards' && method === 'PUT') {
      const asked = (await readBody())?.cards;
      if (!Array.isArray(asked)) throw httpError(400, 'cards must be a list.');
      if (asked.length > CARD_LIMITS.own) throw httpError(400, `You can keep up to ${CARD_LIMITS.own} cards of your own. Remove one first.`);
      const own = asked.map((card) => cardFrom({ card }));
      const flat = own.find((card) => !chipOf(card));
      if (flat) throw httpError(400, `${flat.title} ${NO_CHIP}.`);
      return { cards: (await store.updateUserPrefs(session.email, { ownCards: own })).ownCards };
    }

    const dataMatch = pathname.match(/^\/api\/cards\/([^/]+)\/data$/);
    if (dataMatch && method === 'GET') {
      const name = nameFrom(dataMatch[1]);
      const entry = (await usable(session, cfg))[name];
      if (!entry) throw httpError(404, "That card isn't available.");
      let asked;
      try {
        asked = JSON.parse(url.searchParams.get('filters') || '{}');
      } catch {
        throw httpError(400, 'filters must be JSON.');
      }
      const filters = filtersFor(entry.card, asked || {});
      if (!filters) throw httpError(400, "Those filters don't fit this card.");
      return { result: await result(forViewer({ session, cfg }), name, entry.card, filters, { full: url.searchParams.get('full') === '1' }) };
    }

    const enabledMatch = pathname.match(/^\/api\/cards\/([^/]+)\/enabled$/);
    if (enabledMatch && method === 'PUT') {
      requireAdmin(session);
      const name = nameFrom(enabledMatch[1]);
      const enabled = (await readBody())?.enabled === true;
      const edit = await managedEdit({
        session,
        what: `${enabled ? 'turn on' : 'turn off'} the ${name} card`,
        buildNext: async (model) => {
          if (!model.cards[name]) throw httpError(404, `Card not found: ${name}`);
          model.cards[name] = { ...model.cards[name], enabled };
          return model;
        },
        applyLocally: () => store.setCardEnabled(name, enabled),
        unchanged: () => editAnswer(name, session)
      });
      return withRepo(edit.result, edit);
    }

    const cardMatch = pathname.match(/^\/api\/cards\/([^/]+)$/);
    if (cardMatch && method === 'PUT') {
      requireAdmin(session);
      const name = nameFrom(cardMatch[1]);
      const body = await readBody();
      const card = cardFrom(body);
      const existing = (await store.getAllCards())[name];
      // "Add" must not replace a card by accident; the form says so and asks for another name.
      if (existing && body.replace !== true) throw httpError(409, `There's already a card called ${name}. Choose another title.`);
      assertKeepsChip(name, existing?.card, card, cfg);
      return saveForTeam({ session, cfg, name, card, pin: body.pin === true ? { card: name } : null });
    }
    if (cardMatch && method === 'DELETE') {
      requireFreshAdmin(session);
      const name = nameFrom(cardMatch[1]);
      const entry = (await store.getAllCards())[name];
      if (!entry) throw httpError(404, `Card not found: ${name}`);
      if (entry.starter) throw httpError(400, 'Cards that come with Workplane can be switched off, not deleted.');
      assertKeepsChip(name, entry.card, STARTER_CARDS[name], cfg);
      const edit = await managedEdit({
        session,
        what: `delete the ${name} card`,
        buildNext: async (model) => {
          delete model.cards[name];
          return model;
        },
        applyLocally: () => store.deleteCard(name),
        unchanged: async () => ({ ok: true, name })
      });
      return withRepo(edit.result, edit);
    }
    throw httpError(404, 'API route not found.');
  }

  /**
   * Cards around one question in Ask. Returns `above` (the cards a skill names, shown even when Ask can't run; ones that
   * are gone, off or not for this person are left out) and `finish(send)`, which answers by itself, with no tokens, when the
   * rules are sure of the question. Otherwise it asks once through `send`, checks what came back and adds { cards } or
   * { draft } to the answer. `last` is the card on screen, for a follow-up that changes it. `attached` and `mentioned` say
   * that the question came with files or "@" mentions, which need the model.
   */
  async function forQuestion({ session, cfg, skill = null, plain = false, attached = false, mentioned = false, prompt = '', last = null, history = [], ctx = {} }) {
    if (!skill && prompt.trim().length > MAX_QUESTION) throw httpError(400, `Prompt is too long (max ${MAX_QUESTION.toLocaleString('en-US')} characters).`);
    const mine = await usable(session, cfg);
    const reader = forViewer({ session, cfg });
    const makes = skill?.fallbackMode === 'card_form';
    const above = (await resultsFor((skill?.cards || []).map((card) => ({ card })), mine, reader)).map((r) => r.result);
    const open = !skill && !plain && !attached;
    const before = open && last ? cardAsked(last, mine)?.card || null : null;
    const q = open ? readQuestion(prompt, { projects: ctx.projects || [], last: before, history }) : null;
    // Owners aren't in the assistant's workspace state, so a question about them, or about one project, reads them here.
    const owned = open && (q.named.length || q.topics.length) && ctx.projects?.length ? await sources.listProjects().catch(() => null) : null;
    const facts = owned || (open && (q.named.length || q.topics.length) && ctx.projects) || [];
    const picks = open && featureOn(cfg) && !q.words;
    const sure = open && featureOn(cfg) && !mentioned ? sureCard(q, before, history) : null;
    const known = sure && tidyCard(sure, prompt);
    if (known?.card?.source === 'deploys') known.notes.push('Only deploys started in Workplane are counted.');
    const told = open && !mentioned && owned ? sureWords(q, owned) : null;
    const words = open && !picks && !TEXT_ONLY.test(q.text) && (q.named.length || q.topics.length) ? wordsPrompt(q, facts) : '';
    const context = makes
      ? { cardsPrompt: DRAFT_PROMPT, mockCards: mockDraft }
      : skill ? { cardsPrompt: skillCardsPrompt(above) } : { ...(picks ? { cardsPrompt: cardsPrompt(mine, q.followUp ? before : null) } : words ? { cardsPrompt: words } : {}), ...(open && (q.named.length || q.topics.length) ? { asksAbout: q.topics.some((t) => t.id === 'services') ? 'services' : 'project' } : {}), ...(open ? { mockCards: () => mockAnswer(q, { ...ctx, projects: facts }) } : {}) };

    /** The answer with these cards: the words around them, and nothing left to press. */
    async function withCards(picked, text = '', byRule = false) {
      const shown = await Promise.all(picked.map(async (pick) => {
        const card = savable(pick.card || mine[pick.name].card, pick.filters);
        const r = pick.name ? { ...(await result(reader, pick.name, mine[pick.name].card, pick.filters)), asked: pick.filters } : { ...(await result(reader, '', pick.card)), draft: pick.card };
        // The chip it would be on Home, which may be a saved card's that counts the same.
        const pin = pinFor(mine, { ...pick, card });
        const asChip = pin ? await chip(reader, pin.card, mine[pin.card].card, { where: pin.where, within: pin.within }) : await chip(reader, '', card, {});
        return { own: card, chip: byRule ? await chip(reader, '', card, {}) : asChip, result: { ...r, chip: asChip, card, on: await placeOf(session, cfg, mine, card) } };
      }));
      return { reply: wordsAround(text, shown, picked.flatMap((p) => p.notes)), cards: shown.map((s) => s.result), actions: [] };
    }

    async function finish(send) {
      if (known?.card || told) {
        return { ...(known?.card ? await withCards([known], '', true) : { reply: told.reply, actions: [{ type: 'external', label: 'Open in IBM Cloud', url: told.project.consoleUrl || 'https://cloud.ibm.com/projects' }] }), modelUsed: 'none', usage: null, allowance: await sources.allowance(session.email, cfg) };
      }
      const answer = await send(context);
      if (makes) return { ...answer, ...(await draftAnswer(answer.reply, reader, cfg, prompt)) };
      const read = readCards(answer.reply, { cards: mine, filtersFor, prompt, attached, last: before, ...(q ? { q } : {}) });
      if (above.length || !open) return { ...answer, ...(read.bad || read.picks.length ? { reply: read.text || 'That answer came back incomplete. Ask again.' } : {}), ...(above.length ? { cards: above } : {}) };
      const asked = read.picks.length;
      read.picks = featureOn(cfg) ? read.picks.filter((pick) => fits(savable(pick.card || mine[pick.name].card, pick.filters), q, before)) : [];
      if (!read.picks.length) {
        if (!asked && !read.bad) return answer;
        // No card to show, or not one that answers this: what was said stays if it says something by itself.
        const held = { ...ctx, projects: facts.length ? facts : ctx.projects };
        return { ...answer, reply: (isStub(read.text) ? '' : read.text) || answerInWords(q, held) || projectsInWords(q, held) || (asked ? 'I couldn’t find that in what Workplane holds. Open the project in [IBM Cloud Projects](https://cloud.ibm.com/projects) for its details.' : 'I couldn’t put a card together for that. Try naming what you want to see: projects, deploys, changes, notices, timers, templates or the AI allowance.') };
      }
      return { ...answer, ...(await withCards(read.picks, read.text)) };
    }
    return { above, finish };
  }

  async function draftAnswer(reply, reader, cfg, prompt) {
    const form = (draft) => [{ type: 'open-card-form', label: draft ? 'Change it in the form' : 'Open the form', ...(draft ? { draft } : {}) }];
    if (!featureOn(cfg)) return { reply: 'Cards are turned off in this Workplane.', actions: [] };
    const read = readDraft(reply, prompt);
    if (read.card) return { reply: [`Here's a draft of **${read.card.title}**, with your team's data.`, ...read.notes, 'Nothing is saved until you choose to.'].join(' '), draft: { card: read.card, result: await result(reader, '', read.card), chip: await chip(reader, '', read.card, {}) }, actions: form(read.card) };
    if (read.errors) return { reply: `That draft doesn't work yet:\n\n${read.errors.map((e) => `- ${e}`).join('\n')}\n\nSay it another way, or build it in the form.`, actions: form(null) };
    return { reply: String(reply || '').slice(0, 600) || "I couldn't draft a card from that.", actions: form(null) };
  }

  return { handle, forQuestion, configForMember };
}
