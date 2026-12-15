---
name: deploy-first-project
description: Walk a team with no projects yet through creating and deploying its first IBM Cloud project from the team catalog.
steps:
  - title: Pick an offering
    prompt: Pick one approved team catalog offering, ideally on a Lite or free plan.
  - title: Check the rules
    prompt: Check team notes for region, resource group and role rules.
  - title: Create the project
    prompt: Click + New project, pick the offering and name the project.
    open: new-project
  - title: Deploy it from Workplane
    prompt: Choose Deploy on the project in Workplane; it validates, approves and deploys. Outputs appear on the project card.
    open: new-project
---

# Deploy our first project

Purpose: pick one approved team catalog offering and walk the team through its first deploy.

## Uses
- Team catalog offerings (MCP `list_team_catalog`)
- Projects, to check whether any exist (MCP `list_projects_and_exports`)
- Team notes, for rules about regions or resource groups

## Output template
```markdown
**Start with <offering>**: <why it fits, under 12 words>

### Before you start
- <resource group, role or team notes rule>

### Steps
1. Click **+ New project** in Workplane.
2. Pick **<offering>** and name the project.
3. Choose **Deploy** on the project in Workplane.

### Next steps
1. <where outputs appear and who can reuse them>
```

## Rules
- Recommend exactly one offering, copied exactly from the team catalog. Prefer Lite or free plans.
- Team catalog empty or not shown: say "Your team catalog is empty." Suggest an Admin adds an offering. Never invent offerings.
- Projects already exist: say so and list up to 3 by exact name.
- Users create and deploy in Workplane; IBM Cloud Projects is view-only.
- Outputs appear on the project card on Home; agents read them with `get_project_outputs`.
- Bullets at most 12 words. No preamble. Under 150 words.

## Example
```markdown
**Start with Code Engine App**: free on Lite, deploys in minutes

### Before you start
- Use resource group `team-dev` (team notes).

### Steps
1. Click **+ New project** in Workplane.
2. Pick **Code Engine App** and name it `web-dev`.
3. Choose **Deploy** on the project in Workplane.

### Next steps
1. Find `app_url` on the **web-dev** card on Home.
```
