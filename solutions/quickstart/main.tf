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
# Cloud Object Storage (Lite - 25 GB/month free) + Bucket
# =============================================================================
resource "ibm_resource_instance" "cos" {
  count             = local.create_cos_instance ? 1 : 0
  name              = "${local.name_prefix}-cos"
  service           = "cloud-object-storage"
  plan              = "lite"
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
}

# =============================================================================
# IBM watsonx.ai (Runtime Lite + Studio Free-v1 = 300k tokens/month free)
# =============================================================================
module "watsonx_ai" {
  count   = local.create_watsonx_ai ? 1 : 0
  source  = "terraform-ibm-modules/watsonx-ai/ibm"
  version = "2.17.17"

  region                               = var.region
  resource_group_id                    = local.resource_group_id
  resource_tags                        = local.effective_tags
  watsonx_ai_studio_plan               = "free-v1"
  watsonx_ai_runtime_plan              = "lite"
  watsonx_ai_runtime_service_endpoints = "public"
  enable_cos_kms_encryption            = false
  project_name                         = "${local.name_prefix}-watsonx"
  cos_instance_crn                     = local.cos_crn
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

resource "ibm_appid_idp_cloud_directory" "single_user" {
  tenant_id                           = local.appid_guid
  is_active                           = true
  identity_field                      = "email"
  self_service_enabled                = true
  signup_enabled                      = false
  welcome_enabled                     = false
  reset_password_enabled              = true
  reset_password_notification_enabled = false
}

resource "random_password" "admin_password" {
  length           = 20
  special          = true
  override_special = "!@#&*"
  min_lower        = 2
  min_upper        = 2
  min_numeric      = 2
  min_special      = 2
}

resource "ibm_appid_cloud_directory_user" "owner" {
  tenant_id      = local.appid_guid
  display_name   = local.resolved_admin_email
  user_name      = local.resolved_admin_email
  password       = random_password.admin_password.result
  status         = "CONFIRMED"
  create_profile = true

  email {
    value   = local.resolved_admin_email
    primary = true
  }

  depends_on = [ibm_appid_idp_cloud_directory.single_user]
}

# =============================================================================
# IAM Trusted Profile (Compute Resource Identity - Zero Static API Keys)
# =============================================================================
resource "ibm_iam_trusted_profile" "studio" {
  name        = "${local.name_prefix}-ce-profile"
  description = "Zero-secret Trusted Profile assumed by Enterprise Vibes Code Engine app."
}

resource "ibm_iam_trusted_profile_policy" "cos_access" {
  profile_id  = ibm_iam_trusted_profile.studio.id
  description = "Allow Enterprise Vibes Code Engine app to list/read/write site files in COS."
  roles       = ["Content Reader", "Object Writer"]

  resources {
    service              = "cloud-object-storage"
    resource_instance_id = local.cos_guid
  }
}

resource "ibm_iam_trusted_profile_policy" "watsonx_access" {
  count       = var.enable_watsonx_ai && (local.create_watsonx_ai || (var.existing_watsonx_ai_runtime_crn != null && trimspace(var.existing_watsonx_ai_runtime_crn) != "")) ? 1 : 0
  profile_id  = ibm_iam_trusted_profile.studio.id
  description = "Allow Enterprise Vibes Code Engine app to invoke watsonx.ai Runtime."
  roles       = ["Viewer", "Editor"]

  resources {
    service              = "pm-20"
    region               = var.region
    resource_instance_id = local.watsonx_runtime_guid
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
}

resource "random_password" "session_secret" {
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
    INITIAL_HTML_B64    = var.initial_html != null && trimspace(var.initial_html) != "" ? base64encode(var.initial_html) : ""
  }
}

resource "ibm_code_engine_build" "app" {
  count              = var.enable_build_from_source && var.icr_namespace != null ? 1 : 0
  project_id         = ibm_code_engine_project.this.project_id
  name               = "${local.name_prefix}-build"
  source_url         = var.source_repo_url
  source_revision    = var.source_repo_branch
  source_context_dir = "app"
  output_image       = local.effective_image
  output_secret      = "ce-auto-icr-${var.region}"
  strategy_type      = "dockerfile"
}

resource "ibm_code_engine_app" "studio" {
  project_id                         = ibm_code_engine_project.this.project_id
  name                               = "${local.name_prefix}-studio"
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
    name  = "PUBLIC_HOSTED_SITE"
    value = tostring(var.public_hosted_site)
  }
  run_env_variables {
    type  = "literal"
    name  = "CBR_ENFORCEMENT_MODE"
    value = var.cbr_enforcement_mode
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
    name      = "INITIAL_HTML_B64"
    reference = ibm_code_engine_secret.app_secrets.name
    key       = "INITIAL_HTML_B64"
  }
}

# Link Trusted Profile to Code Engine App after app creation (no dependency cycle)
resource "ibm_iam_trusted_profile_link" "studio_ce" {
  profile_id = ibm_iam_trusted_profile.studio.id
  cr_type    = "CE"

  link {
    crn            = ibm_code_engine_project.this.crn
    component_name = ibm_code_engine_app.studio.name
    component_type = "application"
  }
}

# Register Code Engine HTTPS callback URL in App ID
resource "ibm_appid_redirect_urls" "studio" {
  tenant_id = local.appid_guid
  urls = [
    "${ibm_code_engine_app.studio.endpoint}/auth/callback"
  ]
}

# Pre-theme App ID Login Widget to match Enterprise Vibes Clubhouse Carbon dark UI
resource "ibm_appid_theme_color" "clubhouse" {
  tenant_id    = local.appid_guid
  header_color = "#161616"
}

resource "ibm_appid_theme_text" "clubhouse" {
  tenant_id = local.appid_guid
  tab_title = "Enterprise Vibes Clubhouse — Sign In"
  footnote  = "Private single-user studio · Powered by IBM Cloud App ID"
}

resource "terraform_data" "appid_theme_logo" {
  triggers_replace = {
    tenant_id = local.appid_guid
    logo_sha  = filesha256("${path.module}/logo.png")
  }

  provisioner "local-exec" {
    command = "curl -fsS -X POST \"https://${var.region}.appid.cloud.ibm.com/management/v4/${local.appid_guid}/config/ui/media?mediaType=logo\" -H \"Authorization: $IAM_TOKEN\" -F \"file=@${path.module}/logo.png;type=image/png\" >/dev/null"
    environment = {
      IAM_TOKEN = data.ibm_iam_auth_token.deployer.iam_access_token
    }
  }

  depends_on = [ibm_appid_theme_color.clubhouse]
}

# =============================================================================
# Context-Based Restrictions (CBR - Free Platform Guardrails)
# =============================================================================
resource "ibm_cbr_zone" "code_engine_and_admin" {
  account_id  = local.deployer_account_id
  name        = "${local.name_prefix}-ce-zone"
  description = "Allows Enterprise Vibes Code Engine project (and optional admin IPs) to reach COS."

  addresses {
    type = "serviceRef"
    ref {
      account_id       = local.deployer_account_id
      service_name     = "codeengine"
      service_instance = ibm_code_engine_project.this.project_id
    }
  }

  dynamic "addresses" {
    for_each = var.allowed_admin_ips
    content {
      type  = can(regex("-", addresses.value)) ? "ipRange" : "ipAddress"
      value = addresses.value
    }
  }
}

resource "ibm_cbr_rule" "cos_guard" {
  description      = "Restrict Cloud Object Storage access to the Enterprise Vibes Code Engine zone."
  enforcement_mode = var.cbr_enforcement_mode

  contexts {
    attributes {
      name  = "networkZoneId"
      value = ibm_cbr_zone.code_engine_and_admin.id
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
  }
}
