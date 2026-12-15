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

**What doesn't work:** updating the configuration to a newer catalog version leaves its existing workspace on 1.12, and the Schematics console has no Terraform version field for workspaces that come from the catalog (**Edit details** has only the name and description). The version changes through the Schematics API, which is what [IBM documents](https://cloud.ibm.com/docs/schematics?topic=schematics-migrating-terraform-version#terraform-version-upgrade1x-process).

**How:** run these commands in [IBM Cloud Shell](https://cloud.ibm.com/shell), signed in to the right account. You need the Schematics **Manager** role on the workspaces. Do one workspace at a time, and start with a deployment you can afford to lose: IBM documents this call for workspaces in general, and we haven't tested it on every kind of catalog workspace.

1. List the workspaces still on 1.12. Repeat with `-r eu-de` if you deployed in Europe.

   ```sh
   ibmcloud target -r us-south
   ibmcloud schematics workspace list --limit 100 --output json \
     | jq -r '.workspaces[] | select(.type[0] | startswith("terraform_v1.12")) | "\(.id)  \(.name)  \(.status)"'
   ```

2. Pick one, save a copy of its settings, and look at it. Go on only if the status is `ACTIVE` or `INACTIVE` (no job running). Note the number of variables.

   ```sh
   WS=us-south.workspace.example.1a2b3c4d   # an ID from step 1
   REGION=${WS%%.*}
   ibmcloud target -r "$REGION"
   ibmcloud schematics workspace get --id "$WS" --output json > "before-$WS.json"
   jq '{status, type, templates: [.template_data[] | {folder, type, variables: (.variablestore | length)}]}' "before-$WS.json"
   ```

3. Check that nothing is waiting to change: run a plan, then read its log when the job finishes. If it shows changes, sort those out first.

   ```sh
   ibmcloud schematics plan --id "$WS"
   ibmcloud schematics logs --id "$WS" --act-id ACTIVITY_ID   # the ID the plan printed
   ```

4. Set the version. The folder is sent back as it was, because the call replaces the template settings it names.

   ```sh
   jq '{type: ["terraform_v1.14"], template_data: [.template_data[] | {folder: (.folder // "."), type: "terraform_v1.14"}]}' "before-$WS.json" > update.json
   TOKEN=$(ibmcloud iam oauth-tokens --output json | jq -r .iam_token)
   curl -sS -X PUT "https://$REGION.schematics.cloud.ibm.com/v1/workspaces/$WS" \
     -H "Authorization: $TOKEN" -H "Content-Type: application/json" -d @update.json | jq '{id, type, message}'
   ```

   If IBM Cloud answers with an error `message`, nothing changed.

5. Run the `get` and `jq` commands from step 2 again, saving to `"after-$WS.json"`. `type` should say `terraform_v1.14`, with the same folder and the same number of variables. If not, stop and [ask us](#what-we-support-and-what-ibm-supports); don't deploy or undeploy until it's sorted.
6. Run the plan from step 3 again. It should show **no changes**. If it shows any, stop and ask us.

The next **Deploy** of the configuration in IBM Cloud Projects then runs on 1.14. After it, check the version once more with step 2.

**Treat it as one-way.** Once 1.14 has written the workspace's state, don't plan on going back to 1.12.

**Only change the version this way.** IBM asks you not to edit or delete the workspaces IBM Cloud Projects uses, because a project can lose track of what it deployed.

**Short-lived deployments:** it's simpler to undeploy them before 29 January 2027 and deploy again. New deployments use 1.14.

## Report a security issue

Don't open a public issue. Report privately through [GitHub private security advisories](https://github.com/bp-brendan/enterprise-vibes/security/advisories/new) or by email to **hello@madewithbestpractice.com** with "Security" in the subject. See [SECURITY.md](../SECURITY.md) for what to include and how we respond.
