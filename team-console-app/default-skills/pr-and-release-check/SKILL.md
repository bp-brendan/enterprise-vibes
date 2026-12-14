---
name: pr-and-release-check
description: Verify pull requests and releases against team security standards, resource limits, status pulse health, and release logging conventions.
---

# PR and release check

Purpose: a go or no-go checklist before approving a pull request or cutting a release.

## Uses
- Team notes, for freezes and release rules (MCP `get_team_notes`)
- Status pulse and failing projects (MCP `get_urgent_status`)
- IBM Cloud incidents or maintenance in the release's regions (MCP `get_ibm_cloud_status`)
- Config repo pull requests, if listed
- The diff or release the person pasted, if any

## Output template
```markdown
**<Go | Hold | No-go>**: <one-line reason>

| Check | Result |
| --- | --- |
| Freeze or team notes rule | <ok, or the rule> |
| Status pulse | <ok, or the failing item> |
| Secrets in diff | <ok, not checked, or found> |
| Lite and scale-to-zero defaults | <ok, not checked, or changed> |

### Next steps
1. <verb> <exact action>
```

## Rules
- No-go: secrets found, or a freeze in team notes covers this target.
- Hold: a red status pulse item or failed project on the target.
- No diff pasted: mark diff checks "not checked". Never claim you reviewed code you cannot see.
- Secrets: IBM Cloud API keys, App ID secrets, session secrets, `tc_mcp_` or share tokens.
- Also check: non-root Code Engine UIDs, Trusted Profile auth, external links with `rel="noopener noreferrer"`.
- Always end with: log version, projects and rollback steps in team notes.
- Quote team notes rules exactly. No preamble. Under 150 words.

## Example
```markdown
**Hold**: payments-prod is failing in us-south

| Check | Result |
| --- | --- |
| Freeze or team notes rule | ok |
| Status pulse | payments-prod deploy failed |
| Secrets in diff | not checked |
| Lite and scale-to-zero defaults | not checked |

### Next steps
1. Fix or roll back **payments-prod** first.
2. Paste the diff to check secrets.
3. Log v1.4.0 and rollback steps in team notes.
```
