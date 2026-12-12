---
name: deploy-review
description: Review a deployment plan against the team's guardrails before it goes to production.
enabled: true
---

# Deploy review

1. Call `get_urgent_status` and stop if anything is red.
2. Check the target project's outputs with `get_project_outputs`.
3. Confirm the change came through a reviewed pull request.
4. Never paste API keys or tokens into chat, commits or this repo.
