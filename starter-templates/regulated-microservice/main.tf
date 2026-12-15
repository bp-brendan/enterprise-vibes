# Regulated squad microservice: the pattern a squad copies for a service that handles internal or regulated data.
#   app layer      Code Engine app on a private endpoint only (no public URL), scale to zero
#   data layer     its own Object Storage bucket, encrypted at rest by default, emptied on destroy
#   security layer a trusted profile with Writer on that bucket only (no API keys) and a context-based
#                  restriction so only the Code Engine project reaches the bucket
# Each resource carries a workplane:layer:<layer> tag, so Workplane, Projects and audits can group what a squad runs
# by layer, plus squad:<name> and data:<classification>. Everything is on $0 plans; idle costs nothing.

resource "random_string" "suffix" {
  length  = 4
  special = false
  upper   = false
}

locals {
  name        = "${var.prefix}-${random_string.suffix.result}"
  common_tags = ["starter:regulated-microservice", "squad:${var.squad}", "data:${var.data_classification}"]
  layer_tags = {
    app      = concat(local.common_tags, ["workplane:layer:app"])
    data     = concat(local.common_tags, ["workplane:layer:data"])
    security = concat(local.common_tags, ["workplane:layer:security"])
  }

  # Object Storage Lite allows one instance per account: reuse an active one (see the lookup below).
  cos_lite_plan = "2fdf0c08-2d32-4f46-84b5-32e0c92fffd8"
  cos_found = var.existing_cos_instance_crn != "" ? [] : [
    for r in try(jsondecode(data.http.cos_lite[0].response_body).resources, []) : r.crn if try(r.state, "") == "active"
  ]
  cos_crn  = var.existing_cos_instance_crn != "" ? var.existing_cos_instance_crn : (try(terraform_data.cos_reuse[0].input, "") != "" ? terraform_data.cos_reuse[0].input : ibm_resource_instance.cos[0].id)
  cos_guid = split(":", local.cos_crn)[7]
}

data "ibm_resource_group" "target" {
  name       = var.resource_group_name != "" ? var.resource_group_name : null
  is_default = var.resource_group_name == "" ? true : null
}

data "ibm_iam_account_settings" "this" {}

data "ibm_iam_auth_token" "deployer" {}

data "http" "cos_lite" {
  count = var.existing_cos_instance_crn == "" ? 1 : 0
  url   = "https://resource-controller.cloud.ibm.com/v2/resource_instances?resource_plan_id=${local.cos_lite_plan}&type=service_instance&limit=100"

  request_headers = {
    Accept        = "application/json"
    Authorization = data.ibm_iam_auth_token.deployer.iam_access_token
  }

  lifecycle {
    postcondition {
      condition     = self.status_code == 200
      error_message = "Couldn't check for an existing Object Storage Lite instance (HTTP ${self.status_code}). Set existing_cos_instance_crn instead."
    }
  }
}

# The first answer sticks, so the instance this template creates is never mistaken for one to reuse later.
resource "terraform_data" "cos_reuse" {
  count = var.existing_cos_instance_crn == "" ? 1 : 0
  input = length(local.cos_found) > 0 ? local.cos_found[0] : ""

  lifecycle {
    ignore_changes = [input]
  }
}

# --- Data layer -------------------------------------------------------------------------------------------------

resource "ibm_resource_instance" "cos" {
  count             = var.existing_cos_instance_crn == "" && try(terraform_data.cos_reuse[0].input, "") == "" ? 1 : 0
  name              = "${local.name}-cos"
  service           = "cloud-object-storage"
  plan              = "lite"
  location          = "global"
  resource_group_id = data.ibm_resource_group.target.id
  tags              = local.layer_tags.data
}

resource "ibm_cos_bucket" "data" {
  bucket_name          = "${local.name}-data"
  resource_instance_id = local.cos_crn
  region_location      = var.region
  storage_class        = "smart"
  # Empty the bucket on destroy, so undeploy (and Workplane's self-destruct timer) always succeeds.
  force_delete = true
}

resource "ibm_resource_tag" "bucket" {
  resource_id = ibm_cos_bucket.data.crn
  tags        = local.layer_tags.data
}

# --- App layer --------------------------------------------------------------------------------------------------

resource "ibm_code_engine_project" "this" {
  name              = "${local.name}-ce"
  resource_group_id = data.ibm_resource_group.target.id
}

resource "ibm_resource_tag" "project" {
  resource_id = ibm_code_engine_project.this.crn
  tags        = local.layer_tags.app
}

resource "ibm_code_engine_app" "service" {
  project_id                         = ibm_code_engine_project.this.project_id
  name                               = "${local.name}-svc"
  image_reference                    = var.app_image
  image_port                         = 8080
  run_compute_resource_token_enabled = true
  # Private endpoint only: reachable from the IBM Cloud private network and the project, never the internet.
  managed_domain_mappings = "local_private"
  scale_min_instances     = 0
  scale_max_instances     = 2
  scale_cpu_limit         = "0.25"
  scale_memory_limit      = "0.5G"

  run_env_variables {
    type  = "literal"
    name  = "TRUSTED_PROFILE_ID"
    value = ibm_iam_trusted_profile.service.id
  }
  run_env_variables {
    type  = "literal"
    name  = "COS_BUCKET"
    value = ibm_cos_bucket.data.bucket_name
  }
  run_env_variables {
    type  = "literal"
    name  = "COS_ENDPOINT"
    value = "https://s3.direct.${var.region}.cloud-object-storage.appdomain.cloud"
  }
}

# --- Security layer ---------------------------------------------------------------------------------------------

resource "ibm_iam_trusted_profile" "service" {
  name        = "${local.name}-svc"
  description = "Identity of the ${local.name} service (${join(", ", local.layer_tags.security)}): its bucket only. No API keys."
}

resource "ibm_iam_trusted_profile_policy" "bucket" {
  profile_id  = ibm_iam_trusted_profile.service.id
  description = "Read and write the service's own bucket, nothing else."
  roles       = ["Writer"]

  resources {
    service              = "cloud-object-storage"
    resource_instance_id = local.cos_guid
    resource_type        = "bucket"
    resource             = ibm_cos_bucket.data.bucket_name
  }
}

resource "ibm_iam_trusted_profile_link" "service" {
  profile_id = ibm_iam_trusted_profile.service.id
  cr_type    = "CE"

  link {
    crn            = ibm_code_engine_project.this.crn
    component_name = ibm_code_engine_app.service.name
    component_type = "application"
  }
}

resource "ibm_cbr_zone" "service" {
  count       = var.cbr_enforcement_mode != "disabled" ? 1 : 0
  account_id  = data.ibm_iam_account_settings.this.account_id
  name        = "${local.name}-zone"
  description = "The ${local.name} Code Engine project and Schematics (for deploys), the only callers allowed to reach its bucket."

  addresses {
    type = "serviceRef"
    ref {
      account_id       = data.ibm_iam_account_settings.this.account_id
      service_name     = "codeengine"
      service_instance = ibm_code_engine_project.this.project_id
    }
  }

  addresses {
    type = "serviceRef"
    ref {
      account_id   = data.ibm_iam_account_settings.this.account_id
      service_name = "schematics"
    }
  }
}

resource "ibm_cbr_rule" "bucket" {
  count            = var.cbr_enforcement_mode != "disabled" ? 1 : 0
  description      = "Only the ${local.name} zone may reach bucket ${ibm_cos_bucket.data.bucket_name} (workplane:layer:security)."
  enforcement_mode = var.cbr_enforcement_mode

  contexts {
    attributes {
      name  = "networkZoneId"
      value = ibm_cbr_zone.service[0].id
    }
  }

  resources {
    attributes {
      name  = "accountId"
      value = data.ibm_iam_account_settings.this.account_id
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
      value = ibm_cos_bucket.data.bucket_name
    }
  }
}
