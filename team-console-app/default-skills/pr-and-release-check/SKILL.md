---
name: pr-and-release-check
description: Verify pull requests and releases against team security standards, resource limits, status pulse health, and release logging conventions.
---

# PR and Release Check

Before approving a pull request or cutting a release:

1. **Review Team Notes & Status**: Call `get_team_notes` and `get_urgent_status` (or read `team://status`) via MCP to confirm there are no active release freezes, failing project deployments, IBM Cloud notices, custom app outages, or unresolved drift alerts affecting the target environment.
2. **Security & Zero-Secret Hygiene**:
   - Confirm no IBM Cloud API keys, App ID client secrets, session secrets, or share/MCP bearer tokens appear in diffs.
   - Verify Code Engine workloads use non-root UIDs and Trusted Profile CR-token auth rather than static credentials.
3. **Resource & Cost Guardrails**:
   - Verify scale-to-zero and Lite-tier defaults remain intact in Quickstart configurations.
   - Confirm any new external links in UI code use `target="_blank"` with `rel="noopener noreferrer"`.
4. **Release Notes**: Update shared Team Notes in Teamspace with release version, affected project(s), and rollback instructions.
