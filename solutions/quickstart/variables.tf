variable "ibmcloud_api_key" {
  type        = string
  description = "IBM Cloud API key used to deploy resources. Optional when deploying via IBM Cloud Projects authentication or IC_API_KEY."
  default     = null
  sensitive   = true
}

variable "prefix" {
  type        = string
  description = "Short prefix applied to provisioned Enterprise Vibes resources (a unique 4-character suffix is appended automatically to prevent naming collisions)."
  default     = "evibes"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{0,14}[a-z0-9]$", var.prefix)) && !can(regex("--", var.prefix))
    error_message = "prefix must begin with a lowercase letter, contain only lowercase letters, digits, or single hyphens '-', and be 2-16 characters long."
  }
}

variable "region" {
  type        = string
  description = "IBM Cloud region supporting Code Engine, Cloud Object Storage, App ID, and watsonx.ai."
  default     = "us-south"

  validation {
    condition     = contains(["us-south", "eu-de", "eu-gb", "jp-tok", "ca-tor", "au-syd"], var.region)
    error_message = "region must be one of: us-south, eu-de, eu-gb, jp-tok, ca-tor, au-syd."
  }
}

variable "admin_email" {
  type        = string
  description = "Optional email for the single authorized Studio user in App ID. Leave blank to auto-detect from the deploying IBM Cloud user's IAM token."
  default     = null
}

variable "public_hosted_site" {
  type        = bool
  description = "When true, the hosted static site (/site/) is publicly shareable while /studio remains locked behind App ID. Set false to lock /site/ to the owner too."
  default     = true
}

variable "enable_watsonx_ai" {
  type        = bool
  description = "Provision or bind IBM watsonx.ai (Lite Runtime + Free Studio, 300k tokens/month) for in-browser Granite vibe coding."
  default     = true
}

variable "initial_html" {
  type        = string
  description = "Optional HTML or HTML+CSS snippet to host and preview immediately on first load. Leave blank to start with the Enterprise Vibes starter template."
  default     = null
}

variable "existing_resource_group_name" {
  type        = string
  description = "Optional existing IBM Cloud Resource Group name. Leave null to auto-create a dedicated resource group."
  default     = null
}

variable "resource_tags" {
  type        = list(string)
  description = "IBM Cloud resource tags applied to provisioned instances."
  default     = ["app:enterprise-vibes", "managed-by:ibm-cloud-projects"]
}

variable "app_image_reference" {
  type        = string
  description = "Container image reference for the Enterprise Vibes Code Engine app."
  default     = "ghcr.io/bp-brendan/enterprise-vibes:latest"
}

variable "enable_build_from_source" {
  type        = bool
  description = "Optionally create a Code Engine build targeting IBM Cloud Container Registry (Lite) with automatic Vulnerability Advisor CVE scanning."
  default     = false
}

variable "source_repo_url" {
  type        = string
  description = "Git repository URL used when enable_build_from_source is true."
  default     = "https://github.com/bp-brendan/enterprise-vibes"
}

variable "source_repo_branch" {
  type        = string
  description = "Git branch or tag used when enable_build_from_source is true."
  default     = "main"
}

variable "icr_namespace" {
  type        = string
  description = "IBM Cloud Container Registry namespace (required only if enable_build_from_source is true)."
  default     = null
}

variable "watsonx_ai_model_id" {
  type        = string
  description = "Default IBM Granite foundation model ID used by the Vibe Coding Assistant."
  default     = "ibm/granite-3-3-8b-instruct"
}

variable "existing_cos_instance_crn" {
  type        = string
  description = "Optional CRN of an existing Cloud Object Storage instance (useful if the account already uses its 1 Lite COS instance)."
  default     = null
}

variable "existing_appid_instance_crn" {
  type        = string
  description = "Optional CRN of an existing App ID instance (useful if the account already uses its 1 Lite App ID instance)."
  default     = null
}

variable "existing_watsonx_ai_project_id" {
  type        = string
  description = "Optional existing watsonx.ai project ID to reuse instead of creating a new Lite project."
  default     = null
}

variable "existing_watsonx_ai_runtime_crn" {
  type        = string
  description = "Optional CRN of an existing watsonx.ai Runtime (pm-20) instance paired with existing_watsonx_ai_project_id."
  default     = null
}

variable "cbr_enforcement_mode" {
  type        = string
  description = "Context-Based Restrictions (CBR) rule mode for Cloud Object Storage: 'report' (audit only, safe default), 'enabled' (strict), or 'disabled'."
  default     = "report"

  validation {
    condition     = contains(["report", "enabled", "disabled"], var.cbr_enforcement_mode)
    error_message = "cbr_enforcement_mode must be one of: report, enabled, disabled."
  }
}

variable "allowed_admin_ips" {
  type        = list(string)
  description = "Optional list of IPv4 addresses or CIDR/ranges (e.g. '203.0.113.10' or '203.0.113.0-203.0.113.255') allowed in the CBR zone alongside Code Engine."
  default     = []
}

variable "project_environment" {
  type        = string
  description = "IBM Cloud Projects target environment label applied to resource tags and the Studio management posture view."
  default     = "production"

  validation {
    condition     = contains(["development", "staging", "production"], var.project_environment)
    error_message = "project_environment must be one of: development, staging, production."
  }
}

variable "project_id" {
  type        = string
  description = "Optional IBM Cloud Project ID managing this deployment (enables project resource tagging and direct Project console link in the Studio UI)."
  default     = null
}

variable "provider_visibility" {
  type        = string
  description = "IBM Cloud provider API endpoint visibility used by IBM Cloud Projects / Schematics."
  default     = "public"

  validation {
    condition     = contains(["public", "private"], var.provider_visibility)
    error_message = "provider_visibility must be one of: public, private."
  }
}
