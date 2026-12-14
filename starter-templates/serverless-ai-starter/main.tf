# $0 Serverless AI starter: a scale-to-zero Code Engine app that reads and writes one Object Storage bucket and calls
# watsonx.ai, using a trusted profile instead of an API key. Every service is on a free (Lite) plan, so an idle
# deployment costs nothing. Thin on purpose: copy it, then replace app_image with your own app.

resource "random_string" "suffix" {
  length  = 4
  special = false
  upper   = false
}

locals {
  name = "${var.prefix}-${random_string.suffix.result}"

  # Lite plan IDs (Resource Controller). Lite allows one instance per account (watsonx.ai: per region), so a
  # second deployment in a used account reuses the first one's instance instead of failing.
  lite_plans = {
    cos        = "2fdf0c08-2d32-4f46-84b5-32e0c92fffd8" # cloud-object-storage "lite"
    wx_runtime = "3f6acf43-ede8-413a-ac69-f8af3bb0cbfe" # pm-20 "lite"
  }
  lite_lookups = merge(
    var.existing_cos_instance_crn == "" ? { cos = local.lite_plans.cos } : {},
    var.existing_watsonx_ai_runtime_crn == "" ? { wx_runtime = local.lite_plans.wx_runtime } : {}
  )
  lite_found = {
    for k, v in data.http.lite : k => [
      for r in try(jsondecode(v.response_body).resources, []) : r.crn
      if try(r.state, "") == "active" && (k == "cos" || try(r.region_id, "") == var.region)
    ]
  }

  cos_crn  = var.existing_cos_instance_crn != "" ? var.existing_cos_instance_crn : (try(terraform_data.lite_reuse["cos"].input, "") != "" ? terraform_data.lite_reuse["cos"].input : ibm_resource_instance.cos[0].id)
  cos_guid = split(":", local.cos_crn)[7]
  wx_crn   = var.existing_watsonx_ai_runtime_crn != "" ? var.existing_watsonx_ai_runtime_crn : (try(terraform_data.lite_reuse["wx_runtime"].input, "") != "" ? terraform_data.lite_reuse["wx_runtime"].input : ibm_resource_instance.watsonx_ai[0].id)
  wx_guid  = split(":", local.wx_crn)[7]
}

data "ibm_resource_group" "target" {
  name       = var.resource_group_name != "" ? var.resource_group_name : null
  is_default = var.resource_group_name == "" ? true : null
}

data "ibm_iam_auth_token" "deployer" {}

data "http" "lite" {
  for_each = local.lite_lookups
  url      = "https://resource-controller.cloud.ibm.com/v2/resource_instances?resource_plan_id=${each.value}&type=service_instance&limit=100"

  request_headers = {
    Accept        = "application/json"
    Authorization = data.ibm_iam_auth_token.deployer.iam_access_token
  }

  lifecycle {
    postcondition {
      condition     = self.status_code == 200
      error_message = "Couldn't check for existing Lite instances (HTTP ${self.status_code}). Give the deployer Viewer on the account's resources, or set existing_cos_instance_crn and existing_watsonx_ai_runtime_crn."
    }
  }
}

# The first answer sticks, so the instance this template creates is never mistaken for one to reuse on the next plan.
resource "terraform_data" "lite_reuse" {
  for_each = local.lite_lookups
  input    = length(local.lite_found[each.key]) > 0 ? local.lite_found[each.key][0] : ""

  lifecycle {
    ignore_changes = [input]
  }
}

# --- Data: Object Storage (Lite) ---------------------------------------------------------------------------------

resource "ibm_resource_instance" "cos" {
  count             = var.existing_cos_instance_crn == "" && try(terraform_data.lite_reuse["cos"].input, "") == "" ? 1 : 0
  name              = "${local.name}-cos"
  service           = "cloud-object-storage"
  plan              = "lite"
  location          = "global"
  resource_group_id = data.ibm_resource_group.target.id
  tags              = var.resource_tags
}

resource "ibm_cos_bucket" "data" {
  bucket_name          = "${local.name}-data"
  resource_instance_id = local.cos_crn
  region_location      = var.region
  storage_class        = "smart"
  # Empty the bucket on destroy, so undeploy (and Teamspace's self-destruct timer) always succeeds.
  force_delete = true
}

# --- AI: watsonx.ai Runtime (Lite) -------------------------------------------------------------------------------

resource "ibm_resource_instance" "watsonx_ai" {
  count             = var.existing_watsonx_ai_runtime_crn == "" && try(terraform_data.lite_reuse["wx_runtime"].input, "") == "" ? 1 : 0
  name              = "${local.name}-watsonx-ai"
  service           = "pm-20"
  plan              = "lite"
  location          = var.region
  resource_group_id = data.ibm_resource_group.target.id
  tags              = var.resource_tags
}

# --- Identity: a trusted profile scoped to this bucket and this watsonx.ai instance -----------------------------

resource "ibm_iam_trusted_profile" "app" {
  name        = "${local.name}-app"
  description = "Identity of the ${local.name} Code Engine app: its bucket and watsonx.ai only. No API keys."
}

resource "ibm_iam_trusted_profile_policy" "bucket" {
  profile_id  = ibm_iam_trusted_profile.app.id
  description = "Read and write the app's own bucket."
  roles       = ["Writer"]

  resources {
    service              = "cloud-object-storage"
    resource_instance_id = local.cos_guid
    resource_type        = "bucket"
    resource             = ibm_cos_bucket.data.bucket_name
  }
}

resource "ibm_iam_trusted_profile_policy" "watsonx_ai" {
  profile_id  = ibm_iam_trusted_profile.app.id
  description = "Call watsonx.ai Runtime (inference)."
  roles       = ["Viewer", "Writer"]

  resources {
    service              = "pm-20"
    region               = var.region
    resource_instance_id = local.wx_guid
  }
}

# --- App: Code Engine, scale to zero ------------------------------------------------------------------------------

resource "ibm_code_engine_project" "this" {
  name              = "${local.name}-ce"
  resource_group_id = data.ibm_resource_group.target.id
}

resource "ibm_code_engine_app" "app" {
  project_id                         = ibm_code_engine_project.this.project_id
  name                               = "${local.name}-app"
  image_reference                    = var.app_image
  image_port                         = 8080
  run_compute_resource_token_enabled = true
  scale_min_instances                = 0 # scale to zero: no charge while idle
  scale_max_instances                = 1
  scale_cpu_limit                    = "0.25"
  scale_memory_limit                 = "0.5G"

  run_env_variables {
    type  = "literal"
    name  = "TRUSTED_PROFILE_ID"
    value = ibm_iam_trusted_profile.app.id
  }
  run_env_variables {
    type  = "literal"
    name  = "COS_BUCKET"
    value = ibm_cos_bucket.data.bucket_name
  }
  run_env_variables {
    type  = "literal"
    name  = "COS_ENDPOINT"
    value = "https://s3.${var.region}.cloud-object-storage.appdomain.cloud"
  }
  run_env_variables {
    type  = "literal"
    name  = "WATSONX_URL"
    value = "https://${var.region}.ml.cloud.ibm.com"
  }
}

# The app exchanges its Code Engine compute-resource token for this profile's IAM token at runtime.
resource "ibm_iam_trusted_profile_link" "app" {
  profile_id = ibm_iam_trusted_profile.app.id
  cr_type    = "CE"

  link {
    crn            = ibm_code_engine_project.this.crn
    component_name = ibm_code_engine_app.app.name
    component_type = "application"
  }
}
