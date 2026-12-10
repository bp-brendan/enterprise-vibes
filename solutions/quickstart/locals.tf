data "ibm_iam_auth_token" "deployer" {}

locals {
  name_prefix = "${var.prefix}-${random_string.suffix.result}"

  # Decode deploying IAM access token JWT payload to infer email & account_id automatically
  jwt_parts       = split(".", data.ibm_iam_auth_token.deployer.iam_access_token)
  jwt_payload_b64 = length(local.jwt_parts) > 1 ? local.jwt_parts[1] : ""
  jwt_pad_len     = (4 - length(local.jwt_payload_b64) % 4) % 4
  jwt_b64_std     = replace(replace("${local.jwt_payload_b64}${substr("===", 0, local.jwt_pad_len)}", "-", "+"), "_", "/")
  jwt_claims      = jsondecode(local.jwt_payload_b64 != "" ? base64decode(local.jwt_b64_std) : "{}")

  deployer_email      = try(local.jwt_claims["email"], null)
  deployer_account_id = try(local.jwt_claims["account"]["bss"], "")

  resolved_admin_email = coalesce(
    var.admin_email != null && trimspace(var.admin_email) != "" ? trimspace(var.admin_email) : null,
    local.deployer_email != null && trimspace(local.deployer_email) != "" ? trimspace(local.deployer_email) : null,
    "owner@enterprise-vibes.local"
  )

  resource_group_id = var.existing_resource_group_name != null && trimspace(var.existing_resource_group_name) != "" ? data.ibm_resource_group.existing[0].id : ibm_resource_group.new[0].id

  # Cloud Object Storage resolution
  create_cos_instance = var.existing_cos_instance_crn == null || trimspace(var.existing_cos_instance_crn) == ""
  cos_crn             = local.create_cos_instance ? ibm_resource_instance.cos[0].id : var.existing_cos_instance_crn
  cos_guid            = local.create_cos_instance ? ibm_resource_instance.cos[0].guid : split(":", var.existing_cos_instance_crn)[7]
  cos_endpoint        = "https://s3.${var.region}.cloud-object-storage.appdomain.cloud"

  # App ID resolution
  create_appid_instance = var.existing_appid_instance_crn == null || trimspace(var.existing_appid_instance_crn) == ""
  appid_guid            = local.create_appid_instance ? ibm_resource_instance.appid[0].guid : split(":", var.existing_appid_instance_crn)[7]

  # watsonx.ai resolution
  create_watsonx_ai    = var.enable_watsonx_ai && (var.existing_watsonx_ai_project_id == null || trimspace(var.existing_watsonx_ai_project_id) == "")
  watsonx_project_id   = var.enable_watsonx_ai ? (local.create_watsonx_ai ? module.watsonx_ai[0].watsonx_ai_project_id : var.existing_watsonx_ai_project_id) : ""
  watsonx_runtime_guid = var.enable_watsonx_ai ? (local.create_watsonx_ai ? module.watsonx_ai[0].watsonx_ai_runtime_guid : (var.existing_watsonx_ai_runtime_crn != null ? split(":", var.existing_watsonx_ai_runtime_crn)[7] : "")) : ""
  watsonx_url          = "https://${var.region}.ml.cloud.ibm.com"

  # ICR endpoint mapping for optional build-from-source
  icr_region_map = {
    "us-south" = "us.icr.io"
    "eu-de"    = "de.icr.io"
    "eu-gb"    = "uk.icr.io"
    "jp-tok"   = "jp.icr.io"
    "ca-tor"   = "ca.icr.io"
    "au-syd"   = "au.icr.io"
  }
  effective_tags = distinct(concat(
    var.resource_tags,
    ["env:${var.project_environment}"],
    var.project_id != null && trimspace(var.project_id) != "" ? ["ibm-project:${trimspace(var.project_id)}"] : []
  ))
  project_console_url = var.project_id != null && trimspace(var.project_id) != "" ? "https://cloud.ibm.com/projects/${trimspace(var.project_id)}" : "https://cloud.ibm.com/projects"

  icr_registry_host = lookup(local.icr_region_map, var.region, "us.icr.io")
  effective_image   = var.enable_build_from_source && var.icr_namespace != null ? "${local.icr_registry_host}/${var.icr_namespace}/${local.name_prefix}:latest" : var.app_image_reference
}
