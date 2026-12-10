import { buildAgentGuideMarkdown, buildMcpClientConfig } from './agent-guide.js';
import { extractZip } from './zip.js';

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
    description: 'List up to 15 stored workspace snapshots for rollback inspection.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false
    }
  },
  {
    name: 'restore_version',
    description: 'Restore a previous workspace snapshot by versionId and make it live at /site/.',
    inputSchema: {
      type: 'object',
      properties: {
        versionId: {
          type: 'string',
          description: 'Snapshot versionId from list_versions.'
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

export function createMcpHandler({ config, storage, buildPosture, getBaseUrl }) {
  async function executeTool(name, args = {}, req, session) {
    switch (name) {
      case 'list_files': {
        const manifest = await storage.getManifest();
        return toolTextResult({
          entryFile: manifest.entryFile,
          updatedAt: manifest.updatedAt,
          siteUrl: `${getBaseUrl(req)}/site/`,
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
          return toolTextResult(`Binary asset (${targetPath}, ${meta.size} bytes) cannot be read as UTF-8 text.`, true);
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
          args.summary || `MCP updated ${targetPath}`
        );
        return toolTextResult({
          ok: true,
          siteUrl: `${getBaseUrl(req)}/site/`,
          manifest
        });
      }

      case 'delete_file': {
        const targetPath = String(args.path || '').trim();
        if (!targetPath) {
          return toolTextResult('path is required.', true);
        }
        const manifest = await storage.deleteSingleFile(targetPath);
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
        if (lower.endsWith('.zip')) {
          const extracted = extractZip(rawBuf);
          manifest = await storage.saveSiteFiles(extracted, {
            source: 'mcp-zip-upload',
            summary: `MCP uploaded ZIP bundle (${fileName})`
          });
        } else if (lower.endsWith('.html') || lower.endsWith('.htm')) {
          manifest = await storage.saveSiteFiles(new Map([['index.html', rawBuf]]), {
            source: 'mcp-html-upload',
            summary: `MCP uploaded ${fileName}`
          });
        } else {
          manifest = await storage.updateSingleFile(fileName, rawBuf, `MCP uploaded asset ${fileName}`);
        }
        return toolTextResult({
          ok: true,
          siteUrl: `${getBaseUrl(req)}/site/`,
          manifest
        });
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
        const manifest = await storage.restoreVersion(versionId);
        return toolTextResult({ ok: true, manifest });
      }

      case 'get_posture': {
        const posture = await buildPosture(req, session);
        return toolTextResult(posture);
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

  async function handle(rpcBody, req, session) {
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
              version: '1.3.0'
            }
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
          result: { tools: TOOL_DEFINITIONS }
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
        return {
          status: 200,
          body: {
            jsonrpc: '2.0',
            id,
            result: toolTextResult(err.message || 'Tool execution failed', true)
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
    tools: TOOL_DEFINITIONS
  };
}
