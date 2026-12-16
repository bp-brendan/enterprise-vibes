import { chipOf, cleanPins, CARD_LIMITS, contradicts, filterProblems, filterText, isCardName, NO_CHIP, pinKey, pinsWithoutChip, withFilters } from '../../public/cardTypes.js';
import { httpError } from '../errors.js';
import { cardErrors } from '../repo/schemas.js';
import { cardsPrompt, DRAFT_PROMPT, mockCardLine, mockDraft, readCardLine, readDraft, skillCardsPrompt } from './ask.js';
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
    const at = { now: now() };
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
    const own = featureOn(cfg) ? await Promise.all(prefs.ownCards.filter((c) => c.visibility !== 'admins' || isAdmin(session)).map(async (card, i) => ({ own: i, card, pin: { card: '' }, result: await chip(reader, '', card, {}) }))) : [];
    return { enabled: featureOn(cfg), cards: [...team.map((t) => ({ ...t, team: true })), ...mine, ...own] };
  }

  async function list(session, cfg) {
    const [all, prefs] = await Promise.all([store.getAllCards(), store.getUserPrefs(session.email)]);
    const shown = featureOn(cfg) || isAdmin(session) ? Object.entries(all).filter(([, e]) => visible(e, session) && (e.enabled || isAdmin(session))) : [];
    return {
      enabled: featureOn(cfg),
      cards: shown.map(([name, e]) => ({ name, card: e.card, pinnable: Boolean(chipOf(e.card)), enabled: e.enabled, starter: e.starter, replaces: !e.starter && Boolean(STARTER_CARDS[name]) })),
      pins: { mine: prefs.cardPins, team: cleanPins(cfg.cards?.teamPins) },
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
      const edit = await managedEdit({
        session,
        what: `update the ${name} card`,
        buildNext: async (model) => {
          model.cards[name] = { card, enabled: existing ? existing.enabled : true };
          return model;
        },
        applyLocally: () => store.putCard(name, card),
        unchanged: async () => ({ name })
      });
      return withRepo(edit.result, edit);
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
   * are gone, off or not for this person are left out) and `finish(send)`, which asks through `send`, checks what came
   * back and adds { cards } or { draft } to the answer.
   */
  async function forQuestion({ session, cfg, skill = null, plain = false }) {
    const mine = await usable(session, cfg);
    const reader = forViewer({ session, cfg });
    const makes = skill?.fallbackMode === 'card_form';
    const above = (await resultsFor((skill?.cards || []).map((card) => ({ card })), mine, reader)).map((r) => r.result);
    const picks = !skill && !plain && Object.keys(mine).length > 0;
    const context = makes
      ? { cardsPrompt: DRAFT_PROMPT, mockCards: mockDraft }
      : skill ? { cardsPrompt: skillCardsPrompt(above) } : picks ? { cardsPrompt: cardsPrompt(mine), mockCards: (prompt) => mockCardLine(prompt, mine) } : {};

    async function finish(send) {
      const answer = await send(context);
      if (makes) return { ...answer, ...(await draftAnswer(answer.reply, reader, cfg)) };
      if (above.length) return { ...answer, cards: above };
      if (!picks) return answer;
      const read = readCardLine(answer.reply, mine, filtersFor);
      if (read.name) {
        const shown = { ...(await result(reader, read.name, mine[read.name].card, read.filters)), asked: read.filters };
        // A micro card may sit above a short answer; any other card is the answer, in Workplane's words.
        return { ...answer, reply: shown.type === 'micro' && read.text ? read.text : `Here's **${shown.title}**${shown.filters ? ` (${shown.filters})` : ''}, from your team's data.`, cards: [shown], actions: [] };
      }
      if (!read.bad) return answer;
      // It asked for a card that doesn't exist or doesn't fit: use what it said besides, or ask once more without cards.
      return read.text ? { ...answer, reply: read.text } : send({});
    }
    return { above, finish };
  }

  async function draftAnswer(reply, reader, cfg) {
    const form = (draft) => [{ type: 'open-card-form', label: draft ? 'Change it in the form' : 'Open the form', ...(draft ? { draft } : {}) }];
    if (!featureOn(cfg)) return { reply: 'Cards are turned off in this Workplane.', actions: [] };
    const read = readDraft(reply);
    if (read.card) return { reply: `Here's a draft of **${read.card.title}**, with your team's data. Nothing is saved until you choose to.`, draft: { card: read.card, result: await result(reader, '', read.card), chip: await chip(reader, '', read.card, {}) }, actions: form(read.card) };
    if (read.errors) return { reply: `That draft doesn't work yet:\n\n${read.errors.map((e) => `- ${e}`).join('\n')}\n\nSay it another way, or build it in the form.`, actions: form(null) };
    return { reply: String(reply || '').slice(0, 600) || "I couldn't draft a card from that.", actions: form(null) };
  }

  return { handle, forQuestion };
}
