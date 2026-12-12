---
name: summarize-projects
description: Summarize the team's IBM Cloud projects, their deployment state and the pinned outputs people reach for most.
---

# Summarize our projects

1. Call `list_projects_and_exports` for every project, its region and its deployment state.
2. Give one line per project: name, region, state, and its pinned outputs (or the first two outputs when none are pinned).
3. Put projects that failed or need attention first, and say what is wrong in a few words.
4. End with how to copy an output (open the project's outputs in Teamspace) and how agents read them (`get_project_outputs`).
