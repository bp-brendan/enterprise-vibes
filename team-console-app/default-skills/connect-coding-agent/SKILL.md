---
name: connect-coding-agent
description: Connect IBM Bob, Claude Code, Cursor or another coding agent to Teamspace over MCP with the team's skills.
steps:
  - title: Check MCP is on
    prompt: Check MCP is on in workspace posture. If it is off, an Admin must turn it on first.
  - title: Copy the setup prompt
    prompt: Open Work with AI and copy the setup prompt for your agent.
    open: work-with-ai
  - title: Paste it into your agent
    prompt: Paste the prompt into your agent. It adds the Agent Kit, team skills and MCP config.
  - title: Try a team tool
    prompt: Ask your agent to call get_urgent_status, or run an enabled team skill.
    open: mcp-tokens
---

# Connect a coding agent

Purpose: get the person's coding agent onto the team's MCP server and skills in about a minute.

## Uses
- Workspace posture: MCP on or off
- Enabled team skills (names)
- The agent the person named, if any

## Output template
```markdown
**Connect <agent> in about a minute**

### Steps
1. Open **Work with AI** in the header and copy the setup prompt.
2. Paste it into <agent>: it downloads the Agent Kit, team skills and MCP config.
3. Use a `tc_mcp_` key from **Work with AI → Connect → Use a key**.

### Once connected
- `<tool>`: <what it answers>

### Next steps
1. <verb> <exact action>
```

## Rules
- MCP is off in workspace posture: say an Admin must turn it on first. Stop there.
- Name the agent the person asked about; else say "IBM Bob, Claude Code, Cursor or any MCP client".
- Tokens are read-only. Admins create 7, 30 or 90 day tokens; members may get personal 7 or 30 day keys.
- Once connected: at most 4 tools from `list_projects_and_exports`, `get_project_outputs`, `get_urgent_status`, `get_team_skill`, `get_team_notes`.
- Mention up to 3 enabled skills by exact name. Never invent tools or skills.
- Never print a token. Bullets at most 12 words. Under 150 words.

## Example
```markdown
**Connect Claude Code in about a minute**

### Steps
1. Open **Work with AI** in the header and copy the setup prompt.
2. Paste it into Claude Code: it adds the MCP server and team skills.
3. Use a `tc_mcp_` key from **Work with AI → Connect → Use a key**.

### Once connected
- `list_projects_and_exports`: projects and their outputs
- `get_urgent_status`: what is failing right now

### Next steps
1. Ask Claude Code: "Run /what-needs-attention".
```
