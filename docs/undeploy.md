# Undeploy: what goes and what stays

Undeploy from the project in IBM Cloud Projects (or run `terraform destroy`). It deletes the studio, the site and everything stored for them. Read this first: in an account with more than one deployment, it can also delete the other deployments' data.

---

## Before you undeploy

> [!WARNING]
> **Lite instances are shared.** IBM Cloud allows one free Lite instance per account of Object Storage, watsonx.ai Runtime and Cloudant, and one free watsonx.ai Studio. The first deployment in an account creates them. Later ones (Enterprise Vibes Clubhouse, Workplane or your own) find them and put their bucket, AI project or database inside. **Undeploying the deployment that created an instance deletes the instance and everything in it, including the other deployments' sites, versions and saved data.**

1. **Export your site.** Studio → **Share & export** → **Export ZIP**. With Vibes Data on, the ZIP includes your saved data.
2. **Check whether other deployments use the same instances.** In the IBM Cloud [resource list](https://cloud.ibm.com/resources), open the Object Storage, Cloudant and watsonx.ai instances. Buckets, databases or projects whose names don't start with this deployment's prefix belong to something else.
3. **Find which deployment created them.** Object Storage and Cloudant instances are named after it (`<prefix>-<id>-cos`, `<prefix>-<id>-data`). The watsonx.ai instances are named `watsonx-runtime` and `watsonx-studio` whichever deployment made them; look for them among the configuration's resources in IBM Cloud Projects.
4. **Undeploy that deployment last.** If you have to undeploy it sooner, export every other deployment's site and data first, and expect to deploy the others again.

Undeploying a deployment that only *reuses* instances is safe for the others: it removes its own bucket, AI project and database and leaves the instances alone.

**Deployed before v2.4.1?** Object Storage refuses to delete a bucket that still has files in it, so undeploying fails with `BucketNotEmpty`. Update the configuration to v2.4.1 or later and deploy once, then undeploy. Or empty the bucket yourself first.

**Deployed with Terraform 1.12?** IBM Cloud Schematics won't run an undeploy on it after 29 January 2027. [Upgrade the workspace's Terraform version](support.md#upgrade-terraform-on-existing-deployments-before-29-january-2027) first.

## What is deleted

- Both Code Engine apps and their project, the site bucket with all versions, and the Vibes Data database.
- The watsonx.ai project this deployment created, **if a person deployed it last** and is a member of it. Deployed through IBM Cloud Projects, it stays behind (see below).
- The App ID instance, if this deployment created it, with every account in it.
- The trusted profiles, their access policies, and the network rule (CBR) if there is one.
- **Every Lite instance this deployment created**, with everything inside.

## What stays behind

| What | Why | How to remove it |
| --- | --- | --- |
| The watsonx.ai project (`<prefix>-<id>-watsonx`), after a deploy through IBM Cloud Projects or with a service ID | Only a member may delete it. IBM Cloud Projects makes a new identity for every operation, so the one that undeploys isn't the one that created the project | The owner is an Admin of projects made by v2.5.2 or later: delete it in [watsonx](https://dataplatform.cloud.ibm.com/projects) (its files go too). For an older one, see [below](#delete-a-watsonxai-project-nobody-can-open) |
| The account-wide watsonx setting `force_account_scope` (watsonx resources limited to your own account) | IBM's watsonx.ai Terraform module turns it on and has no undo step | It is a sensible default, and other watsonx work may rely on it. An account admin can change it in the watsonx administration settings |
| The deploying user's watsonx profile | The same module registers the user, with no undo step | Harmless; leave it |
| Invited colleagues' accounts, on an App ID instance you reused | The studio created them, not Terraform | **Remove** each person in **People** before you undeploy, or delete them afterwards in App ID → Cloud Directory → Users |
| GitHub webhooks (watched public repos) and `CLUBHOUSE_DEPLOY_KEY` secrets and workflow files | They live in your GitHub repository | In the repository: Settings → Webhooks, Settings → Secrets and variables → Actions, and `.github/workflows/` |
| The deleted Code Engine project, restorable for 7 days | IBM Cloud keeps it, and it counts toward the 20-project limit | `ibmcloud resource reclamations`, then `ibmcloud resource reclamation-delete <id>` |
| Lite instances this deployment reused | Another deployment, or you, created them | Delete them in the resource list when nothing uses them |
| The IBM Cloud project and its configuration | Undeploying removes resources, not the project | Delete the project in IBM Cloud Projects |

## Delete a watsonx.ai project nobody can open

Deployments before v2.5.2 that went through IBM Cloud Projects have a watsonx.ai project whose only Admin was a temporary identity. You get `Authenticated user is not a member of the project`. Undeploying those versions fails with `Cannot delete the project due to failure retrieving active jobs and runtimes`.

1. An account administrator gives you the **Manager** role on the **IBM Cloud Pak for Data** service in IAM. It lets you [manage every watsonx project in the account](https://www.ibm.com/docs/en/DSXDOC/wsj/admin/admin-manage-projects.html), so take it away again afterwards.
2. In [watsonx → Projects](https://dataplatform.cloud.ibm.com/projects) (pick the region you deployed to), show all active projects, find `<prefix>-<id>-watsonx` and choose **Join as admin**.
3. Delete the project, or keep it and only stay a member.
4. If an undeploy had failed on it, undeploy again in IBM Cloud Projects: a project that's gone no longer stops it.

**To avoid this:** update the configuration to v2.5.2 or later and deploy once before you undeploy. The update keeps the same AI project and changes nothing in it.

If you changed App ID settings through `manage_existing_appid_settings = true` on a reused instance, undeploying resets them to App ID's defaults. That can stop sign-in for other apps on that instance.
