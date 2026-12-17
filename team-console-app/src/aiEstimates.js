/**
 * What an Ask question or a skill run really costs in watsonx.ai tokens, for the allowance planner in
 * Customize → AI. Prices the same system prompt chat sends (buildChatSystemPrompt) against the current
 * workspace, so the figure grows as projects, notes, resources and activity grow, and blends in what the
 * team actually used this month. Nothing here includes secrets, tokens or member emails.
 */
import { DEFAULT_MAX_TOKENS, DETAIL_MAX_TOKENS, buildChatSystemPrompt } from './services/watsonx.js';

/** Typical questions that need the model (Workplane answers many itself, with no tokens): one that needs only the always-on context, one that pulls in project detail. */
export const SAMPLE_QUESTIONS = ['Which app should I use to check our costs?', 'Why did our project fail to deploy?'];
/** Chat-template tokens around each message (role markers, end-of-turn). */
const PER_MESSAGE_OVERHEAD = 6;
/** Questions this month before observed usage replaces the computed figure entirely. */
export const OBSERVED_FULL_WEIGHT = 20;

/**
 * A cheap token count close to Granite's BPE tokenizer (and Llama/Mistral's): short words are one token,
 * long words split every ~5 letters, numbers every 3 digits, punctuation runs every 2 characters, and each
 * line break is one. Closer than chars/4 on Markdown-heavy prompts with URLs, IDs and tables.
 */
export function approxTokens(text) {
  const parts = String(text || '').match(/[A-Za-z]+|\d+|\n+|[^\sA-Za-z\d]+/g) || [];
  let n = 0;
  for (const p of parts) {
    if (/^[A-Za-z]/.test(p)) n += p.length <= 7 ? 1 : Math.ceil(p.length / 5);
    else if (/^\d/.test(p)) n += Math.ceil(p.length / 3);
    else if (p[0] === '\n') n += 1;
    else n += Math.ceil(p.length / 2);
  }
  return n;
}

function eventsAppendix(ctx) {
  const list = (Array.isArray(ctx.recentActivity) ? ctx.recentActivity : []).slice(0, 20).map((e) => `- ${e.at} · ${e.actor}: ${e.detail}`);
  return `\n\n## Events since your last visit (the last 7 days)\n${list.join('\n') || '- Nothing in the Activity log since then.'}`;
}

async function promptCost(config, ctx, prompt, opts = {}) {
  const system = await buildChatSystemPrompt(config, ctx, prompt, opts);
  return approxTokens(system) + approxTokens(prompt) + 2 * PER_MESSAGE_OVERHEAD;
}

/**
 * Per-request costs computed from the current workspace context: a plain question (brief and "More detail"),
 * and each enabled skill (per step for step-by-step skills). Completion is priced at the reply cap.
 */
export async function computeAiEstimates(config, ctx = {}) {
  const asks = [];
  for (const q of SAMPLE_QUESTIONS) asks.push(await promptCost(config, ctx, q));
  const askPrompt = Math.round(asks.reduce((a, b) => a + b, 0) / asks.length);
  const skills = [];
  for (const s of ctx.skills || []) {
    let skill = s;
    if (s.fallbackMode === 'event_list') skill = { ...s, content: `${s.content || ''}${eventsAppendix(ctx)}` };
    const prompt = `Run the ${s.name} skill for our workspace.`;
    const steps = Array.isArray(s.steps) && s.steps.length ? s.steps : [];
    const perStep = [];
    if (steps.length) {
      for (let i = 0; i < steps.length; i += 1) {
        perStep.push((await promptCost(config, ctx, prompt, { skill: { ...skill, step: { ...steps[i], index: i, total: steps.length } } })) + DEFAULT_MAX_TOKENS);
      }
    }
    const tokens = steps.length ? perStep.reduce((a, b) => a + b, 0) : (await promptCost(config, ctx, prompt, { skill })) + DEFAULT_MAX_TOKENS;
    skills.push({ name: s.name, label: s.buttonLabel || '', tokens, ...(steps.length ? { steps: steps.length, perStep } : {}), ...(s.visibility === 'admin' ? { adminOnly: true } : {}) });
  }
  skills.sort((a, b) => b.tokens - a.tokens);
  const skillRun = skills.length ? Math.round(skills.reduce((a, s) => a + s.tokens, 0) / skills.length) : 0;
  return {
    generatedAt: new Date().toISOString(),
    tokenizer: 'approximate (Granite-style word pieces)',
    ask: {
      promptTokens: askPrompt,
      completionTokens: DEFAULT_MAX_TOKENS,
      tokens: askPrompt + DEFAULT_MAX_TOKENS,
      detailTokens: askPrompt + DETAIL_MAX_TOKENS,
      range: [Math.min(...asks) + DEFAULT_MAX_TOKENS, Math.max(...asks) + DEFAULT_MAX_TOKENS]
    },
    skills,
    skillRun
  };
}

/**
 * Blend the computed per-question cost with this month's observed average (team-wide, all Ask requests).
 * Sample replies (WATSONX_MOCK) don't reflect real prompts, so they never count.
 */
export function blendWithUsage(computed, usage = {}, { mock = false } = {}) {
  const requests = mock ? 0 : Math.max(0, Number(usage.requests) || 0);
  const avg = requests ? Math.round((Number(usage.totalTokens) || 0) / requests) : 0;
  const weight = requests ? Math.min(1, requests / OBSERVED_FULL_WEIGHT) : 0;
  const perQuestion = Math.max(1, Math.round(weight * avg + (1 - weight) * computed.ask.tokens));
  return {
    ...computed,
    perQuestion,
    basis: !requests ? 'computed' : weight >= 1 ? 'observed' : 'blended',
    observed: requests ? { requests, avgTokens: avg } : null,
    // Agents over MCP (and watsonx Orchestrate) run on their own model: MCP calls never reach watsonx.ai here.
    mcpSpendsTokens: false
  };
}
