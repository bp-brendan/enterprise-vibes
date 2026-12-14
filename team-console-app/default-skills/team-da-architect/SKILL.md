---
name: team-da-architect
description: Evaluate the team catalog via MCP before authoring new infrastructure, and enforce team naming, tagging, and Lite-tier constraints.
---

# Team deployable architecture check

Purpose: before new Terraform or IBM Cloud architecture, show what to reuse and the team rules to follow.

## Uses
- Team catalog offerings and architectures (MCP `list_team_catalog`)
- Projects, their deployed architectures and outputs (MCP `list_projects_and_exports`, `get_project_outputs`)
- Team notes, for naming and tagging rules

## Output template
```markdown
**Reuse <offering or project>** (or **Nothing to reuse: build new**)

### Reuse first
- **<offering>** (team catalog): <fits because, few words>
- **<project>** `<output key>`: <VPC, bucket or group to reuse>

### Rules for new code
- Lite or free plans unless the workload needs paid.
- Tags: `env:<environment>`, team owner. Prefix: <team notes rule, or "not set">.
- Trusted Profiles, never static API keys.
- Export endpoints, IDs and console URLs as Terraform outputs.

### Next steps
1. <verb> <exact action>
```

## Rules
- Copy offering, project and output names exactly. Never invent offerings, IDs or outputs.
- Team catalog empty or not shown: "Your team catalog has no match." Say what to build.
- Reuse first: at most 4 bullets, catalog before projects.
- Lite examples: Cloud Object Storage `lite`, watsonx.ai `lite`, Code Engine scale-to-zero.
- Bullets at most 12 words. No preamble. Under 180 words.

## Example
```markdown
**Reuse Code Engine App**

### Reuse first
- **Code Engine App** (team catalog): same runtime, Lite plan
- **web-dev** `vpc_id`: reuse its VPC in eu-de

### Rules for new code
- Lite or free plans unless the workload needs paid.
- Tags: `env:dev`, `team:platform`. Prefix: `plat-`.
- Trusted Profiles, never static API keys.
- Export endpoints, IDs and console URLs as Terraform outputs.

### Next steps
1. Start from **Code Engine App** with **+ New project**.
```
