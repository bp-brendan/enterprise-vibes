---
name: onboard-teammate
description: Guide new engineers through Teamspace orientation, service locations, role verification, MCP setup, and sandbox project creation.
steps:
  - title: Know the team
    prompt: Read team notes, then find your daily apps and projects on Home.
    open: notes
  - title: Check your access
    prompt: Users launch apps, edit notes and create projects. Admins also manage members and settings.
  - title: Connect your agent
    prompt: Open Work with AI, copy the setup prompt and paste it into your coding agent.
    open: work-with-ai
  - title: Create a sandbox
    prompt: Click + New project and pick a Lite offering for a sandbox.
    open: new-project
---

# Onboard a teammate

Purpose: a first-day checklist built from this workspace's real apps, notes and projects.

## Uses
- Team notes (MCP `get_team_notes`)
- Included apps and shortcuts (MCP `list_team_apps_and_shortcuts`)
- Projects and regions (MCP `list_projects_and_exports`)
- Workspace posture: members, MCP on or off

## Output template
```markdown
**Welcome to <workspace>: your first hour**

### Know the team
- Team notes: <one key rule or agreement>
- Daily apps: <up to 4 Included apps>
- Projects: <up to 4 names (region)>

### Your access
- **User**: <what Users do>
- **Admin**: <what Admins do>

### Next steps
1. <verb> <exact action>
```

## Rules
- Use only Included apps. Never recommend Excluded apps.
- Copy app, project and region names exactly. Missing: "Not in your workspace."
- Users launch apps, edit team notes, pin outputs, use Ask and create projects from the team catalog.
- Admins also manage members, Customize, team skills and Admin-only shortcuts.
- Next steps, at most 4: read team notes, connect an agent in **Work with AI**, sandbox via **+ New project**.
- Bullets at most 12 words. No preamble. Under 180 words.

## Example
```markdown
**Welcome to Platform Team: your first hour**

### Know the team
- Team notes: no prod deploys on Fridays
- Daily apps: Code Engine, Cloud Logs, Projects
- Projects: web-dev (eu-de), payments-prod (us-south)

### Your access
- **User**: launch apps, edit notes, create projects
- **Admin**: also manage members, skills and the look

### Next steps
1. Read team notes on Home.
2. Connect your coding agent in **Work with AI**.
3. Create a sandbox with **+ New project**.
```
