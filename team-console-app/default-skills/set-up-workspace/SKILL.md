---
name: set-up-workspace
description: Help an admin set up a new Teamspace: apps, Team Notes, Team Catalog, skills and the look.
---

# Set up this workspace

Purpose: show an Admin what is still empty and the few changes worth making first.

## Uses
- Apps with Included, Available, Excluded
- Team Notes, Team Catalog, enabled Team Skills
- Config repo: linked or not
- Workspace posture: members, MCP

## Output template
```markdown
**<N> of 5 set up**: <what is missing, few words>

| Area | Status | Where |
| --- | --- | --- |
| Apps | <n Included, or empty> | **Manage Apps** |
| Team Notes | <set, or empty> | **Team Notes** on Home |
| Team Catalog | <n offerings, or empty> | **Team Catalog** |
| Team Skills | <n enabled> | **Work with AI → Skills** |
| Config repo | <repo, or not linked> | **Customize → Repo** |

### Next steps
1. <highest-value missing item, with where>
```

## Rules
- Status comes only from the workspace state. Not shown: "not checked". Never invent counts.
- Next steps: at most 3 missing items, most value first: Apps, Team Notes, Team Catalog, Skills, Repo.
- Also suggest **Customize → Look** for name, logo and colour when it is still default.
- A linked repo keeps the setup in GitHub for the next deployment.
- Everything set up: say so and suggest inviting the team in **Manage team**.
- Bullets at most 12 words. No preamble. Under 150 words.

## Example
```markdown
**3 of 5 set up**: no Team Catalog, no repo

| Area | Status | Where |
| --- | --- | --- |
| Apps | 6 Included | **Manage Apps** |
| Team Notes | set | **Team Notes** on Home |
| Team Catalog | empty | **Team Catalog** |
| Team Skills | 4 enabled | **Work with AI → Skills** |
| Config repo | not linked | **Customize → Repo** |

### Next steps
1. Add one approved offering to the **Team Catalog**.
2. Link a repo in **Customize → Repo**.
```
