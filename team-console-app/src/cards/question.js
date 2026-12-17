import { leftOut, regionsIn, TIME } from '../../public/cardPhrases.js';

/** The longest question Ask takes. Nothing here reads past it, so a longer one is refused before it costs any time. */
export const MAX_QUESTION = 4000;

/**
 * What a question in Ask is about, worked out here and not by the model, so a card that doesn't answer it can be left
 * out whatever the model proposed. `readQuestion` finds the project it names and the facts it asks for; `fits` says
 * whether a card answers it.
 */

/** Questions that want words, not data. They stay text, and their prompt leaves the cards out, so they cost nothing more. */
export const TEXT_ONLY = /^(?:please |can you |could you )?(?:how (?:do|can|could|should|to)\b|should\b|why\b|what (?:is|does|are) (?:a|an|the (?:best|difference|point|purpose))\b|write\b|draft\b|explain\b|describe\b|summari[sz]e\b|help\b|tell me how\b|recommend\b|suggest\b|who should\b|what should\b)/i;
const ALLOWANCE = /\ballowance\b|\btokens?\b|\bai (?:usage|budget)\b/;
const isOutput = (card) => card.source === 'outputs';
const never = () => false;

/** Facts people ask for, and the cards that hold each. Most are in no card at all. */
const TOPICS = [
  { id: 'cost', re: /\b(?:costs?|costing|prices?|pricing|spend\w*|budgets?|bills?|billing|billed|expensive|cheap\w*|charges?|charged|paying|money)\b/, holds: never },
  { id: 'security', re: /\b(?:secure\w*|security|insecure|vulnerab\w+|complian\w+|encrypt\w+|exposed|safe|cves?)\b/, holds: never },
  { id: 'advice', re: /\b(?:should|compar\w+|vs|versus|differen\w+|priorit\w+|best|better|worst|recommend\w*|important|first|worry|worried|suggest\w*|worth)\b/, holds: never },
  { id: 'why', re: /\bwhy\b|\bhow come\b|\breasons?\b|\bcaus(?:e|ed|es|ing)\b/, holds: never },
  { id: 'services', re: /\b(?:use|uses|using|services?|resources?|instances?|depends?|databases?|clusters?|buckets?|contains?)\b|\b(?:built|run|runs|running) (?:on|with)\b/, holds: never },
  { id: 'deployed', re: /\blast deploy\w*|\b(?:when|how long ago|how long since)\b.*\bdeploy\w*|\bdeployed (?:last|most recently)\b/, holds: (card) => card.source === 'deploys' },
  { id: 'outputs', re: /\boutputs?\b|\burls?\b|\blinks?\b|\bendpoints?\b|\baddress(?:es)?\b|\bhostnames?\b|\bpasswords?\b|\bip\b|\bwhere (?:is|are|can i find) (?:its|their)\b/, holds: isOutput },
  { id: 'owner', re: /\bown(?:s|er|ers|ed|ing)?\b|\bwho(?:'s| is) (?:responsible|in charge|looking after)\b|\bwho (?:runs|maintains|looks after)\b|\bwhose\b|\bbelongs? to\b|\bin charge of\b/, holds: (card) => card.group === 'owner' || (card.fields || []).includes('owner') || Boolean(card.where?.owner) },
  { id: 'who', re: /^who\b/, holds: (card) => card.source === 'activity' || (card.fields || []).includes('owner') },
  { id: 'about', re: /\bwhat (?:does|do) .+ do\b|\bpurpose\b|\btell me (?:more )?about\b|\bwhat(?:'s| is| are) .+ for\b|\bdescri\w+\b/, holds: never }
];

/** Words that say nothing a card would have to answer: grammar, and the cards' own vocabulary. */
const KNOWN = new Set(`name names named called a about across again ago all also am an and any anything are as at away be been being but by can chart charts could count current currently did do does doing done each else everything far feel for from get give given go going got graph had has have hey how i if in into is isn it its just know latest least left let like list look looking lot many me mine moment more most much my near need needed needs new next no not now number of off ok on one ones only or our out over overview please put quick recent recently right s see show shown so some sort sorted state states status still table tell than that the their them then there these they thing things this those to today total type types under up us view want was we were what whats when where which who whole will with work workspace workplane would yesterday you your
  project projects deploy deploys deployed deploying deployment deployments region regions stage stages team owner owners everyone line bar breakdown break down time timeline day days week weeks month months hour hours last past
  fail failed failing failure failures fails broken break breaking error errors attention drift drifted drifting problem problems issue issues trouble wrong healthy unhealthy fine good well green red yellow draft drafts validating approving progress running live up down
  change changes changed changing activity happened happening happen edit edited edits update updates updated added add removed notes note skills skill people members member admin admins settings
  notice notices incident incidents outage outages maintenance urgent alerts alert warnings warning ibm cloud
  timer timers end ends ending expire expires expiring self destruct sandbox sandboxes soon torn
  template templates catalog offering offerings version versions click available out date newer
  allowance token tokens ai usage used budget remaining percent`.split(/\s+/));

/** Words a card from this source needs in the question. Projects, deploys and notices answer "what's going on" too. */
const NEEDS = {
  allowance: ALLOWANCE,
  catalog: /\btemplates?\b|\bcatalog\b|\bofferings?\b|\bversions?\b|\bupdates?\b|\barchitectures?\b/,
  outputs: TOPICS.find((t) => t.id === 'outputs').re,
  activity: /\bchang\w+|\bactivity\b|\bhappen\w*|\bedit\w*|\bnew\b|\brecent\w*|\bupdated?\b|\badded\b|\bremoved\b|\bdid\b|\bdone\b|\blog\b|\bbeen\b/,
  timers: /\btimers?\b|\bend(?:s|ing)?\b|\bexpir\w+|\bdestruct\w*|\bsandbox(?:es)?\b|\btorn\b|\bdeleted?\b|\btime left\b|\bruns? out\b/
};
const NOT_PROJECTS = /\b(?:deploys|deployments|changes?|changed|activity|notes?|skills?|people|members?|notices?|incidents?|timers?|templates?|catalog|allowance|tokens?|charts?|by (?:status|region|owner))\b/;
const COLOURS = { green: 'healthy', red: 'failed', yellow: 'attention' };
const UNHELD = /\b(?:new|newest|latest|recent|recently|live|running|down|least|most)\b/;
const FOLLOW_UP = /^(?:ok(?:ay)?,? |and |now |then |please |can you )*(?:only|just|as an?|by|last|without|make (?:it|that|them)|(?:show|give|see) (?:me )?(?:it|that|them|those)|what about|how about|in|for|from|sort(?:ed)?|narrow|same|the|failed|failing|healthy)\b/;
const PRONOUN = /\b(?:it|its|it's|that project|this project|that one|this one)\b/;
/** Parts of project names too common to name a project on their own. */
const COMMON = new Set('app apps web api data prod production dev stage staging test demo team platform internal external hub main core service services sandbox project edge cloud vpc site new old'.split(' '));

const plain = (text) => String(text || '').slice(0, MAX_QUESTION).toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hasWord = (text, word) => new RegExp(`(?<![\\w-])${escapeRe(word)}(?![\\w-])`).test(text);

/** The projects a text names: in full, or by the part of a name no other project has ("the radio project"). */
export function projectsNamed(text, projects = []) {
  const p = plain(text);
  const parts = new Map(projects.map((x) => [x, plain(x.name).split(/[^a-z0-9]+/).filter((w) => w.length > 2)]));
  const uses = (w) => projects.filter((x) => parts.get(x).includes(w)).length;
  return projects.filter((x) => {
    const name = plain(x.name);
    // A name that is an everyday word ("web") has to be pointed at.
    if (name && hasWord(p, name)) return !KNOWN.has(name) || new RegExp(`\\b(?:the|project) ${escapeRe(name)}\\b|\\b${escapeRe(name)} project\\b`).test(p);
    return parts.get(x).some((w) => uses(w) === 1 && (COMMON.has(w) || KNOWN.has(w) ? hasWord(p, `${w} project`) : hasWord(p, w)));
  });
}

/**
 * What a question asks: `named` projects, the `topics` it needs, the `odd` words no card knows, and whether it reads as a
 * change to the card on screen. `words` means it's answered in words, so the card format isn't sent with it.
 */
export function readQuestion(prompt, { projects = [], last = null, history = [] } = {}) {
  const p = plain(prompt);
  const allowance = ALLOWANCE.test(p);
  const topics = TOPICS.filter((t) => t.re.test(p) && !(allowance && ['cost', 'services'].includes(t.id)));
  let named = projectsNamed(p, projects);
  const names = new Set(named.flatMap((x) => plain(x.name).split(/[^a-z0-9]+/)));
  const regions = regionsIn(p);
  const rest = regions.reduce((s, r) => s.replaceAll(r, ' '), p);
  const odd = (rest.match(/[a-z][a-z0-9]+/g) || []).filter((w) => !KNOWN.has(w) && !names.has(w) && !TOPICS.some((t) => t.re.test(w)));
  const followUp = Boolean(last) && p.length < 80 && FOLLOW_UP.test(p) && !topics.length && !named.length;
  if (!named.length && !followUp && PRONOUN.test(p)) {
    // "When was it last deployed?": the project last talked about, when that's just one.
    const said = (Array.isArray(history) ? history : []).slice(-8).reverse().filter((m) => typeof m?.content === 'string').map((m) => projectsNamed(m.content.slice(0, 2000), projects)).find((l) => l.length);
    if (said?.length === 1) named = said;
  }
  const inNoCard = topics.some((t) => t.holds === never);
  return { text: p, named, topics, odd, followUp, words: TEXT_ONLY.test(p) || inNoCard || named.length > 0 };
}

/** True when this card answers the question. `last` is the card a follow-up changes. */
export function fits(card, q, last = null) {
  if (q.topics.some((t) => !t.holds(card))) return false;
  if (q.named.length) return q.named.length === 1 && plain(card.where?.project) === plain(q.named[0].name);
  if (q.followUp && last?.source === card.source) return true;
  if (NEEDS[card.source] && !NEEDS[card.source].test(q.text)) return false;
  // Words that pick some projects, but by something a projects card can't filter on.
  const unheld = card.source === 'projects' && UNHELD.test(q.text);
  const colour = card.source === 'projects' && card.group !== 'status' && Object.entries(COLOURS).some(([word, value]) => hasWord(q.text, word) && ![card.where?.status].flat().includes(value));
  if (unheld || colour) return false;
  const narrowed = Object.keys(card.where || {}).some((k) => k !== 'whose') || Boolean(card.within?.days);
  // Everything there is answers only a question about everything.
  // Where things are doesn't narrow what was asked about them.
  const byPlace = Object.keys(card.where || {}).every((k) => k === 'region') && !card.within?.days;
  return (narrowed && !(byPlace && q.odd.length)) || (!q.odd.length && !leftOut(q.text, card).some((m) => !TIME.test(m)));
}

/* ---------- Conditions a model added ---------- */
const FINE = 'healthy|ok|okay|fine|good|well';
const TROUBLE = 'problems?|issues?|trouble|wrong|unhealthy|attention|worr\\w+';
const MOVING = /\b(?:deploying|being deployed|running|progress|validat\w+|approv\w+)\b/;
/** What in a question asks for each value of a card's fixed fields. */
const ASKS_FOR = {
  failed: new RegExp(`\\b(?:fail\\w*|bro[ek]\\w*|errors?|red|${TROUBLE}|${FINE})\\b`), attention: new RegExp(`\\b(?:drift\\w*|yellow|warnings?|${TROUBLE}|${FINE})\\b`),
  healthy: new RegExp(`\\b(?:green|working|${FINE})\\b`), deploying: MOVING, validating: MOVING, approving: MOVING, draft: /\bdrafts?\b|\bnot deployed\b|\bundeployed\b/, deployed: /\bdeployed\b|\bsucce\w+|\bfinished\b/,
  projects: /\bprojects?\b/, look: /\b(?:look|themes?|logos?|apps?|shortcuts?|colou?rs?)\b/, notes: /\bnotes?\b|\bbroadcasts?\b/, skills: /\bskills?\b/, catalog: /\bcatalog\b|\btemplates?\b/, people: /\b(?:people|members?|admins?|access|joined|left)\b/, agents: /\bagents?\b|\bmcp\b|\bkeys?\b/, setup: /\b(?:repo|settings?|setup)\b/,
  oneClick: /\bone.?click\b/, updateAvailable: /\bupdat\w+|\bout of date\b|\bup to date\b|\bnewer\b/
};
Object.assign(ASKS_FOR, { red: ASKS_FOR.failed, yellow: ASKS_FOR.attention, green: ASKS_FOR.healthy });
const PLACES = { 'us-south': /\bdallas\b/, 'us-east': /\bwashington\b/, 'eu-gb': /\blondon\b/, 'eu-de': /\bfrankfurt\b/, 'eu-es': /\bmadrid\b/, 'ca-tor': /\btoronto\b/, 'ca-mon': /\bmontr[eé]al\b/, 'jp-tok': /\btokyo\b/, 'jp-osa': /\bosaka\b/, 'au-syd': /\bsydney\b/, 'br-sao': /\bs[aã]o paulo\b/ };
const SPAN = /\b(?:today|yesterday|soon|recent\w*|lately|latest|new|hours?|days?|weeks?|months?)\b/;

/**
 * A model's filters without what nobody asked for: { where, days }. A condition stays when the question has it, when it's
 * the project the question is about, or when it's on the card a follow-up changes.
 */
export function onlyAsked({ where, days }, q, last = null) {
  const before = q.followUp ? last : null;
  const asked = (key, value) => {
    const v = plain(value);
    if ([before?.where?.[key] ?? []].flat().some((x) => plain(x) === v)) return true;
    if (key === 'whose') return true; // a choice of whose allowance, not fewer rows
    if (key === 'region') return hasWord(q.text, v) || Boolean(PLACES[v]?.test(q.text));
    if (key === 'project' && q.named.some((p) => plain(p.name) === v)) return true;
    const asks = ASKS_FOR[typeof value === 'boolean' ? key : v];
    if (asks && ['status', 'stage', 'level', 'kind', 'oneClick', 'updateAvailable'].includes(key)) return asks.test(q.text);
    return v.split(/[^\p{L}\p{N}]+/u).some((w) => w.length > 2 && hasWord(q.text, w));
  };
  const kept = Object.entries(where || {}).map(([k, v]) => [k, Array.isArray(v) ? v.filter((x) => asked(k, x)) : asked(k, v) ? v : []]).filter(([, v]) => !Array.isArray(v) || v.length);
  return { where: Object.fromEntries(kept), days: SPAN.test(q.text) || before?.within?.days === days ? days : undefined };
}

/** Whether a sentence states a fact of a kind this card doesn't hold, such as what a project costs. */
export const statesMore = (text, card) => TOPICS.some((t) => ['cost', 'security', 'owner'].includes(t.id) && t.re.test(text.toLowerCase()) && !t.holds(card));

/** A sentence that only introduces a card, and says nothing once the card is gone. */
export const isStub = (text) => !text || (text.length < 120 && !/:\s*\S/.test(text) && (/:\s*$/.test(text) || /^(?:here(?:['’]s| is| are| you| they)\b|these (?:are\b|\w+ \w+)|the following\b|this (?:is|shows|card|list|chart)\b|sure\b|see\b|below\b)/i.test(text.trim()) || /\b(?:below|listed here|shown here)\b/i.test(text)));

/* ---------- Answers in words, from what Workplane holds ---------- */
const list = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const projectLink = (p) => `[IBM Cloud Projects](${p?.consoleUrl || 'https://cloud.ibm.com/projects'})`;
const ownerName = (p) => { const n = String(p.owner?.name || ''); return n.includes('@') ? 'A teammate' : n; };
const shownValue = (o) => (o.sensitive ? 'hidden' : `\`${String(o.value ?? '').slice(0, 160)}\``);
const typeName = (type) => String(type || '').replace(/^ibm_(?:is_)?/, '').replace(/_/g, ' ');
const worry = (p) => ({ red: 0, yellow: 1 })[p.statusTone] ?? 2;
const attention = (p) => (p.needsAttentionState || []).map((n) => String(n?.message || '').trim()).filter(Boolean);
const day = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

function stateOf(p) {
  const why = attention(p)[0];
  return `**${p.name}** is in ${p.region || 'an unknown region'}: ${p.statusLabel || 'state unknown'}${why ? ` (${why})` : ''}.`;
}
function lastDeploy(p, resources) {
  const runs = (resources?.[p.id]?.configs || []).map((c) => c.lastDeploy).filter((d) => d?.at).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return runs[0] ? `**${p.name}** was last deployed on ${day(runs[0].at)}${runs[0].result ? ` (${runs[0].result})` : ''}.` : `Workplane doesn’t hold when **${p.name}** was last deployed. Its history is in ${projectLink(p)}.`;
}
function outputsOf(p, text) {
  const all = p.outputs || [];
  if (!all.length) return `**${p.name}** has no outputs yet.`;
  const kind = outputKind(text);
  const found = kind ? all.filter((o) => kind.key.test(o.key)) : all;
  const rows = (found.length ? found : all).slice(0, 8).map((o) => `- ${o.key}: ${shownValue(o)}`);
  const more = (found.length ? found : all).length - rows.length;
  return [found.length ? `**${p.name}**:` : `**${p.name}** has no ${kind.name} in its outputs. It has:`, '', ...rows, ...(more > 0 ? [`- and ${more} more, in the project’s outputs`] : [])].join('\n');
}
/** The kind of output a question wants, or null for any. */
const outputKind = (text) => (/\burls?\b|\blinks?\b|\bendpoints?\b|\baddress(?:es)?\b|\bhostnames?\b/.test(text) ? { name: 'URL', key: /url|endpoint|host|ingress/i } : /\bip\b/.test(text) ? { name: 'IP address', key: /(?:^|_)ip(?:_|$)/i } : /\bpasswords?\b/.test(text) ? { name: 'password', key: /password/i } : null);
function outputsAnswer(q, about) {
  if (about.length < 4) return about.map((p) => outputsOf(p, q.text)).join('\n\n');
  const kind = outputKind(q.text);
  const rows = about.flatMap((p) => (p.outputs || []).filter((o) => !kind || kind.key.test(o.key)).slice(0, 2).map((o) => `- **${p.name}** ${o.key}: ${shownValue(o)}`)).slice(0, 12);
  return rows.length ? rows.join('\n') : `No project has ${kind ? `an output that holds its ${kind.name}` : 'outputs yet'}.`;
}
/** What a project is made of, as one line of words to search and to show. */
const partsOf = (p, resources) => (resources?.[p.id]?.configs || []).flatMap((c) => (c.resources || []).map((r) => ({ label: r.type === 'ibm_resource_instance' ? r.name : typeName(r.type), name: r.name, text: `${r.type} ${r.name} ${r.crn || ''}` })));

function servicesAnswer(q, projects, resources) {
  const known = projects.filter((p) => partsOf(p, resources).length);
  const term = q.odd.find((w) => w.length > 2 && !/^(?:runs?|built|use[sd]?|using)$/.test(w)) || q.text.match(/\b(?:databases?|clusters?|buckets?)\b/)?.[0];
  const where = 'The full list is in [Resource list](https://cloud.ibm.com/resources).';
  if (term) {
    const word = term.replace(/s$/, '');
    const hit = projects.map((p) => [p, [...partsOf(p, resources).filter((r) => r.text.toLowerCase().includes(word)).map((r) => `\`${r.name}\``), ...(p.outputs || []).filter((o) => `${o.key} ${o.sensitive ? '' : o.value}`.toLowerCase().includes(word)).map((o) => `${o.key} ${shownValue(o)}`)]]).filter(([, found]) => found.length);
    return hit.length ? [...hit.slice(0, 6).map(([p, found]) => `- **${p.name}**: ${found.slice(0, 3).join(', ')}`), '', where].join('\n') : `Workplane sees no ${term} in ${projects.length === 1 ? `**${projects[0].name}**` : 'your projects’ resources or outputs'}, but it doesn’t read everything. ${where}`;
  }
  if (!known.length) return `Workplane doesn’t hold what ${projects.length === 1 ? `**${projects[0].name}** uses` : 'your projects use'}. Look in [Resource list](https://cloud.ibm.com/resources).`;
  return [...known.slice(0, 8).map((p) => `- **${p.name}**: ${[...new Set(partsOf(p, resources).map((r) => r.label))].slice(0, 6).join(', ')}`), '', where].join('\n');
}

function adviceAnswer(q, projects) {
  if (/\bcompar\w+|\bvs\b|\bversus\b|\bdifferen\w+/.test(q.text)) {
    return ['| Project | State | Region | Owner |', '| --- | --- | --- | --- |', ...projects.slice(0, 10).map((p) => `| ${p.name} | ${p.statusLabel || 'unknown'} | ${p.region || ''} | ${ownerName(p) || 'Nobody'} |`)].join('\n');
  }
  if (!/\b(?:first|priorit\w+|important|worry|worried|worst|work on|look at)\b/.test(q.text)) return '';
  const flagged = projects.filter((p) => worry(p) < 2).sort((a, b) => worry(a) - worry(b));
  if (!flagged.length) return 'Nothing needs attention right now, so there’s no project to start with.';
  const why = (p) => `**${p.name}** (${attention(p)[0] || p.statusLabel})`;
  return `Start with ${why(flagged[0])}.${flagged.length > 1 ? ` Then ${list(flagged.slice(1, 4).map(why))}.` : ''}`;
}

const STATEISH = /\b(?:status|state|doing|healthy|unhealthy|ok|okay|fine|good|well|up|down|wrong|problems?|issues?|trouble|fail\w*|broken?|attention|drift\w*|happen\w*|region|where|deploy(?:ed|ing)?|show me|going on|what is|what's)\b/;

/** The answer to a question about projects from what Workplane holds, or says that it doesn't hold it. '' when it's about something else. */
export function answerInWords(q, { projects = [], resources = {}, notes = null } = {}) {
  const about = q.named.length ? q.named.map((n) => projects.find((p) => p.id === n.id) || n) : projects;
  const topic = q.topics[0]?.id || (q.named.length ? 'state' : '');
  if (!topic || !projects.length) return '';
  const one = about.length === 1 ? about[0] : null;
  const unclear = !q.named.length && PRONOUN.test(q.text) && ['deployed', 'outputs', 'owner', 'about', 'services'].includes(topic);
  if (unclear) return `Which project do you mean? Name one of ${list(projects.slice(0, 8).map((p) => `**${p.name}**`))}.`;
  if (topic === 'cost') return `Workplane doesn’t hold what ${one ? `**${one.name}** costs` : 'projects cost'}. Look in IBM Cloud under [Billing and usage](https://cloud.ibm.com/billing).`;
  if (topic === 'security') {
    const seen = about.flatMap((p) => attention(p).filter((m) => /security|0\.0\.0\.0|\bport\b|public/i.test(m)).map((m) => `- **${p.name}**: ${m}`));
    return [`Workplane doesn’t check security, so it can’t say. Look in IBM Cloud under [Security and Compliance](https://cloud.ibm.com/security-compliance/overview).`, ...(seen.length ? ['', 'What it does see:', ...seen] : [])].join('\n');
  }
  if (topic === 'advice') return adviceAnswer(q, about);
  if (topic === 'why') {
    const told = about.filter((p) => attention(p).length);
    return one ? `${stateOf(one)} The logs are in ${projectLink(one)}.` : told.length ? told.map((p) => `- ${stateOf(p)}`).join('\n') : '';
  }
  if (topic === 'services') return servicesAnswer(q, about, resources);
  if (topic === 'deployed') return about.slice(0, 8).map((p) => lastDeploy(p, resources)).join(one ? '' : '\n\n');
  if (topic === 'outputs') return outputsAnswer(q, about);
  if (topic === 'owner') {
    if (one) return ownerName(one) ? `${ownerName(one)} owns **${one.name}**.` : `Nobody is set as the owner of **${one.name}**. An Admin can set one on the project.`;
    const none = /\b(?:no|without|unowned|nobody|missing)\b/.test(q.text);
    const theirs = about.filter((p) => (none ? !ownerName(p) : ownerName(p) && hasWord(q.text, plain(ownerName(p)).split(' ')[0])));
    if (theirs.length) return `${none ? 'Nobody' : ownerName(theirs[0])} owns ${list(theirs.map((p) => `**${p.name}**`))}.`;
    if (none) return 'Every project has an owner.';
    return about.slice(0, 12).map((p) => `- **${p.name}**: ${ownerName(p) || 'Nobody'}`).join('\n');
  }
  if (!q.named.length) return '';
  // About one project, but not its state: say what isn't held before what is.
  const other = topic === 'who' || (topic === 'state' && q.text.split(' ').length > 2 && !STATEISH.test(q.text));
  return about.slice(0, 3).map((p) => {
    const noted = String(notes?.markdown || '').split('\n').filter((l) => l.includes(p.name)).slice(0, 2).map((l) => l.replace(/^[-*\s]+/, ''));
    const gap = other ? `I can’t answer that about **${p.name}**. What Workplane holds: ` : topic === 'about' && !noted.length ? `Workplane doesn’t hold a description of **${p.name}**. ` : '';
    if (/\btimers?\b|\bexpir\w+|\bdestruct\w*/.test(q.text)) return p.selfDestruct?.expiresAt && !p.selfDestruct.tornDownAt ? `**${p.name}** is torn down by its self-destruct timer on ${day(p.selfDestruct.expiresAt)}, ${p.selfDestruct.expiresAt.slice(11, 16)} UTC.` : `**${p.name}** has no self-destruct timer.`;
    return [`${gap}${stateOf(p)}${ownerName(p) ? ` ${ownerName(p)} owns it.` : topic === 'who' ? ' Nobody is set as its owner.' : ''}`, ...(noted.length ? ['', `From team notes: ${noted.join(' ')}`] : [])].join('\n');
  }).join('\n\n');
}

/**
 * The projects in the state a question asks about, in words: for a reply whose card came back broken. Only for a plain
 * question about projects; '' otherwise.
 */
export function projectsInWords(q, { projects = [] } = {}) {
  if (q.topics.length || q.named.length || q.odd.length || UNHELD.test(q.text) || NOT_PROJECTS.test(q.text)) return '';
  const wants = /\b(?:fail\w*|broken?|red)\b/.test(q.text) ? ['red'] : /\b(?:attention|drift\w*|problems?|issues?|trouble|wrong|unhealthy|yellow)\b/.test(q.text) ? ['red', 'yellow'] : /\b(?:healthy|green)\b/.test(q.text) ? ['green'] : null;
  const regions = regionsIn(q.text);
  if (!wants && !regions.length && !/\bprojects?\b/.test(q.text)) return '';
  const hit = projects.filter((p) => (!wants || wants.includes(p.statusTone)) && (!regions.length || regions.includes(String(p.region).toLowerCase())));
  const where = regions.length ? ` in ${list(regions)}` : '';
  const what = !wants ? '' : wants[0] === 'green' ? 'healthy ' : wants.length > 1 ? 'problem ' : 'failed ';
  if (!hit.length) return `Right now Workplane shows no ${what}projects${where}.`;
  return [`Right now${where}:`, '', ...hit.slice(0, 10).map((p) => `- ${stateOf(p)}`), ...(hit.length > 10 ? [`- and ${hit.length - 10} more`] : [])].join('\n');
}

/** What the model needs to answer in words: the rule about facts Workplane doesn't hold, and owners, which the workspace state leaves out. */
export function wordsPrompt(q, projects) {
  const owners = q.named.length ? projects.filter((p) => q.named.some((n) => n.id === p.id)) : q.topics.some((t) => ['owner', 'advice'].includes(t.id)) ? projects.slice(0, 20) : [];
  return [
    '## How to answer this',
    'Answer exactly what was asked, in words, from the workspace state. If the state doesn’t hold the fact, say so in one sentence and say where in IBM Cloud to look. Never guess, and don’t list projects nobody asked about.',
    ...(owners.length ? [`Project owners: ${owners.map((p) => `${p.name}: ${ownerName(p) || 'nobody'}`).join('; ')}`] : [])
  ].join('\n');
}
