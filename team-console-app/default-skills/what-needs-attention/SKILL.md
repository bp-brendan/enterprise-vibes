---
name: what-needs-attention
description: Triage what needs attention now across team projects, apps and IBM Cloud notices, most urgent first.
cards: failed-deploys, needs-attention
---

# What needs attention

Purpose: list what is broken or at risk right now, most urgent first, with one next step each.

## Uses
- Status pulse: "Needs attention" (MCP `get_urgent_status`)
- Projects: state, attention messages, console links (MCP `list_projects_and_exports`)
- Deployed resources: config state, last deploy, failed or tainted resources (MCP `get_project_resources`)
- IBM Cloud status: incidents and maintenance, "affects <project>" first (MCP `get_ibm_cloud_status`)
- Team broadcast, if one is posted

## Output template
```markdown
**<N> items need attention** (or **All clear**)

### Red
- **<name>** (<region or source>): <what is wrong> · <link>

### Yellow
- **<name>**: <what is wrong> · <link>

### Next steps
1. <verb> <exact project or app> in <where>
```

## Rules
- Red (failed, outage) before Yellow (needs attention, degraded, notices).
- A team broadcast goes under its own severity: Red Alert under Red, Warning under Yellow, Info in neither.
- One bullet per item; at most 12 words before the link.
- Copy project, app and region names exactly. Use only links shown in the workspace.
- Drop a section that has no items. Never pad with healthy items.
- Nothing red or yellow: reply `**All clear**` and one line on what you checked.
- Missing data: write "Not in your workspace." Never guess causes or IDs.
- Next steps: at most 3, each starting with a verb.
- No preamble. Stay under 150 words unless asked for more detail.

## Example
```markdown
**2 items need attention**

### Red
- **payments-prod** (us-south): deploy failed on config `app` · https://cloud.ibm.com/projects/abc

### Yellow
- **IBM Cloud notice**: Code Engine maintenance in eu-de Thursday

### Next steps
1. Open **payments-prod** in IBM Cloud Projects and check the failing config.
2. Choose **Deploy again** on its tile in Workplane.
```
