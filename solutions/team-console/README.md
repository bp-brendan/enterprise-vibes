# Team Console — IBM Cloud Deployable Architecture

Team Console is an **installable native workspace layer** for your IBM Cloud account—built directly on native IAM Access Groups, Private Catalog, IBM Cloud Projects, Code Engine, Cloud Object Storage, App ID, and watsonx.ai. It complements `cloud.ibm.com` as a team-scoped launchpad on a **$0/month Lite-first footprint**.

## Free ($0) Flavors

1. **Quickstart (`$0` Team Launchpad — Default):** Code Engine scale-to-zero with App ID (`graduated-tier` free allowance) OIDC authentication, zero static API keys (Trusted Profile CR-token exchange), Private Team Catalog, dual additive IAM Access Groups (`Users` and `Admins`), COS Lite (auto-reused), and watsonx.ai Lite (auto-reused).
2. **Company SSO & Network Guardrails (`$0`):** Same free stack with **Company SSO (SAML 2.0)** and **Context-Based Restrictions (CBR)** enabled by default on the Team Console storage bucket (`cbr_enforcement_mode = "enabled"`).

See [docs/team-console.md](../../docs/team-console.md) for architecture details, least-privilege IAM role mappings, externalized `default-links.json`, and local `DEMO_MODE=true` preview instructions.
