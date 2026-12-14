# watsonx Orchestrate remote MCP: findings (A1, 2026-12-14)

## What was checked live

- **IBM Cloud catalog** (`cloud.ibm.com/catalog/services/watsonx-orchestrate`): a **Trial** plan is listed at **Free** ("free for 30 days", 90 days for educational domains, 1 workspace). Paid plans follow the trial.
- **Not done:** the browser session was **signed out** of IBM Cloud, so no instance was created, Code Engine apps (for a running Teamspace target) weren't checked, and the Orchestrate "add MCP server" UI wasn't exercised. Per the rules (no passwords), A1 stopped there and everything below comes from IBM docs.
- To finish A1 later: sign in to account "Best Practice", create the Trial instance `teamspace-orchestrate-test` (default resource group, us-south), add Teamspace as a remote MCP server, and note any difference from the list below. Delete the instance before the trial converts.

## What Orchestrate needs from a remote MCP server (IBM docs)

| Item | Requirement | Teamspace |
| --- | --- | --- |
| Transport | `streamable_http` or `sse`, chosen explicitly; no fallback | Streamable HTTP (stateless, POST). SSE-only `Accept` gets one `text/event-stream` message. Legacy HTTP+SSE (`GET /sse` + endpoint event) not offered: pick Streamable HTTP. |
| URL | Public HTTPS server URL (`--url` / `server_url`) | `<console URL>/mcp` |
| Auth | Connection types: OAuth2 (no Dynamic Client Registration, no OAuth 2.1), API Key, Bearer Token, Basic, Key-Value, SSO/OBO. ADK `toolkits add --app-id` notes key_value only | Bearer Token (`Authorization: Bearer tc_mcp_…`); `X-API-Key` also accepted |
| Handshake / import timeout | 30 seconds for the handshake and tool list | Scale-to-zero cold start is 10–30 s: Test connection wakes it, post-deploy `/healthz` ping, optional `console_keep_warm` |
| Protocol version | Not stated | Negotiates 2025-11-25, 2025-06-18, 2025-03-26, 2024-11-05 |
| Tools | Every tool needs a description; schemas validated on import; list not refreshed automatically (re-import after changes) | All tools have descriptions |
| Not supported by Orchestrate | resources, prompts, elicitation, annotations, cancelling a running tool | Tools are enough |
| Headers sent | `traceparent` and `tracestate` always; `tenant_id` and `agent_id` when the toolkit's `allowed_context` allows them | Logged per call in Activity → Agent calls |
| Errors | Any 4xx fails the import; a re-used toolkit name after delete can give `409 Gateway name already exists` | 401 bad key, 503 MCP turned off |

UI path (docs describe it at a high level; exact labels unverified): connection on **Manage → Connections**, then the agent's **Toolset → Add tool → MCP server → Add MCP server → Remote MCP server** with URL, transport and connection.

ADK path: `orchestrate toolkits add --kind mcp --name teamspace --description "..." --url <url>/mcp --transport streamable_http --tools "*" --app-id teamspace`.

## Auto-registration

Not built. Orchestrate's instance API URL comes from the instance record, not the CRN, and Teamspace's trusted profile would need an Orchestrate service role. Setup stays guided; `orchestrate_instance_crn` only deep-links the app tile.

## Sources

- https://developer.watson-orchestrate.ibm.com/tools/toolkits/remote_mcp_toolkits
- https://www.ibm.com/docs/en/SSAVQO/tools/agent_mcp_servers.html
