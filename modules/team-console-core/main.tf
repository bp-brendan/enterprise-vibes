resource "random_string" "suffix" {
  length  = 4
  special = false
  upper   = false
}

# =============================================================================
# Resource Group
# =============================================================================
data "ibm_resource_group" "existing" {
  count = local.use_existing_rg ? 1 : 0
  name  = var.existing_resource_group_name
}

# The account's resource groups (names only matter): a configuration that already made its own group keeps it, so
# changing resource_group_mode or upgrading never moves a running Workplane.
data "http" "resource_groups" {
  count = local.use_existing_rg ? 0 : 1
  url   = "${local.resource_controller_api}/v2/resource_groups?account_id=${local.deployer_account_id}"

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
      error_message = "Workplane couldn't list this account's resource groups (HTTP ${self.status_code}). Deploy with a user or service ID that can view resource groups, or set existing_resource_group_name."
    }
  }
}

# Account type, best effort, from the public Account Management API (GET /v1/accounts/{id}).
# Lite accounts allow one resource group, so "dedicated" falls back to the default group. If the call fails or
# the type is missing, Workplane tries to create its own group as usual.
data "http" "account" {
  count = !local.use_existing_rg && var.resource_group_mode == "dedicated" && local.deployer_account_id != "" && var.provider_visibility != "private" ? 1 : 0
  url   = "https://accounts.cloud.ibm.com/v1/accounts/${local.deployer_account_id}"

  request_headers = {
    Accept        = "application/json"
    Authorization = local.deployer_iam_token
  }

  retry {
    attempts     = 2
    min_delay_ms = 1000
  }
}

data "ibm_resource_group" "default" {
  count      = !local.use_existing_rg && !local.create_rg ? 1 : 0
  is_default = true
}

# Versions before 2.6 named the group <prefix>-<id>-rg; an upgraded deployment keeps that name.
resource "ibm_resource_group" "new" {
  count = local.create_rg ? 1 : 0
  name  = contains(local.own_resource_group_names, "${local.name_prefix}-rg") ? "${local.name_prefix}-rg" : "${var.prefix}-workplane-${random_string.suffix.result}"
  tags  = local.effective_tags
}

# Shown as a plan warning (and in the resource_group_note output) when a dedicated group wasn't possible.
check "resource_group_fallback" {
  assert {
    condition     = !local.rg_lite_fallback
    error_message = local.resource_group_note
  }
}

# =============================================================================
# Private Team Catalog ($0)
# =============================================================================
resource "ibm_cm_catalog" "team_catalog" {
  label             = "${local.clean_team_name} Catalog"
  kind              = "offering"
  resource_group_id = local.resource_group_id
  short_description = "Private team catalog of approved Deployable Architectures for ${local.clean_team_name}."
  tags              = local.effective_tags

  # IBM Cloud shows every public product in a new private catalog by default. Leave those out, so the console shows
  # only what the team added. The filter covers the public catalog only, and changing it updates the catalog in place.
  catalog_filters {
    include_all = false
  }

  lifecycle {
    precondition {
      condition     = length(local.seed_admin_emails) > 0
      error_message = "Workplane needs at least one Admin. Deploy with your own IBM Cloud user (not a service ID), or list Admin email addresses in admin_emails."
    }
  }
}

# =============================================================================
# Dual Additive IAM Access Groups (Users & Admins)
# =============================================================================
resource "ibm_iam_access_group" "team_users" {
  # The suffix keeps names unique, so more than one Workplane can live in an account.
  name        = "${local.clean_team_name} - Users (${random_string.suffix.result})"
  description = "Baseline team access for ${local.clean_team_name}: launch apps, view/edit Team Notes, view Projects/outputs, and run AI assistant."
  tags        = local.effective_tags
}

resource "ibm_iam_access_group" "team_admins" {
  name        = "${local.clean_team_name} - Admins (${random_string.suffix.result})"
  description = "Additive admin privileges for ${local.clean_team_name}: manage team members, Private Catalog offerings, console branding, and Team Skills."
  tags        = local.effective_tags
}

# Seed the deployer and initial Admins into both groups, additively. ibm_iam_access_group_members reads back
# every member of the group, so on its own it treats people invited through Workplane as drift and removes them
# on the next update. It therefore seeds only when the group is created (ignore_changes), and
# terraform_data.seed_members adds seeds named later with an add-only API call. Terraform never removes a member.
# The addresses are unchanged from earlier releases, so an upgrade needs no state moves and replaces nothing.
resource "ibm_iam_access_group_members" "seed_users" {
  count           = length(local.seed_admin_emails) > 0 ? 1 : 0
  access_group_id = ibm_iam_access_group.team_users.id
  ibm_ids         = local.seed_admin_emails

  lifecycle {
    ignore_changes = [ibm_ids]
  }
}

resource "ibm_iam_access_group_members" "seed_admins" {
  count           = length(local.seed_admin_emails) > 0 ? 1 : 0
  access_group_id = ibm_iam_access_group.team_admins.id
  ibm_ids         = local.seed_admin_emails

  lifecycle {
    ignore_changes = [ibm_ids]
  }
}

data "ibm_iam_users" "seed" {
  count = length(local.seed_admin_emails) > 0 ? 1 : 0
}

locals {
  # IAM IDs of seeded people who are already users in the account (login ID or email matches).
  seed_iam_ids = sort(distinct([
    for u in try(data.ibm_iam_users.seed[0].users, []) : u.iam_id
    if contains(local.seed_admin_emails, lower(try(u.user_id, ""))) || contains(local.seed_admin_emails, lower(try(u.email, "")))
  ]))
}

# Add-only: runs again when the seed list changes. Adding someone who is already a member is harmless.
resource "terraform_data" "seed_members" {
  count = length(local.seed_iam_ids) > 0 ? 1 : 0

  triggers_replace = {
    iam_ids   = local.seed_iam_ids
    users_id  = ibm_iam_access_group.team_users.id
    admins_id = ibm_iam_access_group.team_admins.id
  }

  provisioner "local-exec" {
    command = <<-EOT
      set -u
      for g in "$USERS_GROUP" "$ADMINS_GROUP"; do
        code=$(curl -sS -o /dev/null -w '%%{http_code}' -X PUT "https://iam.cloud.ibm.com/v2/groups/$g/members" \
          -H "Authorization: $IAM_TOKEN" -H "Content-Type: application/json" --data "$MEMBERS_JSON") || code=000
        case "$code" in
          2*|409) echo "Seeded members present in access group $g (HTTP $code)" ;;
          *) echo "WARNING: could not add seeded members to access group $g (HTTP $code). Add them in IBM Cloud IAM." ;;
        esac
      done
      exit 0
    EOT
    environment = {
      USERS_GROUP  = ibm_iam_access_group.team_users.id
      ADMINS_GROUP = ibm_iam_access_group.team_admins.id
      IAM_TOKEN    = nonsensitive(local.deployer_iam_token)
      MEMBERS_JSON = jsonencode({ members = [for id in local.seed_iam_ids : { iam_id = id, type = "user" }] })
    }
  }

  depends_on = [ibm_iam_access_group_members.seed_users, ibm_iam_access_group_members.seed_admins]
}

# Users Access Group policies. Neither group gets direct access to the config bucket: settings, the audit log,
# MCP keys and OAuth grants live there and only the app's trusted profile reads and writes them.
resource "ibm_iam_access_group_policy" "users_rg" {
  access_group_id = ibm_iam_access_group.team_users.id
  roles           = ["Viewer"]
  resources {
    resource_group_id = local.resource_group_id
  }
}

resource "ibm_iam_access_group_policy" "users_catalog" {
  access_group_id = ibm_iam_access_group.team_users.id
  roles           = ["Viewer"]
  resources {
    service              = "globalcatalog-collection"
    resource_instance_id = ibm_cm_catalog.team_catalog.id
  }
}

# Members are view-only in IBM Cloud Projects: they start, deploy and retry projects through Workplane, whose own
# trusted profile (console_projects) creates, validates, approves and deploys them under the team's rules. Without
# Editor a member can't create projects here directly or deploy a configuration (and so can't use the one click
# deploy profile) from the IBM Cloud console. Admins keep Administrator (admins_projects).
resource "ibm_iam_access_group_policy" "users_projects" {
  access_group_id = ibm_iam_access_group.team_users.id
  roles           = ["Viewer"]
  resources {
    service           = "project"
    resource_group_id = local.resource_group_id
  }
}

resource "ibm_iam_access_group_policy" "users_iam_groups" {
  access_group_id = ibm_iam_access_group.team_users.id
  roles           = ["Viewer"]
  resources {
    service  = "iam-groups"
    resource = ibm_iam_access_group.team_users.id
  }
}

resource "ibm_iam_access_group_policy" "users_codeengine" {
  access_group_id = ibm_iam_access_group.team_users.id
  roles           = ["Viewer"]
  resources {
    service              = "codeengine"
    resource_instance_id = ibm_code_engine_project.this.project_id
  }
}

resource "ibm_iam_access_group_policy" "users_watsonx" {
  count           = local.watsonx_runtime_bound ? 1 : 0
  access_group_id = ibm_iam_access_group.team_users.id
  roles           = ["Viewer", "Writer"]
  resources {
    service              = "pm-20"
    region               = var.region
    resource_instance_id = local.watsonx_runtime_guid
  }
}

# Admins Access Group additive policies
resource "ibm_iam_access_group_policy" "admins_catalog" {
  access_group_id = ibm_iam_access_group.team_admins.id
  roles           = ["Administrator"]
  resources {
    service              = "globalcatalog-collection"
    resource_instance_id = ibm_cm_catalog.team_catalog.id
  }
}

resource "ibm_iam_access_group_policy" "admins_projects" {
  access_group_id = ibm_iam_access_group.team_admins.id
  roles           = ["Administrator"]
  resources {
    service           = "project"
    resource_group_id = local.resource_group_id
  }
}

resource "ibm_iam_access_group_policy" "admins_iam_groups_users" {
  access_group_id = ibm_iam_access_group.team_admins.id
  roles           = ["Administrator"]
  resources {
    service  = "iam-groups"
    resource = ibm_iam_access_group.team_users.id
  }
}

resource "ibm_iam_access_group_policy" "admins_iam_groups_admins" {
  access_group_id = ibm_iam_access_group.team_admins.id
  roles           = ["Administrator"]
  resources {
    service  = "iam-groups"
    resource = ibm_iam_access_group.team_admins.id
  }
}

resource "ibm_iam_access_group_policy" "admins_codeengine" {
  access_group_id = ibm_iam_access_group.team_admins.id
  roles           = ["Editor", "Administrator"]
  resources {
    service              = "codeengine"
    resource_instance_id = ibm_code_engine_project.this.project_id
  }
}

resource "ibm_iam_access_group_policy" "admins_watsonx" {
  count           = local.watsonx_runtime_bound ? 1 : 0
  access_group_id = ibm_iam_access_group.team_admins.id
  roles           = ["Editor", "Administrator"]
  resources {
    service              = "pm-20"
    region               = var.region
    resource_instance_id = local.watsonx_runtime_guid
  }
}

# =============================================================================
# Cloud Object Storage (Lite - 25 GB/month free, auto-reused) + Config Bucket
# =============================================================================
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
      error_message = "Could not list existing Lite instances (Resource Controller HTTP ${self.status_code})."
    }
  }
}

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
  plan              = "lite"
  location          = "global"
  resource_group_id = local.resource_group_id
  tags              = local.effective_tags
}

resource "ibm_cos_bucket" "config" {
  bucket_name          = "${local.name_prefix}-console"
  resource_instance_id = local.cos_crn
  region_location      = var.region
  storage_class        = "smart"
  endpoint_type        = "public"
  # Empty the bucket on destroy, so undeploying a used deployment works (otherwise COS refuses: BucketNotEmpty).
  force_delete = true
}

# =============================================================================
# watsonx.ai (Runtime Lite + Studio Free-v1 = 300k tokens/month free)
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
}

# The project itself: made by the deploy when there is none, then looked after by the app (modules/watsonx-project).
module "watsonx_project" {
  count  = local.create_watsonx_ai ? 1 : 0
  source = "../watsonx-project"

  name             = local.watsonx_project_name
  dataplatform_api = local.dataplatform_api
  dataplatform_ui  = local.dataplatform_ui
  cos_crn          = local.cos_crn
  runtime = {
    name = module.watsonx_ai[0].watsonx_ai_runtime_name
    guid = module.watsonx_ai[0].watsonx_ai_runtime_guid
    crn  = module.watsonx_ai[0].watsonx_ai_runtime_crn
  }
  iam_token = local.deployer_iam_token
  member    = ibm_iam_trusted_profile.console
  renew     = var.renew_ai_project

  known_project_id = local.watsonx_known_project_id
}

# On an undeploy, tries to delete that project; it never fails the undeploy. No count, also with the AI off or the owner's own
# project: going from one to none would count as an undeploy. Everything it depends on is removed after it: watsonx may
# need the Runtime, the storage and the app's access to still be there.
module "watsonx_project_cleanup" {
  source = "../watsonx-project/cleanup"

  managed          = local.create_watsonx_ai
  name             = local.watsonx_project_name
  known_project_id = local.watsonx_known_project_id
  app_profile_id   = ibm_iam_trusted_profile.console.id
  cos_crn          = local.cos_crn
  dataplatform_api = local.dataplatform_api
  dataplatform_ui  = local.dataplatform_ui

  depends_on = [
    module.watsonx_ai,
    module.watsonx_project,
    ibm_resource_instance.cos,
    ibm_cos_bucket.config,
    ibm_iam_trusted_profile_policy.console_cos,
    ibm_iam_trusted_profile_policy.console_watsonx,
    ibm_iam_trusted_profile_link.console_ce
  ]
}

# The ID an earlier release used. This resource added the app to the project then, and its triggers, kept as they are in the
# state, still name it. The app goes on with that ID, so an update doesn't depend on finding the project, and the deploy
# makes no second one beside it. "" otherwise.
resource "terraform_data" "watsonx_project_member" {
  count            = local.create_watsonx_ai ? 1 : 0
  triggers_replace = { project_id = "" }

  lifecycle {
    ignore_changes = [triggers_replace]
  }
}

# Releases before this one had the project in Terraform's state, under IBM's module. Forget it there and leave the project
# as it is, without asking watsonx: another deploying identity would be refused. Two steps, because Terraform forgets only
# what no configuration declares, and IBM's module still declares it.
moved {
  from = module.watsonx_ai[0].module.configure_project[0].restapi_object.configure_project
  to   = restapi_object.watsonx_project_released
}

removed {
  from = restapi_object.watsonx_project_released

  lifecycle {
    destroy = false
  }
}

# =============================================================================
# IBM Cloud App ID (signin_method = app-id only: company SSO, Google or email and password)
# =============================================================================
# Passkeys (the default) create nothing in this section. IBM bills App ID separately, and it may not be free.
resource "ibm_resource_instance" "appid" {
  count             = local.create_appid_instance ? 1 : 0
  name              = "${local.name_prefix}-appid"
  service           = "appid"
  plan              = "graduated-tier"
  location          = var.region
  resource_group_id = local.resource_group_id
  tags              = local.effective_tags
}

resource "ibm_appid_application" "console" {
  count     = local.use_appid ? 1 : 0
  tenant_id = local.appid_guid
  name      = "${local.name_prefix}-console-app"
  type      = "regularwebapp"
}

moved {
  from = ibm_appid_application.console
  to   = ibm_appid_application.console[0]
}

resource "ibm_appid_idp_cloud_directory" "team" {
  count                               = local.create_appid_instance ? 1 : 0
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

resource "ibm_appid_idp_google" "team" {
  count     = local.create_appid_instance ? 1 : 0
  tenant_id = local.appid_guid
  is_active = local.google_signin_enabled
}

resource "ibm_appid_idp_facebook" "disabled" {
  count     = local.create_appid_instance ? 1 : 0
  tenant_id = local.appid_guid
  is_active = false
}

resource "ibm_appid_redirect_urls" "console" {
  count     = local.create_appid_instance ? 1 : 0
  tenant_id = local.appid_guid
  urls      = ["${ibm_code_engine_app.console.endpoint}/auth/callback"]
}

resource "ibm_appid_theme_color" "console" {
  count        = local.create_appid_instance ? 1 : 0
  tenant_id    = local.appid_guid
  header_color = "#161616"

  # Initial value only: admins own the sign-in page look in Customize, and the console writes it to App ID.
  lifecycle {
    ignore_changes = [header_color]
  }
}

resource "ibm_appid_theme_text" "console" {
  count     = local.create_appid_instance ? 1 : 0
  tenant_id = local.appid_guid
  tab_title = "${local.clean_team_name} — Sign In"
  footnote  = "${local.clean_team_name} · Powered by IBM Cloud App ID"

  # Initial values only (see ibm_appid_theme_color.console): updates must not reset Customize → sign-in page.
  lifecycle {
    ignore_changes = [tab_title, footnote]
  }
}

module "saml_sso" {
  source = "../saml-sso"
  count  = local.sso_enabled ? 1 : 0

  appid_tenant_id         = local.appid_guid
  region                  = local.appid_region
  display_name            = trimspace(var.sso_display_name) != "" ? trimspace(var.sso_display_name) : "Company SSO"
  idp_metadata_xml        = var.sso_idp_metadata_xml
  idp_entity_id           = var.sso_idp_entity_id
  idp_sign_in_url         = var.sso_idp_sign_in_url
  idp_signing_certificate = var.sso_idp_signing_certificate
}

# =============================================================================
# IAM Trusted Profile (Zero Static API Keys)
# =============================================================================
resource "ibm_iam_trusted_profile" "console" {
  name        = "${local.name_prefix}-console-profile"
  description = "Zero-secret Trusted Profile assumed by the ${local.clean_team_name} Code Engine app."
}

resource "ibm_iam_trusted_profile_policy" "console_cos" {
  profile_id  = ibm_iam_trusted_profile.console.id
  description = "Read and write Workplane config, notes, and skills in the console COS bucket."
  roles       = ["Writer"]

  resources {
    service              = "cloud-object-storage"
    resource_instance_id = local.cos_guid
    resource_type        = "bucket"
    resource             = ibm_cos_bucket.config.bucket_name
  }
}

resource "ibm_iam_trusted_profile_policy" "console_watsonx" {
  count       = local.watsonx_runtime_bound ? 1 : 0
  profile_id  = ibm_iam_trusted_profile.console.id
  description = "Allow Workplane to invoke watsonx.ai Runtime."
  roles       = ["Viewer", "Writer"]

  resources {
    service              = "pm-20"
    region               = var.region
    resource_instance_id = local.watsonx_runtime_guid
  }
}

# External AI for Ask (llm_api_key_secret_crn): read that one Secrets Manager secret, nothing else in the instance.
resource "ibm_iam_trusted_profile_policy" "console_llm_secret" {
  count       = local.llm_secret_set ? 1 : 0
  profile_id  = ibm_iam_trusted_profile.console.id
  description = "Allow Workplane to read the AI provider key secret for Ask."
  roles       = ["SecretsReader"]

  resources {
    service              = "secrets-manager"
    region               = local.llm_secret_parts[5]
    resource_instance_id = local.llm_secret_parts[7]
    resource_type        = "secret"
    resource             = local.llm_secret_parts[9]
  }
}

# Opt-in: read-only access to every project in the account, so Admins can see projects to add to Workplane.
# Workplane still lists only its own resource group and projects an Admin adds; the rest are suggestions for Admins.
resource "ibm_iam_trusted_profile_policy" "console_project_discovery" {
  count       = var.enable_project_discovery ? 1 : 0
  profile_id  = ibm_iam_trusted_profile.console.id
  description = "Opt-in: see every project in the account (read-only) to suggest projects for Admins to add to Workplane."
  roles       = ["Viewer"]

  resources {
    service = "project"
  }
}

# Creating projects. IBM Cloud Projects checks that permission at account scope: with every role IBM documents scoped to the
# resource group, POST /v1/projects still answers 401 "User not authorized". The narrowest role that works (proven live,
# December 2026) is an IAM custom role with resource-controller.instance.create on the Projects service; IAM also wants one
# action the service defines, so it has a harmless read. Everything after the create runs on the group-scoped policy
# (console_projects).
#
# The role belongs to the account, not to this deployment: IAM refuses a second role with the same actions, whatever its
# name, and deleting one takes it out of every policy that uses it. So it isn't a Terraform resource. The script below
# uses the one that's there or creates it, and destroying a Workplane leaves it for the others.
#
# The access is this deployment's own: an access group with Workplane's trusted profile in it, which goes with the
# deployment. (A policy on the profile itself could collide with console_project_discovery: IAM allows one policy per
# subject and resource.)
resource "ibm_iam_access_group" "project_creators" {
  count       = var.create_projects ? 1 : 0
  name        = "${local.clean_team_name} - Project creators (${random_string.suffix.result})"
  description = "Lets ${local.clean_team_name} create IBM Cloud projects, which IBM Cloud checks against the whole account. Only Workplane's trusted profile belongs here, with the custom role ${local.project_creator_name}."
  tags        = local.effective_tags
}

resource "ibm_iam_access_group_members" "project_creators" {
  count           = var.create_projects ? 1 : 0
  access_group_id = ibm_iam_access_group.project_creators[0].id
  iam_profile_ids = [ibm_iam_trusted_profile.console.id]
}

# The account's custom roles for the Projects service, and what the group has already.
data "http" "project_roles" {
  count = var.create_projects && local.deployer_account_id != "" ? 1 : 0
  url   = "${local.iam_api}/v2/roles?account_id=${local.deployer_account_id}&service_name=project"

  request_headers = {
    Accept        = "application/json"
    Authorization = local.deployer_iam_token
  }

  retry {
    attempts     = 3
    min_delay_ms = 1000
  }
}

data "http" "project_creators_before" {
  count = var.create_projects && local.deployer_account_id != "" ? 1 : 0
  url   = "${local.iam_api}/v1/policies?account_id=${local.deployer_account_id}&access_group_id=${ibm_iam_access_group.project_creators[0].id}"

  request_headers = {
    Accept        = "application/json"
    Authorization = local.deployer_iam_token
  }

  retry {
    attempts     = 3
    min_delay_ms = 1000
  }
}

# Find or create the role, then give it to the group. Never fails the deployment: without the rights it says what an
# administrator runs. It runs again on every deploy until the group has the role, and once more after that.
resource "terraform_data" "project_creation" {
  count = var.create_projects && local.deployer_account_id != "" ? 1 : 0

  triggers_replace = {
    group_id = ibm_iam_access_group.project_creators[0].id
    attempt  = local.project_creation_before ? "done" : plantimestamp()
  }

  provisioner "local-exec" {
    command = <<-EOT
      set -u
      body=$(mktemp)
      trap 'rm -f "$body"' EXIT
      off() {
        echo "WARNING: $1 Workplane is deployed, but can't create projects yet. What an account administrator does: $TURN_ON"
        exit 0
      }
      post() {
        curl -sS -o "$body" -w '%%{http_code}' -X POST "$1" -H "Authorization: $IAM_TOKEN" -H "Content-Type: application/json" --data "$2" || echo 000
      }
      role="$ROLE_CRN"
      [ -z "$CHANGED" ] || off "The account's shared role ${local.project_creator_name} was changed: it holds other actions now ($CHANGED), so this deployment doesn't use it."
      if [ -z "$role" ]; then
        code=$(post "$IAM_API/v2/roles" "$ROLE_JSON")
        case "$code" in
          2*) role=$(tr -d '\n' < "$body" | sed -n 's/.*"crn" *: *"\([^"]*\)".*/\1/p') ;;
          401|403) off "The deploying identity can't create IAM custom roles (Administrator on the Role management account service, HTTP $code)." ;;
          *) off "IAM didn't create the custom role (HTTP $code): the account has one with this name or these actions that this deployment couldn't use." ;;
        esac
        [ -n "$role" ] || off "IAM created the custom role without saying which."
        echo "Created the custom role ${local.project_creator_name}."
        sleep 5
      fi
      policy=$(printf '%s' "$POLICY_JSON" | sed "s|@ROLE@|$role|")
      for attempt in 1 2 3; do
        code=$(post "$IAM_API/v1/policies" "$policy")
        case "$code" in
          2*|409) echo "Workplane can create projects (HTTP $code)."; sleep 5; exit 0 ;;
          401|403) off "The deploying identity can't give that role for the whole account (Administrator on IBM Cloud Projects for all resource groups, HTTP $code)." ;;
        esac
        sleep 10 # a role created just now can take a moment to be known everywhere
      done
      off "IAM didn't take the policy (HTTP $code)."
    EOT
    environment = {
      IAM_API   = local.iam_api
      IAM_TOKEN = nonsensitive(local.deployer_iam_token)
      ROLE_CRN  = try(local.project_creator_role.crn, "")
      TURN_ON   = local.project_creation_commands
      CHANGED   = local.project_creator_changed
      ROLE_JSON = jsonencode({
        name         = local.project_creator_id
        display_name = local.project_creator_name
        description  = "Create IBM Cloud projects, nothing on existing ones. Shared by every Workplane in this account."
        account_id   = local.deployer_account_id
        service_name = "project"
        actions      = local.project_creator_actions
      })
      POLICY_JSON = jsonencode({
        type        = "access"
        description = "Create IBM Cloud projects (checked against the whole account)."
        subjects    = [{ attributes = [{ name = "access_group_id", value = ibm_iam_access_group.project_creators[0].id }] }]
        roles       = [{ role_id = "@ROLE@" }]
        resources   = [{ attributes = [{ name = "accountId", value = local.deployer_account_id }, { name = "serviceName", value = "project" }] }]
      })
    }
  }

  depends_on = [ibm_iam_access_group_members.project_creators]
}

# Whether it worked: for the output and for what Workplane says when a create is refused.
data "http" "project_creators_after" {
  count = var.create_projects && local.deployer_account_id != "" ? 1 : 0
  url   = "${local.iam_api}/v1/policies?account_id=${local.deployer_account_id}&access_group_id=${ibm_iam_access_group.project_creators[0].id}"

  request_headers = {
    Accept        = "application/json"
    Authorization = local.deployer_iam_token
  }

  retry {
    attempts     = 3
    min_delay_ms = 1000
  }

  depends_on = [terraform_data.project_creation]
}

moved {
  from = ibm_iam_trusted_profile_policy.console_appid
  to   = ibm_iam_trusted_profile_policy.console_appid[0]
}

resource "ibm_iam_trusted_profile_policy" "console_appid" {
  count       = local.use_appid ? 1 : 0
  profile_id  = ibm_iam_trusted_profile.console.id
  description = "Manage App ID login view customization and read SAML configuration for Company SSO sign-ins."
  roles       = ["Manager"]

  resources {
    service              = "appid"
    resource_instance_id = local.appid_guid
  }
}

resource "ibm_iam_trusted_profile_policy" "console_catalog" {
  profile_id  = ibm_iam_trusted_profile.console.id
  description = "Manage Deployable Architectures and offerings in the Team Private Catalog."
  roles       = ["Editor"]

  resources {
    service              = "globalcatalog-collection"
    resource_instance_id = ibm_cm_catalog.team_catalog.id
  }
}

resource "ibm_iam_trusted_profile_policy" "console_projects" {
  profile_id  = ibm_iam_trusted_profile.console.id
  description = "List, inspect outputs, create, validate, approve and deploy projects in the Workplane resource group."
  roles       = ["Viewer", "Editor"]

  resources {
    service           = "project"
    resource_group_id = local.resource_group_id
  }
}

# IBM documents Viewer on the resource group itself for creating a project (docs: secure-enterprise "Assigning user and
# service access to projects"), and Editor and Manager on Schematics for the project's tooling (teardown_schematics
# below). The create itself also needs an account-wide permission: see project_creators above.
resource "ibm_iam_trusted_profile_policy" "console_resource_group" {
  profile_id  = ibm_iam_trusted_profile.console.id
  description = "See the Workplane resource group itself, which IBM Cloud requires for projects in it."
  roles       = ["Viewer"]

  resources {
    resource_type = "resource-group"
    resource      = local.resource_group_id
  }
}

resource "ibm_iam_trusted_profile_policy" "console_users_group" {
  profile_id  = ibm_iam_trusted_profile.console.id
  description = "Manage membership in the Workplane Users access group."
  roles       = ["Editor"]

  resources {
    service  = "iam-groups"
    resource = ibm_iam_access_group.team_users.id
  }
}

resource "ibm_iam_trusted_profile_policy" "console_admins_group" {
  profile_id  = ibm_iam_trusted_profile.console.id
  description = "Manage membership in the Workplane Admins access group."
  roles       = ["Editor"]

  resources {
    service  = "iam-groups"
    resource = ibm_iam_access_group.team_admins.id
  }
}

resource "ibm_iam_trusted_profile_policy" "console_user_mgmt" {
  profile_id  = ibm_iam_trusted_profile.console.id
  description = var.enable_invites ? "Look up and invite account users for Workplane member onboarding." : "Look up people already in the account (invites are off)."
  roles       = var.enable_invites ? ["Editor"] : ["Viewer"]

  resources {
    service = "user-management"
  }
}

# =============================================================================
# One click deploy: the trusted profile IBM Cloud Projects deploys with ($0, on by default)
# =============================================================================
# IBM Cloud Projects needs an authentication method on a configuration before it can validate and deploy it. This
# follows IBM's documented model (docs: secure-enterprise "Using trusted profiles to authorize a project to deploy"):
# a trusted profile that trusts each project by its CRN, in an access group. From the profile IBM Cloud makes one service
# ID (iam-<profile ID>-platform-project-access), keeps it, and gives it a new API key for each operation. It is separate from the app's own profile, has no users and
# no compute link: only a project it trusts can assume it, and Workplane adds each project it creates (by CRN) to
# that trust before it creates the configuration. It creates resources only in the Workplane resource group (teams add
# policies to the Deploys access group for templates that need more), but its IAM Identity Administrator role, which
# IBM's model requires, is account-wide: a deploy with it can manage the account's service IDs, API keys and trusted
# profiles. Only identities that can deploy a configuration in a trusted project can use it: Workplane's own trusted
# profile and Admins (members are Projects Viewers), plus anyone else an account administrator gives Projects Editor.
resource "ibm_iam_trusted_profile" "deploy" {
  count       = var.one_click_deploy_profile ? 1 : 0
  name        = "${local.name_prefix}-deploy-profile"
  description = "IBM Cloud Projects deploys ${local.clean_team_name} one click deploy configurations with this profile. Trusts only the projects Workplane creates (by CRN); access comes from the Deploys access group (resources in the Workplane resource group, plus account-wide IAM Identity Administrator as IBM's model requires)."
}

resource "ibm_iam_access_group" "deploy" {
  count       = var.one_click_deploy_profile ? 1 : 0
  name        = "${local.clean_team_name} - Deploys (${random_string.suffix.result})"
  description = "Access IBM Cloud Projects uses for ${local.clean_team_name} one click deploys: resources in the Workplane resource group, plus account-wide IAM Identity roles IBM's model requires. Add policies here for templates that need more."
  tags        = local.effective_tags
}

# Projects adds the profile's service ID to this group; ignore_changes keeps Terraform from removing it (ibm_iam_access_group_members reads back every member).
resource "ibm_iam_access_group_members" "deploy" {
  count           = var.one_click_deploy_profile ? 1 : 0
  access_group_id = ibm_iam_access_group.deploy[0].id
  iam_profile_ids = [ibm_iam_trusted_profile.deploy[0].id]

  lifecycle {
    ignore_changes = [iam_service_ids, ibm_ids]
  }
}

# IBM's documented minimum for the profile's service ID and its per-operation API key: Service ID creator, User API
# key creator and Administrator on the IAM Identity Service (the service ID doesn't exist before the first use, so this can't be
# scoped to one resource). This reaches past the resource group: it can manage every service ID, API key and trusted
# profile in the account.
resource "ibm_iam_access_group_policy" "deploy_identity" {
  count           = var.one_click_deploy_profile ? 1 : 0
  access_group_id = ibm_iam_access_group.deploy[0].id
  roles           = ["Service ID creator", "User API key creator", "Administrator"]
  resources {
    service = "iam-identity"
  }
}

# Projects adds the profile's service ID to this same group: Administrator on this one group, not every group.
resource "ibm_iam_access_group_policy" "deploy_group" {
  count           = var.one_click_deploy_profile ? 1 : 0
  access_group_id = ibm_iam_access_group.deploy[0].id
  roles           = ["Administrator"]
  resources {
    service  = "iam-groups"
    resource = ibm_iam_access_group.deploy[0].id
  }
}

# Deploy access: read the Workplane resource group, and create and manage resources of any IAM-enabled service in
# it (including the Schematics workspace Projects runs). Administrator on the services in the group (not on the group
# or the account) lets a template create service-to-service authorizations and access policies between services in
# the group. No resource access outside the allowed groups: resource groups, account-level IAM policies, access groups
# and context-based restriction rules still need wider access (an Admin deploys such templates with their own).
resource "ibm_iam_access_group_policy" "deploy_resource_group" {
  count           = var.one_click_deploy_profile ? 1 : 0
  access_group_id = ibm_iam_access_group.deploy[0].id
  roles           = ["Viewer"]
  resources {
    resource_type = "resource-group"
    resource      = local.resource_group_id
  }
}

resource "ibm_iam_access_group_policy" "deploy_services" {
  count           = var.one_click_deploy_profile ? 1 : 0
  access_group_id = ibm_iam_access_group.deploy[0].id
  roles           = ["Administrator", "Manager"]
  resources {
    resource_group_id = local.resource_group_id
  }
}

# IBM Cloud Projects reads the template from the team catalog with the deploy profile's access. Viewer, never Editor: a
# deploy must not be able to change the templates Admins approved. Drafts need Editor, so Workplane (catalog Editor
# through its own profile) makes the versions it imports pre-releases, which Viewers can use.
resource "ibm_iam_access_group_policy" "deploy_catalog" {
  count           = var.one_click_deploy_profile ? 1 : 0
  access_group_id = ibm_iam_access_group.deploy[0].id
  roles           = ["Viewer"]
  resources {
    service              = "globalcatalog-collection"
    resource_instance_id = ibm_cm_catalog.team_catalog.id
  }
}

# Other resource groups team catalog deploys may use (deploy_allowed_resource_groups): the same two policies in each,
# so a deploy into an allowed group has the access it needs and none outside them. Each group must already exist.
data "ibm_resource_group" "deploy_allowed" {
  for_each = var.one_click_deploy_profile ? toset(local.deploy_extra_resource_groups) : toset([])
  name     = each.value
}

resource "ibm_iam_access_group_policy" "deploy_extra_resource_group" {
  for_each        = var.one_click_deploy_profile ? data.ibm_resource_group.deploy_allowed : {}
  access_group_id = ibm_iam_access_group.deploy[0].id
  roles           = ["Viewer"]
  resources {
    resource_type = "resource-group"
    resource      = each.value.id
  }
}

resource "ibm_iam_access_group_policy" "deploy_extra_services" {
  for_each        = var.one_click_deploy_profile ? data.ibm_resource_group.deploy_allowed : {}
  access_group_id = ibm_iam_access_group.deploy[0].id
  roles           = ["Administrator", "Manager"]
  resources {
    resource_group_id = each.value.id
  }
}

# The app adds each project it creates to the deploy profile's trust (IAM Identity API, POST
# /v1/profiles/{id}/identities/crn; a 409 means "too many updates at once", so it waits and retries) and the teardown job removes it (DELETE …/identities/crn/{crn}) once the
# self-destruct timer has undeployed everything; Deploy adds it back. IBM documents no per-profile limit on these
# identities. Editor on this one profile is the smallest role with iam-identity.profile.update.
resource "ibm_iam_trusted_profile_policy" "console_deploy_profile" {
  count       = var.one_click_deploy_profile ? 1 : 0
  profile_id  = ibm_iam_trusted_profile.console.id
  description = "Add the projects Workplane creates to the one click deploy profile's trust (that one profile only)."
  roles       = ["Editor"]

  resources {
    service  = "iam-identity"
    resource = ibm_iam_trusted_profile.deploy[0].id
  }
}

# IBM Cloud Projects itself needs one-time service-to-service authorizations in the account before it can validate
# anything. IBM adds them when someone with enough access creates a project, which Workplane's own profile can't do, so
# an account whose first project comes from Workplane has none. Workplane only looks and says so: creating them here
# would conflict with the ones IBM adds (IAM refuses a duplicate policy), and destroying this deployment would take them
# away from every other project in the account.
data "http" "service_authorizations" {
  count = var.one_click_deploy_profile && local.deployer_account_id != "" ? 1 : 0
  url   = "${local.iam_api}/v1/policies?account_id=${local.deployer_account_id}&type=authorization"

  request_headers = {
    Accept        = "application/json"
    Authorization = local.deployer_iam_token
  }

  retry {
    attempts     = 3
    min_delay_ms = 1000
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

  # null keepers when rotate_bootstrap_token is unset, so an upgrade keeps the current token. Setting it, or changing the
  # sign-in method (local.bootstrap_keepers), issues a new workplane_launch_url; the app re-arms the launch link for the
  # new token.
  keepers = length(local.bootstrap_keepers) == 0 ? null : local.bootstrap_keepers
}

# When the launch token was issued, for its 7-day expiry: kept while the token stays the same, replaced with it. The app
# gets it as BOOTSTRAP_TOKEN_ISSUED_AT. On a deployment made before this existed, it starts at the upgrade.
resource "time_static" "bootstrap_issued" {
  triggers = { token_sha256 = sha256(random_password.bootstrap_token.result) }
}

resource "random_password" "session_secret" {
  length  = 48
  special = false
}

resource "random_password" "mcp_api_token" {
  length  = 40
  special = false
}

# Dedicated MCP key for watsonx Orchestrate (auto_register_orchestrate): always read-only, 365 days. Workplane stores
# only its hash at start as the "watsonx Orchestrate (deploy)" key; a release update rotates it and revokes the previous
# one. Write keys for Orchestrate are created by a person (orchestrate_write_access only asks an Admin to).
resource "random_password" "orchestrate_mcp_key" {
  count   = local.orchestrate_register ? 1 : 0
  length  = 43
  special = false
  keepers = {
    image = local.effective_image
    crn   = var.orchestrate_instance_crn
  }
}

# Signs GitHub webhook deliveries for configuration as code (POST /hooks/github).
# Rotation with overlap: two slots that take turns. rotate_repo_webhook_secret = n picks the current slot
# (even n: repo_webhook_secret, odd n: repo_webhook_secret_alt); each increase regenerates only the slot that
# becomes current, so the other slot still holds the secret that was current before and is passed as
# REPO_WEBHOOK_SECRET_PREVIOUS for 7 days (time_offset below). The original slot has no keepers until
# n >= 2, so existing deployments keep their secret on upgrade.
resource "random_password" "repo_webhook_secret" {
  length  = 40
  special = false
  keepers = var.rotate_repo_webhook_secret >= 2 ? { rotation = tostring(floor(var.rotate_repo_webhook_secret / 2)) } : null
}

resource "random_password" "repo_webhook_secret_alt" {
  length  = 40
  special = false
  keepers = { rotation = tostring(floor((var.rotate_repo_webhook_secret + 1) / 2)) }
}

# End of the overlap window: 7 days after the last rotation (re-created only when rotate_repo_webhook_secret changes).
resource "time_offset" "repo_webhook_prev_until" {
  offset_days = 7
  triggers    = { rotation = tostring(var.rotate_repo_webhook_secret) }
}

locals {
  repo_webhook_rotated     = var.rotate_repo_webhook_secret > 0
  repo_webhook_secret      = var.rotate_repo_webhook_secret % 2 == 1 ? random_password.repo_webhook_secret_alt.result : random_password.repo_webhook_secret.result
  repo_webhook_secret_prev = var.rotate_repo_webhook_secret % 2 == 1 ? random_password.repo_webhook_secret.result : random_password.repo_webhook_secret_alt.result
  repo_webhook_prev_until  = time_offset.repo_webhook_prev_until.rfc3339
}

resource "ibm_code_engine_secret" "app_secrets" {
  project_id = ibm_code_engine_project.this.project_id
  name       = "${local.name_prefix}-secrets"
  format     = "generic"

  data = merge(
    {
      BOOTSTRAP_TOKEN     = random_password.bootstrap_token.result
      SESSION_SECRET      = random_password.session_secret.result
      MCP_API_TOKEN       = random_password.mcp_api_token.result
      REPO_WEBHOOK_SECRET = local.repo_webhook_secret
    },
    local.use_appid ? { APPID_CLIENT_SECRET = ibm_appid_application.console[0].secret } : {},
    local.repo_webhook_rotated ? { REPO_WEBHOOK_SECRET_PREVIOUS = local.repo_webhook_secret_prev } : {},
    local.github_token_set ? { GITHUB_TOKEN = var.github_token } : {},
    local.llm_api_key_set && !local.llm_secret_set ? { LLM_API_KEY = var.llm_api_key } : {},
    local.orchestrate_register ? { ORCHESTRATE_MCP_KEY = local.orchestrate_mcp_key } : {},
    local.slack_webhook_set ? { SLACK_WEBHOOK_URL = var.slack_webhook_url } : {},
    local.teams_webhook_set ? { TEAMS_WEBHOOK_URL = var.teams_webhook_url } : {}
  )
}

resource "ibm_code_engine_app" "console" {
  project_id                         = ibm_code_engine_project.this.project_id
  name                               = local.console_app_name
  image_reference                    = local.effective_image
  image_port                         = 8080
  run_as_user                        = 1000
  run_compute_resource_token_enabled = true
  scale_min_instances                = var.console_keep_warm ? 1 : 0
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
    name  = "TEAM_NAME"
    value = local.clean_team_name
  }
  run_env_variables {
    type  = "literal"
    name  = "IBM_REGION"
    value = var.region
  }
  run_env_variables {
    type  = "literal"
    name  = "ACCOUNT_ID"
    value = local.deployer_account_id
  }
  run_env_variables {
    type  = "literal"
    name  = "RESOURCE_GROUP_ID"
    value = local.resource_group_id
  }
  run_env_variables {
    type  = "literal"
    name  = "RESOURCE_GROUP_NAME"
    value = local.resource_group_name
  }
  # The extra groups deploys may use, and their IDs (for templates whose input takes an ID): only with the deploy
  # profile, which is what gives deploys access to them.
  dynamic "run_env_variables" {
    for_each = var.one_click_deploy_profile ? [jsonencode(local.deploy_extra_resource_groups)] : []
    content {
      type  = "literal"
      name  = "DEPLOY_ALLOWED_RESOURCE_GROUPS"
      value = run_env_variables.value
    }
  }
  dynamic "run_env_variables" {
    for_each = var.one_click_deploy_profile ? [jsonencode({ for name, g in data.ibm_resource_group.deploy_allowed : name => g.id })] : []
    content {
      type  = "literal"
      name  = "DEPLOY_ALLOWED_RESOURCE_GROUP_IDS"
      value = run_env_variables.value
    }
  }
  run_env_variables {
    type  = "literal"
    name  = "PROJECT_DISCOVERY"
    value = var.enable_project_discovery ? "true" : "false"
  }
  run_env_variables {
    type  = "literal"
    name  = "PROJECT_CREATE_ROLE"
    value = local.project_creation_ready ? local.project_creator_name : ""
  }
  dynamic "run_env_variables" {
    for_each = var.one_click_deploy_profile ? [ibm_iam_trusted_profile.deploy[0].id] : []
    content {
      type  = "literal"
      name  = "PROJECT_DEPLOY_TRUSTED_PROFILE_ID"
      value = run_env_variables.value
    }
  }
  run_env_variables {
    type  = "literal"
    name  = "TEAM_CATALOG_ID"
    value = ibm_cm_catalog.team_catalog.id
  }
  run_env_variables {
    type  = "literal"
    name  = "USERS_ACCESS_GROUP_ID"
    value = ibm_iam_access_group.team_users.id
  }
  run_env_variables {
    type  = "literal"
    name  = "ADMINS_ACCESS_GROUP_ID"
    value = ibm_iam_access_group.team_admins.id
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
    value = ibm_cos_bucket.config.bucket_name
  }
  run_env_variables {
    type  = "literal"
    name  = "COS_INSTANCE_ID"
    value = local.cos_guid
  }
  run_env_variables {
    type  = "literal"
    name  = "TRUSTED_PROFILE_ID"
    value = ibm_iam_trusted_profile.console.id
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
    name  = "WATSONX_PROJECT_NAME"
    value = local.create_watsonx_ai ? local.watsonx_project_name : ""
  }

  run_env_variables {
    type  = "literal"
    name  = "WATSONX_KNOWN_PROJECT_ID"
    value = local.watsonx_known_project_id
  }

  run_env_variables {
    type  = "literal"
    name  = "WATSONX_STORAGE_GUID"
    value = split(":", local.cos_crn)[7]
  }

  run_env_variables {
    type  = "literal"
    name  = "WATSONX_RUNTIME_GUID"
    value = local.watsonx_runtime_guid
  }

  run_env_variables {
    type  = "literal"
    name  = "WATSONX_PROJECTS_API"
    value = local.dataplatform_api
  }

  run_env_variables {
    type  = "literal"
    name  = "WATSONX_PROJECTS_UI"
    value = local.dataplatform_ui
  }
  run_env_variables {
    type  = "literal"
    name  = "WATSONX_MODEL_ID"
    value = var.watsonx_ai_model_id
  }
  dynamic "run_env_variables" {
    for_each = local.use_appid ? [ibm_appid_application.console[0].oauth_server_url] : []
    content {
      type  = "literal"
      name  = "APPID_OAUTH_SERVER_URL"
      value = run_env_variables.value
    }
  }
  dynamic "run_env_variables" {
    for_each = local.use_appid ? [ibm_appid_application.console[0].client_id] : []
    content {
      type  = "literal"
      name  = "APPID_CLIENT_ID"
      value = run_env_variables.value
    }
  }
  dynamic "run_env_variables" {
    for_each = local.use_appid ? [local.appid_management_url] : []
    content {
      type  = "literal"
      name  = "APPID_MANAGEMENT_URL"
      value = run_env_variables.value
    }
  }
  dynamic "run_env_variables" {
    for_each = local.use_appid ? [local.appid_guid] : []
    content {
      type  = "literal"
      name  = "APPID_TENANT_ID"
      value = run_env_variables.value
    }
  }
  run_env_variables {
    type  = "literal"
    name  = "ADMIN_EMAILS"
    value = join(",", local.seed_admin_emails)
  }
  dynamic "run_env_variables" {
    for_each = local.use_appid ? [var.owner_signin] : []
    content {
      type  = "literal"
      name  = "OWNER_SIGNIN"
      value = run_env_variables.value
    }
  }
  run_env_variables {
    type  = "literal"
    name  = "CBR_ENFORCEMENT_MODE"
    value = var.cbr_enforcement_mode
  }
  run_env_variables {
    type  = "literal"
    name  = "INVITES_ENABLED"
    value = tostring(var.enable_invites)
  }
  run_env_variables {
    type  = "literal"
    name  = "MCP_USER_TOKENS_ENABLED"
    value = var.mcp_user_tokens_enabled ? "true" : "false"
  }
  dynamic "run_env_variables" {
    for_each = local.use_appid ? ["APPID_CLIENT_SECRET"] : []
    content {
      type      = "secret_key_reference"
      name      = run_env_variables.value
      reference = ibm_code_engine_secret.app_secrets.name
      key       = run_env_variables.value
    }
  }
  run_env_variables {
    type      = "secret_key_reference"
    name      = "BOOTSTRAP_TOKEN"
    reference = ibm_code_engine_secret.app_secrets.name
    key       = "BOOTSTRAP_TOKEN"
  }
  run_env_variables {
    type  = "literal"
    name  = "BOOTSTRAP_TOKEN_ISSUED_AT"
    value = time_static.bootstrap_issued.rfc3339
  }
  run_env_variables {
    type      = "secret_key_reference"
    name      = "SESSION_SECRET"
    reference = ibm_code_engine_secret.app_secrets.name
    key       = "SESSION_SECRET"
  }
  run_env_variables {
    type      = "secret_key_reference"
    name      = "MCP_API_TOKEN"
    reference = ibm_code_engine_secret.app_secrets.name
    key       = "MCP_API_TOKEN"
  }
  run_env_variables {
    type  = "literal"
    name  = "TEAM_REPO"
    value = var.team_repo
  }
  run_env_variables {
    type  = "literal"
    name  = "TEAM_REPO_BRANCH"
    value = var.team_repo_branch
  }
  run_env_variables {
    type  = "literal"
    name  = "TEAM_REPO_PATH"
    value = var.team_repo_path
  }
  run_env_variables {
    type  = "literal"
    name  = "WORKPLANE_DA_CONFIG"
    value = local.workplane_da_config
  }
  run_env_variables {
    type  = "literal"
    name  = "FLEET_POLICY"
    value = var.fleet_policy
  }
  run_env_variables {
    type  = "literal"
    name  = "ORCHESTRATE_INSTANCE_CRN"
    value = var.orchestrate_instance_crn
  }
  run_env_variables {
    type  = "literal"
    name  = "ORCHESTRATE_WRITE_ACCESS"
    value = tostring(local.orchestrate_register && local.orchestrate_write_access)
  }
  run_env_variables {
    type  = "literal"
    name  = "REPO_SYNC_MODE"
    value = var.repo_sync_mode
  }
  run_env_variables {
    type  = "literal"
    name  = "AI_PROVIDER"
    value = local.ai_provider
  }
  run_env_variables {
    type  = "literal"
    name  = "AI_FALLBACK_TO_WATSONX"
    value = tostring(local.ai_fallback_to_watsonx)
  }
  run_env_variables {
    type  = "literal"
    name  = "LLM_BASE_URL"
    value = local.llm_external ? var.llm_base_url : ""
  }
  run_env_variables {
    type  = "literal"
    name  = "LLM_MODEL"
    value = local.llm_external ? var.llm_model : ""
  }
  run_env_variables {
    type  = "literal"
    name  = "LLM_API_KEY_SECRET_CRN"
    value = local.llm_secret_set ? var.llm_api_key_secret_crn : ""
  }
  run_env_variables {
    type  = "literal"
    name  = "EPHEMERAL_TEARDOWN_MODE"
    value = var.ephemeral_teardown_mode
  }
  run_env_variables {
    type  = "literal"
    name  = "CE_PROJECT_ID"
    value = ibm_code_engine_project.this.project_id
  }
  run_env_variables {
    type  = "literal"
    name  = "NOTIFY_SECRET_NAME"
    value = ibm_code_engine_secret.notify.name
  }
  run_env_variables {
    type  = "literal"
    name  = "EVENT_NOTIFICATIONS_MODE"
    value = var.event_notifications_mode
  }
  run_env_variables {
    type  = "literal"
    name  = "EVENT_NOTIFICATIONS_INSTANCE_CRN"
    value = local.en_crn
  }
  run_env_variables {
    type  = "literal"
    name  = "EVENT_NOTIFICATIONS_SOURCE_ID"
    value = local.en_enabled ? ibm_en_source.workplane[0].source_id : ""
  }
  run_env_variables {
    type  = "literal"
    name  = "EVENT_NOTIFICATIONS_MANAGE"
    value = tostring(local.en_manage)
  }
  run_env_variables {
    type      = "secret_key_reference"
    name      = "REPO_WEBHOOK_SECRET"
    reference = ibm_code_engine_secret.app_secrets.name
    key       = "REPO_WEBHOOK_SECRET"
  }
  dynamic "run_env_variables" {
    for_each = local.repo_webhook_rotated ? ["REPO_WEBHOOK_SECRET_PREVIOUS"] : []
    content {
      type      = "secret_key_reference"
      name      = run_env_variables.value
      reference = ibm_code_engine_secret.app_secrets.name
      key       = run_env_variables.value
    }
  }
  run_env_variables {
    type  = "literal"
    name  = "REPO_WEBHOOK_SECRET_PREVIOUS_UNTIL"
    value = local.repo_webhook_rotated ? local.repo_webhook_prev_until : ""
  }
  dynamic "run_env_variables" {
    for_each = local.orchestrate_register ? ["ORCHESTRATE_MCP_KEY"] : []
    content {
      type      = "secret_key_reference"
      name      = run_env_variables.value
      reference = ibm_code_engine_secret.app_secrets.name
      key       = run_env_variables.value
    }
  }
  dynamic "run_env_variables" {
    for_each = local.llm_api_key_set && !local.llm_secret_set ? ["LLM_API_KEY"] : []
    content {
      type      = "secret_key_reference"
      name      = run_env_variables.value
      reference = ibm_code_engine_secret.app_secrets.name
      key       = run_env_variables.value
    }
  }
  dynamic "run_env_variables" {
    for_each = concat(local.slack_webhook_set ? ["SLACK_WEBHOOK_URL"] : [], local.teams_webhook_set ? ["TEAMS_WEBHOOK_URL"] : [])
    content {
      type      = "secret_key_reference"
      name      = run_env_variables.value
      reference = ibm_code_engine_secret.app_secrets.name
      key       = run_env_variables.value
    }
  }
  dynamic "run_env_variables" {
    for_each = local.github_token_set ? ["GITHUB_TOKEN"] : []
    content {
      type      = "secret_key_reference"
      name      = run_env_variables.value
      reference = ibm_code_engine_secret.app_secrets.name
      key       = run_env_variables.value
    }
  }
  # Sign-in method: passkey (built in) or app-id.
  run_env_variables {
    type  = "literal"
    name  = "SIGNIN_METHOD"
    value = local.signin_method
  }
}

# The launch link in a secret of its own, because IBM Cloud Projects hides sensitive outputs and can't show them: whoever
# may open this Code Engine project chooses Show there. No app reads it, and the token is in app_secrets already.
resource "ibm_code_engine_secret" "launch_link" {
  project_id = ibm_code_engine_project.this.project_id
  name       = "${local.name_prefix}-launch-link"
  format     = "generic"
  data       = { LAUNCH_LINK = local.launch_link }
}

resource "ibm_iam_trusted_profile_link" "console_ce" {
  profile_id = ibm_iam_trusted_profile.console.id
  cr_type    = "CE"

  link {
    crn            = ibm_code_engine_project.this.crn
    component_name = ibm_code_engine_app.console.name
    component_type = "application"
  }
}

# =============================================================================
# Context-Based Restrictions (CBR - $0 Network Guardrails)
# =============================================================================
resource "ibm_cbr_zone" "console" {
  count       = var.cbr_enforcement_mode != "disabled" ? 1 : 0
  account_id  = local.deployer_account_id
  name        = "${local.name_prefix}-ce-zone"
  description = "Workplane Code Engine project, Schematics, and optional admin IPs allowed to reach the config bucket."

  addresses {
    type = "serviceRef"
    ref {
      account_id       = local.deployer_account_id
      service_name     = "codeengine"
      service_instance = ibm_code_engine_project.this.project_id
    }
  }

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

resource "ibm_cbr_rule" "cos_guard" {
  count            = var.cbr_enforcement_mode != "disabled" ? 1 : 0
  description      = "Restrict the Workplane config bucket to the Code Engine / Schematics / admin zone."
  enforcement_mode = var.cbr_enforcement_mode

  contexts {
    attributes {
      name  = "networkZoneId"
      value = ibm_cbr_zone.console[0].id
    }
  }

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
      value = ibm_cos_bucket.config.bucket_name
    }
  }
}

# =============================================================================
# Self-destruct timer teardown (opt-in: ephemeral_teardown_mode = "warn-only" or "on")
# =============================================================================
# The same image runs as an hourly Code Engine job (APP_ROLE=teardown) under the same trusted profile. It undeploys the
# configurations of projects whose workplane-expires-at tag has passed, through IBM Cloud Projects (never a raw
# Schematics destroy), then tags them workplane-torn-down. Undeploy and tagging use the profile's existing Editor role
# on projects in the Workplane resource group (console_projects); the extra grant below is read-only.
locals {
  teardown_enabled  = var.ephemeral_teardown_mode != "off"
  teardown_job_name = "${local.name_prefix}-teardown"
}

resource "ibm_code_engine_job" "teardown" {
  count                              = local.teardown_enabled ? 1 : 0
  project_id                         = ibm_code_engine_project.this.project_id
  name                               = local.teardown_job_name
  image_reference                    = local.effective_image
  run_as_user                        = 1000
  run_mode                           = "task"
  run_compute_resource_token_enabled = true
  scale_array_spec                   = "0"
  scale_cpu_limit                    = "0.125"
  scale_memory_limit                 = "0.25G"
  scale_max_execution_time           = 900
  scale_retry_limit                  = 0

  run_env_variables {
    type  = "literal"
    name  = "APP_ROLE"
    value = "teardown"
  }
  run_env_variables {
    type  = "literal"
    name  = "EPHEMERAL_TEARDOWN_MODE"
    value = var.ephemeral_teardown_mode
  }
  run_env_variables {
    type  = "literal"
    name  = "TRUSTED_PROFILE_ID"
    value = ibm_iam_trusted_profile.console.id
  }
  run_env_variables {
    type  = "literal"
    name  = "IBM_REGION"
    value = var.region
  }
  run_env_variables {
    type  = "literal"
    name  = "ACCOUNT_ID"
    value = local.deployer_account_id
  }
  run_env_variables {
    type  = "literal"
    name  = "RESOURCE_GROUP_ID"
    value = local.resource_group_id
  }
  # Torn-down projects come off the deploy profile's trust (the job runs as Workplane's own profile, which may update it).
  dynamic "run_env_variables" {
    for_each = var.one_click_deploy_profile ? [ibm_iam_trusted_profile.deploy[0].id] : []
    content {
      type  = "literal"
      name  = "PROJECT_DEPLOY_TRUSTED_PROFILE_ID"
      value = run_env_variables.value
    }
  }
}

resource "ibm_iam_trusted_profile_link" "teardown_ce" {
  count      = local.teardown_enabled ? 1 : 0
  profile_id = ibm_iam_trusted_profile.console.id
  cr_type    = "CE"

  link {
    crn            = ibm_code_engine_project.this.crn
    component_name = ibm_code_engine_job.teardown[0].name
    component_type = "job"
  }
}

# Schematics in the Workplane resource group, where IBM Cloud Projects puts each project's workspaces. Editor and Manager
# are what IBM documents for creating projects (docs: secure-enterprise "Creating a project", Before you begin); the app
# itself only reads: live architecture diagrams (resource types, names and dependencies; Workplane keeps no attribute
# values) and the self-destruct timer's check for resources that may not delete cleanly. Manager covers every workspace
# in the group, not only Workplane's projects: in the account's Default group that includes other teams' workspaces.
# Free (an IAM policy).
resource "ibm_iam_trusted_profile_policy" "teardown_schematics" {
  profile_id  = ibm_iam_trusted_profile.console.id
  description = "Create projects (IBM Cloud Projects sets up Schematics workspaces in the Workplane resource group) and read their state: live architecture diagrams and the self-destruct timer's cleanup check."
  roles       = ["Reader", "Editor", "Manager"]

  resources {
    service           = "schematics"
    resource_group_id = local.resource_group_id
  }
}

moved {
  from = ibm_iam_trusted_profile_policy.teardown_schematics[0]
  to   = ibm_iam_trusted_profile_policy.teardown_schematics
}

# Hourly cron subscription for the job. The IBM provider has no Code Engine cron subscription resource (and the Code
# Engine v2 API has no subscriptions), so this uses the IBM Cloud CLI when it's available; otherwise it prints the one
# command to run and carries on.
resource "terraform_data" "teardown_cron" {
  count = local.teardown_enabled ? 1 : 0

  triggers_replace = {
    job        = ibm_code_engine_job.teardown[0].name
    project_id = ibm_code_engine_project.this.project_id
  }

  provisioner "local-exec" {
    command = <<-EOT
      set -u
      CMD="ibmcloud ce project select --id $CE_PROJECT_ID && ibmcloud ce subscription cron create --name $SUB_NAME --destination-type job --destination $JOB_NAME --schedule '7 * * * *' --time-zone UTC"
      # Only a key the deploy environment already has (IC_API_KEY); Workplane never takes or stores one.
      KEY="$${IC_API_KEY:-}"
      if ! command -v ibmcloud >/dev/null 2>&1 || [ -z "$KEY" ]; then
        echo "WARNING: create the hourly teardown schedule yourself (no IBM Cloud CLI or API key here): $CMD"
        exit 0
      fi
      ibmcloud login --apikey "$KEY" -r "$REGION" -q >/dev/null 2>&1 || { echo "WARNING: IBM Cloud CLI login failed. Run: $CMD"; exit 0; }
      ibmcloud plugin show code-engine >/dev/null 2>&1 || ibmcloud plugin install code-engine -f -q >/dev/null 2>&1
      ibmcloud ce project select --id "$CE_PROJECT_ID" -q >/dev/null 2>&1 || { echo "WARNING: could not select the Code Engine project. Run: $CMD"; exit 0; }
      if ibmcloud ce subscription cron get --name "$SUB_NAME" -q >/dev/null 2>&1; then
        ibmcloud ce subscription cron update --name "$SUB_NAME" --destination "$JOB_NAME" --schedule '7 * * * *' --time-zone UTC -q
      else
        ibmcloud ce subscription cron create --name "$SUB_NAME" --destination-type job --destination "$JOB_NAME" --schedule '7 * * * *' --time-zone UTC -q
      fi || echo "WARNING: could not create the cron subscription. Run: $CMD"
      exit 0
    EOT
    environment = {
      REGION        = var.region
      CE_PROJECT_ID = ibm_code_engine_project.this.project_id
      JOB_NAME      = ibm_code_engine_job.teardown[0].name
      SUB_NAME      = "${local.teardown_job_name}-hourly"
    }
  }
}

# Wake the console once after each deploy so the first agent or person doesn't wait for a cold start (watsonx
# Orchestrate gives an MCP server 30 seconds). Best effort: never fails the deploy.
# IAM changes take a little while to reach every IBM Cloud service, longer on busy accounts. Wait once after the
# trusted profile, its policies and its Code Engine link exist, so the first sign-in and warm-up don't hit 403s.
resource "time_sleep" "iam_propagation" {
  create_duration = "30s"

  triggers = {
    profile = ibm_iam_trusted_profile.console.id
    # An update that adds access waits too, not only a new deployment.
    access = join(",", concat(
      [ibm_iam_trusted_profile_policy.console_resource_group.id, ibm_iam_trusted_profile_policy.teardown_schematics.id],
      ibm_iam_access_group_policy.deploy_catalog[*].id
    ))
  }

  depends_on = [
    ibm_iam_trusted_profile_policy.console_cos,
    ibm_iam_trusted_profile_policy.console_catalog,
    ibm_iam_trusted_profile_policy.console_projects,
    ibm_iam_trusted_profile_policy.console_resource_group,
    ibm_iam_trusted_profile_policy.teardown_schematics,
    ibm_iam_trusted_profile_policy.console_deploy_profile,
    ibm_iam_access_group_policy.deploy_identity,
    ibm_iam_access_group_policy.deploy_group,
    ibm_iam_access_group_policy.deploy_resource_group,
    ibm_iam_access_group_policy.deploy_services,
    ibm_iam_access_group_policy.deploy_catalog,
    ibm_iam_access_group_members.deploy,
    ibm_iam_trusted_profile_link.console_ce
  ]
}

resource "terraform_data" "console_warmup" {
  depends_on = [time_sleep.iam_propagation]

  triggers_replace = {
    image    = local.effective_image
    endpoint = ibm_code_engine_app.console.endpoint
  }

  provisioner "local-exec" {
    command = <<-EOT
      command -v curl >/dev/null 2>&1 || { echo "Skipping warm-up: curl is not available."; exit 0; }
      for i in 1 2 3 4 5 6; do
        if curl -fsS -m 30 -o /dev/null "$CONSOLE_URL/healthz"; then echo "Workplane is awake."; exit 0; fi
        sleep 10
      done
      echo "WARNING: Workplane did not answer /healthz yet; it will start on the first request."
      exit 0
    EOT
    environment = {
      CONSOLE_URL = ibm_code_engine_app.console.endpoint
    }
  }
}

# Optional: register Workplane in watsonx Orchestrate as the remote MCP server "workplane" (auto_register_orchestrate).
# Runs after the warm-up so Orchestrate's 30-second tool import finds Workplane awake. Uses the deployer's IAM access
# (fresh token from IC_API_KEY when present), so Workplane's own trusted profile gets no Orchestrate role. Best effort:
# the script always exits 0 and prints "watsonx Orchestrate registration: ...". The key travels only in the
# provisioner environment (never printed) and on curl's stdin.
resource "terraform_data" "orchestrate_register" {
  count      = local.orchestrate_register ? 1 : 0
  depends_on = [terraform_data.console_warmup]

  triggers_replace = {
    endpoint = ibm_code_engine_app.console.endpoint
    crn      = var.orchestrate_instance_crn
    key      = sha256(local.orchestrate_mcp_key)
    script   = filesha256("${path.module}/scripts/orchestrate-register.sh")
  }

  provisioner "local-exec" {
    interpreter = ["bash", "-c"]
    command     = "bash '${path.module}/scripts/orchestrate-register.sh'"
    environment = {
      ORCHESTRATE_API = local.orchestrate_api_base
      # nonsensitive() only so Terraform shows the script's status line (it would suppress all output otherwise);
      # provisioner environments are never printed, and the script never echoes either value.
      IAM_TOKEN = nonsensitive(local.deployer_iam_token)
      MCP_URL   = "${ibm_code_engine_app.console.endpoint}/mcp"
      MCP_KEY   = nonsensitive(local.orchestrate_mcp_key)
      GUIDE_URL = local.orchestrate_guided_steps
    }
  }
}

# =============================================================================
# Outbound notifications
# =============================================================================
# Direct Slack / Microsoft Teams webhooks are the $0 path: the deploy inputs go in the app's Code Engine secret, and
# URLs an Admin saves in Customize → Notifications go in a separate <prefix>-notify secret that the app reads and writes
# through the public Code Engine API, so a save applies at once (env vars only change with a new revision). Terraform
# never overwrites what the app saved. Code Engine IAM is per project, so the profile gets Writer on this deployment's
# own Code Engine project only.
resource "ibm_code_engine_secret" "notify" {
  project_id = ibm_code_engine_project.this.project_id
  name       = "${local.name_prefix}-notify"
  format     = "generic"
  data       = { WORKPLANE_NOTIFY = "v1" }

  lifecycle {
    ignore_changes = [data]
  }
}

resource "ibm_iam_trusted_profile_policy" "console_notify_secret" {
  profile_id  = ibm_iam_trusted_profile.console.id
  description = "Read and write Workplane's notification secret (Code Engine IAM is per project: this deployment's project only)."
  roles       = ["Writer"]

  resources {
    service              = "codeengine"
    resource_instance_id = ibm_code_engine_project.this.project_id
  }
}

# Optional Event Notifications (event_notifications_mode): auto adopts an active instance in this region, else creates
# a Lite one; existing uses event_notifications_instance_crn. The adopted CRN is captured once (ignore_changes), so a
# later deploy never swaps instances, and an adopted instance is never managed (or deleted) by this configuration.
locals {
  slack_webhook_set = nonsensitive(trimspace(var.slack_webhook_url) != "")
  teams_webhook_set = nonsensitive(trimspace(var.teams_webhook_url) != "")
}

locals {
  en_enabled      = var.event_notifications_mode != "off"
  en_explicit_crn = trimspace(var.event_notifications_instance_crn)
  en_lookup       = var.event_notifications_mode == "auto" && local.en_explicit_crn == ""
  en_service_id   = "ecdb4690-c2d8-11eb-bff1-4f7b9d2dfe41" # event-notifications in the global catalog

  en_candidates = [
    for r in try(jsondecode(data.http.en_instances[0].response_body).resources, []) : r
    if try(r.state, "") == "active" && try(r.region_id, "") == var.region
  ]

  en_adopted_crn = local.en_explicit_crn != "" ? local.en_explicit_crn : try(terraform_data.en_reuse[0].input, "")
  en_create      = local.en_lookup && local.en_adopted_crn == ""
  en_crn         = !local.en_enabled ? "" : (local.en_create ? ibm_resource_instance.event_notifications[0].crn : local.en_adopted_crn)
  en_guid        = try(split(":", local.en_crn)[7], "")
  en_region      = try(split(":", local.en_crn)[5], "")

  # Manager (manage workplane- destinations and topics) on an instance Workplane created, or when the Platform Team
  # allows it (fleet_policy notifications.manageDestinations or the input); otherwise Event Notification Publisher only.
  en_manage = local.en_enabled && (local.en_create || tobool(lookup(local.fleet_policy_defaults, "notifications.manageDestinations", var.event_notifications_manage_destinations)))
}

data "http" "en_instances" {
  count = local.en_lookup ? 1 : 0
  url   = "${local.resource_controller_api}/v2/resource_instances?resource_id=${local.en_service_id}&type=service_instance&limit=100"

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
      error_message = "Could not list Event Notifications instances (Resource Controller HTTP ${self.status_code})."
    }
  }
}

resource "terraform_data" "en_reuse" {
  count = local.en_lookup ? 1 : 0
  input = length(local.en_candidates) > 0 ? local.en_candidates[0].crn : ""

  lifecycle {
    ignore_changes = [input]
  }
}

resource "ibm_resource_instance" "event_notifications" {
  count             = local.en_create ? 1 : 0
  name              = "${local.name_prefix}-event-notifications"
  service           = "event-notifications"
  plan              = "lite"
  location          = var.region
  resource_group_id = local.resource_group_id
  tags              = local.effective_tags
}

# Workplane's API source. No topics, subscriptions or destinations are created here: topics are created lazily by the
# app (manage mode) when an Admin routes an event group to Event Notifications.
resource "ibm_en_source" "workplane" {
  count               = local.en_enabled ? 1 : 0
  instance_guid       = local.en_guid
  name                = "workplane-${local.name_prefix}"
  description         = "Workplane notifications for ${local.clean_team_name}"
  enabled             = true
  store_notifications = false

  lifecycle {
    precondition {
      condition     = local.en_crn != ""
      error_message = "event_notifications_mode is existing, so set event_notifications_instance_crn."
    }
    precondition {
      condition     = local.en_create || local.en_region == var.region
      error_message = "The Event Notifications instance must be in this deployment's region (${var.region})."
    }
  }
}

resource "ibm_iam_trusted_profile_policy" "console_event_notifications" {
  count       = local.en_enabled ? 1 : 0
  profile_id  = ibm_iam_trusted_profile.console.id
  description = local.en_manage ? "Manage workplane- destinations and topics and publish Workplane notifications in Event Notifications." : "Publish Workplane notifications to Event Notifications (Publisher only)."
  roles       = local.en_manage ? ["Manager"] : ["Event Notification Publisher"]

  resources {
    service              = "event-notifications"
    resource_instance_id = local.en_guid
  }
}
