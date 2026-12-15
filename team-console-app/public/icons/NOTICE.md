# Third-party icons

The app and UI icons in this folder (and the inline SVGs in `../icons.js`) are from the **IBM Carbon Design System icon library**:
<https://github.com/carbon-design-system/carbon/tree/main/packages/icons>

Copyright IBM Corp. Licensed under the Apache License, Version 2.0 (<https://www.apache.org/licenses/LICENSE-2.0>), the same licence as this repository (see the repository's `LICENSE`).

The custom-app icon picker set (`../pickerIcons.js`, loaded on demand by `../iconPicker.js`) is generated from `@carbon/icons` 11.93.0 (32 px SVGs, path data inlined unchanged). It holds generic glyphs only: product and service icons (watsonx, Code Engine, Cloudability, Orchestrate and the like, `PRODUCT_ICON_KEYS` in `../icons.js`) are kept for the built-in IBM Cloud tiles and for custom apps saved with one earlier, but are not offered for new custom apps.

Teamspace draws some of them as masks tinted in IBM Design Language palette colors. No IBM product logos or IBM colored app icons are included.

## Agent client marks (reviewed 2026-12-14)

Connect your agent, Connected agents, MCP keys and Activity name the agent client (`agentClients.js`, mapped from MCP `clientInfo.name`, the OAuth `client_name` or the key label). We checked each vendor's current brand or trademark guidelines for a "works with" use of its mark: a single-colour SVG tinted to the UI, self-hosted, unaltered, with the product name in text. None allows that without prior written approval, so **no vendor marks are included**. Each client shows its product name in text with a Carbon icon (Apache-2.0, above): `terminal` or `code` for coding tools, Teamspace's tinted Carbon icons for IBM Bob and watsonx Orchestrate (no IBM product logos without IBM's permission).

| Client | Guidelines | Mark used | Why |
| --- | --- | --- | --- |
| Claude, Claude Code (Anthropic) | <https://www.anthropic.com/legal/trademark-guidelines> | No | Use only as specifically permitted, in materials Anthropic approves beforehand; no changes to colour; no implied affiliation. |
| Cursor (Anysphere) | <https://cursor.com/brand> | No | Assets are published, but the page grants no third-party or integration use; tinting would alter them. |
| Codex (OpenAI) | <https://openai.com/brand/> | No | Logo use needs permission (partnercomms@openai.com); use exactly as provided, no added colours; co-branding needs approval. |
| GitHub Copilot | <https://brand.github.com/brand-identity/copilot>, <https://docs.github.com/en/site-policy/other-site-policies/github-logo-policy> | No | Copilot has no standalone icon since 2025; lockups need GitHub Brand Studio approval. |
| Visual Studio Code (Microsoft) | <https://code.visualstudio.com/brand> | No | The icon must stay blue (white only for contrast), may not be modified, and may not associate another offering with Microsoft. |

To add a mark later: get the vendor's written approval, self-host its unaltered SVG, set `mark` in `agentClients.js`, and add a row here with the approval and the guideline URL.
