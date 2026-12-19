data "ibm_iam_auth_token" "deployer" {}

locals {
  # ---------------------------------------------------------------------------------------------------------
  # State generation: was this state created by v1 (or an early v2 build) rather than by this release?
  # random_password.session_secret exists in every v1 state with null keepers. This release sets its keepers
  # to { state_generation = "v3" } ("v2" up to v2.5.0) under lifecycle.ignore_changes, so (Terraform keeps the prior value of an
  # ignored attribute, and uses the configured value on create):
  #   - new deployment, every plan:      keepers = { state_generation = "v3" }  -> legacy_state = false
  #   - created by v2.0.0 to v2.5.0:     keepers = { state_generation = "v2" }  -> legacy_state = false
  #   - upgraded from v1, every plan:    keepers = null (kept from v1 state)    -> legacy_state = true
  # The value is known at plan time in both cases, so it can drive count. Never remove that ignore_changes:
  # the keepers change would then replace the session secret (signing everyone out) and flip this flag.
  # ---------------------------------------------------------------------------------------------------------
  legacy_state = random_password.session_secret.keepers == null

  name_prefix     = "${var.prefix}-${random_string.suffix.result}"
  studio_app_name = "${local.name_prefix}-studio"
  site_app_name   = "${local.name_prefix}-site"

  # Decode deploying IAM access token JWT payload to infer email & account_id automatically
  jwt_parts       = split(".", data.ibm_iam_auth_token.deployer.iam_access_token)
  jwt_payload_b64 = length(local.jwt_parts) > 1 ? local.jwt_parts[1] : ""
  jwt_pad_len     = (4 - length(local.jwt_payload_b64) % 4) % 4
  jwt_b64_std     = replace(replace("${local.jwt_payload_b64}${substr("===", 0, local.jwt_pad_len)}", "-", "+"), "_", "/")
  jwt_claims      = jsondecode(local.jwt_payload_b64 != "" ? base64decode(local.jwt_b64_std) : "{}")

  deployer_email      = try(trimspace(local.jwt_claims["email"]), "")
  deployer_account_id = try(local.jwt_claims["account"]["bss"], "")

  # The deployer's IAM bearer token for the plan-time lookup, the local-exec calls and the restapi provider,
  # marked sensitive so it never shows in plan output or provisioner logs (as the watsonx.ai module does).
  # The JWT decoding above uses the unmarked value because its results feed count and resource names.
  # It is read once per plan / apply and IAM tokens last about 60 minutes: an apply that runs longer (for
  # example a slow watsonx.ai provisioning) can reach the local-exec steps with an expired token; re-run
  # the deploy if they fail with HTTP 401.
  deployer_iam_token = sensitive(data.ibm_iam_auth_token.deployer.iam_access_token)

  # Owner email: explicit admin_email wins, then the deploying user's IAM email. ADMIN_EMAIL deliberately has
  # no placeholder fallback. Service IDs and trusted profiles (common for IBM Cloud Projects) have no email:
  # then ADMIN_EMAIL is empty and the owner sets up sign-in in the Studio after opening the one-time
  # studio_launch_url (with App ID, the studio then creates the Cloud Directory user via its management API).
  admin_email_input    = var.admin_email != null ? trimspace(var.admin_email) : ""
  resolved_admin_email = local.admin_email_input != "" ? local.admin_email_input : local.deployer_email
  owner_email_known    = local.resolved_admin_email != ""
  # v1 fell back to this placeholder when no email was known and created an App ID user for it. On an
  # upgraded deployment that user is kept (never destroyed), and its v1 sign-in keeps working once the owner
  # claims it (rotate_bootstrap_token re-issues the launch link). New deployments never create it.
  v1_placeholder_email = "owner@enterprise-vibes.local"
  create_owner_user    = local.use_appid && (local.owner_email_known || local.legacy_state)
  # The provider compares the email App ID returns letter for letter, and an update resets the owner's password. New
  # deployments create the user in lower case, so it matches whichever case App ID keeps. Existing ones keep the case
  # they were created with: changing it would itself be an update.
  owner_email_lowercase = try(random_password.session_secret.keepers.state_generation, "") == "v3"
  owner_login_email     = local.owner_email_lowercase ? lower(local.resolved_admin_email) : local.resolved_admin_email
  owner_user_email      = local.owner_email_known ? local.owner_login_email : local.v1_placeholder_email
  # The studio may create the owner's App ID user (first-run claim) only while no email is known.
  owner_claim_policy = local.use_appid && !local.owner_email_known && var.owner_claim_window_open
  # Internal Tools (v2.1): invited colleagues sign in to use hosted tools. The studio creates and removes their
  # App ID Cloud Directory users, so it keeps the same App ID Writer policy as the first-run claim
  # (studio_appid_writer, below).
  colleague_invite = var.colleague_access == "invite"

  # Sharing model (v2): share_mode wins; else the deprecated public_hosted_site if a configuration still sets
  # it; else an upgraded v1 deployment keeps v1's default (public) and a new deployment gets "link".
  effective_share_mode = (
    var.share_mode != null ? var.share_mode :
    var.public_hosted_site != null ? (var.public_hosted_site ? "public" : "private") :
    local.legacy_state ? "public" : "link"
  )

  resource_group_id = var.existing_resource_group_name != null && trimspace(var.existing_resource_group_name) != "" ? data.ibm_resource_group.existing[0].id : ibm_resource_group.new[0].id

  # Cloud Object Storage resolution: explicit CRN > auto-detected Lite instance > create a new Lite instance
  explicit_cos_crn    = var.existing_cos_instance_crn != null ? trimspace(var.existing_cos_instance_crn) : ""
  create_cos_instance = local.explicit_cos_crn == "" && local.auto_cos_crn == null
  cos_crn             = local.explicit_cos_crn != "" ? local.explicit_cos_crn : (local.auto_cos_crn != null ? local.auto_cos_crn : ibm_resource_instance.cos[0].id)
  cos_guid            = split(":", local.cos_crn)[7]
  # With CBR enforcement "enabled" the apps use the COS direct endpoint (s3.direct.<region>..., IBM Cloud
  # network only) so traffic originates from the Code Engine service-ref zone rather than the public internet.
  # In "report" / "disabled" mode the public endpoint is kept so the default deploy behaves exactly as before.
  cos_public_endpoint = "https://s3.${var.region}.cloud-object-storage.appdomain.cloud"
  cos_direct_endpoint = "https://s3.direct.${var.region}.cloud-object-storage.appdomain.cloud"
  # "off": this deployment creates no CBR zone or rule (enable_cbr = false).
  cbr_mode     = var.enable_cbr ? var.cbr_enforcement_mode : "off"
  cos_endpoint = local.cbr_mode == "enabled" ? local.cos_direct_endpoint : local.cos_public_endpoint

  # Sign-in method (signin_method). Company SSO and a reused App ID instance only work with App ID, so either one means
  # app-id. With passkeys nothing below touches App ID: no instance, no policy, no API call, no setting for the apps.
  # sso_display_name alone is only a label and doesn't count.
  sso_inputs_set = anytrue([
    for v in [var.sso_idp_metadata_xml, var.sso_idp_entity_id, var.sso_idp_sign_in_url, var.sso_idp_signing_certificate] : trimspace(v) != ""
  ])
  existing_appid_crn = var.existing_appid_instance_crn != null ? trimspace(var.existing_appid_instance_crn) : ""
  signin_method      = var.signin_method == "app-id" || local.sso_inputs_set || local.existing_appid_crn != "" ? "app-id" : "passkey"
  use_appid          = local.signin_method == "app-id"
  # What the launch link's token is tied to, besides rotate_bootstrap_token: a change of sign-in method issues a new link,
  # so it never locks the owner out. Unchanged (null) for app-id, so deployments that stay on App ID keep their link.
  bootstrap_keepers = merge(
    local.use_appid ? {} : { signin_method = local.signin_method },
    var.rotate_bootstrap_token == null ? {} : { rotation = var.rotate_bootstrap_token }
  )

  # The one-time launch link, and the IBM Cloud console page that shows it (launch_link_page).
  # With passkeys the token is in the fragment, which browsers never send, so it stays out of request logs.
  launch_link      = local.use_appid ? "${ibm_code_engine_app.studio.endpoint}/auth/bootstrap?token=${random_password.bootstrap_token.result}" : "${ibm_code_engine_app.studio.endpoint}/auth/passkey#launch=${random_password.bootstrap_token.result}"
  launch_link_page = "https://cloud.ibm.com/containers/serverless/project/${var.region}/${ibm_code_engine_project.this.project_id}/config/secret/${ibm_code_engine_secret.launch_link.name}"

  # App ID resolution (signin_method = app-id only; empty with passkeys)
  create_appid_instance = local.use_appid && local.existing_appid_crn == ""
  appid_guid            = !local.use_appid ? "" : (local.create_appid_instance ? ibm_resource_instance.appid[0].guid : split(":", local.existing_appid_crn)[7])
  appid_region          = !local.use_appid ? "" : (local.create_appid_instance ? var.region : split(":", local.existing_appid_crn)[5])
  appid_management_url  = !local.use_appid ? "" : "https://${local.appid_region}.appid.cloud.ibm.com/management/v4/${local.appid_guid}"
  # Tenant-wide App ID settings (Cloud Directory, login theme, redirect URL list) are managed on instances
  # this deployable architecture creates, on existing instances when the owner opts in, and by default on
  # deployments upgraded from v1 (v1 always managed them; dropping them from Terraform would reset the
  # tenant). Google/Facebook sign-in were never managed by v1, so on an existing instance they are only
  # turned off with an explicit manage_existing_appid_settings = true.
  manage_appid_settings    = local.use_appid && (local.create_appid_instance || coalesce(var.manage_existing_appid_settings, local.legacy_state))
  manage_appid_social_idps = local.use_appid && (local.create_appid_instance || var.manage_existing_appid_settings == true)
  appid_settings_opted_out = local.use_appid && !local.create_appid_instance && local.legacy_state && var.manage_existing_appid_settings == false
  # Settings added in v2.0.5 (Google sign-in, the set-your-password email template, MFA) follow the same rule
  # as Google/Facebook: only on instances this deployment creates or explicitly manages.
  manage_appid_owner_signin = local.manage_appid_social_idps

  # Owner sign-in (owner_signin): Google is offered unless "password"; the set-your-password email (sent at
  # deploy time and from the sign-in page) is used unless "google".
  google_signin_enabled  = var.owner_signin != "password"
  password_email_enabled = var.owner_signin != "google"
  # The owner's own Google OAuth client, when both values are set (the variable validation requires both or
  # neither). nonsensitive() only reveals whether they are set, never the values.
  google_custom_credentials = nonsensitive(trimspace(coalesce(var.google_client_id, " ")) != "" && trimspace(coalesce(var.google_client_secret, " ")) != "")
  # App ID's Google callback for this tenant (the format App ID returns as redirectURL for the Google IdP).
  google_oauth_redirect_uri = !local.use_appid ? "" : "https://${local.appid_region}.appid.cloud.ibm.com/oauth/v4/${local.appid_guid}/Google/callback"
  # Where the set-your-password email sends the owner after App ID's "password changed" page.
  studio_signin_url = "${ibm_code_engine_app.studio.endpoint}/studio"

  # Wording for the one App ID set-your-password email, which the owner and invited colleagues share.
  password_email_google_hint = local.google_signin_enabled ? ", or with Google if this is your Google address" : ""
  password_email_invite_hint = local.colleague_invite ? "Invited to use a tool? Open the tool link you were sent. " : ""

  # Deploy-time set-your-password email: only for a real owner email this deployment created a user for.
  send_owner_password_email = local.use_appid && local.password_email_enabled && local.owner_email_known
  # The studio's App ID Writer policy: for the first-run owner claim (creates the Cloud Directory user) and for
  # the sign-in page's "Email me a link to set my password" (App ID's forgot_password API needs Writer).
  studio_appid_writer = local.use_appid && (local.owner_claim_policy || local.password_email_enabled || local.colleague_invite)

  # Company SSO (SAML, v2.1): on when an identity provider is given and this deployment manages the App ID
  # instance. The studio discovers SAML at runtime (GET /config/idps/saml), so SSO added by the separate
  # "Company SSO (SAML)" product works the same way; it needs App ID Reader, which Writer includes.
  sso_requested = trimspace(var.sso_idp_metadata_xml) != "" || trimspace(var.sso_idp_entity_id) != ""
  sso_enabled   = local.sso_requested && local.manage_appid_owner_signin

  # watsonx.ai resolution. With no existing project, the module creates a new project on an existing
  # Runtime / Studio instance when one is given or auto-detected, otherwise on new Lite instances.
  create_watsonx_ai       = var.enable_watsonx_ai && (var.existing_watsonx_ai_project_id == null || trimspace(coalesce(var.existing_watsonx_ai_project_id, " ")) == "")
  explicit_wx_runtime_crn = var.existing_watsonx_ai_runtime_crn != null ? trimspace(var.existing_watsonx_ai_runtime_crn) : ""
  module_wx_runtime_crn   = local.explicit_wx_runtime_crn != "" ? local.explicit_wx_runtime_crn : local.auto_wx_runtime_crn
  module_wx_studio_crn    = local.auto_wx_studio_crn
  # Only an existing project's ID is known here. The app finds one this deployment made by its name.
  watsonx_project_id    = var.enable_watsonx_ai && !local.create_watsonx_ai ? var.existing_watsonx_ai_project_id : ""
  watsonx_project_name  = "${local.name_prefix}-watsonx"
  watsonx_runtime_guid  = var.enable_watsonx_ai ? (local.create_watsonx_ai ? module.watsonx_ai[0].watsonx_ai_runtime_guid : (local.explicit_wx_runtime_crn != "" ? split(":", local.explicit_wx_runtime_crn)[7] : "")) : ""
  watsonx_runtime_bound = var.enable_watsonx_ai && (local.create_watsonx_ai || local.explicit_wx_runtime_crn != "")

  # The project ID from before the app looked after its project; "" otherwise (terraform_data.watsonx_project_member in main.tf).
  watsonx_known_project_id = try(tostring(terraform_data.watsonx_project_member[0].triggers_replace.project_id), "")

  watsonx_url = "https://${var.region}.ml.cloud.ibm.com"
  # watsonx.ai (dataplatform) API used to add the studio trusted profile as a project collaborator
  dataplatform_api_map = {
    "us-south" = "https://api.dataplatform.cloud.ibm.com"
    "eu-gb"    = "https://api.eu-gb.dataplatform.cloud.ibm.com"
    "eu-de"    = "https://api.eu-de.dataplatform.cloud.ibm.com"
    "jp-tok"   = "https://api.jp-tok.dataplatform.cloud.ibm.com"
    "au-syd"   = "https://api.au-syd.dai.cloud.ibm.com"
  }
  dataplatform_api = local.dataplatform_api_map[var.region]
  dataplatform_ui = {
    "us-south" = "https://dataplatform.cloud.ibm.com"
    "eu-gb"    = "https://eu-gb.dataplatform.cloud.ibm.com"
    "eu-de"    = "https://eu-de.dataplatform.cloud.ibm.com"
    "jp-tok"   = "https://jp-tok.dataplatform.cloud.ibm.com"
    "au-syd"   = "https://au-syd.dai.cloud.ibm.com"
  }[var.region]

  # ---------------------------------------------------------------------------------------------------------
  # Auto-reuse of existing Lite instances (auto_reuse_lite_instances, default true)
  # Each account may hold only one Lite COS instance, one Lite watsonx.ai Runtime and one free watsonx.ai
  # Studio. The Resource Controller API is queried at plan time (data.http.lite_instances) for active
  # instances on those plans, and the choice is recorded once in terraform_data.lite_reuse (ignore_changes on
  # its input), so later plans never re-decide:
  #   - first plan of a new deployment: every active Lite instance counts, including another Enterprise
  #     Vibes deployment's (a second deployment in the account reuses the first one's instances instead of
  #     failing on the Lite limit). Nothing of this deployment exists yet, so nothing has to be excluded.
  #   - later plans: the recorded choice is used, so the instances this deployment created (which the lookup
  #     now also returns) never flip it to "reuse" and get destroyed.
  #   - first v2 plan of a deployment upgraded from v1 (legacy_state): this deployment's own v1-created
  #     instances are excluded by their exact names (the random suffix is already known from state).
  # Reused instances are never modified or destroyed by the reusing deployment; only a bucket / project is
  # added to them.
  # ---------------------------------------------------------------------------------------------------------
  lite_plan_ids = {
    cos        = "2fdf0c08-2d32-4f46-84b5-32e0c92fffd8" # cloud-object-storage "lite"
    wx_runtime = "3f6acf43-ede8-413a-ac69-f8af3bb0cbfe" # pm-20 "lite"
    wx_studio  = "9536fed9-cf90-4acb-aebf-521f5b2d19fe" # data-science-experience "free-v1"
    cloudant   = "cloudant-lite"                        # cloudantnosqldb "lite" (Global Catalog plan id)
  }
  resource_controller_api = var.provider_visibility == "private" ? "https://private.resource-controller.cloud.ibm.com" : "https://resource-controller.cloud.ibm.com"
  lite_lookups = var.auto_reuse_lite_instances ? merge(
    local.explicit_cos_crn == "" && var.cos_plan == "lite" ? { cos = local.lite_plan_ids.cos } : {},
    local.create_watsonx_ai && local.explicit_wx_runtime_crn == "" ? { wx_runtime = local.lite_plan_ids.wx_runtime } : {},
    local.create_watsonx_ai ? { wx_studio = local.lite_plan_ids.wx_studio } : {},
    local.data_enabled && local.explicit_cloudant_crn == "" && var.cloudant_plan == "lite" ? { cloudant = local.lite_plan_ids.cloudant } : {}
  ) : {}
  # Names a v1 deployment gave the Lite instances it created (COS: "<prefix>-<suffix>-cos"; watsonx.ai: the
  # module defaults). Only consulted when legacy_state is true, when the suffix is known.
  legacy_own_instance_names = {
    cos        = ["${local.name_prefix}-cos"]
    wx_runtime = ["watsonx-runtime"]
    wx_studio  = ["watsonx-studio"]
    cloudant   = []
  }
  lite_candidates = {
    for k in keys(local.lite_plan_ids) : k => [
      for r in try(jsondecode(data.http.lite_instances[k].response_body).resources, []) : r
      if try(r.state, "") == "active" &&
      (k == "cos" || k == "cloudant" || try(r.region_id, "") == var.region) &&
      !(local.legacy_state ? contains(local.legacy_own_instance_names[k], try(r.name, "")) : false)
    ]
  }
  auto_cos_crn        = try(terraform_data.lite_reuse["cos"].input, "") != "" ? terraform_data.lite_reuse["cos"].input : null
  auto_wx_runtime_crn = try(terraform_data.lite_reuse["wx_runtime"].input, "") != "" ? terraform_data.lite_reuse["wx_runtime"].input : null
  auto_wx_studio_crn  = try(terraform_data.lite_reuse["wx_studio"].input, "") != "" ? terraform_data.lite_reuse["wx_studio"].input : null
  auto_cloudant_crn   = try(terraform_data.lite_reuse["cloudant"].input, "") != "" ? terraform_data.lite_reuse["cloudant"].input : null

  # ---------------------------------------------------------------------------------------------------------
  # Vibes Data (enable_vibes_data, default false): one Cloudant database per deployment, reached only with
  # the apps' trusted profiles (IAM, no legacy credentials). Instance resolution mirrors COS: explicit CRN >
  # auto-detected Lite instance (any region: the database URL is per instance) > a new instance. Every
  # resource below has count 0 while enable_vibes_data is false, so existing deployments see no plan change.
  # ---------------------------------------------------------------------------------------------------------
  data_enabled             = var.enable_vibes_data
  explicit_cloudant_crn    = var.existing_cloudant_instance_crn != null ? trimspace(var.existing_cloudant_instance_crn) : ""
  create_cloudant_instance = local.data_enabled && local.explicit_cloudant_crn == "" && local.auto_cloudant_crn == null
  reused_cloudant_crn      = local.explicit_cloudant_crn != "" ? local.explicit_cloudant_crn : (local.auto_cloudant_crn != null ? local.auto_cloudant_crn : "")
  cloudant_crn             = !local.data_enabled ? "" : (local.create_cloudant_instance ? ibm_cloudant.data[0].crn : local.reused_cloudant_crn)
  cloudant_guid            = local.cloudant_crn != "" ? split(":", local.cloudant_crn)[7] : ""
  cloudant_db_name         = "${local.name_prefix}-vibes-data"
  cloudant_extensions = !local.data_enabled ? {} : (
    local.create_cloudant_instance ? ibm_cloudant.data[0].extensions : data.ibm_resource_instance.cloudant_existing[0].extensions
  )
  # Gen 1 instances publish their host as endpoints.public (no scheme); Gen 2 as a full URL.
  cloudant_url = !local.data_enabled ? "" : try(
    "https://${trimprefix(local.cloudant_extensions["endpoints.public"], "https://")}",
    local.cloudant_extensions["dataservices.connection.public_endpoint_url"],
    ""
  )

  # Env vars for both apps, only for the features that are on (empty for existing deployments). The site gets
  # ADMIN_EMAIL so it can re-check owner sign-ins against the owner of record.
  site_sign_in_enabled = local.data_enabled || local.colleague_invite || local.effective_share_mode == "users"
  internal_tools_env = merge(
    local.colleague_invite ? { COLLEAGUE_ACCESS = "invite" } : {},
    local.data_enabled ? { DATA_ENABLED = "true", CLOUDANT_URL = local.cloudant_url, CLOUDANT_DB = local.cloudant_db_name } : {},
    local.site_sign_in_enabled && local.resolved_admin_email != "" ? { ADMIN_EMAIL = local.resolved_admin_email } : {}
  )

  effective_tags = distinct(concat(
    var.resource_tags,
    ["env:${var.project_environment}"],
    var.project_id != null && trimspace(var.project_id) != "" ? ["ibm-project:${trimspace(var.project_id)}"] : []
  ))
  project_console_url = var.project_id != null && trimspace(var.project_id) != "" ? "https://cloud.ibm.com/projects/${trimspace(var.project_id)}" : "https://cloud.ibm.com/projects"

  # Container image: see release.tf (effective_image follows the release unless deliberately overridden).

  deprecated_build_inputs_set = var.enable_build_from_source || var.icr_namespace != null || var.source_repo_url != "https://github.com/bp-brendan/enterprise-vibes" || var.source_repo_branch != "main"
}

check "appid_settings_opt_out" {
  assert {
    condition     = !local.appid_settings_opted_out
    error_message = "manage_existing_appid_settings = false on a deployment upgraded from v1: this deploy removes the App ID Cloud Directory, redirect URL and theme settings from Terraform, which resets them on the App ID instance (Cloud Directory turned off, redirect URLs cleared) and breaks Studio sign-in. Set it to null (or true) to keep them."
  }
}

check "vibes_data_endpoint" {
  assert {
    condition     = !local.data_enabled || local.cloudant_url != ""
    error_message = "enable_vibes_data is true but the Cloudant instance's public endpoint could not be read from its extensions (endpoints.public). The site's /_data API will not work; check the instance in the IBM Cloud console."
  }
}

check "users_share_mode_needs_invites" {
  assert {
    condition     = local.effective_share_mode != "users" || local.colleague_invite
    error_message = "share_mode = \"users\" without colleague_access = \"invite\": only you can sign in to the site. Set colleague_access = \"invite\" to invite colleagues from the Studio's People panel."
  }
}

check "colleague_invites_need_managed_appid" {
  assert {
    condition     = !local.use_appid || !local.colleague_invite || local.manage_appid_settings
    error_message = "colleague_access = \"invite\" on an existing App ID instance whose settings this deployment does not manage: make sure Cloud Directory is enabled with \"forgot password\" emails turned on, or invited colleagues will not receive their set-password email."
  }
}

check "sso_needs_managed_appid" {
  assert {
    condition     = !local.sso_requested || local.manage_appid_owner_signin
    error_message = "Company SSO inputs are set, but this deployment does not manage the existing App ID instance (manage_existing_appid_settings is not true), so SSO was NOT configured. Set manage_existing_appid_settings = true, or configure SAML on that instance yourself."
  }
}

check "deprecated_inputs" {
  assert {
    condition     = !local.deprecated_build_inputs_set
    error_message = "enable_build_from_source, source_repo_url, source_repo_branch and icr_namespace are deprecated and have no effect since v2.0.0. Publish an image and set app_image_reference instead."
  }
}
