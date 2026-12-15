---
name: project-export-lookup
description: Resolve live IBM Cloud service hostnames, catalog IDs, VPC subnets, and connection endpoints from Workplane MCP instead of guessing or hardcoding.
---

# Project export lookup

Purpose: give the exact live value (URL, bucket, VPC or subnet ID) the person asked for, from project outputs.

## Uses
- Projects: name, region, state (MCP `list_projects_and_exports`)
- Outputs and pinned outputs (MCP `get_project_outputs(project_id)`)
- Status pulse, to flag unhealthy projects (MCP `get_urgent_status`)

## Output template
```markdown
**<output key> for <project>**

| Project | Output | Value |
| --- | --- | --- |
| <name> | `<key>` | `<value>` |

### Use it
- Reference the output name, not a pasted value.
- <warning if the project failed or needs attention>

### Next steps
1. <verb> <exact action>
```

## Rules
- Copy keys and values character for character. Never shorten, guess or invent values.
- Not found: "`<key>` is not in your workspace." List up to 3 similar keys that exist.
- No request given: show pinned outputs for each project, at most 8 rows.
- Project failed or needs attention: warn the value may be stale.
- Never show secrets. Mask values that look like keys or passwords.
- Next steps: copy from the project card, or call `get_project_outputs` from an agent.
- No preamble. Under 150 words.

## Example
```markdown
**app_url for web-dev**

| Project | Output | Value |
| --- | --- | --- |
| web-dev | `app_url` | `https://web-dev.abc123.us-south.codeengine.appdomain.cloud` |

### Use it
- Read it from the `APP_URL` env var; don't hardcode it.

### Next steps
1. Copy it from the **web-dev** card on Home.
```
