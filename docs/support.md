# Support

This covers both products in this repository: **Enterprise Vibes Clubhouse** and **Workplane**.

*An independent product by Best Practice. Not affiliated with or endorsed by IBM. IBM, IBM Cloud, watsonx and Carbon are trademarks of IBM.*

## What we support, and what IBM supports

| Area | Who supports it | How to get help |
| --- | --- | --- |
| The Clubhouse and Workplane apps, their deployable architectures (Terraform, catalog inputs) and the Workplane broker | Best Practice | Email **hello@madewithbestpractice.com** or open a [GitHub Issue](https://github.com/bp-brendan/enterprise-vibes/issues) |
| The IBM Cloud services they run on (Code Engine, Cloud Object Storage, App ID, watsonx.ai, watsonx Orchestrate, Cloudant, Private Catalog, IAM, Projects, Schematics) | IBM, under your IBM Cloud account terms | Open an [IBM Cloud Support case](https://cloud.ibm.com/unifiedsupport/supportcenter) |
| The DevSecOps add-on's toolchains (IBM's DevSecOps Application Lifecycle Management deployable architecture) | IBM | IBM Cloud Support case |

When an IBM Cloud call fails, Workplane shows Admins IBM's **transaction ID** (and request ID when there is one). Copy it into the IBM Cloud Support case: it lets IBM find the failing call.

Not sure which side a problem is on? Write to us first with the error text and any transaction ID, and we'll tell you.

## Scope and hours

- Community and best-effort support, during business hours (US Central time, Monday to Friday). There is no separate support contract, fee or response-time guarantee.
- We support the latest release of each product (`vX.Y.Z` for Clubhouse, `tc-vX.Y.Z` for Workplane). Please update before reporting a bug.
- Include the product, version (image tag), region, flavor, what you expected and what happened. Leave out API keys, tokens (`ev_agent_…`, `ev_deploy_…`, `tc_mcp_…`), session secrets and personal data.

## Upgrade Terraform on existing deployments before 29 January 2027

**Who this is for:** anyone who deployed Clubhouse, Workplane, an add-on or a starter template while the catalog still used Terraform 1.12. New deployments from releases after Clubhouse v2.4.4 and Workplane v2.8.2 use Terraform 1.14.

**Why:** IBM Cloud Projects runs each configuration in a Schematics workspace. On [IBM's schedule](https://cloud.ibm.com/docs/schematics?topic=schematics-deprecate-tf-version), Schematics stops running every job on Terraform 1.12 workspaces after **29 January 2027**. That includes destroy, so you couldn't update or undeploy from Projects until the workspace is upgraded, and Workplane's [self-destruct timer](team-console.md#self-destruct-timer), which undeploys through Projects, couldn't remove expired sandboxes. Apps that are already running aren't part of that limit. Terraform 1.14 is supported until 30 November 2028.

**How**, for each configuration, following IBM's steps to [edit the workspace](https://cloud.ibm.com/docs/schematics?topic=schematics-sch-update-wks) and [upgrade its Terraform version](https://cloud.ibm.com/docs/schematics?topic=schematics-migrating-terraform-version):

1. In the IBM Cloud console, open **Platform Automation** → **Schematics** → **Terraform** and select the configuration's workspace. Check that no job is running and that **Generate plan** shows no changes. If it shows changes, sort those out first.
2. Open **Settings**, edit the details, set the Terraform version to `terraform_v1.14` and save. (IBM also documents an API call for this.)
3. Run **Generate plan** again. It should show **no changes**. If it shows any, stop and [ask us](#what-we-support-and-what-ibm-supports) before applying.
4. Run **Apply plan**, then check that **Settings** shows 1.14.

**Treat it as one-way.** Once 1.14 has written the workspace's state, don't plan on going back to 1.12. Try a deployment you can afford to lose first.

**Updating the catalog version may not be enough.** We haven't confirmed whether updating a configuration to a newer catalog version in Projects also moves its existing workspace to the new Terraform version. After any update, check the version in the workspace's **Settings**, and follow the steps above if it still says 1.12.

## Report a security issue

Don't open a public issue. Report privately through [GitHub private security advisories](https://github.com/bp-brendan/enterprise-vibes/security/advisories/new) or by email to **hello@madewithbestpractice.com** with "Security" in the subject. See [SECURITY.md](../SECURITY.md) for what to include and how we respond.
