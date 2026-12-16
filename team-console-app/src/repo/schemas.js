import { AGENT_ACTION_KEYS, AGENT_ACTIONS, AGENT_MODES } from '../agentActions.js';
import { ACTIVITY_TYPE_IDS } from '../../public/activityTypes.js';
import { PHRASE_FORMS, phraseProblems } from '../../public/cardPhrases.js';
import { CARD_LIMITS, CARD_NAME_PATTERN, CARD_SOURCE_IDS, CARD_STATE_IDS, CARD_TYPE_IDS, cardProblems, isCardName, RULE_OPS } from '../../public/cardTypes.js';
import { ICON_PACK_IDS } from '../../public/iconPacks.js';
import { FONT_ROLES, fontsForRole, THEME_IDS } from '../../public/themes.js';
import { NOTIFICATION_CHANNEL_IDS, NOTIFICATION_EVENT_IDS } from '../../public/notificationEvents.js';
import { MAX_ALLOWED_RESOURCE_GROUPS, RESOURCE_GROUP_NAME_PATTERN } from '../resourceGroups.js';
/**
 * JSON schemas for the Workplane repo folder, and a small validator for the subset of JSON Schema they use
 * (type, properties, required, additionalProperties, items, enum, const, pattern, minLength, maxLength,
 * minimum, maximum, minItems, maxItems, propertyNames, plus two formats: "https-url" and "catalog-source").
 * Every file read from the repo is checked here before anything is applied.
 */

export const MAX_REPO_FILE_BYTES = 256 * 1024;
export const MAX_SKILL_FILES = 200;
export const MAX_FOLDER_FILES = 300;

export const REPO_NAME_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
export const SKILL_NAME_PATTERN = '^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]?$';
const SKILL_NAME_RE = new RegExp(SKILL_NAME_PATTERN);
/** A watsonx.ai model id such as ibm/granite-4-h-small. */
export const MODEL_ID_PATTERN = '^[a-z0-9][a-z0-9._-]{0,63}/[a-z0-9][a-z0-9._-]{0,127}$';
export const MCP_SCOPES = ['projects', 'notes', 'skills', 'diagrams'];
const TOKEN_KEY_PATTERN = '^--tc-[a-z0-9-]{1,60}$';
const TOKEN_VALUE_PATTERN = '^[^;{}<>]{1,120}$';
const ID_PATTERN = '^[A-Za-z0-9_-]{1,48}$';
const REPO_PATTERN = '^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})/[A-Za-z0-9._-]{1,100}$';

export function isHttpsUrl(raw) {
  try {
    const u = new URL(String(raw || ''));
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch {
    return false;
  }
}

/**
 * Catalog sources must be https tarballs on github.com (release or archive downloads), codeload.github.com,
 * or IBM Cloud (Object Storage or *.cloud.ibm.com).
 */
export function isAllowedCatalogSource(raw) {
  if (!isHttpsUrl(raw)) return false;
  const u = new URL(raw);
  const host = u.hostname.toLowerCase();
  const tarball = /\.(tar\.gz|tgz)$/i.test(u.pathname);
  if (host === 'github.com') return tarball && /^\/[^/]+\/[^/]+\/(archive|releases\/download)\//.test(u.pathname);
  if (host === 'codeload.github.com') return /^\/[^/]+\/[^/]+\/(tar\.gz|legacy\.tar\.gz)\//.test(u.pathname) || tarball;
  if (host.endsWith('.cloud-object-storage.appdomain.cloud') || host.endsWith('.cloud.ibm.com')) return tarball;
  return false;
}

const httpsUrl = { type: 'string', format: 'https-url', maxLength: 500 };
const ICON_ID = { type: 'string', pattern: '^[a-f0-9]{32}$' };

/**
 * Change categories a team can require pull requests for (console.json `governance.prRequiredFor`).
 * The first five are governed by default; the rest are everyday edits that commit in the background.
 */
export const GOVERNANCE_CATEGORIES = ['catalog', 'skills-content', 'cards-content', 'rollback', 'project-config', 'look', 'apps', 'shortcuts', 'notes', 'pins', 'skills-toggle', 'cards-toggle', 'ai'];
export const DEFAULT_PR_REQUIRED_FOR = ['catalog', 'skills-content', 'cards-content', 'rollback', 'project-config'];
/** Use-case tags for apps (the filter chips in the apps panel). */
export const APP_CATEGORIES = ['developer', 'ai-data', 'infra-ops', 'security', 'finops', 'admin', 'partner'];

export const EVERYDAY_CATEGORIES = ['look', 'apps', 'shortcuts', 'notes', 'pins', 'skills-toggle', 'cards-toggle', 'ai'];

/* ---------- Cards (cards/<name>.json): the shape here, what fits together in cardProblems (public/cardTypes.js) ---------- */
export const MAX_CARD_BYTES = 8 * 1024;
// One line of plain text: no control or direction-changing characters.
const plainText = (maxLength) => ({ type: 'string', minLength: 1, maxLength, pattern: '^[^\\u0000-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u2069\\ufeff]+$' });
const cardFilters = { type: 'object', maxProperties: 5, propertyNames: { pattern: '^[A-Za-z]{1,24}$' }, additionalProperties: { anyOf: [{ type: 'boolean' }, plainText(CARD_LIMITS.value)] } };
const cardWhere = { ...cardFilters, additionalProperties: { anyOf: [...cardFilters.additionalProperties.anyOf, { type: 'array', minItems: 1, maxItems: 8, items: plainText(CARD_LIMITS.value) }] } };
const cardWindow = { type: 'object', additionalProperties: false, required: ['days'], properties: { days: { type: 'integer', minimum: 1, maximum: CARD_LIMITS.days } } };
// A state's word is fixed text, so it can't hold a number that looks like a count.
const cardState = { state: { enum: CARD_STATE_IDS }, word: { ...plainText(CARD_LIMITS.word), pattern: plainText(1).pattern.replace('[^', '[^0-9') } };
const cardField = { type: 'string', pattern: '^[A-Za-z]{1,24}$' };
export const CARD_SCHEMA = {
  $id: 'workplane/card.json',
  type: 'object',
  additionalProperties: false,
  required: ['title', 'type', 'source'],
  properties: {
    $schema: { type: 'string', maxLength: 300 },
    title: plainText(CARD_LIMITS.title),
    type: { enum: CARD_TYPE_IDS },
    source: { enum: CARD_SOURCE_IDS },
    where: cardWhere,
    within: cardWindow,
    fields: { type: 'array', maxItems: 6, items: cardField },
    measure: cardField,
    group: cardField,
    style: { enum: ['bar', 'line'] },
    sort: { type: 'object', additionalProperties: false, required: ['by'], properties: { by: cardField, direction: { enum: ['asc', 'desc'] } } },
    limit: { type: 'integer', minimum: 1, maximum: CARD_LIMITS.rows },
    states: {
      type: 'array',
      maxItems: CARD_LIMITS.rules,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['when', 'state'],
        properties: { when: { type: 'object', additionalProperties: false, properties: Object.fromEntries(Object.keys(RULE_OPS).map((op) => [op, { type: 'number' }])) }, ...cardState }
      }
    },
    otherwise: { type: 'object', additionalProperties: false, required: ['state'], properties: cardState },
    phrase: { type: 'object', additionalProperties: false, properties: Object.fromEntries(PHRASE_FORMS.map((f) => [f, plainText(CARD_LIMITS.phrase)])) },
    empty: plainText(CARD_LIMITS.empty),
    visibility: { enum: ['everyone', 'admins'] },
    enabled: { type: 'boolean' }
  }
};
export const cardPinsSchema = { type: 'array', maxItems: CARD_LIMITS.pins, items: { type: 'object', additionalProperties: false, required: ['card'], properties: { card: { type: 'string', pattern: CARD_NAME_PATTERN }, where: cardFilters, within: cardWindow } } };
const tokenMap = { type: 'object', propertyNames: { pattern: TOKEN_KEY_PATTERN }, additionalProperties: { type: 'string', pattern: TOKEN_VALUE_PATTERN }, maxProperties: 60 };

export const CONSOLE_SCHEMA = {
  $id: 'workplane/console.json',
  type: 'object',
  additionalProperties: false,
  required: ['version', 'title'],
  properties: {
    $schema: { type: 'string', maxLength: 300 },
    version: { const: 1 },
    title: { type: 'string', minLength: 1, maxLength: 60 },
    brand: {
      type: 'object',
      additionalProperties: false,
      properties: {
        icon: { enum: ['team', 'grid', 'compass', 'shield', 'spark', 'custom'] },
        customIconUrl: { anyOf: [{ const: '' }, httpsUrl] },
        // A theme preset (Customize → Style); tokens hold its colors plus any per-color tweaks.
        theme: { enum: THEME_IDS },
        // The team's icon pack for generic icons (custom apps, UI icons); Carbon fills gaps and draws IBM product tiles.
        iconPack: { enum: ICON_PACK_IDS },
        fonts: {
          type: 'object',
          additionalProperties: false,
          properties: Object.fromEntries(FONT_ROLES.map((role) => [role, { enum: fontsForRole(role) }]))
        },
        tokens: {
          type: 'object',
          additionalProperties: false,
          properties: { light: tokenMap, dark: tokenMap, shared: tokenMap }
        }
      }
    },
    assistant: {
      type: 'object',
      additionalProperties: false,
      properties: {
        enabled: { type: 'boolean' },
        name: { type: 'string', minLength: 1, maxLength: 60 },
        // The line under Ask's title on Home (plain text).
        subtitle: { type: 'string', minLength: 1, maxLength: 80 },
        icon: { enum: ['spark', 'bot', 'brain', 'orbit', 'compass', 'custom'] },
        customIconUrl: { anyOf: [{ const: '' }, httpsUrl] },
        // The watsonx.ai model Ask uses; Workplane accepts only the deployment's allowed models.
        model: { type: 'string', pattern: MODEL_ID_PATTERN },
        // Text attachments in Ask (paste, drop or attach; read in memory for one question, never stored).
        attachments: { type: 'boolean' }
      }
    },
    mcp: {
      type: 'object',
      additionalProperties: false,
      properties: {
        enabled: { type: 'boolean' },
        userTokens: { type: 'boolean' },
        // MCP OAuth sign-in for coding agents (default on) and how long a sign-in lasts before the agent signs in again.
        oauthEnabled: { type: 'boolean' },
        oauthMaxSessionDays: { type: 'integer', minimum: 1, maximum: 90 },
        scope: {
          type: 'object',
          additionalProperties: false,
          properties: { projects: { type: 'boolean' }, notes: { type: 'boolean' }, skills: { type: 'boolean' }, diagrams: { type: 'boolean' } }
        }
      }
    },
    // Outbound notifications: master switch and which channels each event goes to. Webhook URLs never live here.
    notifications: {
      type: 'object',
      additionalProperties: false,
      properties: {
        enabled: { type: 'boolean' },
        routes: {
          type: 'object',
          additionalProperties: false,
          properties: Object.fromEntries(NOTIFICATION_EVENT_IDS.map((id) => [id, { type: 'array', maxItems: NOTIFICATION_CHANNEL_IDS.length, items: { enum: NOTIFICATION_CHANNEL_IDS } }]))
        }
      }
    },
    // Governed agent writes: master switch, kill switch ("All agents read-only") and a mode per action.
    agents: {
      type: 'object',
      additionalProperties: false,
      properties: {
        writeEnabled: { type: 'boolean' },
        readOnly: { type: 'boolean' },
        actions: {
          type: 'object',
          additionalProperties: false,
          properties: Object.fromEntries(AGENT_ACTION_KEYS.map((k) => [k, { enum: AGENT_MODES }]))
        }
      }
    },
    aiMonthlyTokensPerPerson: { type: 'integer', minimum: 0, maximum: 10000000 },
    sampleData: { type: 'boolean' },
    aiAllowanceRequests: { type: 'boolean' },
    // Who can edit team notes in the console: everyone (default) or Admins only.
    notesMode: { enum: ['everyone', 'admins'] },
    apps: {
      type: 'array',
      maxItems: 60,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'name', 'url'],
        properties: {
          id: { type: 'string', pattern: ID_PATTERN },
          name: { type: 'string', minLength: 1, maxLength: 60 },
          description: { type: 'string', maxLength: 100 },
          url: httpsUrl,
          icon: { type: 'string', pattern: '^[A-Za-z0-9-]{1,32}$' },
          badge: { type: 'string', maxLength: 20 },
          visibility: { enum: ['included', 'available', 'excluded'] },
          iconId: ICON_ID,
          statusUrl: { type: 'string' }, // removed feature: still accepted in old repos, ignored
          statusComponent: { type: 'string', maxLength: 80 },
          statusKeywords: { type: 'array', maxItems: 10, items: { type: 'string', maxLength: 48 } },
          categories: { type: 'array', maxItems: APP_CATEGORIES.length, items: { enum: APP_CATEGORIES } }
        }
      }
    },
    shortcuts: {
      type: 'array',
      maxItems: 24,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['label', 'url'],
        properties: {
          id: { type: 'string', pattern: ID_PATTERN },
          label: { type: 'string', minLength: 1, maxLength: 50 },
          url: httpsUrl,
          adminOnly: { type: 'boolean' },
          iconId: ICON_ID
        }
      }
    },
    // The team's skill order (Work with AI → Skills): Ask buttons, the / menu and MCP list skills in this order.
    skillOrder: { type: 'array', maxItems: 100, items: { type: 'string', pattern: SKILL_NAME_PATTERN } },
    skillLabels: {
      type: 'object',
      propertyNames: { pattern: '^[a-z0-9][a-z0-9-]{0,63}$' },
      additionalProperties: { type: 'string', minLength: 1, maxLength: 40 },
      maxProperties: 100
    },
    homeLayout: {
      type: 'object',
      additionalProperties: false,
      properties: {
        order: { type: 'array', maxItems: 10, items: { enum: ['ask', 'glance', 'cards', 'apps', 'projects', 'shortcuts'] } },
        hidden: { type: 'array', maxItems: 10, items: { enum: ['ask', 'glance', 'cards', 'apps', 'projects', 'shortcuts'] } }
      }
    },
    statusPulse: {
      type: 'object',
      additionalProperties: false,
      properties: {
        ciAlerts: { type: 'boolean' },
        repoAlerts: { type: 'boolean' }
      }
    },
    // Self-destruct timer policy (templates opt in per team catalog item). Hours; maxActivePerUser 0 = no limit.
    ephemeral: {
      type: 'object',
      additionalProperties: false,
      properties: {
        defaultTtlHours: { type: 'integer', minimum: 1, maximum: 2160 },
        maxTtlHours: { type: 'integer', minimum: 1, maximum: 2160 },
        allowNever: { type: 'boolean' },
        maxActivePerUser: { type: 'integer', minimum: 0, maximum: 100 }
      }
    },
    // Team catalog deploys: the resource groups templates may deploy into (empty = Workplane's own group only). Names
    // must be groups the deploy trusted profile can reach (Workplane's own, or deploy_allowed_resource_groups).
    deploy: {
      type: 'object',
      additionalProperties: false,
      properties: {
        allowedResourceGroups: { type: 'array', maxItems: MAX_ALLOWED_RESOURCE_GROUPS, items: { type: 'string', pattern: RESOURCE_GROUP_NAME_PATTERN } }
      }
    },
    pinnedOutputs: {
      type: 'object',
      maxProperties: 100,
      propertyNames: { maxLength: 80 },
      additionalProperties: { type: 'array', maxItems: 30, items: { type: 'string', minLength: 1, maxLength: 120 } }
    },
    projectRepos: {
      type: 'object',
      maxProperties: 100,
      propertyNames: { minLength: 1, maxLength: 80 },
      additionalProperties: { type: 'string', pattern: REPO_PATTERN }
    },
    broadcasts: {
      type: 'object',
      additionalProperties: false,
      properties: {
        enabled: { type: 'boolean' }
      }
    },
    activity: {
      type: 'object',
      additionalProperties: false,
      properties: {
        adminsOnly: { type: 'boolean' },
        hiddenTypes: { type: 'array', maxItems: ACTIVITY_TYPE_IDS.length, items: { enum: ACTIVITY_TYPE_IDS } }
      }
    },
    // Cards on Home and in Ask: the feature's switch, and the cards every teammate sees on Home. Each card is its own file.
    cards: {
      type: 'object',
      additionalProperties: false,
      properties: {
        enabled: { type: 'boolean' },
        teamPins: cardPinsSchema
      }
    },
    governance: {
      type: 'object',
      additionalProperties: false,
      properties: {
        prRequiredFor: { type: 'array', maxItems: GOVERNANCE_CATEGORIES.length, items: { enum: GOVERNANCE_CATEGORIES } }
      }
    }
  }
};

/**
 * Admin settings, in console.json terms: the one schema shared by Customize, the team repo, the deployment's
 * workplane_config input and the Platform Team's fleet_policy. Each key is a console.json path; `field` is where
 * the value lives in the stored console config. Every value schema comes from CONSOLE_SCHEMA.
 */
const consoleProp = (dotted) => dotted.split('.').reduce((s, k) => s.properties[k], CONSOLE_SCHEMA);
export const ADMIN_SETTINGS = Object.fromEntries(
  [
    ['title', 'title', 'Console title'],
    ['brand.icon', 'brandIcon', 'Logo'],
    ['brand.customIconUrl', 'customBrandIconUrl', 'Custom logo URL'],
    ['brand.theme', 'theme', 'Theme'],
    ['brand.tokens', 'tokens', 'Colors'],
    ['brand.iconPack', 'iconPack', 'Icon pack'],
    ['brand.fonts.text', 'fonts.text', 'Text font'],
    ['brand.fonts.headings', 'fonts.headings', 'Headings font'],
    ['brand.fonts.code', 'fonts.code', 'Code font'],
    ['assistant.name', 'assistantName', 'Assistant name'],
    ['assistant.subtitle', 'assistantSubtitle', 'Ask subtitle'],
    ['assistant.icon', 'assistantIcon', 'Assistant icon'],
    ['assistant.customIconUrl', 'customAssistantIconUrl', 'Custom assistant icon URL'],
    ['homeLayout.order', 'homeLayout.order', 'Home section order'],
    ['homeLayout.hidden', 'homeLayout.hidden', 'Hidden Home sections'],
    ['apps', 'apps', 'Apps'],
    ['shortcuts', 'shortcuts', 'Shortcuts'],
    ['skillLabels', 'skillLabels', 'Skill button labels'],
    ['assistant.enabled', 'aiEnabled', 'AI assistant'],
    ['aiMonthlyTokensPerPerson', 'aiMonthlyTokensPerPerson', 'AI tokens per person'],
    ['aiAllowanceRequests', 'aiAllowanceRequests', 'AI allowance requests'],
    ['notesMode', 'notesMode', 'Team notes editing'],
    ['sampleData', 'sampleData', 'Demo mode'],
    ['skillOrder', 'skillOrder', 'Team skill order'],
    ['statusPulse.ciAlerts', 'statusPulse.ciAlerts', 'Status pulse CI alerts'],
    ['statusPulse.repoAlerts', 'statusPulse.repoAlerts', 'Status pulse repo alerts'],
    ['broadcasts.enabled', 'broadcastsEnabled', 'Broadcast banners'],
    ['activity.adminsOnly', 'activityAdminsOnly', 'Activity: Admins only'],
    ['activity.hiddenTypes', 'activityHiddenTypes', 'Activity: types hidden from members'],
    ['cards.enabled', 'cards.enabled', 'Cards'],
    ['cards.teamPins', 'cards.teamPins', 'Chips on everyone’s Home'],
    ['assistant.model', 'aiModelId', 'Ask model'],
    ['assistant.attachments', 'aiAttachments', 'Ask attachments'],
    ['mcp.enabled', 'mcpEnabled', 'MCP server'],
    ['mcp.userTokens', 'mcpUserTokensEnabled', 'MCP: member self-service keys'],
    ['mcp.oauthEnabled', 'mcpOauthEnabled', 'MCP: OAuth sign-in for agents'],
    ['mcp.oauthMaxSessionDays', 'mcpOauthMaxSessionDays', 'MCP: OAuth sign-in length (days)'],
    ['mcp.scope.projects', 'mcpScope.projects', 'MCP: projects and outputs'],
    ['mcp.scope.notes', 'mcpScope.notes', 'MCP: team notes'],
    ['mcp.scope.skills', 'mcpScope.skills', 'MCP: team skills'],
    ['mcp.scope.diagrams', 'mcpScope.diagrams', 'MCP: architecture diagrams'],
    ['ephemeral.defaultTtlHours', 'ephemeral.defaultTtlHours', 'Self-destruct timer: default'],
    ['ephemeral.maxTtlHours', 'ephemeral.maxTtlHours', 'Self-destruct timer: maximum'],
    ['ephemeral.allowNever', 'ephemeral.allowNever', 'Self-destruct timer: allow Never'],
    ['ephemeral.maxActivePerUser', 'ephemeral.maxActivePerUser', 'Self-destruct timer: sandboxes per person'],
    ['deploy.allowedResourceGroups', 'deploy.allowedResourceGroups', 'Deploys: allowed resource groups'],
    ['notifications.enabled', 'notifications.enabled', 'Notifications'],
    ['notifications.routes', 'notifications.routes', 'Notifications: routing'],
    ['agents.writeEnabled', 'agents.writeEnabled', 'Agent actions'],
    ['agents.readOnly', 'agents.readOnly', 'All agents read-only'],
    ...AGENT_ACTION_KEYS.map((k) => [`agents.actions.${k}`, `agents.actions.${k}`, `Agent action: ${AGENT_ACTIONS[k].label}`])
  ].map(([key, field, label]) => [key, { field, label, schema: consoleProp(key) }])
);
export const ADMIN_SETTING_KEYS = Object.keys(ADMIN_SETTINGS);

/**
 * Deployment settings the Platform Team may set in fleet_policy that Terraform applies at deploy time (the app
 * accepts and shows them, but they aren't console.json settings). A locked one ignores the matching deploy input.
 */
export const DEPLOY_SETTINGS = {
  'orchestrate.autoRegister': { label: 'watsonx Orchestrate auto-register', input: 'auto_register_orchestrate', schema: { type: 'boolean' } },
  'orchestrate.writeAccess': { label: 'watsonx Orchestrate write access (Admin creates the write key)', input: 'orchestrate_write_access', schema: { type: 'boolean' } },
  'assistant.provider': { label: 'Ask AI provider', input: 'ai_provider', schema: { enum: ['watsonx', 'openai_compatible'] } },
  'assistant.fallbackToWatsonx': { label: 'Ask: fall back to watsonx.ai when the external provider fails', input: 'ai_fallback_to_watsonx', schema: { type: 'boolean' } },
  'notifications.manageDestinations': { label: 'Notifications: manage Event Notifications destinations (Manager role on that instance)', input: 'event_notifications_manage_destinations', schema: { type: 'boolean' } }
};

/**
 * console.json paths that are not fleet settings, and why. Every other path in CONSOLE_SCHEMA must be a fleet_policy
 * key (test/fleet-parity.test.js fails otherwise), so a new setting can't ship without fleet support.
 */
export const FLEET_EXCLUDED_PATHS = {
  $schema: 'editor hint, not a setting',
  version: 'file format version',
  pinnedOutputs: "per-project data: each project's pinned outputs",
  projectRepos: 'per-project data: the repo linked to each project',
  'governance.prRequiredFor': 'lives only in the team repo, which already governs itself through pull requests'
};

/** Every fleet_policy key: console settings, then deploy-time settings. */
export const FLEET_KEYS = [...ADMIN_SETTING_KEYS, ...Object.keys(DEPLOY_SETTINGS)];

/**
 * The deployment's fleet_policy input: `defaults` (applied when the policy changes, like workplane_config) and
 * `locked` (keys Admins can't change in the console, the API or the team repo). A locked key needs a default.
 */
export const FLEET_POLICY_SCHEMA = {
  $id: 'workplane/fleet-policy.json',
  type: 'object',
  additionalProperties: false,
  properties: {
    defaults: {
      type: 'object',
      additionalProperties: false,
      properties: Object.fromEntries([...ADMIN_SETTING_KEYS.map((k) => [k, ADMIN_SETTINGS[k].schema]), ...Object.entries(DEPLOY_SETTINGS).map(([k, d]) => [k, d.schema])])
    },
    locked: { type: 'array', maxItems: FLEET_KEYS.length, items: { enum: FLEET_KEYS } }
  }
};

export const CATALOG_SCHEMA = {
  $id: 'workplane/catalog.json',
  type: 'object',
  additionalProperties: false,
  properties: {
    $schema: { type: 'string', maxLength: 300 },
    prune: { type: 'boolean' },
    offerings: {
      type: 'array',
      maxItems: 100,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'label', 'source', 'version'],
        properties: {
          name: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{1,79}$' },
          label: { type: 'string', minLength: 1, maxLength: 90 },
          description: { type: 'string', maxLength: 220 },
          source: { type: 'string', format: 'catalog-source', maxLength: 500 },
          version: { type: 'string', pattern: '^v?\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?$' },
          flavors: { type: 'array', maxItems: 10, items: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,47}$' } },
          repo: { type: 'string', pattern: REPO_PATTERN },
          // Allow the self-destruct timer for projects started from this template (same as the workplane:ephemeral_ready tag).
          ephemeral: { type: 'boolean' }
        }
      }
    },
    ibmArchitectures: {
      type: 'array',
      maxItems: 60,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'name'],
        properties: {
          id: { type: 'string', pattern: '^[A-Za-z0-9._-]{1,80}$' },
          name: { type: 'string', minLength: 1, maxLength: 80 },
          label: { type: 'string', maxLength: 90 },
          description: { type: 'string', maxLength: 220 },
          category: { type: 'string', maxLength: 48 },
          consoleUrl: httpsUrl,
          // Allow the self-destruct timer for projects started from this template.
          ephemeral: { type: 'boolean' },
          // Where it was added from: the IBM Cloud catalog (default) or the IBM Cloud community registry.
          source: { type: 'string', enum: ['ibm', 'community'] },
          // The one variation (flavor) this entry is; entries of the same template share one private offering.
          variation: { type: 'string', minLength: 1, maxLength: 48 },
          templateLabel: { type: 'string', maxLength: 60 },
          // The public offering it's imported from (Catalog Management catalog and offering IDs).
          catalogId: { type: 'string', pattern: '^[A-Za-z0-9-]{1,60}$' },
          offeringId: { type: 'string', pattern: '^[A-Za-z0-9._-]{1,80}$' },
          // The version the team is on; a newer public version is only pulled in when this changes.
          version: { type: 'string', pattern: '^v?\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?$' },
          // Team settings: input defaults, inputs hidden from or locked for members, a note, One click deploy.
          team: {
            type: 'object',
            additionalProperties: false,
            properties: {
              defaults: { type: 'object', maxProperties: 100, propertyNames: { pattern: '^[a-zA-Z0-9_-]{1,64}$' } },
              hidden: { type: 'array', maxItems: 100, items: { type: 'string', pattern: '^[a-zA-Z0-9_-]{1,64}$' } },
              locked: { type: 'array', maxItems: 100, items: { type: 'string', pattern: '^[a-zA-Z0-9_-]{1,64}$' } },
              note: { type: 'string', maxLength: 500 },
              oneClick: { type: 'boolean' }
            }
          }
        }
      }
    }
  }
};

export const MAX_SKILL_STEPS = 8;
export const MAX_SKILL_INPUTS = 5;
/** Places in Workplane a skill step can open (`open:`), besides an https `link:`. */
export const STEP_OPEN_TARGETS = ['work-with-ai', 'mcp-tokens', 'new-project', 'notes'];

export const SKILL_FRONTMATTER_SCHEMA = {
  $id: 'workplane/skills/<name>/SKILL.md (frontmatter)',
  type: 'object',
  required: ['name', 'description'],
  properties: {
    name: { type: 'string', pattern: SKILL_NAME_PATTERN },
    description: { type: 'string', minLength: 1, maxLength: 1024 },
    enabled: { type: 'boolean' },
    // UI-only keys: how Workplane shows the skill. Stripped when the skill is served over MCP.
    button_label: { type: 'string', minLength: 1, maxLength: 40 },
    show_in_chat_box: { type: 'boolean' },
    visibility: { enum: ['all', 'admin'] },
    starter: { type: 'boolean' },
    fallback_mode: { enum: ['event_list', 'raw_cleanup', 'card_form', 'hide'] },
    // Cards Ask shows above the skill's answer: up to four names, such as "failed-deploys, needs-attention".
    cards: { type: 'string', maxLength: 200, pattern: '^[a-z0-9-]+(?:\\s*,\\s*[a-z0-9-]+){0,3}$' },
    // An older name that was reserved and never did anything; still accepted so existing files stay valid.
    home_card: { type: 'string', maxLength: 80 },
    // Named inputs an agent fills in when it runs the skill as an MCP prompt (prompts/get arguments).
    inputs: {
      type: 'array',
      maxItems: MAX_SKILL_INPUTS,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'description'],
        properties: {
          name: { type: 'string', pattern: '^[a-z][a-z0-9_]{0,31}$' },
          description: { type: 'string', minLength: 1, maxLength: 200 },
          required: { type: 'boolean' }
        }
      }
    },
    // A step-by-step flow: Ask runs one step at a time (Next / Back), and the $0 fallback shows each step's instructions.
    steps: {
      type: 'array',
      minItems: 2,
      maxItems: MAX_SKILL_STEPS,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'prompt'],
        properties: {
          title: { type: 'string', minLength: 1, maxLength: 60 },
          prompt: { type: 'string', minLength: 1, maxLength: 600 },
          instructions: { type: 'string', minLength: 1, maxLength: 600 },
          link: { type: 'string', format: 'https-url', maxLength: 500 },
          link_label: { type: 'string', minLength: 1, maxLength: 40 },
          open: { enum: STEP_OPEN_TARGETS },
          fallback: { enum: ['event_list'] }
        }
      }
    }
  }
};

/** Frontmatter keys that only shape Workplane's UI; agents reading a skill over MCP never see them. */
export const SKILL_UI_KEYS = ['button_label', 'show_in_chat_box', 'visibility', 'starter', 'fallback_mode', 'cards', 'home_card'];

function typeOf(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (Number.isInteger(v)) return 'integer';
  return typeof v;
}

/** Validate `value` against `schema`; returns a list of `{ path, message }`. */
export function validate(schema, value, path = '') {
  const errors = [];
  const at = path || '/';
  const fail = (message) => errors.push({ path: at, message });

  if (schema.anyOf) {
    if (!schema.anyOf.some((s) => validate(s, value, path).length === 0)) {
      fail('does not match any allowed form');
    }
    return errors;
  }
  if ('const' in schema && value !== schema.const) {
    fail(`must be ${JSON.stringify(schema.const)}`);
    return errors;
  }
  if (schema.enum && !schema.enum.includes(value)) {
    fail(`must be one of ${schema.enum.join(', ')}`);
    return errors;
  }
  if (schema.type) {
    const t = typeOf(value);
    const ok = schema.type === t || (schema.type === 'number' && t === 'integer');
    if (!ok) {
      fail(`must be ${schema.type === 'integer' ? 'a whole number' : `a ${schema.type}`}`);
      return errors;
    }
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) fail(`must not be empty`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) fail(`must be at most ${schema.maxLength} characters`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) fail('has an invalid format');
    if (schema.format === 'https-url' && !isHttpsUrl(value)) fail('must be an https:// URL');
    if (schema.format === 'catalog-source' && !isAllowedCatalogSource(value)) {
      fail('must be an https tarball URL on github.com, codeload.github.com or IBM Cloud');
    }
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) fail(`must be at least ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) fail(`must be at most ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) fail(`needs at least ${schema.minItems} items`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) fail(`allows at most ${schema.maxItems} items`);
    if (schema.items) value.forEach((item, i) => errors.push(...validate(schema.items, item, `${path}/${i}`)));
  }
  if (typeOf(value) === 'object') {
    const keys = Object.keys(value);
    if (schema.maxProperties !== undefined && keys.length > schema.maxProperties) fail(`allows at most ${schema.maxProperties} entries`);
    for (const req of schema.required || []) {
      if (!(req in value)) errors.push({ path: `${path}/${req}`, message: 'is required' });
    }
    for (const key of keys) {
      const childPath = `${path}/${key}`;
      if (schema.propertyNames) {
        errors.push(...validate({ type: 'string', ...schema.propertyNames }, key, childPath).map((e) => ({ ...e, message: `key ${e.message}` })));
      }
      if (schema.properties && Object.hasOwn(schema.properties, key)) {
        errors.push(...validate(schema.properties[key], value[key], childPath));
      } else if (schema.additionalProperties === false) {
        errors.push({ path: childPath, message: 'is not allowed' });
      } else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
        errors.push(...validate(schema.additionalProperties, value[key], childPath));
      }
    }
  }
  return errors;
}

/* ---------- SKILL.md frontmatter ---------- */

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

function parseScalar(raw) {
  const v = raw.trim();
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (/^".*"$/.test(v) || /^'.*'$/.test(v)) return v.slice(1, -1);
  return v;
}

/**
 * Parse the simple `key: value` frontmatter used by SKILL.md files, plus one level of list of maps (for `steps:`):
 *
 *   steps:
 *     - title: Check MCP
 *       prompt: Say whether MCP is on.
 *
 * Returns null when there is none.
 */
export function parseFrontmatter(content) {
  const m = String(content || '').match(FRONTMATTER_RE);
  if (!m) return null;
  const data = {};
  let listKey = '';
  let item = null;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (kv) {
      item = null;
      listKey = kv[2].trim() === '' ? kv[1] : '';
      data[kv[1]] = listKey ? [] : parseScalar(kv[2]);
      continue;
    }
    if (!listKey) continue;
    const first = line.match(/^\s+-\s+([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (first) {
      item = { [first[1]]: parseScalar(first[2]) };
      data[listKey].push(item);
      continue;
    }
    const more = line.match(/^\s+([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (more && item) item[more[1]] = parseScalar(more[2]);
  }
  // A key with no value and no list under it stays an empty string, as before.
  for (const [k, v] of Object.entries(data)) if (Array.isArray(v) && !v.length) data[k] = '';
  return data;
}

/** A skill's steps from its frontmatter, cleaned (title, prompt, optional instructions, link, open, fallback); [] when it has none. */
export function skillSteps(fm) {
  const raw = Array.isArray(fm?.steps) ? fm.steps : [];
  const steps = raw
    .filter((st) => st && typeof st.title === 'string' && st.title.trim() && typeof st.prompt === 'string' && st.prompt.trim())
    .slice(0, MAX_SKILL_STEPS)
    .map((st) => ({
      title: st.title.trim().slice(0, 60),
      prompt: st.prompt.trim().slice(0, 600),
      ...(typeof st.instructions === 'string' && st.instructions.trim() ? { instructions: st.instructions.trim().slice(0, 600) } : {}),
      ...(isHttpsUrl(st.link) ? { link: String(st.link), linkLabel: typeof st.link_label === 'string' && st.link_label.trim() ? st.link_label.trim().slice(0, 40) : 'Open in IBM Cloud' } : {}),
      ...(STEP_OPEN_TARGETS.includes(st.open) ? { open: st.open } : {}),
      ...(st.fallback === 'event_list' ? { fallback: 'event_list' } : {})
    }));
  return steps.length >= 2 ? steps : [];
}

/** A skill's named inputs from its frontmatter (name, description, required), cleaned; [] when it has none. */
export function skillInputs(fm) {
  const raw = Array.isArray(fm?.inputs) ? fm.inputs : [];
  const seen = new Set();
  return raw
    .filter((it) => it && /^[a-z][a-z0-9_]{0,31}$/.test(String(it.name || '')) && typeof it.description === 'string' && it.description.trim())
    .filter((it) => !seen.has(it.name) && seen.add(it.name))
    .slice(0, MAX_SKILL_INPUTS)
    .map((it) => ({ name: it.name, description: it.description.trim().slice(0, 200), required: it.required === true }));
}

/**
 * A SKILL.md as agents read it over MCP: no UI-only keys, and, for a step-by-step skill, its steps spelled out as a
 * numbered `## Steps` section (the frontmatter list stays too), so any agent can follow them in order.
 */
export function skillTextForAgents(content) {
  const text = stripUiKeys(content);
  const steps = skillSteps(parseFrontmatter(text));
  if (!steps.length || /^## Steps\s*$/m.test(text.replace(FRONTMATTER_RE, ''))) return text;
  const lines = steps.map((st, i) => `${i + 1}. **${st.title}**: ${st.prompt}${st.link ? ` (${st.link})` : ''}`);
  return `${text.replace(/\s+$/, '')}\n\n## Steps\nRun these one at a time, in order; finish each before the next.\n${lines.join('\n')}\n`;
}

/** Remove the `enabled:` line from a SKILL.md frontmatter (the console tracks it separately). */
export function stripEnabledFlag(content) {
  const text = String(content || '');
  const m = text.match(FRONTMATTER_RE);
  if (!m) return text;
  const lines = m[1].split(/\r?\n/).filter((l) => !/^enabled\s*:/.test(l));
  return text.replace(FRONTMATTER_RE, `---\n${lines.join('\n')}\n---\n`);
}

/** Write `enabled: true|false` into a SKILL.md frontmatter, adding a frontmatter block when there is none. */
export function withEnabledFlag(content, name, enabled) {
  const text = stripEnabledFlag(content);
  const m = text.match(FRONTMATTER_RE);
  if (!m) {
    return `---\nname: ${name}\ndescription: team skill\nenabled: ${Boolean(enabled)}\n---\n\n${text}`;
  }
  return text.replace(FRONTMATTER_RE, `---\n${m[1]}\nenabled: ${Boolean(enabled)}\n---\n`);
}

/** Remove the UI-only frontmatter keys (SKILL_UI_KEYS), for MCP and agents. */
export function stripUiKeys(content) {
  const text = String(content || '');
  const m = text.match(FRONTMATTER_RE);
  if (!m) return text;
  const re = new RegExp(`^(${SKILL_UI_KEYS.join('|')})\\s*:`);
  const lines = m[1].split(/\r?\n/).filter((l) => !re.test(l));
  return text.replace(FRONTMATTER_RE, `---\n${lines.join('\n')}\n---\n`);
}

/** How Workplane shows a skill, from its frontmatter, with defaults for keys that aren't set. */
export function skillUiMeta(content) {
  const fm = parseFrontmatter(content) || {};
  // Required named inputs: the skill button asks for them before running (Ask shows the first as a question).
  const inputs = skillInputs(fm).filter((it) => it.required && it.name !== 'step');
  // Cards Ask shows above its answer. One that's missing, off or not for this person is simply left out.
  const cards = typeof fm.cards === 'string' ? [...new Set(fm.cards.split(',').map((n) => n.trim()).filter(isCardName))].slice(0, 4) : [];
  const label = typeof fm.button_label === 'string' ? fm.button_label.trim().slice(0, 40) : '';
  return {
    buttonLabel: label,
    showInChatBox: fm.show_in_chat_box !== false,
    visibility: fm.visibility === 'admin' ? 'admin' : 'all',
    starter: fm.starter === true,
    fallbackMode: ['event_list', 'raw_cleanup', 'card_form', 'hide'].includes(fm.fallback_mode) ? fm.fallback_mode : 'hide',
    steps: skillSteps(fm),
    ...(cards.length ? { cards } : {}),
    ...(inputs.length ? { inputs } : {})
  };
}

export function isValidSkillName(name) {
  return SKILL_NAME_RE.test(String(name || ''));
}

/** Validate one SKILL.md. Returns `{ errors, enabled }`. */
export function validateSkillFile(folderName, content) {
  const where = `skills/${folderName}/SKILL.md`;
  const errors = [];
  if (!isValidSkillName(folderName)) {
    errors.push({ file: where, path: '/', message: 'folder name must be 1–64 lowercase letters, digits or hyphens' });
  }
  const fm = parseFrontmatter(content);
  if (!fm) {
    errors.push({ file: where, path: '/', message: 'needs a frontmatter block with name and description' });
    return { errors, enabled: true };
  }
  for (const e of validate(SKILL_FRONTMATTER_SCHEMA, fm)) errors.push({ file: where, ...e });
  if (fm.name && fm.name !== folderName) {
    errors.push({ file: where, path: '/name', message: `must match the folder name "${folderName}"` });
  }
  if (!String(content).replace(FRONTMATTER_RE, '').trim()) {
    errors.push({ file: where, path: '/', message: 'has no instructions after the frontmatter' });
  }
  return { errors, enabled: fm.enabled !== false };
}

export function validateJsonFile(file, text, schema) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return { value: null, errors: [{ file, path: '/', message: `is not valid JSON (${err.message})` }] };
  }
  const errors = validate(schema, parsed).map((e) => ({ file, ...e }));
  return { value: parsed, errors };
}

/** Problems with a card that is already parsed JSON: its shape first, then what fits together. */
export function cardErrors(card) {
  const errors = validate(CARD_SCHEMA, card);
  return errors.length ? errors : [...cardProblems(card), ...phraseProblems(card)];
}

/** Validate one cards/<name>.json. Returns { card, enabled, errors }; `card` has no `enabled` or `$schema`. */
export function validateCardFile(name, text) {
  const file = `cards/${name}.json`;
  const fail = (message) => ({ card: null, enabled: true, errors: [{ file, path: '/', message }] });
  if (!isCardName(name)) return fail('file name must be 1 to 48 lowercase letters, digits or hyphens');
  if (Buffer.byteLength(String(text ?? ''), 'utf8') > MAX_CARD_BYTES) return fail('is larger than 8 KB');
  const { value, errors } = validateJsonFile(file, text, CARD_SCHEMA);
  const all = errors.length ? errors : [...cardProblems(value), ...phraseProblems(value)].map((e) => ({ file, ...e }));
  if (all.length) return { card: null, enabled: true, errors: all };
  const { enabled, $schema: _schema, ...card } = value;
  return { card, enabled: enabled !== false, errors: [] };
}

/** A card as its file holds it. */
export const cardFileText = (card, enabled = true) => `${JSON.stringify({ ...card, enabled: Boolean(enabled) }, null, 2)}\n`;
