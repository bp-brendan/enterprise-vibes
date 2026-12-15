import { buildAgentGuideMarkdown, buildMcpClientConfig, WAKE_UP_TEXT } from './agent-guide.js';
import { designFields, getCarbonTemplate, listCarbonTemplates, validateCarbon } from './carbon/index.js';
import { getCarbonComponent, listCarbonComponents } from './carbon/prompt.js';
import { isExposable, logError } from './errors.js';
import { ACCESS_MODES } from './data/rules.js';
import { isReservedSitePath } from './storage.js';
import { extractZip, sanitizeRelativePath } from './zip.js';

export const MCP_SERVER_VERSION = '2.1.2';
const MAX_BATCH = 20;

const PROTOCOL_VERSION = '2024-11-05';

const TOOL_DEFINITIONS = [
  {
    name: 'list_files',
    description: 'List all files in the live hosted Enterprise Vibes workspace with sizes and editable flags.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false
    }
  },
  {
    name: 'read_file',
    description: 'Read the UTF-8 contents of an editable text file in the live hosted workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Relative POSIX path inside the workspace (defaults to index.html).'
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'write_file',
    description: 'Create or update a text file in the live hosted workspace and publish a new version snapshot.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Relative POSIX file path (e.g., index.html, styles/main.css, app.js).'
        },
        content: {
          type: 'string',
          description: 'Full UTF-8 file contents to write.'
        },
        summary: {
          type: 'string',
          description: 'Optional short version snapshot summary.'
        }
      },
      required: ['path', 'content'],
      additionalProperties: false
    }
  },
  {
    name: 'delete_file',
    description: 'Delete a non-entry file from the live workspace (index.html cannot be deleted).',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Relative POSIX file path to remove.'
        }
      },
      required: ['path'],
      additionalProperties: false
    }
  },
  {
    name: 'upload_bundle',
    description: 'Upload a base64-encoded .html file, multi-file .zip bundle, or individual static asset.',
    inputSchema: {
      type: 'object',
      properties: {
        fileName: {
          type: 'string',
          description: 'Filename including extension (e.g., site.zip, index.html, logo.svg).'
        },
        dataBase64: {
          type: 'string',
          description: 'Base64-encoded file bytes.'
        }
      },
      required: ['fileName', 'dataBase64'],
      additionalProperties: false
    }
  },
  {
    name: 'list_versions',
    description: 'List stored versions for rollback: the last 15 plus any the owner pinned, each with its summary, time and who made it (owner, AI or agent).',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false
    }
  },
  {
    name: 'restore_version',
    description:
      'Restore a previous snapshot by versionId and make it the live hosted site. Pass path to restore only that one file from the snapshot and keep the rest of the current site.',
    inputSchema: {
      type: 'object',
      properties: {
        versionId: {
          type: 'string',
          description: 'Snapshot versionId from list_versions.'
        },
        path: {
          type: 'string',
          description: 'Optional: restore only this file (for example styles.css) from the snapshot.'
        }
      },
      required: ['versionId'],
      additionalProperties: false
    }
  },
  {
    name: 'get_posture',
    description: 'Read live IBM Cloud security, Trusted Profile, CBR, storage, management plane, and watsonx usage posture.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false
    }
  },
  {
    name: 'list_carbon_components',
    description:
      'List the Carbon Design System component families vendored in this studio (Carbon Web Components, cds-* tags) and the asset URLs every page must load. Use this before writing UI so you pick the right component for the job.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'get_carbon_component',
    description:
      'Get one Carbon component family: when to use it, allowed parents/children, required attributes and labels, every attribute with enum values, the script entry, and a canonical correct snippet. Accepts a family id (e.g. "data-table", "modal") or a tag (e.g. "cds-text-input").',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string', description: 'Family id or cds-* tag name.' } },
      required: ['name'],
      additionalProperties: false
    }
  },
  {
    name: 'validate_carbon',
    description:
      'Validate HTML against the Carbon rules this studio enforces on save (unknown tags/attributes, invalid enum values, nesting, missing labels, raw HTML controls, missing /_carbon assets, non-token colours, non-Plex fonts). Returns { ok, errors, warnings, violations:[{rule,severity,message,line,fix}] }.',
    inputSchema: {
      type: 'object',
      properties: {
        html: { type: 'string', description: 'Full HTML page (or a fragment with fragment: true).' },
        fragment: { type: 'boolean', description: 'Skip page-level checks (assets, lang, viewport) for snippets.' }
      },
      required: ['html'],
      additionalProperties: false
    }
  },
  {
    name: 'list_carbon_templates',
    description: 'List valid, responsive, accessible Carbon starter pages (dashboard shell, form, data table, landing).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'get_carbon_template',
    description: 'Get the full HTML of a Carbon starter page by name; write it with write_file and then edit it.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string', description: 'Template name from list_carbon_templates.' } },
      required: ['name'],
      additionalProperties: false
    }
  },
  {
    name: 'get_agent_guide',
    description: 'Retrieve the deployment-specific AGENTS.md markdown and MCP client configuration JSON.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false
    }
  }
];

function jsonRpcError(id, code, message) {
  return {
    jsonrpc: '2.0',
    id: id ?? null,
    error: { code, message }
  };
}

function toolTextResult(data, isError = false) {
  const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
  return {
    content: [{ type: 'text', text }],
    ...(isError ? { isError: true } : {})
  };
}

/** Vibes Data tools: listed only when the deployment has Vibes Data (enable_vibes_data). */
export const DATA_TOOL_DEFINITIONS = [
  {
    name: 'data_list_collections',
    description: 'List Vibes Data collections and their access rules (private, users-read, users-write, submit-only, public-read). Hosted pages read and write them at the relative URL _data/<collection> with the client _data/client.js.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'data_query',
    description: 'Read documents from a Vibes Data collection (as the owner). Equality filters on top-level fields only; sort by _created or _updated; limit 1-100; pass the returned bookmark for the next page.',
    inputSchema: {
      type: 'object',
      properties: {
        collection: { type: 'string', description: 'Collection name (lowercase letters, digits, hyphens).' },
        where: { type: 'object', description: 'Equality filters, e.g. {"status":"open"}. Values: string, number, boolean or null.' },
        sort: { type: 'string', enum: ['_created', '_updated'] },
        order: { type: 'string', enum: ['asc', 'desc'] },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
        bookmark: { type: 'string' }
      },
      required: ['collection'],
      additionalProperties: false
    }
  },
  {
    name: 'data_put_rules',
    description: 'Create a Vibes Data collection or change its access rule. Agent tokens cannot set "public-read" (the owner does that in the studio). A collection must have a rule before hosted pages can use it.',
    inputSchema: {
      type: 'object',
      properties: {
        collection: { type: 'string', description: 'Collection name: 1-40 lowercase letters, digits and hyphens, starting with a letter.' },
        access: { type: 'string', enum: ACCESS_MODES },
        editOthers: { type: 'boolean', description: 'users-write only: let colleagues edit and delete each other\'s items (default false).' }
      },
      required: ['collection', 'access'],
      additionalProperties: false
    }
  }
];

function stripDataBackup(fileMap) {
  let found = false;
  for (const key of [...fileMap.keys()]) {
    let safe = key;
    try {
      safe = sanitizeRelativePath(key);
    } catch {
      // invalid paths are rejected by saveSiteFiles
    }
    if (isReservedSitePath(safe)) {
      fileMap.delete(key);
      found = true;
    }
  }
  return found;
}

/** Who made a change, recorded with the version it creates. */
function actorOf(session) {
  return session?.method === 'agent-token' ? { kind: 'agent', name: session.tokenLabel || 'Agent' } : { kind: 'owner' };
}

export function createMcpHandler({ config, storage, buildPosture, getBaseUrl, getSiteUrl, data = null }) {
  const dataTools = Boolean(data?.enabled);
  const tools = dataTools ? [...TOOL_DEFINITIONS, ...DATA_TOOL_DEFINITIONS] : TOOL_DEFINITIONS;
  // Every MCP caller is the owner (owner browser session or the owner's agent token); colleagues never get
  // studio credentials, so they cannot reach /api/mcp at all. Data tools still run through the rules engine.
  const ownerPrincipal = (session) => ({ kind: 'owner', email: session?.email || 'owner', agent: session?.method === 'agent-token' });

  const siteUrlFor = (req, session) => (getSiteUrl ? getSiteUrl(req, session) : `${getBaseUrl(req)}/site/`);

  async function executeTool(name, args = {}, req, session) {
    switch (name) {
      case 'list_files': {
        const manifest = await storage.getManifest();
        return toolTextResult({
          entryFile: manifest.entryFile,
          updatedAt: manifest.updatedAt,
          siteUrl: siteUrlFor(req, session),
          files: manifest.files
        });
      }

      case 'read_file': {
        const targetPath = String(args.path || 'index.html').trim() || 'index.html';
        const { manifest, files } = await storage.getAllLiveFiles();
        const meta = manifest.files.find((f) => f.path === targetPath);
        if (!meta) {
          return toolTextResult(`File not found: ${targetPath}`, true);
        }
        if (!meta.editable) {
          return toolTextResult(`Binary asset (${targetPath}, ${meta.size} bytes) cannot be read as UTF-8 text. Download it with GET /api/site/file?path=${encodeURIComponent(targetPath)} and your agent token.`, true);
        }
        const buf = files.get(targetPath);
        return toolTextResult({
          path: targetPath,
          size: meta.size,
          content: buf ? buf.toString('utf8') : ''
        });
      }

      case 'write_file': {
        const targetPath = String(args.path || '').trim();
        if (!targetPath || typeof args.content !== 'string') {
          return toolTextResult('Both path and string content are required.', true);
        }
        const manifest = await storage.updateSingleFile(
          targetPath,
          Buffer.from(args.content, 'utf8'),
          args.summary || `MCP updated ${targetPath}`,
          { actor: actorOf(session) }
        );
        return toolTextResult({
          ok: true,
          siteUrl: siteUrlFor(req, session),
          manifest,
          ...designFields(manifest)
        });
      }

      case 'delete_file': {
        const targetPath = String(args.path || '').trim();
        if (!targetPath) {
          return toolTextResult('path is required.', true);
        }
        const manifest = await storage.deleteSingleFile(targetPath, { actor: actorOf(session) });
        return toolTextResult({ ok: true, manifest });
      }

      case 'upload_bundle': {
        const fileName = String(args.fileName || '').trim();
        const dataBase64 = String(args.dataBase64 || '').trim();
        if (!fileName || !dataBase64) {
          return toolTextResult('fileName and dataBase64 are required.', true);
        }
        const rawBuf = Buffer.from(dataBase64, 'base64');
        const lower = fileName.toLowerCase();
        let manifest;
        let dataBackupFound = false;
        if (lower.endsWith('.zip')) {
          const extracted = extractZip(rawBuf);
          dataBackupFound = stripDataBackup(extracted);
          manifest = await storage.saveSiteFiles(extracted, {
            source: 'mcp-zip-upload',
            summary: `MCP uploaded ZIP bundle (${fileName})`,
            actor: actorOf(session)
          });
        } else if (lower.endsWith('.html') || lower.endsWith('.htm')) {
          manifest = await storage.saveSiteFiles(new Map([['index.html', rawBuf]]), {
            source: 'mcp-html-upload',
            summary: `MCP uploaded ${fileName}`,
            actor: actorOf(session)
          });
        } else {
          manifest = await storage.updateSingleFile(fileName, rawBuf, `MCP uploaded asset ${fileName}`, { actor: actorOf(session) });
        }
        return toolTextResult({
          ok: true,
          siteUrl: siteUrlFor(req, session),
          manifest,
          ...designFields(manifest),
          ...(dataBackupFound ? { dataBackupFound: true, dataNote: 'The ZIP had a data backup (_vibes/data.json); it was not published.' } : {})
        });
      }

      case 'data_list_collections': {
        if (!dataTools) return toolTextResult('Vibes Data is not enabled for this deployment.', true);
        return toolTextResult({ endpoint: '_data/', client: '_data/client.js', collections: await data.listCollections(ownerPrincipal(session)) });
      }

      case 'data_query': {
        if (!dataTools) return toolTextResult('Vibes Data is not enabled for this deployment.', true);
        const { collection, ...query } = args || {};
        return toolTextResult(await data.list(ownerPrincipal(session), String(collection || ''), query));
      }

      case 'data_put_rules': {
        if (!dataTools) return toolTextResult('Vibes Data is not enabled for this deployment.', true);
        const rule = await data.putRule(ownerPrincipal(session), String(args.collection || ''), {
          access: args.access,
          ...(args.editOthers !== undefined ? { editOthers: args.editOthers } : {})
        });
        return toolTextResult({ ok: true, rule });
      }

      case 'list_versions': {
        const versions = await storage.listVersions();
        return toolTextResult({ versions });
      }

      case 'restore_version': {
        const versionId = String(args.versionId || '').trim();
        if (!versionId) {
          return toolTextResult('versionId is required.', true);
        }
        const restorePath = typeof args.path === 'string' && args.path.trim() ? args.path.trim() : undefined;
        const manifest = await storage.restoreVersion(versionId, { path: restorePath, actor: actorOf(session) });
        return toolTextResult({ ok: true, manifest });
      }

      case 'get_posture': {
        const posture = await buildPosture(req, session);
        return toolTextResult(posture);
      }

      case 'list_carbon_components': {
        return toolTextResult({
          designSystem: config.designSystem || 'none',
          designEnforcement: config.designSystem === 'carbon' ? config.designEnforcement : 'off',
          ...listCarbonComponents()
        });
      }

      case 'get_carbon_component': {
        const component = getCarbonComponent(args.name);
        if (!component) {
          return toolTextResult(`Unknown Carbon component "${String(args.name || '').slice(0, 60)}". Call list_carbon_components for the available families.`, true);
        }
        return toolTextResult(component);
      }

      case 'validate_carbon': {
        if (typeof args.html !== 'string') return toolTextResult('html (string) is required.', true);
        return toolTextResult(
          validateCarbon(args.html, {
            mode: config.designEnforcement === 'enforce' ? 'enforce' : 'report',
            fragment: args.fragment === true
          })
        );
      }

      case 'list_carbon_templates': {
        return toolTextResult({ templates: listCarbonTemplates() });
      }

      case 'get_carbon_template': {
        const template = getCarbonTemplate(args.name);
        if (!template) {
          return toolTextResult(`Unknown Carbon template "${String(args.name || '').slice(0, 60)}". Call list_carbon_templates.`, true);
        }
        return toolTextResult(template);
      }

      case 'get_agent_guide': {
        const baseUrl = getBaseUrl(req);
        const posture = await buildPosture(req, session);
        return toolTextResult({
          markdown: buildAgentGuideMarkdown(config, baseUrl, posture),
          mcpConfig: buildMcpClientConfig(baseUrl)
        });
      }

      default:
        return toolTextResult(`Unknown MCP tool: ${name}`, true);
    }
  }

  /** Handles a single request object or a JSON-RPC batch array. */
  async function handle(rpcBody, req, session) {
    if (Array.isArray(rpcBody)) {
      if (rpcBody.length === 0) {
        return { status: 400, body: jsonRpcError(null, -32600, 'Empty JSON-RPC batch') };
      }
      if (rpcBody.length > MAX_BATCH) {
        return { status: 400, body: jsonRpcError(null, -32600, `JSON-RPC batch too large (max ${MAX_BATCH})`) };
      }
      const responses = [];
      for (const item of rpcBody) {
        const r = await handleOne(item, req, session);
        if (r.body !== null) responses.push(r.body);
      }
      if (responses.length === 0) return { status: 202, body: null };
      return { status: 200, body: responses };
    }
    return handleOne(rpcBody, req, session);
  }

  async function handleOne(rpcBody, req, session) {
    if (!rpcBody || typeof rpcBody !== 'object' || Array.isArray(rpcBody)) {
      return {
        status: 400,
        body: jsonRpcError(null, -32600, 'Invalid JSON-RPC request object')
      };
    }

    const { jsonrpc, id, method, params } = rpcBody;
    if (jsonrpc !== '2.0' || typeof method !== 'string') {
      return {
        status: 400,
        body: jsonRpcError(id, -32600, 'Request must specify jsonrpc: "2.0" and string method')
      };
    }

    // Notifications (no id) succeed with 202 Accepted and no JSON body
    if (id === undefined || id === null) {
      return { status: 202, body: null };
    }

    if (method === 'initialize') {
      return {
        status: 200,
        body: {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: {
              tools: { listChanged: false }
            },
            serverInfo: {
              name: 'enterprise-vibes',
              version: MCP_SERVER_VERSION
            },
            instructions: `Call get_agent_guide first for this deployment's rules. ${WAKE_UP_TEXT}`
          }
        }
      };
    }

    if (method === 'ping') {
      return {
        status: 200,
        body: { jsonrpc: '2.0', id, result: {} }
      };
    }

    if (method === 'tools/list') {
      return {
        status: 200,
        body: {
          jsonrpc: '2.0',
          id,
          result: { tools }
        }
      };
    }

    if (method === 'tools/call') {
      const toolName = params?.name;
      const toolArgs = params?.arguments || {};
      if (!toolName || typeof toolName !== 'string') {
        return {
          status: 200,
          body: jsonRpcError(id, -32602, 'tools/call requires params.name')
        };
      }
      try {
        const result = await executeTool(toolName, toolArgs, req, session);
        return {
          status: 200,
          body: { jsonrpc: '2.0', id, result }
        };
      } catch (err) {
        let message = 'Tool execution failed due to an internal error.';
        if (isExposable(err)) {
          message = err.message || 'Tool execution failed';
        } else {
          logError(`MCP tool ${toolName} failed`, err);
        }
        // Carbon enforce mode: return the violations so the agent can fix and retry.
        const payload = err?.designReport && err.statusCode === 422 ? { error: message, designReport: err.designReport } : message;
        return {
          status: 200,
          body: {
            jsonrpc: '2.0',
            id,
            result: toolTextResult(payload, true)
          }
        };
      }
    }

    return {
      status: 200,
      body: jsonRpcError(id, -32601, `Method not found: ${method}`)
    };
  }

  return {
    handle,
    tools
  };
}
