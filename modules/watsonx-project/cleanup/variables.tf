variable "managed" {
  type        = bool
  description = "Whether this deployment makes its own project. False with the AI off, or with a project the owner supplied: the undeploy then deletes nothing."
}

variable "name" {
  type        = string
  description = "Name of the watsonx.ai project this deployment makes."
}

variable "known_project_id" {
  type        = string
  default     = ""
  description = "The project ID an earlier release kept in Terraform's state, if any."
}

variable "cos_crn" {
  type        = string
  description = "Object Storage instance the project keeps its files in. A project with the same name on other storage isn't this deployment's."
}

variable "dataplatform_api" {
  type        = string
  description = "The region's watsonx platform API."
}

variable "dataplatform_ui" {
  type        = string
  description = "The region's watsonx address for people."
}

variable "app_profile_id" {
  type        = string
  description = "The app's trusted profile. A project that has another app's identity as a member is in use, and stays."
}
