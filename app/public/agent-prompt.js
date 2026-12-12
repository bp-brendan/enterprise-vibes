// Agent Connect: the one prompt that connects an MCP agent to this studio. Pure, shared by studio.js and the tests.
// The access key appears exactly once, inside the MCP config line.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AgentPrompt = api;
})(typeof self !== 'undefined' ? self : this, () => {
  function buildAgentPrompt({ origin, token, carbon = false }) {
    const base = String(origin).replace(/\/+$/, '');
    const config = JSON.stringify({
      mcpServers: { 'enterprise-vibes': { type: 'streamable-http', url: `${base}/api/mcp`, headers: { Authorization: `Bearer ${token}` } } }
    });
    return [
      'Connect to my Enterprise Vibes Clubhouse studio and help me work on my site.',
      `1. Add this MCP server (streamable-http, POST ${base}/api/mcp) to your agent's MCP settings:`,
      `   ${config}`,
      '2. Keep this key out of site files and commits: store it only in your MCP config (user-level or git-ignored) or an env var.',
      `3. Call get_agent_guide first and follow it: relative links, responsive pages${carbon ? ', and the Carbon rules (they are on)' : ', and the Carbon rules if they are on'}.`,
      `   Without MCP, the same guide is at GET ${base}/api/agent-guide with the same Authorization header.`,
      `4. Edit with read_file and write_file.${carbon ? ' Run validate_carbon before every save.' : ' In Carbon mode, run validate_carbon before saving.'}`,
      '5. To undo, use list_versions and restore_version.',
      "6. You can't share the site or manage keys: I do that in Share & export."
    ].join('\n');
  }

  function defaultKeyName(date = new Date()) {
    const pad = (n) => String(n).padStart(2, '0');
    return `Agent – ${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  return { buildAgentPrompt, defaultKeyName, DEFAULT_TTL_DAYS: 30 };
});
