import '../public/shared-parts.js'; // the studio's own code for pieces that pages share: it sets globalThis.SharedParts
import { RESPONSIVE_PROMPT_SHORT } from './responsive.js';
import { createDesignGate, getCarbonTemplate } from './carbon/index.js';
import { buildCarbonSystemPrompt, buildRepairPrompt, pickTemplateForPrompt, selectFamilies } from './carbon/prompt.js';
import { httpError, logError } from './errors.js';
import { createMutex } from './mutex.js';

// Chat models offered to the studio, best first. IBM withdraws models over time (Granite 3.x was withdrawn in
// 2026 and watsonx.ai then answers 404), so a 404 makes the studio ask its region which of these it still offers.
export const SUPPORTED_GRANITE_MODELS = [
  {
    id: 'ibm/granite-4-h-small',
    label: 'Granite 4.0 H Small (Recommended)'
  },
  {
    id: 'meta-llama/llama-3-3-70b-instruct',
    label: 'Llama 3.3 70B Instruct (every region)'
  },
  {
    id: 'mistralai/mistral-small-3-1-24b-instruct-2503',
    label: 'Mistral Small 3.1 24B'
  }
];
export const DEFAULT_MODEL_ID = SUPPORTED_GRANITE_MODELS[0].id;

// The Lite plan's monthly cap, shared by every app in the account, can answer 403 (or 400/429): the same check as
// Workplane's src/platformLimits.js. A short-term rate limit that mentions tokens is not the monthly cap.
const QUOTA_RE = /token[^.]{0,40}(limit|quota|exceed)|(limit|quota)[^.]{0,40}token|usage limit|monthly limit|exceeded[^.]{0,40}(lite|plan|limit)/i;
const RATE_RE = /rate limit|too many requests|throttl|per (second|minute)/i;

/** True when watsonx.ai's error answer says the account's monthly allowance is used up. */
export function isQuotaAnswer(status, bodyText) {
  if (![400, 403, 429].includes(status)) return false;
  const raw = String(bodyText || '');
  let said = raw;
  try {
    const body = JSON.parse(raw);
    const parts = [body?.errors?.[0]?.message, body?.errors?.[0]?.code, body?.message, body?.error, body?.code].filter((v) => typeof v === 'string');
    if (parts.length) said = parts.join(' ');
  } catch {
    // plain text
  }
  // A 400 about this request's own size (max_tokens, context length) is not the allowance.
  if (status === 400 && /max_(new_)?tokens|max_sequence|context length|input tokens/i.test(said)) return false;
  return QUOTA_RE.test(said) && !RATE_RE.test(said);
}

const ALLOWED_MODEL_SET = new Set(SUPPORTED_GRANITE_MODELS.map((m) => m.id));

/** "Here is a brief 1-sentence summary of the change:" and the like, which some models put before what they did. */
const SUMMARY_LABEL_RE = /^[*_#\s]*(?:(?:here(?:['’]s| is)|this is|below is)\s+)?(?:(?:a|an|the|my)\s+)?(?:(?:brief|short|quick|concise|(?:1|one|single)[- ]sentence),?\s+)*summary(?:\s+of\s+(?:(?:the|your|my|this)\s+)?(?:\w+\s+)?(?:changes?|updates?|edits?))?[*_\s]*:[*_\s]*/i;

/** What the model said it did, without a label in front. Empty when the label was all there was. */
export function cleanSummary(text) {
  const said = String(text || '').trim();
  // "The summary: rewritten to be shorter." is about a summary on the page, not a label.
  if (/^the\s+summary\s*:/i.test(said)) return said;
  const rest = said.replace(SUMMARY_LABEL_RE, '');
  // A capital for the new first word, unless it's a name such as index.html.
  return rest === said ? said : rest.replace(/^[a-z]+(?=[\s,]|$)/, (w) => w.charAt(0).toUpperCase() + w.slice(1));
}

/**
 * Extracts updated file contents from a model's markdown/code reply. Handles a closed code fence, a fence the
 * model never closed (reply cut off or sloppy), and a bare document with explanation text in front of it.
 */
export function extractCodeFromReply(replyText, currentContent) {
  const text = String(replyText || '').trim();
  if (!text) {
    return { code: currentContent, summary: 'No changes returned by model.' };
  }

  const fenceMatch = text.match(/```[a-zA-Z0-9_-]*[ \t]*\n([\s\S]*?)```/);
  if (fenceMatch && fenceMatch[1]) {
    const code = fenceMatch[1].trimEnd();
    const summaryText = cleanSummary(text.replace(fenceMatch[0], ''));
    return {
      code,
      summary: summaryText || 'Applied the watsonx.ai code update.'
    };
  }

  // An opening fence with no closing one: the code is everything after the fence line.
  const openFence = text.match(/```[a-zA-Z0-9_-]*[ \t]*\n/);
  if (openFence) {
    const code = text.slice(openFence.index + openFence[0].length).trimEnd();
    const summaryText = cleanSummary(text.slice(0, openFence.index));
    if (code) {
      return { code, summary: summaryText || 'Applied the watsonx.ai code update.', unclosedFence: true };
    }
  }

  // A bare document, possibly with explanation text in front: start at the document.
  const docStart = text.search(/<!doctype|<html[\s>]|<head[\s>]|<body[\s>]|<style[\s>]|<script[\s>]/i);
  if (docStart !== -1) {
    const summaryText = cleanSummary(text.slice(0, docStart));
    return {
      code: text.slice(docStart),
      summary: summaryText || 'Generated the updated file with watsonx.ai.'
    };
  }

  return {
    code: currentContent,
    summary: text
  };
}

/**
 * True when a proposed edit is evidently incomplete: the model stopped at its output limit, or the current
 * file is a full HTML document and the proposal lost its closing </html>.
 */
export function looksTruncated(code, currentContent, finishReason) {
  if (finishReason === 'length' || finishReason === 'max_tokens') return true;
  const closes = (t) => /<\/html\s*>\s*$/i.test(String(t || '').trim());
  return closes(currentContent) && !/<\/(?:html|body)\s*>/i.test(String(code || ''));
}

const MAX_LISTED_PAGES = 40;
/**
 * One piece of a page (a header, menu or footer that several pages share) as the AI gets it. `part` says where it is in
 * `page`: `{ kind, from, to, pages, sitePages }`. Scripts, big drawings and embedded images are held back.
 */
function readPiece(part, page, prompt) {
  const { accept, check, hold, LABELS } = globalThis.SharedParts;
  const { kind, from, to } = part;
  const html = Number.isInteger(from) && Number.isInteger(to) && from >= 0 ? page.slice(from, to) : '';
  if (!Object.hasOwn(LABELS, kind) || check(html, html).html !== html) {
    throw httpError(400, 'part must give the kind, and the place (from, to) of one whole element in fileContent.');
  }
  const { html: sent, kept } = hold(html, { drawings: !/\b(?:logo|icon|svg|drawing|symbol|image)s?\b/i.test(prompt) });
  const name = /^<([^\s/>]+)/.exec(html)[1].toLowerCase();
  const line = (s) => String(s ?? '').replace(/[\s`]+/g, ' ').trim().slice(0, 100);
  const sitePages = (Array.isArray(part.sitePages) ? part.sitePages : []).slice(0, MAX_LISTED_PAGES).map((p) => `${line(p?.path)}${line(p?.title) ? ` (${line(p.title)})` : ''}`);
  const firstLine = page.slice(0, from).split('\n').length;
  return {
    sent, kept, name, sitePages,
    label: LABELS[kind],
    pages: Math.max(2, Number(part.pages) || 2),
    inPage: (code) => page.slice(0, from) + code + page.slice(to),
    /** The answer, as it goes into the pages: `{ html }`, or `{ problem }` when it isn't a whole, sound piece any more. */
    read: (code) => accept(html, kept, code, prompt),
    /** Of a check of the page, only what's in the piece, with line numbers counted from its start. */
    report(full, code) {
      if (!full) return full;
      const last = firstLine + code.split('\n').length;
      const violations = full.violations.filter((v) => v.line >= firstLine && v.line < last).map((v) => ({ ...v, line: v.line - firstLine + 1 }));
      const errors = violations.filter((v) => v.severity === 'error').length;
      return { ...full, ok: errors === 0, errors, warnings: violations.length - errors, violations };
    }
  };
}

/** What the AI is told about a piece, instead of the instructions for a whole file. */
function pieceInstructions(piece, targetPath) {
  return [
    `You get one piece of a website: the ${piece.label} (<${piece.name}>) that ${piece.pages} of its pages share, as it is in "${targetPath}". The studio copies your version into all of them.`,
    `First say what you changed in one short sentence, with no heading or introduction. Then give the complete updated piece, from <${piece.name}> to </${piece.name}>, in a single fenced code block, with nothing else of the page.`,
    'Change only what is asked. Keep the rest as it is: the order, the class names, the links and which item is marked as the current page.',
    `Write links to other pages the way the piece does, as seen from "${targetPath}".`,
    'You do not see the CSS. Reuse the class names in the piece, and add a style attribute only for a look they do not give.',
    ...(piece.kept.length ? ['Anything with data-keep stands for longer code: leave it exactly as it is.'] : [])
  ];
}

/** The piece in a reply without a code fence: from its start tag to its last end tag. */
function extractPiece(reply, piece) {
  const text = String(reply || '').trim();
  if (text.includes('```')) return extractCodeFromReply(text, piece.sent);
  const start = text.search(new RegExp(`<${piece.name}[\\s>]`, 'i'));
  const end = text.toLowerCase().lastIndexOf(`</${piece.name}>`);
  if (start < 0) return { code: piece.sent, summary: cleanSummary(text) || 'No changes returned by model.' };
  return { code: end > start ? text.slice(start, end + piece.name.length + 3) : text.slice(start), summary: cleanSummary(text.slice(0, start)) || 'Applied the watsonx.ai code update.' };
}

export const MAX_VIBE_FILE_BYTES = 200 * 1024; // 200 KB
/** Times a reply cut off at the output limit is continued before giving up. */
export const MAX_CONTINUATIONS = 2;
const CONTINUE_PROMPT =
  'Your reply was cut off. Continue exactly where it stopped: no repeated text, no explanation, no new code fence. Finish the file and close the code block.';

/** Joins a continuation onto a cut-off reply: drops a re-opened fence or prose before it, and any repeated overlap. */
export function joinContinuation(previous, next) {
  let more = String(next || '');
  const reopened = more.match(/^[\s\S]{0,200}?```[a-zA-Z0-9_-]*[ \t]*\n/);
  if (reopened && !/```/.test(more.slice(reopened[0].length, reopened[0].length + 1))) more = more.slice(reopened[0].length);
  const tail = previous.slice(-300);
  for (let n = Math.min(tail.length, more.length); n >= 12; n -= 1) {
    if (tail.endsWith(more.slice(0, n))) {
      more = more.slice(n);
      break;
    }
  }
  return previous + more;
}
export const MAX_REFERENCE_FILES = 5;
export const MAX_REFERENCE_BYTES = 60 * 1024; // all reference files together

/** Reference files sent with a request: text only, at most 5 and 60 KB together. */
export function normalizeAttachments(attachments) {
  if (attachments === undefined || attachments === null) return [];
  if (!Array.isArray(attachments)) throw httpError(400, 'attachments must be a list of { name, content }.');
  if (attachments.length > MAX_REFERENCE_FILES) {
    throw httpError(400, `Send at most ${MAX_REFERENCE_FILES} reference files with a request.`);
  }
  let total = 0;
  return attachments.map((a, i) => {
    if (!a || typeof a.content !== 'string') throw httpError(400, 'Each reference file needs text content.');
    const name = String(a.name || `reference-${i + 1}.txt`).replace(/[\r\n`]/g, '').slice(0, 120) || `reference-${i + 1}.txt`;
    total += Buffer.byteLength(a.content, 'utf8');
    if (total > MAX_REFERENCE_BYTES) {
      throw httpError(400, `Reference files are too large together (max ${MAX_REFERENCE_BYTES / 1024} KB).`);
    }
    return { name, content: a.content.replace(/```/g, '`\u200b``') };
  });
}
export const MAX_OUTPUT_TOKENS = 8192;
const MIN_OUTPUT_TOKENS = 256;

/** Conservative token estimate (~3 characters per token for code-heavy text). */
export function estimateTokens(text) {
  return Math.ceil(String(text || '').length / 3);
}

export function createWatsonxClient(config, { iamClient, storage, fetchImpl = globalThis.fetch, project = null } = {}) {
  const connected = () => Boolean(config.watsonxProjectId || project?.configured);
  const budgetLock = createMutex();
  const designGate = createDesignGate(config);
  let reservedTokens = 0; // tokens reserved by in-flight requests in this process

  /**
   * Serialized budget check: reserves input estimate + output allowance so concurrent requests
   * cannot jointly overspend the monthly limit. Returns { reservation, maxTokens }.
   */
  async function reserveBudget(inputEstimate) {
    return budgetLock.run(async () => {
      const usage = await storage.getTokenUsage();
      const remaining = config.watsonxMonthlyTokenLimit - usage.totalTokens - reservedTokens;
      if (remaining <= 0) {
        throw httpError(
          429,
          `This month's free watsonx.ai allowance (${config.watsonxMonthlyTokenLimit} tokens) is used up. It resets on the 1st of next month.`
        );
      }
      const maxTokens = Math.min(MAX_OUTPUT_TOKENS, remaining - inputEstimate);
      if (maxTokens < MIN_OUTPUT_TOKENS) {
        throw httpError(
          429,
          `Not enough watsonx.ai allowance left this month for this request (about ${inputEstimate + MIN_OUTPUT_TOKENS} tokens needed, ${Math.max(0, remaining)} left). Try a smaller file or wait until the 1st of next month.`
        );
      }
      const reservation = inputEstimate + maxTokens;
      reservedTokens += reservation;
      return { reservation, maxTokens };
    });
  }

  // Models this region no longer serves, mapped to the replacement found for them (kept for the process).
  const replacedModels = new Map();

  /** Asks the region which chat models it offers and returns the best supported one other than `missing`. */
  async function findAvailableModel(missing) {
    try {
      const res = await fetchImpl(
        `${config.watsonxUrl}/ml/v1/foundation_model_specs?version=2025-02-11&filters=function_text_chat&limit=200`,
        { headers: { Accept: 'application/json' } }
      );
      if (!res.ok) return null;
      const data = await res.json();
      const offered = new Set((data?.resources || []).map((r) => r?.model_id).filter(Boolean));
      const pick = SUPPORTED_GRANITE_MODELS.find((m) => m.id !== missing && offered.has(m.id));
      return pick ? pick.id : null;
    } catch (err) {
      logError('watsonx.ai model list request failed', err);
      return null;
    }
  }

  async function callModel(selectedModel, messages, maxTokens) {
    let projectId = project ? await project.id() : config.watsonxProjectId;
    const token = await iamClient.getAccessToken();
    const endpoint = `${config.watsonxUrl}/ml/v1/text/chat?version=2025-02-11`;
    const post = async (modelId) => {
      try {
        return await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            Accept: 'application/json'
          },
          body: JSON.stringify({
            model_id: modelId,
            project_id: projectId,
            messages,
            parameters: {
              max_tokens: maxTokens,
              temperature: 0.2
            }
          })
        });
      } catch (err) {
        logError('watsonx.ai request failed', err);
        throw httpError(502, 'watsonx.ai could not be reached. Try again in a moment.', { expose: true });
      }
    };

    let modelUsed = replacedModels.get(selectedModel) || selectedModel;
    let res = await post(modelUsed);
    // 404: this region no longer offers the model (withdrawn, or never offered here). Retry once with the best
    // model the region does offer, and remember the swap.
    if (res.status === 404) {
      const alternative = await findAvailableModel(modelUsed);
      if (alternative) {
        logError(`watsonx.ai model ${modelUsed} is not available here; using ${alternative}`, new Error('model not available'));
        replacedModels.set(selectedModel, alternative);
        modelUsed = alternative;
        res = await post(modelUsed);
      }
    }

    const readDetail = () => res.text().then((t) => t.slice(0, 4000), () => '');
    let detail = res.ok ? '' : await readDetail();
    if (!res.ok && project && !isQuotaAnswer(res.status, detail)) {
      // The project may have been deleted or made again since: this throws what to do, or gives the new one.
      const moved = await project.afterRefusal(res.status);
      if (moved) {
        projectId = moved;
        res = await post(modelUsed);
        detail = res.ok ? '' : await readDetail();
      }
    }

    if (!res.ok) {
      logError(`watsonx.ai inference error (${res.status})`, new Error(detail.slice(0, 300)));
      if (isQuotaAnswer(res.status, detail)) {
        throw httpError(
          429,
          "The account's free watsonx.ai allowance (300,000 tokens a month, shared by every app in the account) is used up. The AI assistant works again when IBM Cloud resets it next month, or sooner if you move watsonx.ai to a paid plan."
        );
      }
      if (res.status === 429) {
        throw httpError(429, 'watsonx.ai is rate limiting requests right now. Wait a minute and try again.');
      }
      if (res.status === 401 || res.status === 403) {
        throw httpError(
          502,
          'The AI assistant is not connected to its watsonx.ai project yet. In IBM Cloud, open the watsonx.ai project, add the studio trusted profile as an Editor collaborator, then try again.',
          { expose: true },
        );
      }
      throw httpError(502, `watsonx.ai could not complete the request (status ${res.status}). Try again in a moment.`, { expose: true });
    }

    const data = await res.json();
    const contentText = data?.choices?.[0]?.message?.content || data?.results?.[0]?.generated_text || '';
    const finishReason = data?.choices?.[0]?.finish_reason || data?.results?.[0]?.stop_reason || '';
    const inputEstimate = messages.reduce((n, m) => n + estimateTokens(m.content), 16);
    const inputTokens = data?.usage?.prompt_tokens ?? data?.results?.[0]?.input_token_count ?? inputEstimate;
    const outputTokens = data?.usage?.completion_tokens ?? data?.results?.[0]?.generated_token_count ?? estimateTokens(contentText);
    const usage = await storage.addTokenUsage(inputTokens, outputTokens);
    return { contentText, usage, modelUsed, finishReason };
  }

  /**
   * Calls the model and, when the reply stops at the output limit, asks it to continue (up to
   * MAX_CONTINUATIONS times, each counted against the monthly allowance), joining the parts.
   */
  async function callModelToEnd(selectedModel, messages, maxTokens) {
    const first = await callModel(selectedModel, messages, maxTokens);
    let { contentText, usage, finishReason } = first;
    const { modelUsed } = first;
    for (let i = 0; i < MAX_CONTINUATIONS && (finishReason === 'length' || finishReason === 'max_tokens'); i += 1) {
      const more = [...messages, { role: 'assistant', content: contentText }, { role: 'user', content: CONTINUE_PROMPT }];
      const estimate = more.reduce((n, m) => n + estimateTokens(m.content), 16);
      let reservation = 0;
      try {
        const r = await reserveBudget(estimate);
        reservation = r.reservation;
        const next = await callModel(modelUsed, more, r.maxTokens);
        contentText = joinContinuation(contentText, next.contentText);
        usage = next.usage;
        finishReason = next.finishReason;
      } catch (err) {
        logError('watsonx.ai continuation stopped', err);
        break;
      } finally {
        reservedTokens = Math.max(0, reservedTokens - reservation);
      }
    }
    return { contentText, usage, modelUsed, finishReason };
  }

  /**
   * Asks the AI for a new version of a file, or, with `part`, of one piece that several pages share: then only that piece
   * is sent, `fileContent` is the page it's in (to check it in its place), and `code` in the answer is the new piece.
   */
  async function generateEdit({ prompt, filePath, fileContent, modelId, template, attachments, problems, part }) {
    if (!config.watsonxEnabled) {
      throw httpError(400, 'The AI assistant is turned off for this studio. The owner can turn it on in IBM Cloud Projects.');
    }

    const trimmedPrompt = String(prompt || '').trim();
    if (!trimmedPrompt) {
      throw httpError(400, 'Prompt is required');
    }
    if (trimmedPrompt.length > 4000) {
      throw httpError(400, 'Prompt is too long (max 4,000 characters).');
    }
    const targetPath = String(filePath || 'index.html').slice(0, 200);
    let content = String(fileContent || '');
    const piece = part && typeof part === 'object' ? readPiece(part, content, trimmedPrompt) : null;
    const page = content;
    if (piece) content = piece.sent;
    const what = piece ? 'piece' : 'file';

    // Carbon mode: ground the model in Carbon components; optionally start from a Carbon template.
    const carbonMode = designGate.system === 'carbon' && /\.html?$/i.test(targetPath);
    let templateUsed = null;
    if (carbonMode && !piece && (template || !content.trim())) {
      const wanted = template ? String(template) : pickTemplateForPrompt(trimmedPrompt);
      const tpl = getCarbonTemplate(wanted);
      if (!tpl) throw httpError(400, `Unknown Carbon template "${String(template).slice(0, 40)}".`);
      content = tpl.html;
      templateUsed = tpl.name;
    } else if (template && !piece) {
      throw httpError(400, 'Carbon templates are only available when the studio runs in Carbon mode (design_system = carbon).');
    }

    if (Buffer.byteLength(content, 'utf8') > MAX_VIBE_FILE_BYTES) {
      throw httpError(
        400,
        `This file is too large for the AI assistant (max ${MAX_VIBE_FILE_BYTES / 1024} KB). Split it into smaller files, or change it on your computer and upload it.`
      );
    }

    const references = normalizeAttachments(attachments);

    const selectedModel = ALLOWED_MODEL_SET.has(modelId) ? modelId : (ALLOWED_MODEL_SET.has(config.watsonxModelId) ? config.watsonxModelId : DEFAULT_MODEL_ID);

    const families = carbonMode ? selectFamilies(trimmedPrompt, content, piece ? { min: 1, max: 3 } : {}) : [];
    const systemInstruction = carbonMode
      ? buildCarbonSystemPrompt({ targetPath, families, piece: piece && pieceInstructions(piece, targetPath) })
      : piece
      ? ['You are Enterprise Vibes AI, an expert front-end web assistant running on IBM watsonx.ai.', ...pieceInstructions(piece, targetPath)].join(' ')
      : [
          'You are Enterprise Vibes AI, an expert front-end web assistant running on IBM watsonx.ai.',
          `The user is editing "${targetPath}".`,
          'First say what you changed in one short sentence, with no heading or introduction. Then give the complete updated file in a single fenced code block.',
          'Do not omit existing working sections unless asked.',
          ...(/\.html?$/i.test(targetPath) ? [RESPONSIVE_PROMPT_SHORT] : [])
        ].join(' ');
    const referenceText = references.length
      ? `Reference files from the user (read them for context; do not return them):\n${references
          .map((r) => `--- ${r.name} ---\n\`\`\`\n${r.content}\n\`\`\``)
          .join('\n')}\n\n`
      : '';
    // The current file can be an earlier suggestion that the Carbon check refused: its errors go along.
    /** The Carbon check of an answer: of the page, or of the piece in its page. */
    const evaluate = (code) => (piece ? piece.report(designGate.evaluate([[targetPath, piece.inPage(code)]]), code) : designGate.evaluate([[targetPath, code]]));
    let refused = carbonMode && !templateUsed ? normalizeProblems(problems) : [];
    if (piece && refused.length) {
      refused = evaluate(page.slice(part.from, part.to)).violations; // those in the piece, by its own lines
      // Nothing the AI could do about errors elsewhere: no tokens for that.
      if (!refused.some((v) => v.severity === 'error')) throw httpError(422, `The Carbon errors aren't in the ${piece.label}, so nothing was sent. Fix them in the pages that have them first.`, { expose: true });
    }
    const refusedText = refused.length ? `This ${what} is your last suggestion. It was not saved. ${buildRepairPrompt({ violations: refused }, what)}\n\n` : '';
    const given = `${piece ? `The ${piece.label}, from ${targetPath}` : `Current file (${targetPath})`}:\n\`\`\`\n${content}\n\`\`\``;
    const sitePagesText = piece?.sitePages.length ? `Pages on this site: ${piece.sitePages.join(', ')}\n\n` : '';
    const userMessage = `${referenceText}${given}\n\n${sitePagesText}${refusedText}Requested change: ${trimmedPrompt}`;
    const inputEstimate = estimateTokens(systemInstruction) + estimateTokens(userMessage) + 16;
    const carbonInfo = (report, repaired) =>
      carbonMode
        ? {
            designReport: report,
            carbon: { components: families.map((f) => f.id), template: templateUsed, repaired }
          }
        : {};

    const { reservation, maxTokens } = await reserveBudget(inputEstimate);
    let firstReply;
    try {
      // Local demo / mock path when running without IBM Cloud watsonx.ai credentials
      if (config.watsonxMock || !connected()) {
        const mockBanner = `<!-- watsonx.ai mock edit: ${trimmedPrompt.replace(/-->/g, '')} -->`;
        let updated = content;
        if (piece) {
          const end = updated.lastIndexOf('</');
          updated = `${updated.slice(0, end)}<span style="overflow-wrap:anywhere">${mockBanner} ✨ ${escapeHtml(trimmedPrompt)}</span>${updated.slice(end)}`;
        } else if (targetPath.endsWith('.html') || targetPath.endsWith('.htm')) {
          const footer = carbonMode
            ? `  ${mockBanner}\n  <cds-inline-notification kind="info" title="Vibe prompt applied" subtitle="${escapeHtml(trimmedPrompt)}" low-contrast></cds-inline-notification>\n</body>`
            : `  <footer style="box-sizing:border-box;max-width:100%;margin-top:2rem;padding:0.75rem 1rem;border-top:1px solid #393939;font:14px/1.4 monospace;color:#c6c6c6;overflow-wrap:anywhere;">${mockBanner} ✨ Vibe prompt applied: ${escapeHtml(trimmedPrompt)}</footer>\n</body>`;
          if (updated.includes('</body>')) {
            updated = updated.replace('</body>', footer);
          } else {
            updated = `${updated}\n${mockBanner}`;
          }
        } else {
          updated = `/* watsonx.ai mock edit: ${trimmedPrompt.replace(/\*\//g, '')} */\n${updated}`;
        }

        const estimatedInput = Math.ceil((trimmedPrompt.length + content.length) / 4);
        const estimatedOutput = Math.ceil(updated.length / 4);
        const usage = await storage.addTokenUsage(estimatedInput, estimatedOutput);
        if (piece) updated = piece.read(updated).html;
        return {
          modelId: selectedModel,
          mocked: true,
          code: updated,
          summary: `Demo mode: ${selectedModel} is not connected yet, so this is a simulated edit. Connect a watsonx.ai project in IBM Cloud Projects for real AI edits.`,
          usage,
          ...carbonInfo(carbonMode ? evaluate(updated) : null, false)
        };
      }

      const messages = [
        { role: 'system', content: systemInstruction },
        { role: 'user', content: userMessage }
      ];
      const { contentText, usage, modelUsed, finishReason } = await callModelToEnd(selectedModel, messages, maxTokens);
      const extracted = piece ? extractPiece(contentText, piece) : extractCodeFromReply(contentText, content);
      if (extracted.code !== content && looksTruncated(extracted.code, content, finishReason)) {
        throw httpError(
          502,
          `${modelUsed} still hadn't finished the ${what} after ${MAX_CONTINUATIONS + 1} tries, so nothing was changed. Ask for one section at a time, or try another model.`,
          { expose: true }
        );
      }
      if (piece) {
        const answer = piece.read(extracted.code);
        if (answer.problem) {
          throw httpError(502, `The ${piece.label} that ${modelUsed} sent back can't be used: ${answer.problem}. Nothing was changed. Send your message again, or try another model.`, { expose: true });
        }
        extracted.code = answer.html;
      }
      firstReply = { messages, contentText, usage, extracted, modelUsed };
      if (!carbonMode) {
        return {
          modelId: modelUsed,
          mocked: false,
          code: extracted.code,
          summary: extracted.summary,
          usage
        };
      }
    } finally {
      reservedTokens = Math.max(0, reservedTokens - reservation);
    }

    // Carbon mode: validate; on errors, one repair round with the violations (counted against the budget).
    const { messages, contentText, extracted, modelUsed } = firstReply;
    let { usage } = firstReply;
    let code = extracted.code;
    let summary = extracted.summary;
    let report = evaluate(code);
    let repaired = false;
    if (report && report.errors > 0 && code !== (piece ? page.slice(part.from, part.to) : content)) {
      const repairMessages = [
        ...messages,
        { role: 'assistant', content: contentText },
        { role: 'user', content: buildRepairPrompt(report, what) }
      ];
      const repairEstimate = repairMessages.reduce((n, m) => n + estimateTokens(m.content), 16);
      let repairReservation = 0;
      try {
        const r = await reserveBudget(repairEstimate);
        repairReservation = r.reservation;
        const second = await callModelToEnd(selectedModel, repairMessages, r.maxTokens);
        usage = second.usage;
        const fixed = piece ? extractPiece(second.contentText, piece) : extractCodeFromReply(second.contentText, code);
        if (piece) fixed.code = (fixed.code !== piece.sent && piece.read(fixed.code).html) || code; // no repair, or a broken one: the first answer stays
        const fixedReport = evaluate(fixed.code);
        if (fixed.code !== code && !looksTruncated(fixed.code, content, second.finishReason) && fixedReport && fixedReport.errors <= report.errors) {
          code = fixed.code;
          report = fixedReport;
          repaired = true;
          summary = `${summary} (Carbon check: ${firstErrorsText(report)} after one repair round.)`;
        }
      } catch (err) {
        // Out of budget or a transient model failure: keep the first answer and its report.
        if (!err?.statusCode || err.statusCode >= 500 || err.statusCode === 429) {
          logError('Carbon repair round skipped', err);
        } else {
          throw err;
        }
      } finally {
        reservedTokens = Math.max(0, reservedTokens - repairReservation);
      }
    }
    return {
      modelId: modelUsed,
      mocked: false,
      code,
      summary,
      usage,
      ...carbonInfo(report, repaired)
    };
  }

  return {
    generateEdit,
    supportedModels: SUPPORTED_GRANITE_MODELS
  };
}

/** Findings of the Carbon check that the studio sends back with a refused suggestion: only the fields used, kept short. */
function normalizeProblems(problems) {
  if (!Array.isArray(problems)) return [];
  const text = (v) => String(v ?? '').replace(/\s+/g, ' ').slice(0, 300);
  return problems.slice(0, 50).filter((p) => p && typeof p === 'object').map((p) => ({
    severity: p.severity === 'error' ? 'error' : 'warning',
    line: Number(p.line) || 0,
    message: text(p.message),
    fix: text(p.fix)
  }));
}

function firstErrorsText(report) {
  return report.errors === 0 ? 'all errors resolved' : `${report.errors} error(s) remain`;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
