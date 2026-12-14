---
name: summarize-projects
description: Summarize the team's IBM Cloud projects, their deployment state and the pinned outputs people reach for most.
---

# Summarize our projects

Purpose: one scannable view of every project, its state and the outputs people use most.

## Uses
- Projects: name, region, state, configs, attention messages, console link (MCP `list_projects_and_exports`)
- Outputs, pinned first (MCP `get_project_outputs`)
- Deployed resources and last deploy result per config (MCP `get_project_resources`)
- Recent team changes for deploys (MCP `get_recent_activity`)

## Output template
```markdown
**<N> projects: <x> healthy, <y> need attention**

| Project | Region | State | Key outputs |
| --- | --- | --- | --- |
| <name> | <region> | <state> | `<output key>` |

### Needs attention
- **<name>**: <what is wrong, few words>

### Next steps
1. <verb> <exact project> in <where>
```

## Rules
- Projects that failed or need attention go first in the table.
- Key outputs: pinned outputs, else the first two. Show keys, not long values.
- Copy names, regions, states and output keys exactly. Never invent outputs.
- No projects: reply "No projects in your workspace yet." and suggest **+ New project**.
- Drop "Needs attention" when everything is healthy.
- More than 8 projects: show 8, then "…and <n> more".
- Next steps: copy an output from the project card; agents call `get_project_outputs`.
- No preamble. Under 150 words unless asked for more detail.

## Example
```markdown
**3 projects: 2 healthy, 1 needs attention**

| Project | Region | State | Key outputs |
| --- | --- | --- | --- |
| payments-prod | us-south | Failed | `app_url` |
| web-dev | eu-de | Deployed | `app_url`, `bucket_name` |
| data-lab | us-east | Deployed | `notebook_url` |

### Needs attention
- **payments-prod**: deploy failed on config `app`

### Next steps
1. Open **payments-prod** in IBM Cloud Projects.
2. Copy an output from its project card on Home.
```
