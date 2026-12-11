---
name: project-export-lookup
description: Resolve live IBM Cloud service hostnames, catalog IDs, VPC subnets, and connection endpoints from Team Console MCP instead of guessing or hardcoding.
---

# Project Export Lookup

When code, CI scripts, or local configuration needs live environment values (app URLs, COS bucket names, VPC IDs, subnet CIDRs, or catalog IDs):

1. Call `list_projects_and_exports` to locate the target IBM Cloud Project (`project_id`), its region, and its current deployment status.
2. Call `get_project_outputs(project_id)` to retrieve every exported key/value pair and pinned output for that project.
3. Call `get_urgent_status` if a project reports `deploy_failed` or `needs_attention` before assuming an endpoint is healthy.
4. Never hardcode secrets or stale hostnames in application code—reference the exported output name or environment variable consistently.
