variable "ibmcloud_api_key" {
  type        = string
  description = "IBM Cloud API key used to deploy resources. Optional when deploying via IBM Cloud Projects authentication or IC_API_KEY."
  default     = null
  sensitive   = true
}

variable "prefix" {
  type        = string
  description = "Short prefix applied to provisioned Team Console resources (a unique 4-character suffix is appended automatically)."
  default     = "teamcon"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{0,14}[a-z0-9]$", var.prefix)) && !can(regex("--", var.prefix))
    error_message = "prefix must begin with a lowercase letter, contain only lowercase letters, digits, or single hyphens '-', and be 2-16 characters long."
  }
}

variable "team_name" {
  type        = string
  description = "Display name of the team workspace (used for the console header, Private Catalog label, and Users/Admins IAM Access Groups)."
  default     = "Team Console"

  validation {
    condition     = length(trimspace(var.team_name)) >= 2 && length(trimspace(var.team_name)) <= 48
    error_message = "team_name must be 2 to 48 characters."
  }
}

variable "region" {
  type        = string
  description = "IBM Cloud region for regional resources (Code Engine, App ID, COS bucket, watsonx.ai Lite)."
  default     = "us-south"

  validation {
    condition     = contains(["us-south", "eu-de", "eu-gb", "jp-tok", "au-syd"], var.region)
    error_message = "region must be one of: us-south, eu-de, eu-gb, jp-tok, au-syd."
  }
}

variable "admin_emails" {
  type        = list(string)
  description = "Optional list of Admin email addresses seeded into both Users and Admins IAM Access Groups (the deploying IAM user email is added automatically when available)."
  default     = []
}

variable "existing_resource_group_name" {
  type        = string
  description = "Optional existing IBM Cloud Resource Group name. Leave null to auto-create a dedicated resource group."
  default     = null
}

variable "resource_tags" {
  type        = list(string)
  description = "IBM Cloud resource tags applied to provisioned resources."
  default     = ["app:team-console", "managed-by:ibm-cloud-projects"]
}

variable "app_image_reference" {
  type        = string
  description = "Container image for the Team Console Code Engine app."
  default     = "ghcr.io/bp-brendan/enterprise-vibes/team-console:v2.2.4"
}

variable "enable_watsonx_ai" {
  type        = bool
  description = "Provision or reuse IBM watsonx.ai (Lite Runtime + Free Studio, 300k tokens/month) for Team Assistant."
  default     = true
}

variable "watsonx_ai_model_id" {
  type        = string
  description = "Default watsonx.ai chat model for Team Assistant."
  default     = "ibm/granite-4-h-small"
}

variable "auto_reuse_lite_instances" {
  type        = bool
  description = "When true (default), automatically detects and reuses existing active Lite COS and watsonx.ai instances in the account."
  default     = true
}

variable "existing_cos_instance_crn" {
  type        = string
  description = "Optional CRN of an existing Cloud Object Storage instance."
  default     = null
}

variable "existing_appid_instance_crn" {
  type        = string
  description = "Optional CRN of an existing App ID instance."
  default     = null
}

variable "existing_watsonx_ai_project_id" {
  type        = string
  description = "Optional existing watsonx.ai project ID to reuse instead of creating a new one."
  default     = null
}

variable "existing_watsonx_ai_runtime_crn" {
  type        = string
  description = "Optional CRN of an existing Lite watsonx.ai Runtime instance (use with existing_watsonx_ai_project_id)."
  default     = null
}

variable "owner_signin" {
  type        = string
  description = "App ID sign-in methods enabled: 'both' (Google + email/password), 'google', or 'password'."
  default     = "both"

  validation {
    condition     = contains(["password", "google", "both"], var.owner_signin)
    error_message = "owner_signin must be one of: password, google, both."
  }
}

variable "sso_display_name" {
  type        = string
  description = "Display name of the Company SSO (SAML 2.0) button shown on the sign-in screen."
  default     = "Company SSO"
  nullable    = false
}

variable "sso_idp_metadata_xml" {
  type        = string
  description = "Your identity provider's SAML 2.0 metadata XML document. Leave empty to disable Company SSO."
  default     = ""
  nullable    = false
}

variable "sso_idp_entity_id" {
  type        = string
  description = "Optional SAML identity provider entity ID (alternative or override to sso_idp_metadata_xml)."
  default     = ""
  nullable    = false
}

variable "sso_idp_sign_in_url" {
  type        = string
  description = "Optional SAML identity provider HTTPS single sign-on URL."
  default     = ""
  nullable    = false
}

variable "sso_idp_signing_certificate" {
  type        = string
  description = "Optional SAML identity provider PEM signing certificate."
  default     = ""
  nullable    = false
}

variable "cbr_enforcement_mode" {
  type        = string
  description = "Context-Based Restrictions (CBR) rule enforcement mode on the Team Console COS bucket: 'disabled', 'report', or 'enabled'."
  default     = "disabled"

  validation {
    condition     = contains(["disabled", "report", "enabled"], var.cbr_enforcement_mode)
    error_message = "cbr_enforcement_mode must be one of: disabled, report, enabled."
  }
}

variable "enable_invites" {
  type        = bool
  description = "When true (default), Admins can invite people into the IBM Cloud account from Team Console. When false, the console can only add people already in the account, and its user-management access drops from Editor to Viewer."
  default     = true
}

variable "allowed_admin_ips" {
  type        = list(string)
  description = "Optional IPv4 addresses, CIDR subnets, or IP ranges allowed in the CBR zone alongside Code Engine and Schematics."
  default     = []
}

variable "project_environment" {
  type        = string
  description = "IBM Cloud Projects environment label applied to resource tags."
  default     = "production"

  validation {
    condition     = contains(["development", "staging", "production"], var.project_environment)
    error_message = "project_environment must be one of: development, staging, production."
  }
}

variable "project_id" {
  type        = string
  description = "Optional IBM Cloud Project ID managing this deployment."
  default     = null
}

variable "provider_visibility" {
  type        = string
  description = "IBM Cloud provider API endpoint visibility ('public' or 'private')."
  default     = "public"

  validation {
    condition     = contains(["public", "private"], var.provider_visibility)
    error_message = "provider_visibility must be one of: public, private."
  }
}
