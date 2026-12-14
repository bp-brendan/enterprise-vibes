---
name: catch-me-up
description: A short brief of what changed in Teamspace since you were last here, most important first.
button_label: Catch me up
show_in_chat_box: true
visibility: all
starter: true
fallback_mode: event_list
steps:
  - title: Needs action
    prompt: Check Red Alert broadcasts, failed projects and PRs awaiting review first.
    fallback: event_list
    link: https://cloud.ibm.com/projects
    link_label: Open IBM Cloud Projects
  - title: What changed
    prompt: Read what changed since your last visit, grouped by area, with who and when.
  - title: Next steps
    prompt: Act on the most urgent item first. Then open Activity for the rest.
---

# Catch me up

Purpose: a short brief of what changed since the person's last visit, action items first.

## Uses
- "Events since your last visit" (Teamspace appends them below)
- Status Pulse: "Needs attention" (MCP `get_urgent_status`)
- Recent team changes: Activity, newest first (MCP `get_recent_activity`)
- IBM Cloud status: notices that affect team projects (MCP `get_ibm_cloud_status`)
- Team broadcast, if one is posted
- Config repo pull requests, if listed

## Output template
```markdown
**<N> changes since <date>** (or **Nothing new since <date>**)

### Needs action
- <broadcast, failed project or PR awaiting review> · <link>

### What changed
- <area>: <change> (<who>, <when>)

### Next steps
1. <verb> <exact item> in <where>
```

## Rules
- Needs action first: Red Alert broadcast, failed or drifting projects, PRs awaiting review.
- What changed: at most 5 bullets; group similar events ("3 app changes by Ana").
- Areas: Settings, Apps, Team Notes, Skills, Catalog, Projects.
- Use names, people and times exactly as in the events. Never invent events.
- Skip the person's own changes unless they affect others.
- Drop an empty section. Nothing changed: one line plus one useful next step.
- Bullets at most 12 words. No preamble. Under 150 words.

## Example
```markdown
**4 changes since 12 Dec 09:00 UTC**

### Needs action
- **Red Alert:** prod deploy freeze until Friday (Ana)
- **payments-prod** failed to deploy · https://cloud.ibm.com/projects/abc

### What changed
- Apps: 2 apps included on Home (Ana, 12 Dec)
- Team Notes: on-call rota updated (Ben, 13 Dec)

### Next steps
1. Read the freeze broadcast before deploying.
2. Open **payments-prod** in IBM Cloud Projects.
```
