---
name: carbon-diagram-style
description: Carbon and IBM Cloud technical diagram rules for live architecture diagrams. The viewer reads its style block.
show_in_chat_box: false
---

# Carbon diagram style

Purpose: draw and describe project architecture the Carbon way, the same in the viewer and for agents.

## Style
```diagram-style
guidance: https://www.ibm.com/design/language/infographics/technical-diagrams/design/
lanes: Networking, Compute, Storage, AI, Integration, Other
rail: Security, Observability
font: IBM Plex Sans
grid: 8
icon: 24
corners: square
connectors: orthogonal
legend: always
token.border: #6f6f6f
token.edge: #525252
dark.background: #161616
dark.lane: #262626
# type.ibm_cr_*: Integration
# name.AI: AI and machine learning
```

## Uses
- Live architecture (MCP `get_project_architecture`): nodes, lanes, edges, drift, incidents
- Projects and their state (MCP `list_projects_and_exports`)

## Output template
```markdown
**<project>: <N> resources in <K> lanes**

### Flow
- <Lane>: <node> (<product>) → <dependency>

### Attention
- **<node>**: <Drift | Incident | Failed>, <few words>

### Next steps
1. Open the architecture diagram (diagram icon) on <project>
```

## Rules
- IBM technical diagram guidance (URL above): 8px grid, flow left to right; groups named by function, never product.
- Security and observability below, under what uses them; tall lanes wrap. IAM plumbing: one dashed group.
- Fold parts into their parent as "+N" (rules, listeners, records, secrets, keys, topics); IAM policies into their access group, profile or service ID.
- Nodes: 1px outline, 24px icon, name 14 semibold, product 14 ("Subnet"). Instances: offset outlines, "×3". Look-alikes get a qualifier.
- Over ~40 resources: overview first (by service or module, expand in place). Catalog text stays 12px+.
- Orthogonal connectors to the dependency, 16px tracks, one trunk per target; no lines implied by others.
- Solid: depends; heavier: data; dashed: IAM access. Dashed node: failed. Always a legend.
- Status is a word and a colour. Copy names from the graph; never invent resources.

## Example
```markdown
**prod-radio: 10 resources in 5 lanes**

### Flow
- Compute: radio_app (Code Engine) → media (Object Storage)

### Attention
- **radio_app**: Failed, marked for replacement

### Next steps
1. Open the architecture diagram (diagram icon) on prod-radio
```
