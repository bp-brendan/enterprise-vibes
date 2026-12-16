resource "random_string" "suffix" {
  length  = 4
  special = false
  upper   = false
}

# =============================================================================
# Resource Group
# =============================================================================
data "ibm_resource_group" "existing" {
  count = var.existing_resource_group_name != null && trimspace(var.existing_resource_group_name) != "" ? 1 : 0
  name  = var.existing_resource_group_name
}

resource "ibm_resource_group" "new" {
  count = var.existing_resource_group_name == null || trimspace(var.existing_resource_group_name) == "" ? 1 : 0
  name  = "${local.name_prefix}-rg"
  tags  = local.effective_tags
}

# =============================================================================
# Cloud Object Storage (Lite by default - 25 GB/month free) + Bucket
# =============================================================================
# Plan-time lookup of existing Lite instances (see locals.tf "Auto-reuse"). The API call needs only
# viewer access to the instances; a failed lookup fails the plan rather than silently creating a duplicate.
data "http" "lite_instances" {
  for_each = local.lite_lookups
  url      = "${local.resource_controller_api}/v2/resource_instances?resource_plan_id=${each.value}&type=service_instance&limit=100"

  request_headers = {
    Accept        = "application/json"
    Authorization = local.deployer_iam_token
  }

  retry {
    attempts     = 3
    min_delay_ms = 1000
  }

  lifecycle {
    postcondition {
      condition     = self.status_code == 200
      error_message = "Could not list existing Lite instances (Resource Controller HTTP ${self.status_code}). Retry, or set auto_reuse_lite_instances = false and paste existing CRNs into the existing_* inputs."
    }
  }
}

# The reuse decision per lookup, recorded on first plan and kept after that (see locals.tf "Auto-reuse").
# "" means "create a new instance". ignore_changes keeps later lookups, which also return this deployment's
# own instances, from changing it; delete the instance (terraform state rm / taint) to decide again.
resource "terraform_data" "lite_reuse" {
  for_each = local.lite_lookups
  input    = length(local.lite_candidates[each.key]) > 0 ? local.lite_candidates[each.key][0].crn : ""

  lifecycle {
    ignore_changes = [input]
  }
}

resource "ibm_resource_instance" "cos" {
  count             = local.create_cos_instance ? 1 : 0
  name              = "${local.name_prefix}-cos"
  service           = "cloud-object-storage"
  plan              = var.cos_plan
  location          = "global"
  resource_group_id = local.resource_group_id
  tags              = local.effective_tags
}

resource "ibm_cos_bucket" "site" {
  bucket_name          = "${local.name_prefix}-sites"
  resource_instance_id = local.cos_crn
  region_location      = var.region
  storage_class        = "smart"
  endpoint_type        = "public"
  # Empty the bucket on destroy, so undeploying a used deployment works (otherwise COS refuses: BucketNotEmpty).
  force_delete = true
}

# =============================================================================
# IBM watsonx.ai (Runtime Lite + Studio Free-v1 = 300k tokens/month free)
# =============================================================================
module "watsonx_ai" {
  count   = local.create_watsonx_ai ? 1 : 0
  source  = "terraform-ibm-modules/watsonx-ai/ibm"
  version = "2.17.17"

  region                                   = var.region
  resource_group_id                        = local.resource_group_id
  resource_tags                            = local.effective_tags
  watsonx_ai_studio_plan                   = "free-v1"
  watsonx_ai_runtime_plan                  = "lite"
  watsonx_ai_runtime_service_endpoints     = "public"
  existing_watsonx_ai_runtime_instance_crn = local.module_wx_runtime_crn
  existing_watsonx_ai_studio_instance_crn  = local.module_wx_studio_crn
  enable_cos_kms_encryption                = false
  create_watsonx_ai_project                = false # module.watsonx_project below
  cos_instance_crn                         = local.cos_crn
  # watsonx_ai_new_project_members is intentionally not used: the module keys its for_each on the member
  # email, which for a trusted profile must equal its iam_id, and that id is unknown until apply. The studio
  # profile is added as a project collaborator by terraform_data.watsonx_project_member below instead.
}

# The project apart from that module, which fails an undeploy it isn't allowed to delete the project for.
module "watsonx_project" {
  count  = local.create_watsonx_ai ? 1 : 0
  source = "../../modules/watsonx-project"

  name             = "${local.name_prefix}-watsonx"
  dataplatform_api = local.dataplatform_api
  dataplatform_ui  = local.dataplatform_ui
  cos_crn          = local.cos_crn
  runtime = {
    name = module.watsonx_ai[0].watsonx_ai_runtime_name
    guid = module.watsonx_ai[0].watsonx_ai_runtime_guid
    crn  = module.watsonx_ai[0].watsonx_ai_runtime_crn
  }
  iam_token       = local.deployer_iam_token
  deployer_iam_id = try(local.jwt_claims["iam_id"], "")
  account_id      = local.deployer_account_id
  owner_email     = local.owner_email_known ? local.resolved_admin_email : ""

  # Deleted, when it is, before the trusted profile it has as a collaborator.
  depends_on = [ibm_iam_trusted_profile.studio]
}

# The same project as before, under its own address: nothing is created or deleted by the upgrade.
moved {
  from = module.watsonx_ai[0].module.configure_project[0].restapi_object.configure_project
  to   = module.watsonx_project[0].restapi_object.this
}

# =============================================================================
# IBM Cloud App ID (Graduated Tier - 1,000 events & 1,000 users/month free)
# =============================================================================
resource "ibm_resource_instance" "appid" {
  count             = local.create_appid_instance ? 1 : 0
  name              = "${local.name_prefix}-appid"
  service           = "appid"
  plan              = "graduated-tier"
  location          = var.region
  resource_group_id = local.resource_group_id
  tags              = local.effective_tags
}

resource "ibm_appid_application" "studio" {
  tenant_id = local.appid_guid
  name      = "${local.name_prefix}-studio-app"
  type      = "regularwebapp"
}

# Tenant-wide settings below are only applied to App ID instances this deployment owns, to existing
# instances when manage_existing_appid_settings = true, and (by default) to deployments upgraded from v1,
# which already manage them. Each resource replaces the whole tenant setting and resets it to App ID
# defaults on destroy, so they must never drop out of an upgraded deployment by default.
# Email verification is OFF (identity_confirm_access_mode): users created through the management API are
# not email-verified, and App ID would otherwise block their sign-in.
# Sign-up stays off (signup_enabled = false), so nobody can create an account. The forgot-password email
# (reset_password_enabled, with self_service_enabled) stays on: it is the owner's set-your-password email.
resource "ibm_appid_idp_cloud_directory" "single_user" {
  count                               = local.manage_appid_settings ? 1 : 0
  tenant_id                           = local.appid_guid
  is_active                           = true
  identity_field                      = "email"
  identity_confirm_access_mode        = "OFF"
  self_service_enabled                = true
  signup_enabled                      = false
  welcome_enabled                     = false
  reset_password_enabled              = true
  reset_password_notification_enabled = false
}

# New App ID instances enable Google and Facebook sign-in (with IBM's shared development credentials)
# by default. Google follows owner_signin; Facebook is always off. There is no Terraform resource for App
# ID's anonymous sign-in; the Studio does not request anonymous tokens and only admits the owner's email
# from Cloud Directory or Google (app/src/auth.js), whatever the tenant allows.
# Google without a config block: App ID's PUT /config/idps/google then uses IBM's default (shared
# development) credentials, limited to 20 sign-ins a day per instance. With google_client_id/secret it uses
# the owner's own Google OAuth client.
resource "ibm_appid_idp_google" "owner" {
  count     = local.manage_appid_social_idps ? 1 : 0
  tenant_id = local.appid_guid
  is_active = local.google_signin_enabled

  dynamic "config" {
    for_each = local.google_signin_enabled && local.google_custom_credentials ? [1] : []
    content {
      application_id     = trimspace(var.google_client_id)
      application_secret = trimspace(var.google_client_secret)
    }
  }
}

# v2.0.5 renamed the resource: keep its state (same count condition), so nothing is destroyed or reset.
moved {
  from = ibm_appid_idp_google.disabled
  to   = ibm_appid_idp_google.owner
}

resource "ibm_appid_idp_facebook" "disabled" {
  count     = local.manage_appid_social_idps ? 1 : 0
  tenant_id = local.appid_guid
  is_active = false
}

# App ID needs a password to create a user, so the owner's user gets a random one. It is never shown (no output, nothing
# printed): the owner signs in with Google or sets their own password.
resource "random_password" "admin_password" {
  length           = 20
  special          = true
  override_special = "!@#&*"
  min_lower        = 2
  min_upper        = 2
  min_numeric      = 2
  min_special      = 2

  # null keepers when rotate_admin_password is unset, so upgrading from v1 does not rotate the password. A change here
  # resets the App ID user's password, even one the owner set: only ever do it because they asked.
  keepers = var.rotate_admin_password == null ? null : { rotation = var.rotate_admin_password }
}

# Created when the owner email is known at deploy time. Otherwise the owner opens studio_launch_url and claims
# sign-in in the Studio, which creates the user through the App ID management API. A deployment upgraded from
# v1 without a known email keeps v1's placeholder user (owner@enterprise-vibes.local) instead of destroying it.
resource "ibm_appid_cloud_directory_user" "owner" {
  count          = local.create_owner_user ? 1 : 0
  tenant_id      = local.appid_guid
  display_name   = local.owner_user_email
  user_name      = local.owner_user_email
  password       = random_password.admin_password.result
  status         = "CONFIRMED"
  create_profile = true

  email {
    value   = local.owner_user_email
    primary = true
  }

  # Every update of this user sends the generated password again, which would undo a password the owner set. So only the
  # email (a new owner) and the password (rotate_admin_password) may cause one, never what App ID or an administrator
  # changes: the lock after failed sign-ins, the name, the status, or turning the account off.
  lifecycle {
    ignore_changes = [active, display_name, locked_until, status]
  }

  depends_on = [ibm_appid_idp_cloud_directory.single_user]
}

moved {
  from = ibm_appid_cloud_directory_user.owner
  to   = ibm_appid_cloud_directory_user.owner[0]
}

# The set-your-password (forgot-password) email. App ID has one template per tenant, so the owner and invited
# colleagues get the same one: it stays neutral, and the studio's set-password page sends each person on to the right
# place. %%{...} is HCL's escape for App ID's %{...} placeholders. Referencing the studio app also means the deploy only
# sends the email once the studio is running.
resource "ibm_appid_cloud_directory_template" "reset_password" {
  count           = local.manage_appid_owner_signin && local.password_email_enabled ? 1 : 0
  tenant_id       = local.appid_guid
  template_name   = "RESET_PASSWORD"
  language        = "en"
  subject         = "Set your Enterprise Vibes Clubhouse password"
  html_body       = "<p>Set your password for Enterprise Vibes Clubhouse:</p><p><a href=\"%%{resetPassword.link}\">Set my password</a></p><p>The link works once and expires in %%{linkExpiration.hours} hours. Afterwards, sign in with this email address and your new password${local.password_email_google_hint}.</p><p>${local.password_email_invite_hint}Is this your own studio? Sign in at <a href=\"${local.studio_signin_url}\">${local.studio_signin_url}</a>.</p><p>Not expecting this? You can ignore this email: the password only changes if you use the link.</p>"
  plain_text_body = "Set your password for Enterprise Vibes Clubhouse: %%{resetPassword.link}\n\nThe link works once and expires in %%{linkExpiration.hours} hours. Afterwards, sign in with this email address and your new password${local.password_email_google_hint}.\n\n${local.password_email_invite_hint}Is this your own studio? Sign in at ${local.studio_signin_url}\n\nNot expecting this? You can ignore this email: the password only changes if you use the link."

  depends_on = [ibm_appid_idp_cloud_directory.single_user]
}

# App ID's reset link sends the user to the studio's own set-password page (/auth/set-password) instead of App
# ID's page, whose "password changed" screen has no way back to the studio. The studio checks App ID's one-time
# context and sets the password through the management API (its App ID Writer policy), then offers sign-in.
# Removing this resource (owner_signin = "google") puts App ID's own page back.
resource "ibm_appid_action_url" "reset_password" {
  count     = local.manage_appid_owner_signin && local.password_email_enabled ? 1 : 0
  tenant_id = local.appid_guid
  action    = "on_reset_password"
  url       = "${ibm_code_engine_app.studio.endpoint}/auth/set-password"
}

# Emails the owner a set-your-password link once, when the owner's App ID user is created (and again whenever
# resend_owner_password_email changes), through App ID's Cloud Directory forgot_password API. Never on an
# ordinary apply. A failure only warns: the sign-in page's "Email me a link to set my password" button, Google and the
# launch link still work. IAM_TOKEN is passed nonsensitive() so Terraform shows this step's
# output; the token is never printed. The sender details are printed so the owner knows what to look for.
resource "terraform_data" "owner_password_email" {
  count = local.send_owner_password_email ? 1 : 0

  triggers_replace = {
    owner_user_id = ibm_appid_cloud_directory_user.owner[0].user_id
    resend        = var.resend_owner_password_email == null ? "" : var.resend_owner_password_email
  }

  provisioner "local-exec" {
    command = <<-EOT
      set -u
      body=$(mktemp)
      code=000
      for attempt in 1 2 3; do
        code=$(curl -sS -o "$body" -w '%%{http_code}' -X POST "$MANAGEMENT_URL/cloud_directory/forgot_password" \
          -H "Authorization: $IAM_TOKEN" -H "Accept: application/json" --data-urlencode "user=$OWNER_EMAIL") || code=000
        case "$code" in
          2*|4*) break ;;
        esac
        sleep 10
      done
      case "$code" in
        2*) echo "Emailed $OWNER_EMAIL a link to set the studio password (check spam too)." ;;
        *) echo "WARNING: App ID did not send the set-your-password email to $OWNER_EMAIL (HTTP $code $(head -c 300 "$body" | tr -d '\n')). Everything else is deployed. Use 'Email me a link to set my password' on the studio sign-in page, or sign in with Google. Can't sign in? Change rotate_bootstrap_token to any new value and deploy for a new studio_launch_url." ;;
      esac
      sender=$(curl -sS "$MANAGEMENT_URL/config/cloud_directory/sender_details" -H "Authorization: $IAM_TOKEN" -H "Accept: application/json" 2>/dev/null | head -c 400 | tr -d '\n') || sender=""
      [ -n "$sender" ] && echo "App ID email sender details: $sender"
      rm -f "$body"
      exit 0
    EOT
    environment = {
      MANAGEMENT_URL = local.appid_management_url
      OWNER_EMAIL    = local.owner_user_email
      IAM_TOKEN      = nonsensitive(local.deployer_iam_token)
    }
  }

  depends_on = [
    ibm_appid_idp_cloud_directory.single_user,
    ibm_appid_cloud_directory_template.reset_password,
    ibm_appid_action_url.reset_password,
  ]
}

# Optional MFA for password sign-ins (owner_mfa): a 6-digit code sent to the owner's email. Email is App ID's
# default channel; ibm_appid_mfa_channel with active = "email" keeps SMS off so email is used.
resource "ibm_appid_mfa" "owner" {
  count     = local.manage_appid_owner_signin && var.owner_mfa ? 1 : 0
  tenant_id = local.appid_guid
  is_active = true
}

resource "ibm_appid_mfa_channel" "owner" {
  count     = local.manage_appid_owner_signin && var.owner_mfa ? 1 : 0
  tenant_id = local.appid_guid
  active    = "email"

  depends_on = [ibm_appid_mfa.owner]
}

# =============================================================================
# IAM Trusted Profiles (Compute Resource Identity - Zero Static API Keys)
# =============================================================================
# Studio: read/write/delete objects in the site bucket only, plus watsonx.ai inference.
resource "ibm_iam_trusted_profile" "studio" {
  name        = "${local.name_prefix}-ce-profile"
  description = "Zero-secret Trusted Profile assumed by the Enterprise Vibes studio Code Engine app."
}

resource "ibm_iam_trusted_profile_policy" "cos_access" {
  profile_id  = ibm_iam_trusted_profile.studio.id
  description = "Allow the Enterprise Vibes studio to list, read, write and delete objects in its site bucket only."
  roles       = ["Writer"]

  resources {
    service              = "cloud-object-storage"
    resource_instance_id = local.cos_guid
    resource_type        = "bucket"
    resource             = ibm_cos_bucket.site.bucket_name
  }
}

resource "ibm_iam_trusted_profile_policy" "watsonx_access" {
  count       = local.watsonx_runtime_bound ? 1 : 0
  profile_id  = ibm_iam_trusted_profile.studio.id
  description = "Allow Enterprise Vibes Code Engine app to invoke watsonx.ai Runtime."
  # Writer (service role) covers the one authenticated call the studio makes, POST /ml/v1/text/chat; Viewer (platform)
  # lets it see the instance. Same roles as Workplane. No Editor: the studio never changes the instance.
  roles = ["Viewer", "Writer"]

  resources {
    service              = "pm-20"
    region               = var.region
    resource_instance_id = local.watsonx_runtime_guid
  }
}

# App ID Writer for the studio, scoped to this App ID instance only. Writer is the lowest App ID service role
# that can (a) create Cloud Directory users, for the first-run owner claim when no owner email was known at
# deploy time, (b) start App ID's forgot-password email, for the sign-in page's "Email me a link to set my
# password" (the studio only ever sends it to the owner), and (c) for Internal Tools (colleague_access =
# "invite"), create invited colleagues' Cloud Directory users, email their set-password link and delete the
# users it created when they are removed. (a) lasts while no email is known and owner_claim_window_open is
# true; (b) lasts unless owner_signin is "google"; (c) lasts while invites are on. One resource serves all
# three so they never create a duplicate IAM policy. IAM has no narrower built-in role.
resource "ibm_iam_trusted_profile_policy" "appid_owner_claim" {
  count      = local.studio_appid_writer ? 1 : 0
  profile_id = ibm_iam_trusted_profile.studio.id
  description = (local.colleague_invite
    ? "Allow the Enterprise Vibes studio to create, email and remove invited colleagues' App ID Cloud Directory users, and to set up its owner's App ID sign-in."
    : "Allow the Enterprise Vibes studio to set up its owner's App ID sign-in and send the owner's set-your-password email."
  )
  roles = ["Writer"]

  resources {
    service              = "appid"
    resource_instance_id = local.appid_guid
  }
}

# App ID Reader for the studio when it has no Writer policy (owner_signin = "google", owner known, no invites).
# The studio reads the SAML identity provider settings (GET /config/idps/saml) to decide whether to accept
# company SSO sign-ins, and refuses them when it cannot read them. Writer already includes Reader, so the two
# policies never exist together. Scoped to this App ID instance only.
resource "ibm_iam_trusted_profile_policy" "appid_read" {
  count       = local.studio_appid_writer ? 0 : 1
  profile_id  = ibm_iam_trusted_profile.studio.id
  description = "Allow the Enterprise Vibes studio to read its App ID sign-in settings (company SSO)."
  roles       = ["Reader"]

  resources {
    service              = "appid"
    resource_instance_id = local.appid_guid
  }
}

# =============================================================================
# Company SSO (SAML 2.0), optional (sso_* inputs; see docs/sso.md)
# =============================================================================
# Removed again when the inputs are cleared: the module's destroy sets the SAML identity provider back to
# inactive. Deploy the stacked "Company SSO (SAML)" product instead of these inputs, never both.
module "saml_sso" {
  source = "../../modules/saml-sso"
  count  = local.sso_enabled ? 1 : 0

  appid_tenant_id         = local.appid_guid
  region                  = local.appid_region
  display_name            = trimspace(var.sso_display_name) != "" ? trimspace(var.sso_display_name) : "Company SSO"
  idp_metadata_xml        = var.sso_idp_metadata_xml
  idp_entity_id           = var.sso_idp_entity_id
  idp_sign_in_url         = var.sso_idp_sign_in_url
  idp_signing_certificate = var.sso_idp_signing_certificate
}

# Site: read-only access to the site bucket. No App ID, no watsonx.ai, no write access.
resource "ibm_iam_trusted_profile" "site" {
  name        = "${local.name_prefix}-site-profile"
  description = "Read-only Trusted Profile assumed by the Enterprise Vibes site (hosted pages) Code Engine app."
}

resource "ibm_iam_trusted_profile_policy" "site_cos_read" {
  profile_id  = ibm_iam_trusted_profile.site.id
  description = "Allow the Enterprise Vibes site app to list and read objects in its site bucket only."
  roles       = ["Content Reader"]

  resources {
    service              = "cloud-object-storage"
    resource_instance_id = local.cos_guid
    resource_type        = "bucket"
    resource             = ibm_cos_bucket.site.bucket_name
  }
}

# =============================================================================
# Vibes Data (enable_vibes_data): IBM Cloudant, IAM only (Lite: 1 GB free)
# =============================================================================
# Every resource here has count 0 while enable_vibes_data is false. The instance is IAM-only
# (legacy_credentials = false): the apps reach it with their trusted profiles, never with passwords.
resource "ibm_cloudant" "data" {
  count              = local.create_cloudant_instance ? 1 : 0
  name               = "${local.name_prefix}-data"
  location           = var.region
  plan               = var.cloudant_plan
  legacy_credentials = false
  resource_group_id  = local.resource_group_id
  tags               = local.effective_tags
}

# A reused instance (explicit CRN or auto-detected Lite) is only read, never changed.
data "ibm_resource_instance" "cloudant_existing" {
  count      = local.data_enabled && !local.create_cloudant_instance ? 1 : 0
  identifier = split(":", local.reused_cloudant_crn)[7]
}

# One non-partitioned database per deployment (documents are keyed "<collection>:<id>").
resource "ibm_cloudant_database" "data" {
  count        = local.data_enabled ? 1 : 0
  instance_crn = local.cloudant_crn
  db           = local.cloudant_db_name
  partitioned  = false
}

# The two JSON indexes sorted queries use. Creating indexes needs the Cloudant Manager role, which the apps
# deliberately do not get, so the deployer creates them here (POST /_index is idempotent: "exists" is fine).
resource "terraform_data" "cloudant_indexes" {
  count = local.data_enabled ? 1 : 0

  triggers_replace = {
    database = ibm_cloudant_database.data[0].id
    version  = "1"
  }

  provisioner "local-exec" {
    command = <<-EOT
      set -eu
      for spec in ct ut; do
        code=$(curl -sS -o /dev/null -w '%%{http_code}' -X POST "$CLOUDANT_URL/$CLOUDANT_DB/_index" \
          -H "Authorization: $IAM_TOKEN" -H "Content-Type: application/json" \
          --data "{\"index\":{\"fields\":[\"c\",\"$spec\"]},\"ddoc\":\"ev-c-$spec\",\"name\":\"c-$spec\",\"type\":\"json\"}")
        case "$code" in
          2*) echo "Vibes Data index c-$spec ready (HTTP $code)" ;;
          *) echo "Creating Vibes Data index c-$spec failed: HTTP $code" >&2; exit 1 ;;
        esac
      done
    EOT
    environment = {
      CLOUDANT_URL = local.cloudant_url
      CLOUDANT_DB  = local.cloudant_db_name
      IAM_TOKEN    = local.deployer_iam_token
    }
  }
}

# Studio: read and write documents in this deployment's database only (owner Data panel, backups, MCP).
# Writer covers document CRUD, _all_docs, _find and _bulk_docs; it cannot create indexes or databases.
resource "ibm_iam_trusted_profile_policy" "studio_data" {
  count       = local.data_enabled ? 1 : 0
  profile_id  = ibm_iam_trusted_profile.studio.id
  description = "Allow the Enterprise Vibes studio to read and write documents in its Vibes Data database only."
  roles       = ["Writer"]

  resources {
    service              = "cloudantnosqldb"
    resource_instance_id = local.cloudant_guid
    resource_type        = "database"
    resource             = local.cloudant_db_name
  }
}

# Site: serves the /_data API to hosted pages (access rules are enforced by the app), so it needs Writer on
# the same database. It still has no App ID access and only read access to the site bucket.
resource "ibm_iam_trusted_profile_policy" "site_data" {
  count       = local.data_enabled ? 1 : 0
  profile_id  = ibm_iam_trusted_profile.site.id
  description = "Allow the Enterprise Vibes site app to read and write documents in its Vibes Data database only (the /_data API)."
  roles       = ["Writer"]

  resources {
    service              = "cloudantnosqldb"
    resource_instance_id = local.cloudant_guid
    resource_type        = "database"
    resource             = local.cloudant_db_name
  }
}

# Inference with a project_id requires the caller to be a collaborator of the watsonx.ai project.
# Only done for projects this deployment creates; for an existing project see the
# existing_watsonx_ai_project_id input description for the manual step.
resource "terraform_data" "watsonx_project_member" {
  count = local.create_watsonx_ai ? 1 : 0

  triggers_replace = {
    project_id = local.watsonx_project_id
    iam_id     = ibm_iam_trusted_profile.studio.iam_id
    # Bumped in v2.0.3 so deployments where the earlier member request was rejected retry it on upgrade.
    member_format = "profile-id"
  }

  provisioner "local-exec" {
    # The watsonx.ai projects API identifies a trusted profile by its profile ID ("Profile-..."), in both
    # id and user_name; the IAM ID ("iam-Profile-...") is rejected with HTTP 400 "not a valid IAM Trusted
    # Profile". Retry briefly in case the new project or profile is not visible yet, and print IBM's
    # response. A failure only disables the AI assistant, so warn instead of failing the deploy.
    # IAM_TOKEN is passed nonsensitive() so Terraform shows this step's output; the token is never printed.
    command = <<-EOT
      set -u
      body=$(mktemp)
      for attempt in 1 2 3 4 5 6 7 8 9 10; do
        code=$(curl -sS -o "$body" -w '%%{http_code}' -X POST "$DATAPLATFORM_API/v2/projects/$PROJECT_ID/members" \
          -H "Authorization: $IAM_TOKEN" -H "Content-Type: application/json" --data "$MEMBERS_JSON") || code=000
        case "$code" in
          2*|409) echo "watsonx.ai project collaborator ready (HTTP $code)"; rm -f "$body"; exit 0 ;;
        esac
        echo "Adding the studio to watsonx.ai project $PROJECT_ID, attempt $attempt: HTTP $code $(head -c 600 "$body" | tr -d '\n')"
        sleep 30
      done
      rm -f "$body"
      echo "WARNING: the studio could not be added to watsonx.ai project $PROJECT_ID. Everything else is deployed. To turn on the AI assistant, open the project in watsonx.ai > Manage > Access control > Add collaborators > Add trusted profiles, and add $PROFILE_NAME as Editor."
      exit 0
    EOT
    environment = {
      DATAPLATFORM_API = local.dataplatform_api
      PROJECT_ID       = local.watsonx_project_id
      PROFILE_NAME     = ibm_iam_trusted_profile.studio.name
      IAM_TOKEN        = nonsensitive(local.deployer_iam_token)
      MEMBERS_JSON = jsonencode({
        members = [{
          id        = ibm_iam_trusted_profile.studio.id
          user_name = ibm_iam_trusted_profile.studio.id
          role      = "editor"
          state     = "ACTIVE"
          type      = "profile"
        }]
      })
    }
  }
}

# =============================================================================
# IBM Cloud Code Engine (Always-Free Tier, Scale-to-Zero, Non-Root UID 1000)
# =============================================================================
resource "ibm_code_engine_project" "this" {
  name              = "${local.name_prefix}-ce"
  resource_group_id = local.resource_group_id
}

resource "random_password" "bootstrap_token" {
  length  = 40
  special = false

  # null keepers when rotate_bootstrap_token is unset, so upgrading from v1 keeps the current token.
  # Setting it issues a new studio_launch_url; the studio re-arms the launch link for the new token.
  keepers = var.rotate_bootstrap_token == null ? null : { rotation = var.rotate_bootstrap_token }
}

# When the launch token was issued, for its 7-day expiry: kept while the token stays the same, replaced with it. The app
# gets it as BOOTSTRAP_TOKEN_ISSUED_AT. On a deployment made before this existed, it starts at the upgrade.
resource "time_static" "bootstrap_issued" {
  triggers = { token_sha256 = sha256(random_password.bootstrap_token.result) }
}

# Signs studio session and OIDC cookies. Never given to the site app.
resource "random_password" "session_secret" {
  length  = 48
  special = false

  # State-generation marker read by local.legacy_state (see locals.tf). ignore_changes keeps v1 states at
  # null keepers and other states at the value they were created with ("v2" up to v2.5.0, then "v3"); the secret
  # itself is never replaced by this.
  keepers = { state_generation = "v3" }

  lifecycle {
    ignore_changes = [keepers]
  }
}

# Signs share-link and preview tokens. The only secret the site app receives, so a compromise of the
# public-facing site app cannot forge owner sessions.
resource "random_password" "share_secret" {
  length  = 48
  special = false
}

resource "ibm_code_engine_secret" "app_secrets" {
  project_id = ibm_code_engine_project.this.project_id
  name       = "${local.name_prefix}-secrets"
  format     = "generic"

  data = {
    APPID_CLIENT_SECRET = ibm_appid_application.studio.secret
    BOOTSTRAP_TOKEN     = random_password.bootstrap_token.result
    SESSION_SECRET      = random_password.session_secret.result
    SHARE_SECRET        = random_password.share_secret.result
    INITIAL_HTML_B64    = var.initial_html != null && trimspace(var.initial_html) != "" ? base64encode(var.initial_html) : ""
  }
}

# Hosted pages live on their own origin so they can never read or ride the studio's session cookie.
# Created before the studio app, which receives this app's endpoint as SITE_ORIGIN (no cycle: the site
# app only knows the studio's app name and derives its origin from Code Engine's CE_SUBDOMAIN/CE_DOMAIN).
# site_keep_warm = true keeps one site instance running so visitors never wait for a cold start
# (leaves the free tier); by default both apps scale to zero.
resource "ibm_code_engine_app" "site" {
  project_id                         = ibm_code_engine_project.this.project_id
  name                               = local.site_app_name
  image_reference                    = local.effective_image
  image_port                         = 8080
  run_as_user                        = 1000
  run_compute_resource_token_enabled = true
  scale_min_instances                = var.site_keep_warm ? 1 : 0
  scale_max_instances                = 2
  scale_cpu_limit                    = "0.125"
  scale_memory_limit                 = "0.25G"
  scale_concurrency                  = 100
  scale_concurrency_target           = 80
  scale_request_timeout              = 30

  probe_readiness {
    type              = "http"
    path              = "/healthz"
    port              = 8080
    interval          = 10
    timeout           = 2
    failure_threshold = 3
  }

  probe_liveness {
    type              = "http"
    path              = "/healthz"
    port              = 8080
    initial_delay     = 5
    interval          = 30
    timeout           = 2
    failure_threshold = 3
  }

  run_env_variables {
    type  = "literal"
    name  = "APP_ROLE"
    value = "site"
  }
  run_env_variables {
    type  = "literal"
    name  = "SITE_CSP_MODE"
    value = var.site_csp_mode
  }
  run_env_variables {
    type  = "literal"
    name  = "SHARE_MODE"
    value = local.effective_share_mode
  }
  run_env_variables {
    type  = "literal"
    name  = "STUDIO_APP_NAME"
    value = local.studio_app_name
  }
  run_env_variables {
    type  = "literal"
    name  = "IBM_REGION"
    value = var.region
  }
  run_env_variables {
    type  = "literal"
    name  = "STORAGE_MODE"
    value = "cos"
  }
  run_env_variables {
    type  = "literal"
    name  = "COS_ENDPOINT"
    value = local.cos_endpoint
  }
  run_env_variables {
    type  = "literal"
    name  = "COS_BUCKET"
    value = ibm_cos_bucket.site.bucket_name
  }
  run_env_variables {
    type  = "literal"
    name  = "COS_INSTANCE_ID"
    value = local.cos_guid
  }
  run_env_variables {
    type  = "literal"
    name  = "TRUSTED_PROFILE_ID"
    value = ibm_iam_trusted_profile.site.id
  }
  # Share tokens only. SESSION_SECRET (owner session cookies) is deliberately not given to the site app.
  run_env_variables {
    type      = "secret_key_reference"
    name      = "SHARE_SECRET"
    reference = ibm_code_engine_secret.app_secrets.name
    key       = "SHARE_SECRET"
  }
  # Internal Tools (v2.1): only set when a feature is on, so existing deployments see no change.
  dynamic "run_env_variables" {
    for_each = local.internal_tools_env
    content {
      type  = "literal"
      name  = run_env_variables.key
      value = run_env_variables.value
    }
  }
}

resource "ibm_code_engine_app" "studio" {
  project_id                         = ibm_code_engine_project.this.project_id
  name                               = local.studio_app_name
  image_reference                    = local.effective_image
  image_port                         = 8080
  run_as_user                        = 1000
  run_compute_resource_token_enabled = true
  scale_min_instances                = 0
  scale_max_instances                = 2
  scale_cpu_limit                    = "0.25"
  scale_memory_limit                 = "0.5G"
  scale_concurrency                  = 50
  scale_concurrency_target           = 50
  scale_request_timeout              = 120

  probe_readiness {
    type              = "http"
    path              = "/healthz"
    port              = 8080
    interval          = 10
    timeout           = 2
    failure_threshold = 3
  }

  probe_liveness {
    type              = "http"
    path              = "/healthz"
    port              = 8080
    initial_delay     = 5
    interval          = 30
    timeout           = 2
    failure_threshold = 3
  }

  run_env_variables {
    type  = "literal"
    name  = "APP_ROLE"
    value = "studio"
  }
  run_env_variables {
    type  = "literal"
    name  = "SITE_CSP_MODE"
    value = var.site_csp_mode
  }
  run_env_variables {
    type  = "literal"
    name  = "SITE_ORIGIN"
    value = trimsuffix(ibm_code_engine_app.site.endpoint, "/")
  }
  run_env_variables {
    type  = "literal"
    name  = "SHARE_MODE"
    value = local.effective_share_mode
  }
  run_env_variables {
    type  = "literal"
    name  = "IBM_REGION"
    value = var.region
  }
  run_env_variables {
    type  = "literal"
    name  = "STORAGE_MODE"
    value = "cos"
  }
  run_env_variables {
    type  = "literal"
    name  = "COS_ENDPOINT"
    value = local.cos_endpoint
  }
  run_env_variables {
    type  = "literal"
    name  = "COS_BUCKET"
    value = ibm_cos_bucket.site.bucket_name
  }
  run_env_variables {
    type  = "literal"
    name  = "COS_INSTANCE_ID"
    value = local.cos_guid
  }
  run_env_variables {
    type  = "literal"
    name  = "TRUSTED_PROFILE_ID"
    value = ibm_iam_trusted_profile.studio.id
  }
  run_env_variables {
    type  = "literal"
    name  = "WATSONX_ENABLED"
    value = tostring(var.enable_watsonx_ai)
  }
  run_env_variables {
    type  = "literal"
    name  = "WATSONX_URL"
    value = local.watsonx_url
  }
  run_env_variables {
    type  = "literal"
    name  = "WATSONX_PROJECT_ID"
    value = local.watsonx_project_id
  }
  run_env_variables {
    type  = "literal"
    name  = "WATSONX_MODEL_ID"
    value = var.watsonx_ai_model_id
  }
  run_env_variables {
    type  = "literal"
    name  = "APPID_OAUTH_SERVER_URL"
    value = ibm_appid_application.studio.oauth_server_url
  }
  run_env_variables {
    type  = "literal"
    name  = "APPID_CLIENT_ID"
    value = ibm_appid_application.studio.client_id
  }
  run_env_variables {
    type  = "literal"
    name  = "ADMIN_EMAIL"
    value = local.resolved_admin_email
  }
  run_env_variables {
    type  = "literal"
    name  = "OWNER_SIGNIN"
    value = var.owner_signin
  }
  run_env_variables {
    type  = "literal"
    name  = "APPID_MANAGEMENT_URL"
    value = local.appid_management_url
  }
  run_env_variables {
    type  = "literal"
    name  = "APPID_TENANT_ID"
    value = local.appid_guid
  }
  run_env_variables {
    type  = "literal"
    name  = "CBR_ENFORCEMENT_MODE"
    value = local.cbr_mode
  }
  run_env_variables {
    type  = "literal"
    name  = "IBM_PROJECT_ID"
    value = var.project_id != null ? trimspace(var.project_id) : ""
  }
  run_env_variables {
    type  = "literal"
    name  = "IBM_PROJECT_ENVIRONMENT"
    value = var.project_environment
  }
  # Design-system mode (studio only: the site app just serves files and never validates them).
  run_env_variables {
    type  = "literal"
    name  = "DESIGN_SYSTEM"
    value = var.design_system
  }
  run_env_variables {
    type  = "literal"
    name  = "DESIGN_ENFORCEMENT"
    value = var.design_enforcement
  }
  run_env_variables {
    type      = "secret_key_reference"
    name      = "APPID_CLIENT_SECRET"
    reference = ibm_code_engine_secret.app_secrets.name
    key       = "APPID_CLIENT_SECRET"
  }
  run_env_variables {
    type      = "secret_key_reference"
    name      = "BOOTSTRAP_TOKEN"
    reference = ibm_code_engine_secret.app_secrets.name
    key       = "BOOTSTRAP_TOKEN"
  }
  run_env_variables {
    type      = "secret_key_reference"
    name      = "SESSION_SECRET"
    reference = ibm_code_engine_secret.app_secrets.name
    key       = "SESSION_SECRET"
  }
  run_env_variables {
    type      = "secret_key_reference"
    name      = "SHARE_SECRET"
    reference = ibm_code_engine_secret.app_secrets.name
    key       = "SHARE_SECRET"
  }
  run_env_variables {
    type  = "literal"
    name  = "BOOTSTRAP_TOKEN_ROTATED"
    value = tostring(var.rotate_bootstrap_token != null)
  }
  run_env_variables {
    type  = "literal"
    name  = "BOOTSTRAP_TOKEN_ISSUED_AT"
    value = time_static.bootstrap_issued.rfc3339
  }
  run_env_variables {
    type      = "secret_key_reference"
    name      = "INITIAL_HTML_B64"
    reference = ibm_code_engine_secret.app_secrets.name
    key       = "INITIAL_HTML_B64"
  }
  # Internal Tools (v2.1): only set when a feature is on, so existing deployments see no change.
  dynamic "run_env_variables" {
    for_each = { for k, v in local.internal_tools_env : k => v if k != "ADMIN_EMAIL" }
    content {
      type  = "literal"
      name  = run_env_variables.key
      value = run_env_variables.value
    }
  }

  depends_on = [ibm_iam_trusted_profile_policy.studio_data, terraform_data.cloudant_indexes]
}

# Link Trusted Profiles to the Code Engine apps after app creation (no dependency cycle)
resource "ibm_iam_trusted_profile_link" "studio_ce" {
  profile_id = ibm_iam_trusted_profile.studio.id
  cr_type    = "CE"

  link {
    crn            = ibm_code_engine_project.this.crn
    component_name = ibm_code_engine_app.studio.name
    component_type = "application"
  }
}

resource "ibm_iam_trusted_profile_link" "site_ce" {
  profile_id = ibm_iam_trusted_profile.site.id
  cr_type    = "CE"

  link {
    crn            = ibm_code_engine_project.this.crn
    component_name = ibm_code_engine_app.site.name
    component_type = "application"
  }
}

# =============================================================================
# App ID redirect URL and login theme
# =============================================================================
data "ibm_appid_redirect_urls" "existing" {
  count     = !local.create_appid_instance && local.manage_appid_settings ? 1 : 0
  tenant_id = local.appid_guid
}

# ibm_appid_redirect_urls owns the tenant's entire redirect list, so on an existing instance the current
# list is read and merged rather than replaced.
resource "ibm_appid_redirect_urls" "studio" {
  count     = local.manage_appid_settings ? 1 : 0
  tenant_id = local.appid_guid
  urls = distinct(concat(
    local.create_appid_instance ? [] : data.ibm_appid_redirect_urls.existing[0].urls,
    ["${ibm_code_engine_app.studio.endpoint}/auth/callback"]
  ))
}

# Pre-theme App ID Login Widget to match Enterprise Vibes Clubhouse Carbon dark UI
resource "ibm_appid_theme_color" "clubhouse" {
  count        = local.manage_appid_settings ? 1 : 0
  tenant_id    = local.appid_guid
  header_color = "#161616"
}

resource "ibm_appid_theme_text" "clubhouse" {
  count     = local.manage_appid_settings ? 1 : 0
  tenant_id = local.appid_guid
  tab_title = "Enterprise Vibes Clubhouse — Sign In"
  footnote  = "Private single-user studio · Powered by IBM Cloud App ID"
}

# The IBM provider has no App ID logo resource and the management API needs a multipart upload, so this
# uses curl (present in Schematics / IBM Cloud Projects runners and on macOS/Linux). Failure only leaves
# the default App ID logo; it does not affect sign-in.
resource "terraform_data" "appid_theme_logo" {
  count = local.manage_appid_settings ? 1 : 0

  # `upload` was added in v2.0.6 so a deployment whose logo upload failed tries again; v2.0.14 changed it so
  # every deployment uploads once more, after the theme text and color are saved.
  triggers_replace = {
    tenant_id = local.appid_guid
    logo_sha  = filesha256("${path.module}/logo.png")
    upload    = "after-theme-verified"
  }

  # Never fails the deploy: retries, logs App ID's answer and leaves the default logo on failure.
  # The token is marked nonsensitive only so this step's log lines are shown; the command never prints it.
  provisioner "local-exec" {
    command = <<-EOT
      set -u
      body=$(mktemp)
      for attempt in 1 2 3 4 5; do
        code=$(curl -sS -o "$body" -w '%%{http_code}' -X POST "$MEDIA_URL" \
          -H "Authorization: $IAM_TOKEN" -F "file=@$LOGO_FILE;type=image/png") || code=000
        case "$code" in
          2*)
            # App ID answers 2xx even when the logo is not kept, so read it back before calling it done.
            sleep 5
            if curl -sS -f -H "Authorization: $IAM_TOKEN" "$READ_URL" | grep -q '"image"[[:space:]]*:[[:space:]]*"http'; then
              echo "App ID sign-in logo uploaded and confirmed (HTTP $code)"; rm -f "$body"; exit 0
            fi
            echo "App ID sign-in logo upload attempt $attempt: HTTP $code, but App ID does not list the logo yet"
            ;;
        esac
        case "$code" in 2*) ;; *) echo "App ID sign-in logo upload attempt $attempt: HTTP $code $(head -c 400 "$body" | tr -d '\n')" ;; esac
        sleep 20
      done
      rm -f "$body"
      echo "WARNING: the App ID sign-in page keeps its default logo. Sign-in is not affected."
      exit 0
    EOT
    environment = {
      MEDIA_URL = "${local.appid_management_url}/config/ui/media?mediaType=logo"
      READ_URL  = "${local.appid_management_url}/config/ui/media"
      LOGO_FILE = "${path.module}/logo.png"
      IAM_TOKEN = nonsensitive(local.deployer_iam_token)
    }
  }

  # After both theme resources: saving the theme text after the logo left the default logo on the page.
  depends_on = [ibm_appid_theme_color.clubhouse, ibm_appid_theme_text.clubhouse]
}

# v1 -> v2 upgrade: these resources gained `count`, keep their state at index 0. Their count stays 1 on an
# upgraded deployment unless manage_existing_appid_settings is explicitly false (see local.manage_appid_settings).
moved {
  from = ibm_appid_idp_cloud_directory.single_user
  to   = ibm_appid_idp_cloud_directory.single_user[0]
}

moved {
  from = ibm_appid_redirect_urls.studio
  to   = ibm_appid_redirect_urls.studio[0]
}

moved {
  from = ibm_appid_theme_color.clubhouse
  to   = ibm_appid_theme_color.clubhouse[0]
}

moved {
  from = ibm_appid_theme_text.clubhouse
  to   = ibm_appid_theme_text.clubhouse[0]
}

moved {
  from = terraform_data.appid_theme_logo
  to   = terraform_data.appid_theme_logo[0]
}

# =============================================================================
# Context-Based Restrictions (CBR - Free Platform Guardrails)
# =============================================================================
# Default mode is "report": the rule only logs requests that would have been denied. Zones and rules are
# account-level, so enable_cbr = false leaves both out for a deployer without a Context-Based Restrictions role
# (Workplane's one click deploy profile, for example).
resource "ibm_cbr_zone" "code_engine_and_admin" {
  count       = var.enable_cbr ? 1 : 0
  account_id  = local.deployer_account_id
  name        = "${local.name_prefix}-ce-zone"
  description = "Enterprise Vibes Code Engine project, Schematics (IBM Cloud Projects) and optional admin IPs allowed to reach the site bucket."

  addresses {
    type = "serviceRef"
    ref {
      account_id       = local.deployer_account_id
      service_name     = "codeengine"
      service_instance = ibm_code_engine_project.this.project_id
    }
  }

  # Lets IBM Cloud Projects / Schematics keep reading and updating the bucket when enforcement is enabled.
  addresses {
    type = "serviceRef"
    ref {
      account_id   = local.deployer_account_id
      service_name = "schematics"
    }
  }

  dynamic "addresses" {
    for_each = var.allowed_admin_ips
    content {
      type  = can(regex("-", addresses.value)) ? "ipRange" : (can(regex("/", addresses.value)) ? "subnet" : "ipAddress")
      value = addresses.value
    }
  }
}

moved {
  from = ibm_cbr_zone.code_engine_and_admin
  to   = ibm_cbr_zone.code_engine_and_admin[0]
}

resource "ibm_cbr_rule" "cos_guard" {
  count            = var.enable_cbr ? 1 : 0
  description      = "Restrict the Enterprise Vibes site bucket to the Code Engine / Schematics / admin zone."
  enforcement_mode = var.cbr_enforcement_mode

  contexts {
    attributes {
      name  = "networkZoneId"
      value = ibm_cbr_zone.code_engine_and_admin[0].id
    }
  }

  # Scoped to the bucket (same attribute set as terraform-ibm-modules/cos bucket_cbr_rules), so other
  # buckets in a shared Lite COS instance, such as the watsonx.ai project bucket, are not affected.
  resources {
    attributes {
      name  = "accountId"
      value = local.deployer_account_id
    }
    attributes {
      name  = "serviceName"
      value = "cloud-object-storage"
    }
    attributes {
      name  = "serviceInstance"
      value = local.cos_guid
    }
    attributes {
      name  = "resource"
      value = ibm_cos_bucket.site.bucket_name
    }
  }
}

moved {
  from = ibm_cbr_rule.cos_guard
  to   = ibm_cbr_rule.cos_guard[0]
}
