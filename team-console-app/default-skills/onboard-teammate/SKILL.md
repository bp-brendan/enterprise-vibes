---
name: onboard-teammate
description: Guide new engineers through Team Console orientation, service locations, role verification, MCP setup, and sandbox project creation.
---

# Teammate Onboarding Workflow

Use this checklist when helping a new engineer get productive in the team's IBM Cloud workspace:

1. **Read Shared Team Context**: Call `get_team_notes` and `list_team_apps_and_shortcuts` to share current sprint notes, approved cloud consoles, and team shortcuts.
2. **Inspect Active Projects**: Call `list_projects_and_exports` so the teammate knows which environments exist (`dev`, `stage`, `prod`), which regions they live in, and which outputs are pinned.
3. **Verify Access Tier**: Explain the two Team Console roles:
   - **User**: Launch apps, edit Team Notes, pin/copy project outputs, run AI assistant queries, and create projects from the Team Catalog.
   - **Admin**: Manage team membership (`Users` / `Admins` Access Groups), customize branding/tokens, edit Team Skills, and manage Admin-only shortcuts.
4. **Connect Developer AI Tooling**: Direct them to **Connect AI** in Team Console to copy the `/mcp` configuration for IBM Bob, Claude Code/Desktop, or Cursor and download the team's `.bob/skills/` bundle.
5. **Create a Sandbox**: Walk them through **+ New project** in Team Console using an approved catalog offering rather than creating ad-hoc resources.
