variable "ibmcloud_api_key" {
  type        = string
  description = "IBM Cloud API key. Leave empty when IBM Cloud Projects supplies authorization (or set IC_API_KEY)."
  default     = null
  sensitive   = true
}

variable "prefix" {
  type        = string
  description = "Short prefix for resource names. A random 4-character suffix is added, so the template deploys more than once per account."
  default     = "ai-starter"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{0,14}[a-z0-9]$", var.prefix))
    error_message = "prefix must start with a lowercase letter and be 2-16 lowercase letters, digits or hyphens."
  }
}

variable "region" {
  type        = string
  description = "Region for Code Engine, the bucket and watsonx.ai (watsonx.ai Lite runs in these five)."
  default     = "us-south"

  validation {
    condition     = contains(["us-south", "eu-de", "eu-gb", "jp-tok", "au-syd"], var.region)
    error_message = "region must be one of: us-south, eu-de, eu-gb, jp-tok, au-syd."
  }
}

variable "resource_group_name" {
  type        = string
  description = "Resource group to deploy into. Empty uses the account's default group. Teamspace projects usually pass the team's group."
  default     = ""
  nullable    = false
}

variable "existing_cos_instance_crn" {
  type        = string
  description = "Optional Object Storage instance CRN. Empty reuses the account's Lite instance if there is one, else creates one (Lite allows one per account)."
  default     = ""
  nullable    = false
}

variable "existing_watsonx_ai_runtime_crn" {
  type        = string
  description = "Optional watsonx.ai Runtime instance CRN. Empty reuses a Lite instance in the region if there is one, else creates one."
  default     = ""
  nullable    = false
}

variable "app_image" {
  type        = string
  description = "Container image for the app. The default is IBM's public Code Engine sample; replace it with your own."
  default     = "icr.io/codeengine/helloworld"
}

variable "resource_tags" {
  type        = list(string)
  description = "Tags for the resources this template creates. Teamspace adds its own project tags (owner, self-destruct timer) to the project."
  default     = ["starter:serverless-ai"]
}
