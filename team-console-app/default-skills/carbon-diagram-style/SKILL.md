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
# Carbon swatches: light 50-80 or Black, dark 30-50 or White
color.Networking: Cyan 50, Cyan 30
color.Compute: Green 60, Green 50
color.Storage: Blue 60, Blue 50
color.AI: Purple 50, Purple 50
color.Integration: Purple 80, Purple 30
color.Security: Black, White
color.Observability: Teal 50, Teal 40
color.Other: Gray 60, Gray 50
# type.ibm_cr_*: Integration
# name.AI: AI models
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
- IBM guidance: 8px grid, left to right; groups named by function, never product.
- Security and observability below what uses them. IAM plumbing: one dashed group.
- Group: outline, top-left bar and icon, Color 10 fill (90 in dark); nested fills alternate.
- Node: one color; block with a White or Black icon, name, product. Side bar only: closed group. Text Black (White in dark).
- Red, orange and yellow mean status only, always with a word. Storage includes databases.
- "+N": parts folded into their parent. "×3": instances, offset outlines.
- Over ~40 resources: overview first, expand in place.
- Neutral orthogonal connectors. Solid: depends; heavier: data; dashed: IAM access. Red dashed node: failed.
- The legend names every color, line and badge.
- Copy names from the graph; never invent resources.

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
