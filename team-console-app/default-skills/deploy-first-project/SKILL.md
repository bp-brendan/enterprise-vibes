---
name: deploy-first-project
description: Walk a team with no projects yet through creating and deploying its first IBM Cloud project from the Team Catalog.
steps:
  - title: Pick an offering
    prompt: Pick one approved Team Catalog offering, ideally on a Lite or free plan.
  - title: Check the rules
    prompt: Check Team Notes for region, resource group and role rules.
  - title: Create the project
    prompt: Click + New project, pick the offering and name the project.
    open: new-project
  - title: Validate and deploy
    prompt: Validate, then Deploy, in IBM Cloud Projects. Outputs appear on the project card.
    link: https://cloud.ibm.com/projects
    link_label: Open IBM Cloud Projects
---

# Deploy our first project

Purpose: pick one approved Team Catalog offering and walk the team through its first deploy.

## Uses
- Team Catalog offerings (MCP `list_team_catalog`)
- Projects, to check whether any exist (MCP `list_projects_and_exports`)
- Team Notes, for rules about regions or resource groups

## Output template
```markdown
**Start with <offering>**: <why it fits, under 12 words>

### Before you start
- <resource group, role or Team Notes rule>

### Steps
1. Click **+ New project** in Teamspace.
2. Pick **<offering>** and name the project.
3. Validate, then Deploy, in IBM Cloud Projects.

### Next steps
1. <where outputs appear and who can reuse them>
```

## Rules
- Recommend exactly one offering, copied exactly from the Team Catalog. Prefer Lite or free plans.
- Team Catalog empty or not shown: say "Your Team Catalog is empty." Suggest an Admin adds an offering. Never invent offerings.
- Projects already exist: say so and list up to 3 by exact name.
- Teamspace Users can create projects; follow Team Notes for region and resource group.
- Outputs appear on the project card on Home; agents read them with `get_project_outputs`.
- Bullets at most 12 words. No preamble. Under 150 words.

## Example
```markdown
**Start with Code Engine App**: free on Lite, deploys in minutes

### Before you start
- Use resource group `team-dev` (Team Notes).

### Steps
1. Click **+ New project** in Teamspace.
2. Pick **Code Engine App** and name it `web-dev`.
3. Validate, then Deploy, in IBM Cloud Projects.

### Next steps
1. Find `app_url` on the **web-dev** card on Home.
```
