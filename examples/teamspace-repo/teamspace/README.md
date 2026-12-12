# Data Platform Teamspace

This folder is the configuration of a Teamspace deployment, kept as code. Teamspace reads it on start,
whenever a push to this branch reaches its webhook, and when an Admin clicks **Sync now**.

| File | What it holds |
| --- | --- |
| `console.json` | Title, brand (logo and colours), apps with their visibility and order, shortcuts, the AI allowance per person, Status Pulse preferences, pinned outputs and project repos |
| `notes.md` | Team Notes (the first `#` heading is the title) |
| `skills/<name>/SKILL.md` | One folder per Team Skill; `enabled: false` in the frontmatter keeps it as a template |
| `catalog.json` | Team Catalog offerings (https tarballs) and IBM Cloud deployable architectures. Removing an offering from the catalog needs `"prune": true` |

## How changes flow

- Edits made in Teamspace arrive here as pull requests (or direct commits, depending on the sync mode).
- Merge a pull request to apply it. Teamspace keeps using this branch until then.
- To roll back, use **Settings → Repo → Roll back to this version** in Teamspace, or revert the commit here.
- If a file fails validation, Teamspace applies nothing and keeps the last good configuration.

## What never goes here

Secrets, tokens, member emails and personal preferences. Team membership stays in IBM Cloud IAM access groups.

To deploy a fresh Teamspace from this folder, deploy it with `team_repo` set to this repository and `team_repo_path = "teamspace"`.
