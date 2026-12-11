# Team Console — IBM Cloud Deployable Architecture

Team Console gives your team a self-contained, AI-ready IBM Cloud launchpad on a **$0/month Lite-first footprint**.

## Free ($0) Flavors

1. **Quickstart (`$0` Team Launchpad — Default):** Code Engine scale-to-zero, Cloud Object Storage Lite (auto-reused if present), watsonx.ai Lite (auto-reused if present), App ID Graduated Tier, Private Team Catalog, and dual additive IAM Access Groups (`Users` and `Admins`).
2. **Company SSO & Network Guardrails (`$0`):** Same free stack with **Company SSO (SAML 2.0)** and **Context-Based Restrictions (CBR)** enabled by default on the Team Console storage bucket (`cbr_enforcement_mode = "enabled"`).

See [docs/team-console.md](../../docs/team-console.md) for architecture details, role mappings, and local `DEMO_MODE=true` preview instructions.
