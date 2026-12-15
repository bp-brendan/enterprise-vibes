---
name: carbon-diagram-style
description: Carbon and IBM Cloud technical diagram rules for live architecture diagrams. The viewer reads its style block.
---

# Carbon diagram style

Purpose: draw and describe project architecture the Carbon way, the same in the viewer and for agents.

## Style
```diagram-style
lanes: Networking, Compute, Storage, AI, Integration, Other
rail: Security, Observability
font: IBM Plex Sans
icon: 48
token.background: #ffffff
token.lane: #f4f4f4
token.node: #ffffff
token.text: #161616
token.edge: #525252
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
1. Open **View architecture** on <project>
```

## Rules
- Flow left to right. Lanes are named by function (Compute, Storage), never by product; product names go on nodes.
- Security and observability sit on a rail below; IAM policies collapse into one "Access and policies" group.
- Connectors are orthogonal, arrows point to the dependency; no diagonal or curved lines.
- Icons in 48×48 containers, IBM Plex type, Carbon neutral layers, text at 4.5:1 contrast or more.
- Status is a word and a colour (Drift, Incident, Failed), never colour alone.
- Copy names, types and regions from the graph; never invent resources or connections.
- Nothing deployed: say "Nothing deployed yet" and suggest the Team catalog.

## Example
```markdown
**prod-radio: 10 resources in 5 lanes**

### Flow
- Compute: radio_app (Code Engine) → media (Object Storage)

### Attention
- **radio_app**: Failed, marked for replacement

### Next steps
1. Open **View architecture** on prod-radio
```
