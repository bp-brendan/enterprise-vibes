# Support

This covers both products in this repository: **Enterprise Vibes Clubhouse** and **Teamspace**.

*An independent product by Best Practice. Not affiliated with or endorsed by IBM. IBM, IBM Cloud, watsonx and Carbon are trademarks of IBM.*

## What we support, and what IBM supports

| Area | Who supports it | How to get help |
| --- | --- | --- |
| The Clubhouse and Teamspace apps, their deployable architectures (Terraform, catalog inputs) and the Teamspace broker | Best Practice | Email **hello@madewithbestpractice.com** or open a [GitHub Issue](https://github.com/bp-brendan/enterprise-vibes/issues) |
| The IBM Cloud services they run on (Code Engine, Cloud Object Storage, App ID, watsonx.ai, watsonx Orchestrate, Cloudant, Private Catalog, IAM, Projects, Schematics) | IBM, under your IBM Cloud account terms | Open an [IBM Cloud Support case](https://cloud.ibm.com/unifiedsupport/supportcenter) |
| The DevSecOps add-on's toolchains (IBM's DevSecOps Application Lifecycle Management deployable architecture) | IBM | IBM Cloud Support case |

When an IBM Cloud call fails, Teamspace shows Admins IBM's **transaction ID** (and request ID when there is one). Copy it into the IBM Cloud Support case: it lets IBM find the failing call.

Not sure which side a problem is on? Write to us first with the error text and any transaction ID, and we'll tell you.

## Scope and hours

- Community and best-effort support, during business hours (US Central time, Monday to Friday). There is no separate support contract, fee or response-time guarantee.
- We support the latest release of each product (`vX.Y.Z` for Clubhouse, `tc-vX.Y.Z` for Teamspace). Please update before reporting a bug.
- Include the product, version (image tag), region, flavor, what you expected and what happened. Leave out API keys, tokens (`ev_agent_…`, `ev_deploy_…`, `tc_mcp_…`), session secrets and personal data.

## Report a security issue

Don't open a public issue. Report privately through [GitHub private security advisories](https://github.com/bp-brendan/enterprise-vibes/security/advisories/new) or by email to **hello@madewithbestpractice.com** with "Security" in the subject. See [SECURITY.md](../SECURITY.md) for what to include and how we respond.
