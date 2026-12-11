---
name: team-da-architect
description: Evaluate the Team Catalog via MCP before authoring new infrastructure, and enforce team naming, tagging, and Lite-tier constraints.
---

# Team Deployable Architecture (DA) Guidelines

Before authoring new Terraform modules or IBM Cloud architectures for this team:

1. **Check the Team Catalog first**: Call `list_team_catalog` over MCP to see approved private offerings and curated architectures already vetted by your team. Reuse an existing catalog offering before creating a duplicate.
2. **Check live projects and exports**: Call `list_projects_and_exports` and `get_project_outputs` to reuse existing VPCs, Resource Groups, COS buckets, or watsonx.ai instances rather than provisioning conflicting Lite resources.
3. **Stay Lite-first by default**: Prefer `$0` / Lite plans (`cloud-object-storage` `lite`, `pm-20` `lite`, `data-science-experience` `free-v1`, Code Engine scale-to-zero) unless the workload explicitly requires a paid tier.
4. **Enforce tagging & naming**: Prefix resources consistently, attach `env:<environment>` and team ownership tags, and never embed static API keys where Trusted Profiles work.
5. **Document outputs clearly**: Export endpoints, IDs, and console URLs as structured Terraform outputs so Team Console surfaces them automatically on the home screen.
