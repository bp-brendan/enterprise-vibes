# Enterprise Vibes Clubhouse — Quickstart Deployable Architecture

Launch your own **\$0/month** personal vibe-coding studio and static website host on IBM Cloud in one click—using Always-Free and Lite tiers only. Every input is prefilled (and hidden, except the five optional `sso_*` inputs in the Carbon and Internal Tools flavors), so clicking **Deploy** in IBM Cloud Projects works without typing anything.

## Prerequisites

> **Lite plans can be deleted.** IBM may delete Lite service instances (Cloud Object Storage and watsonx.ai) after **30 days without development activity**, and the site files in the bucket go with them. Back up regularly: use **⋮ → Export → ZIP** in the studio (an exported ZIP can be uploaded again to restore the site) and **History** for rollbacks. If you need storage that is never reclaimed, set the hidden input `cos_plan = "standard"` (pay-as-you-go, cents per month at this size).

- A **Pay-As-You-Go** (or Subscription) IBM Cloud account (Code Engine is not available on Lite/trial accounts). Everything provisioned stays inside free tiers by default.
- Account administrator, or the IAM roles listed in `ibm_catalog.json` (`iam_permissions`): Administrator on Cloud Object Storage and watsonx.ai Runtime, plus App ID with `signin_method = "app-id"` (Administrator is needed to grant the apps' trusted profiles access), Administrator on IAM Identity (trusted profiles), Administrator on Context-Based Restrictions (not with `enable_cbr = false`), Administrator + Manager on Cloudant when Vibes Data is on, Editor on watsonx.ai Studio, Code Engine Editor + Manager, and Viewer on the resource group.
- Accounts get **one free Lite instance each** of Cloud Object Storage and watsonx.ai Runtime (and one free watsonx.ai Studio). If yours already has them, they are **detected and reused automatically** (`auto_reuse_lite_instances = true`); see below.

## Region

IBM Cloud has no per-user or per-project default region that the catalog or Terraform can read (Schematics/Projects do not expose one, and the provider needs a region before any data source runs). The hidden `region` input therefore defaults to `us-south` and uses the catalog's region picker; it is limited to the regions that offer Code Engine, watsonx.ai Lite and (for `signin_method = "app-id"`) App ID: `us-south`, `eu-de`, `eu-gb`, `jp-tok`, `au-syd`.

## What Gets Provisioned

1. **IBM Cloud Code Engine project with two apps from the same image**, both scale-to-zero, non-root `UID 1000`, HTTP readiness/liveness probes on `/healthz`:
   - `<prefix>-studio` (`APP_ROLE=studio`): Studio UI, `/api/*`, sign-in, MCP, Revibe page.
   - `<prefix>-site` (`APP_ROLE=site`): serves hosted pages on **its own origin** (`site_origin_url`), with no studio cookie and no studio API. With Internal Tools on it also has its own sign-in (`/_auth/*`, a site-only cookie) and, with Vibes Data, the `/_data` API. Share links look like `<site_origin_url>/s/<token>/`.
2. **IBM Cloud Object Storage** (`lite` by default, see `cos_plan`) + regional `smart` tier bucket.
3. **IBM watsonx.ai (`pm-20` `lite` + Studio `free-v1`)** via `terraform-ibm-modules/watsonx-ai/ibm` (300,000 tokens/month free; optional via `enable_watsonx_ai`). The module also turns on the **account-wide** watsonx setting `force_account_scope` (watsonx resources limited to your own account) and registers the deploying user in watsonx; it has no destroy step for either, so both stay after an undeploy. The studio trusted profile is added to the new project as an **Editor** collaborator so Granite inference with the project ID works.
4. **Sign-in** per `signin_method`:
   - `passkey` (default): nothing to provision. The studio checks passkeys (Face ID, Touch ID, security key or device PIN) itself and keeps their public keys in the bucket. No App ID instance, policy or environment variable exists.
   - `app-id` (also when any `sso_idp_*` input or `existing_appid_instance_crn` is set): **IBM Cloud App ID (`graduated-tier`)** with Cloud Directory email-and-password sign-in (no self sign-up, email verification off, forgot-password email on, worded for the studio), Google sign-in per `owner_signin` (default on), Facebook sign-in turned off, optional email MFA (`owner_mfa`), and one owner user. From January 1, 2027 IBM charges US\$100 a month per App ID instance (graduated tier).
5. **Two IAM Trusted Profiles (`cr_type = "CE"`, `component_type = "application"`)**, zero static API keys:
   - studio: COS `Writer` on the site bucket only (list/read/write/delete), watsonx.ai Runtime `Viewer` + `Writer`. With App ID sign-in also App ID `Writer` by default: it stays while `owner_signin` is `both` or `password`, while `colleague_access = "invite"`, or while no owner email is known and `owner_claim_window_open = true`. Otherwise App ID `Reader`;
   - site: COS `Content Reader` on the site bucket only, plus Cloudant `Writer` on this deployment's database with Vibes Data.
6. **Context-Based Restrictions (CBR)**, unless `enable_cbr = false`: a zone with the Code Engine project, Schematics (so IBM Cloud Projects can still manage the bucket) and optional `allowed_admin_ips` (IPs, CIDR subnets or ranges), and a rule scoped to the site bucket. **Enforced by default** (`cbr_enforcement_mode = "enabled"`; `report` logs what would be blocked and blocks nothing). When enforced, the apps use the COS direct endpoint (`s3.direct.<region>.cloud-object-storage.appdomain.cloud`). Zones and rules are account-level, so a deployer without a Context-Based Restrictions role (Workplane's one click deploy profile, for example) sets `enable_cbr = false`: no zone, no rule, an empty `cbr_rule_id` output, and the studio's Security Posture panel says the rule is off. Existing deployments keep theirs (`moved` blocks).

## After deploy

IBM Cloud Projects shows the `next_steps_text` output and an **Open your studio** link (`next_step_primary_url`); the same address is the `studio_url` output, and your hosted site is `site_url` (`hosted_site_url` is a deprecated alias). For the first visit, reveal the sensitive `studio_launch_url` output, open it and create your passkey (Face ID, Touch ID, security key or device PIN). Only saving the passkey uses up the link; it expires 7 days after it was issued. Add a second device in **⋮ → Your Passkeys**. Later, sign in at `studio_url` with your passkey. The first request after idle takes 10–20 seconds while the apps scale up from zero.

**Sign-in method (`signin_method`).** `local.signin_method` is `app-id` when the input says so, when any of `sso_idp_metadata_xml`, `sso_idp_entity_id`, `sso_idp_sign_in_url` or `sso_idp_signing_certificate` is set, or when `existing_appid_instance_crn` is given; otherwise `passkey`. The `signin_method` output shows the result, and both apps get it as `SIGNIN_METHOD`.

- **Updating a deployment made before this input existed:** it uses App ID. With the default, the update **deletes the App ID instance this deployment created**, with its users, passwords and Google or SSO setup. Set `signin_method = "app-id"` before you deploy the update to keep it; its App ID resources and launch link then don't change (`moved` blocks).
- **A change of method issues a new `studio_launch_url`** (the method is one of the launch token's keepers), so nobody is locked out.
- **Passkeys belong to the studio's exact address.** If `studio_url` changes, get a new launch link and create a new passkey.

The next three paragraphs apply to `app-id` only.

**Owner email.** The owner is `admin_email`, or else the email in the deploying IAM token. Projects often authenticates with a trusted profile or service ID, whose token has no email. Then no App ID user is created at deploy time: after the launch link, the Studio asks for your email once and creates the App ID Cloud Directory user itself, already confirmed (the studio app gets `APPID_MANAGEMENT_URL`, `APPID_TENANT_ID` and, only in this case, App ID `Writer` on its instance). If you later set `admin_email` for an owner the Studio already created, Terraform will try to create the same user and fail; leave it empty in that case (or delete the user in App ID first).

**Owner-claim access policy.** Terraform cannot see when you have claimed sign-in, so the App ID `Writer` policy stays on the studio's trusted profile while no owner email is known. It also stays while `owner_signin` is `both` (the default) or `password`, because App ID's forgot-password API (the sign-in page's set-password button) needs `Writer`, and while `colleague_access = "invite"`, because inviting people creates App ID users. The studio refuses further claims once an owner exists, and its sign-in page only ever emails the owner. To drop the policy, use `owner_signin = "google"` with invites off, and after claiming set the hidden input `owner_claim_window_open = false` (or set `admin_email`), then deploy.

**Sign-in options (`owner_signin`, `google_client_id`, `google_client_secret`, `owner_mfa`, `resend_owner_password_email`).** See [Sign-in options](../../README.md#sign-in-options) in the main README. Google is turned on with `ibm_appid_idp_google` (renamed from `.disabled` with a `moved` block, same count rule as before) only where this deployment manages the social providers; without a `config` block App ID uses IBM's shared development credentials (20 sign-ins a day). Register the `google_oauth_redirect_uri` output with your own Google client. The deploy-time email is a `terraform_data` + `curl` call to App ID's `cloud_directory/forgot_password` API, triggered by the owner user's creation or `resend_owner_password_email`; a failure only warns.

**Launch link used or expired, and you can't sign in?** Set the hidden input `rotate_bootstrap_token` to any new value (for example today's date) and deploy. That issues a new `studio_launch_url` that works once, for 7 days, even though the old one was used or expired. It always works, so nobody who can deploy the configuration is locked out: for example when you come back after 7 days, or lost every device with your passkey.

Don't clear the input afterwards: going back to empty issues a new link too. A new link doesn't end sessions the old one started. If you think a link was stolen, also choose **Sign Out** in the studio, which ends every studio session, and remove passkeys you don't recognise in **⋮ → Your Passkeys**.

**How the link expires.** `time_static.bootstrap_issued` records when the token was issued. It changes only with the token, so an ordinary redeploy doesn't extend the link, and on a deployment made before this existed the 7 days start at the upgrade. The studio gets the time as `BOOTSTRAP_TOKEN_ISSUED_AT` and checks it against its own clock; a missing or invalid time counts as expired.

**Lost access?** See [After you deploy → Lost your passkey or the launch link?](../../README.md#lost-your-passkey-or-the-launch-link) in the main README. It also covers a damaged `_meta/passkeys.json`, when the studio refuses everyone on purpose.

## Sharing (`share_mode`)

| `share_mode` | Bare site URL (`site_url`) | Share links (`/s/<token>/`) |
| --- | --- | --- |
| `link` (default for new deployments) | not served | yes, created/revoked in the Studio, expiring |
| `public` | open to anyone | yes |
| `private` | not served | disabled (owner preview only) |
| `users` | open to signed-in people: the owner and invited colleagues (`colleague_access = "invite"`) | yes |

`share_mode` defaults to `null`, which resolves to: the deprecated `public_hosted_site` if the configuration sets it (`true` → `public`, `false` → `private`); otherwise `public` on a deployment upgraded from v1 (v1's default) and `link` on a new deployment. Set `share_mode` explicitly to override. Whether a deployment was upgraded from v1 is read from Terraform state at plan time (see "Upgrades from v1" below).

Shared pages are served under `/s/<token>/`, so sites must link their own files with relative paths. See [docs/sharing.md](../../docs/sharing.md).

The site app receives `STUDIO_APP_NAME` and derives the studio origin as `https://<STUDIO_APP_NAME>.<CE_SUBDOMAIN>.<CE_DOMAIN>` from the variables Code Engine injects, because passing the studio URL directly would create a dependency cycle (the studio already receives `SITE_ORIGIN`).

## Cold starts and script policy (`site_keep_warm`, `site_csp_mode`)

Both apps scale to zero when idle, so the first request after a quiet spell can take 10–30 seconds or get a platform `500`/`502`/`503` while Code Engine starts the app; clients should retry with backoff for up to ~60 seconds. `site_keep_warm = true` keeps one hosted-site instance running (0.125 vCPU / 0.25 GB), which goes past the Code Engine free allowance (roughly US$10 a month at list prices); the studio still scales to zero.

`site_csp_mode = "relaxed"` (default) lets hosted pages run inline scripts and scripts from any `https:` host. `"strict"` allows only the site's own script files (including `/_carbon/…` and `_data/client.js`) and blocks inline scripts, inline event handlers and third-party script hosts.

## Design system (`design_system`, `design_enforcement`)

`design_system = "none"` (default) leaves generated pages unconstrained. `design_system = "carbon"` makes the Studio generate UIs with IBM Carbon Design System components, serve the pinned Carbon assets from `/_carbon/<version>/`, and check every save against Carbon usage rules. `design_enforcement` decides what a failed check does: `report` (default) saves and lists the problems, `enforce` refuses saves with errors, `off` skips the check. Only the studio app gets `DESIGN_SYSTEM` / `DESIGN_ENFORCEMENT`; the `design_mode` output shows the result.

The catalog's **Carbon Design System Studio** flavor deploys this same Terraform with `design_system = "carbon"` and `design_enforcement = "report"` preset; switching an existing deployment is a configuration change in IBM Cloud Projects, not a redeploy of new resources.

## Carbon mode (`design_system`, `design_enforcement`)

`design_system = "carbon"` (set by the **Carbon** catalog flavor) grounds the Vibe assistant and agents in the vendored Carbon Web Components, serves the assets at `/_carbon/<version>/` on both apps, and checks every HTML save. `design_enforcement` is `report` (default: save and list problems), `enforce` (refuse saves with errors) or `off`. See [docs/carbon.md](../../docs/carbon.md).

## Internal Tools (`enable_vibes_data`, `colleague_access`, `share_mode = "users"`)

The catalog's **Internal Tools Studio** flavor deploys this same Terraform with `share_mode = "users"`, `colleague_access = "invite"`, `enable_vibes_data = true`, `design_system = "carbon"` and `design_enforcement = "enforce"`. Each input also works on its own in any flavor. Owner guide: [docs/internal-tools.md](../../docs/internal-tools.md).

- **`colleague_access = "invite"`** turns on the **People** panel. With passkeys, each invite is a one-time link, good for 7 days, that you copy and send; it needs no access policy. With App ID it keeps the studio trusted profile's App ID **Writer** policy (the same `appid_owner_claim` resource as the first-run claim, so the two never create duplicate IAM policies) so the studio can create invited colleagues' Cloud Directory users, ask App ID to email their set-password link and delete the users it created. Sets `COLLEAGUE_ACCESS=invite` on both apps.
- **`enable_vibes_data = true`** adds an IAM-only Cloudant instance (`ibm_cloudant`, `legacy_credentials = false`, plan `cloudant_plan`, default `lite`), or reuses one (`existing_cloudant_instance_crn`, or an active Lite instance found by `auto_reuse_lite_instances`, in any region), one non-partitioned database `<prefix>-<suffix>-vibes-data`, two JSON query indexes created by the deployer with `curl` (index creation needs Cloudant **Manager**, which the apps don't get), and database-scoped **Writer** policies for both trusted profiles (the site app serves `/_data`). Sets `DATA_ENABLED`, `CLOUDANT_URL` and `CLOUDANT_DB` on both apps; outputs `data_api_url` and `vibes_data_database`.
- The site app also receives `ADMIN_EMAIL` when any of these is on, to re-check owner sign-ins.
- **Upgrade safety:** every new resource has `count = 0` and every new env var block is empty while these inputs keep their defaults, so a v2.0.21 quickstart or carbon deployment plans no resource changes from them (the only change is the `app_image_reference` default moving to v2.1.0).
- The deployer needs Cloudant **Administrator** (to grant the policies) and **Manager** (database and indexes) when Vibes Data is on.

## Company SSO (`sso_*` inputs)

`sso_idp_metadata_xml` (or `sso_idp_entity_id` with `sso_idp_sign_in_url` and `sso_idp_signing_certificate`) switches sign-in to App ID and turns on the local module [`modules/saml-sso`](../../modules/saml-sso/README.md) (`module.saml_sso`, count 0 or 1), which sets `ibm_appid_idp_saml` on the App ID instance. It only runs when `local.manage_appid_owner_signin` is true (a new App ID instance, or `manage_existing_appid_settings = true`); otherwise a `check` warns. Clearing the inputs destroys the module, which sets the SAML provider back to inactive. Outputs: `sso_sp_metadata` (App ID's SP metadata), `sso_acs_url` and `sso_sp_entity_id` (derived), all empty while off; `appid_tenant_id` and `appid_region` are set whenever sign-in uses App ID (empty with passkeys), for the stacked [`solutions/saml-sso`](../saml-sso/README.md) product.

The studio decides at runtime whether SAML sign-ins are allowed by reading `GET /config/idps/saml`. It needs App ID `Reader`: `ibm_iam_trusted_profile_policy.appid_read` grants it whenever the `Writer` policy (`appid_owner_claim`) is absent. Guide: [docs/sso.md](../../docs/sso.md).

## Undeploy

See [docs/undeploy.md](../../docs/undeploy.md): what a destroy deletes (including other deployments' data in shared Lite instances) and what it leaves behind.

## Reusing existing instances

- **Automatic (default):** with `auto_reuse_lite_instances = true`, a plan-time Resource Controller lookup finds active Lite COS, Lite watsonx.ai Runtime, free watsonx.ai Studio and, with Vibes Data, Lite Cloudant instances (watsonx.ai ones in the deployment region) and reuses them: a bucket and a new watsonx.ai project are added, the instances themselves are never changed or deleted by this deployment. The decision is made on the first plan and recorded in `terraform_data.lite_reuse`, so later plans (which also see the instances this deployment created) never change it. A second Enterprise Vibes deployment in the same account therefore reuses the first one's Lite instances instead of failing on the one-Lite-instance limit; note that its bucket and watsonx.ai project then live in the first deployment's instances, so **destroying the first deployment deletes them too, with every site, version and saved item in them**. Read [docs/undeploy.md](../../docs/undeploy.md) before you undeploy anything in an account with more than one deployment. On the first v2 plan of a deployment upgraded from v1, its own v1-created instances (`<prefix>-<suffix>-cos`, `watsonx-runtime`, `watsonx-studio`) are excluded so they stay managed. A lookup that returns an error fails the plan. A lookup can still miss an instance, because it lists only active instances the deployer can view: Terraform then plans a new one, and the deploy fails because IBM Cloud allows one Lite instance per account. Give the deployer Viewer on the existing instance, or paste its CRN (below). To re-decide, remove the `terraform_data.lite_reuse` entry from state.
- **Explicit:** the hidden inputs `existing_cos_instance_crn`, `existing_watsonx_ai_runtime_crn`, `existing_watsonx_ai_project_id`, `existing_cloudant_instance_crn` and `existing_appid_instance_crn` always win. They are not on the catalog install form; set them on the project configuration's inputs or when running the Terraform directly. With `existing_watsonx_ai_project_id`, add the `trusted_profile_id` output to that project as an **Editor** collaborator (project → Manage → Access control).

### Existing App ID instance

`existing_appid_instance_crn` means App ID sign-in, whatever `signin_method` says. On a new deployment, a new application is added, but **tenant-wide settings are left alone** by default (`manage_existing_appid_settings = null`, treated as `false`): Cloud Directory, Google/Facebook sign-in, the login theme/logo and the redirect URL list. Add the `appid_callback_url` output to App ID → Manage authentication → Authentication settings → Web redirect URLs after deploy, and make sure Cloud Directory is on with self sign-up and email verification off.

Set `manage_existing_appid_settings = true` to let this deployment manage those settings (the redirect list is merged, not replaced). Destroying the deployment then resets them to App ID defaults.

**Upgrading a v1 deployment that reused an App ID instance:** nothing to do. v1 always managed Cloud Directory, the redirect URLs and the theme, so with the default `null` an upgraded deployment keeps managing them (same Terraform addresses, nothing destroyed); Google/Facebook sign-in, which v1 never touched, stay as they are. Setting `false` on such a deployment is an explicit opt-out: Terraform then deletes those resources, which **resets the tenant** (Cloud Directory off, redirect URL list cleared) and breaks Studio sign-in. The plan shows a warning (`check "appid_settings_opt_out"`) when that would happen.

## Upgrades from v1

Terraform cannot read state directly, so the configuration marks the state generation on `random_password.session_secret`: its `keepers` are `{ state_generation = "v3" }` (`"v2"` up to v2.5.0) under `lifecycle { ignore_changes = [keepers] }`. A new deployment stores that value; a v1 state keeps `null` forever (the ignored change is never applied, so the secret is not replaced). `local.legacy_state` is therefore known at plan time and is used to keep v1 behaviour where dropping it would destroy something:

| Area | Upgraded from v1 (`legacy_state = true`) | New deployment |
| --- | --- | --- |
| App ID tenant settings on an existing instance | still managed unless `manage_existing_appid_settings = false` | managed only with `true` |
| Owner App ID user when no email is known | v1's `owner@enterprise-vibes.local` user is kept | none; claimed in the Studio |
| `share_mode` when unset | `public_hosted_site`, else `public` | `public_hosted_site`, else `link` |
| Lite auto-reuse, first plan | own v1 instances excluded by name | every Lite instance counts |

## Container image

`app_image_reference` defaults to empty, so both apps run the release tag of this version (`ghcr.io/bp-brendan/enterprise-vibes:v<release_version>`, from `release.tf`), also after a catalog Update. A stored older official tag counts as a stale default and is replaced. Registry tags can be re-pointed, so for production you may **pin by digest** (`ghcr.io/bp-brendan/enterprise-vibes@sha256:<digest>`); the release CI job prints the pushed digest in its job summary. `:main` tracks the main branch and is for testing only; there is no `:latest`.

Build-from-source was removed in v2.0.0 (the Code Engine build never ran and had no registry secret). `enable_build_from_source`, `source_repo_url`, `source_repo_branch` and `icr_namespace` remain as deprecated inputs with no effect so existing workspaces keep planning.

## Secrets

`studio_launch_url` is a sensitive output that works once, for 7 days; change `rotate_bootstrap_token` to any new value for a new one. App ID needs a password to create the owner's user, so Terraform generates a random one and never shows it (it is in the Terraform state, like every generated secret). A redeploy doesn't touch a password the owner set: only a new owner email or `rotate_admin_password` updates the App ID user. The provider compares the email letter for letter with what App ID returns, so new deployments create the user in lower case. If a plan on an existing deployment wants to change `ibm_appid_cloud_directory_user.owner` only in upper or lower case, set `admin_email` to the spelling App ID shows; otherwise each deploy resets the password. Change `rotate_admin_password` (and don't clear it afterwards, which replaces the password again) only to stop the current password. It puts a new random one, which nobody can see, on the owner's user, for example to retire the one older releases showed as an output. Then sign in with Google or the emailed link. The Code Engine secret holds `SESSION_SECRET` (studio sign-in cookies; studio app only) and `SHARE_SECRET` (share-link signatures; the only secret the site app gets). The deployer's IAM token is marked sensitive wherever it is passed on (plan-time lookup, curl steps, restapi provider); it is read once per run and lasts about an hour, so a very long apply can fail the curl steps with HTTP 401, and re-running the deploy fixes that. The App ID logo upload and the watsonx.ai collaborator step use `curl` (no provider resources exist for them; curl is present in Schematics / IBM Cloud Projects runners). A failed logo upload only leaves the default logo.

## Providers and lock file

The catalog deploys with Terraform 1.14. Deployed earlier, with 1.12? [Upgrade the workspace](../../docs/support.md#upgrade-terraform-on-existing-deployments-before-29-january-2027) before 29 January 2027.

Providers are pinned exactly (`IBM-Cloud/ibm 2.11.0`, `hashicorp/random 3.9.1`, `hashicorp/http 3.6.3`, `hashicorp/time 0.14.2`, `Mastercard/restapi 2.0.1`). Commit `.terraform.lock.hcl` once generated: CI runs `terraform providers lock` for linux/darwin and uploads the result as the `terraform-lock-file` artifact.

## IBM Cloud Projects Management Plane (Day-2 Ops)

- **Pre-Deploy Validation & Cost Estimate:** IBM Cloud Projects runs Schematics plan validation and displays the **\$0/month** cost breakdown before provisioning.
- **Project Auth:** Authenticate the Project configuration using an IAM Trusted Profile or an API key.
- **Drift Detection & Day-2 Lifecycle:** Provisioned resources carry `env:<project_environment>` and optional `ibm-project:<project_id>` tags for governance, daily drift checks, and Day-2 configuration updates.
- **AI Agent Ready Out of the Box:** Outputs `agent_guide_url` (`/llms.txt`) and `mcp_endpoint_url` (`/api/mcp`), plus an **Agent Connect** modal in the Studio to download deployment-specific `AGENTS.md` context and mint optional revocable Bearer tokens.
