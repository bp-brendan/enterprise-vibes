variable "ibmcloud_api_key" {
  type        = string
  description = "IBM Cloud API key. Leave empty when IBM Cloud Projects supplies authorization (or set IC_API_KEY)."
  default     = null
  sensitive   = true
}

variable "prefix" {
  type        = string
  description = "Short prefix for resource names. A random 4-character suffix is added, so the template deploys more than once per account."
  default     = "squad-svc"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{0,14}[a-z0-9]$", var.prefix))
    error_message = "prefix must start with a lowercase letter and be 2-16 lowercase letters, digits or hyphens."
  }
}

variable "region" {
  type        = string
  description = "Region for Code Engine and the bucket. Pick the one your data residency rules require."
  default     = "us-south"

  validation {
    condition     = contains(["us-south", "us-east", "ca-tor", "br-sao", "eu-de", "eu-gb", "eu-es", "jp-tok", "jp-osa", "au-syd"], var.region)
    error_message = "region must be a Code Engine region: us-south, us-east, ca-tor, br-sao, eu-de, eu-gb, eu-es, jp-tok, jp-osa or au-syd."
  }
}

variable "resource_group_name" {
  type        = string
  description = "Resource group to deploy into. Empty uses the account's default group. Workplane projects usually pass the team's group."
  default     = ""
  nullable    = false
}

variable "existing_cos_instance_crn" {
  type        = string
  description = "Optional Object Storage instance CRN. Empty reuses the account's Lite instance if there is one, else creates one (Lite allows one per account)."
  default     = ""
  nullable    = false
}

variable "app_image" {
  type        = string
  description = "Container image for the app. The default is IBM's public Code Engine sample; replace it with your own."
  default     = "icr.io/codeengine/helloworld"
}

variable "squad" {
  type        = string
  description = "Squad that owns the service, added as the squad:<name> tag."
  default     = "squad-a"

  validation {
    condition     = can(regex("^[a-z0-9][a-z0-9-]{0,30}$", var.squad))
    error_message = "squad must be 1-31 lowercase letters, digits or hyphens."
  }
}

variable "data_classification" {
  type        = string
  description = "Data classification tag for the service and its bucket (data:<value>)."
  default     = "internal"

  validation {
    condition     = contains(["public", "internal", "confidential", "restricted"], var.data_classification)
    error_message = "data_classification must be public, internal, confidential or restricted."
  }
}

variable "cbr_enforcement_mode" {
  type        = string
  description = "Context-based restriction on the bucket ($0): \"report\" (default) logs access from outside the Code Engine project, \"enabled\" blocks it, \"disabled\" adds no rule."
  default     = "report"

  validation {
    condition     = contains(["enabled", "report", "disabled"], var.cbr_enforcement_mode)
    error_message = "cbr_enforcement_mode must be enabled, report or disabled."
  }
}
