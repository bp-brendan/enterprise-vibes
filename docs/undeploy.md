# Undeploy: what goes and what stays

Undeploy from the project in IBM Cloud Projects (or run `terraform destroy`). It deletes the studio, the site and everything stored for them. Read this first: in an account with more than one deployment, it can also delete the other deployments' data.

---

## Before you undeploy

> [!WARNING]
> **Lite instances are shared.** IBM Cloud allows one free Lite instance per account of Object Storage, watsonx.ai Runtime and Cloudant, and one free watsonx.ai Studio. The first deployment in an account creates them. Later ones (Enterprise Vibes Clubhouse, Workplane or your own) find them and put their bucket, AI project or database inside. **Undeploying the deployment that created an instance deletes the instance and everything in it, including the other deployments' sites, versions and saved data.**

1. **Export your site.** Studio → **⋮** → **Export** → **ZIP**. With Vibes Data on, the ZIP includes your saved data.
2. **Check whether other deployments use the same instances.** In the IBM Cloud [resource list](https://cloud.ibm.com/resources), open the Object Storage, Cloudant and watsonx.ai instances. Buckets, databases or projects whose names don't start with this deployment's prefix belong to something else.
3. **Find which deployment created them.** Object Storage and Cloudant instances are named after it (`<prefix>-<id>-cos`, `<prefix>-<id>-data`). The watsonx.ai instances are named `watsonx-runtime` and `watsonx-studio` whichever deployment made them; look for them among the configuration's resources in IBM Cloud Projects.
4. **Undeploy that deployment last.** If you have to undeploy it sooner, export every other deployment's site and data first, and expect to deploy the others again.
5. **Delete the AI project, if you want nothing left.** Studio → **⋮** → **Security Posture** → **AI project** → **Delete AI project** (in Workplane: **Customize → AI → Team AI assistant**). An undeploy leaves it, and the app that could delete it is gone then. If watsonx refuses, the app says who can delete it; undeploy all the same. The AI assistant is then off, until you change the hidden input `renew_ai_project` to any new value and deploy.

Undeploying a deployment that only *reuses* instances is safe for the others: it removes its own bucket and database, and leaves its AI project and the instances alone.

**Deployed before v2.4.1?** Object Storage refuses to delete a bucket that still has files in it, so undeploying fails with `BucketNotEmpty`. Update the configuration to v2.4.1 or later and deploy once, then undeploy. Or empty the bucket yourself first.

**Deployed with Terraform 1.12?** IBM Cloud Schematics won't run an undeploy on it after 29 January 2027. [Upgrade the workspace's Terraform version](support.md#upgrade-terraform-on-existing-deployments-before-29-january-2027) first.

## What is deleted

- Both Code Engine apps and their project, the site bucket with all versions, and the Vibes Data database.
- The App ID instance, if this deployment created it, with every account in it.
- The trusted profiles, their access policies, and the network rule (CBR) if there is one.
- **Every Lite instance this deployment created**, with everything inside.

## What stays behind

| What | Why | How to remove it |
| --- | --- | --- |
| The watsonx.ai project (`<prefix>-<id>-watsonx`), unless you deleted it first. It costs nothing by itself; on a paid Object Storage plan, only the few small files watsonx keeps for it count | Only an Admin of the project may delete it, and undeploys have failed when Terraform tried | Delete it in the app before you undeploy. Afterwards, an Admin of the project deletes it in [watsonx](https://dataplatform.cloud.ibm.com/projects); [nobody is one?](#delete-an-ai-project-the-studio-cant-delete) |
| The account-wide watsonx setting `force_account_scope` (watsonx resources limited to your own account) | IBM's watsonx.ai Terraform module turns it on and has no undo step | It is a sensible default, and other watsonx work may rely on it. An account admin can change it in the watsonx administration settings |
| The deploying user's watsonx profile | The same module registers the user, with no undo step | Harmless; leave it |
| Invited colleagues' accounts, on an App ID instance you reused | The studio created them, not Terraform | **Remove** each person in the studio under **⋮ → People** before you undeploy, or delete them afterwards in App ID → Cloud Directory → Users |
| GitHub webhooks (watched public repos) and `CLUBHOUSE_DEPLOY_KEY` secrets and workflow files | They live in your GitHub repository | In the repository: Settings → Webhooks, Settings → Secrets and variables → Actions, and `.github/workflows/` |
| The deleted Code Engine project, restorable for 7 days | IBM Cloud keeps it, and it counts toward the 20-project limit | `ibmcloud resource reclamations`, then `ibmcloud resource reclamation-delete <id>` |
| Lite instances this deployment reused | Another deployment, or you, created them | Delete them in the resource list when nothing uses them |
| The IBM Cloud project and its configuration | Undeploying removes resources, not the project | Delete the project in IBM Cloud Projects |

If you changed App ID settings through `manage_existing_appid_settings = true` on a reused instance, undeploying resets them to App ID's defaults. That can stop sign-in for other apps on that instance.

## Delete an AI project the studio can't delete

Deployments made before v2.5.2 have a watsonx.ai project whose only Admin is whoever deployed first. With IBM Cloud Projects and a trusted profile that's a service ID, not a person, so no person can open the project (`Authenticated user is not a member of the project`). Updating to v2.5.2 or later makes the app an Admin too, and the app can then add you, if you deploy it with the same trusted profile or as the same person. That step runs once, not on every update: to run it again, change `renew_ai_project` to any new value and deploy. Use these steps when that isn't so, when watsonx refuses the app's delete, or when the project was left after an undeploy. None of this stops an undeploy.

1. An account administrator gives you the **Manager** role on the **IBM Cloud Pak for Data** service in IAM. It lets you [manage every watsonx project in the account](https://www.ibm.com/docs/en/DSXDOC/wsj/admin/admin-manage-projects.html), so take it away again afterwards.
2. In [watsonx → Projects](https://dataplatform.cloud.ibm.com/projects) (pick the region you deployed to), show all active projects, find `<prefix>-<id>-watsonx` and choose **Join as admin**.
3. Delete the project. Its storage bucket and the keys to it go too.

Still deployed? Once the old project is deleted, change the hidden input `renew_ai_project` to any new value and deploy: you get a new AI project, which the app can delete itself.

**Undeploying a version before v2.5.2 can fail** with `Cannot delete the project due to failure retrieving active jobs and runtimes`. Update to v2.5.2 or later and deploy once, then undeploy.

## Replace the storage keys

Before Clubhouse v2.5.2, and in Workplane up to v2.8.5, Terraform saved watsonx's description of the AI project in its state, with the storage keys watsonx made for it. Earlier versions of that state in IBM Cloud Schematics may still have them. IBM doesn't document how far the keys reach, so assume the whole Object Storage instance. If anyone you don't trust could read the state:

1. Update and deploy once, so new keys never reach Terraform.
2. Delete the AI project (in the app, or [in watsonx](#delete-an-ai-project-the-studio-cant-delete)). watsonx deletes the project's bucket and credentials with it.
3. In the IBM Cloud [resource list](https://cloud.ibm.com/resources), open the Object Storage instance → **Service credentials**. Delete the ones left from before that nobody on your team uses. Other watsonx projects on the same instance may use some, and lose their storage then: check with their owners first, or give those projects new storage.
4. Change `renew_ai_project` to any new value and deploy. The app's own access to its bucket uses no stored key and isn't affected.
