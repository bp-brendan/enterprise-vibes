variable "name" {
  type        = string
  description = "Name of the watsonx.ai project."
}

variable "dataplatform_api" {
  type        = string
  description = "The region's watsonx platform API, for example https://api.dataplatform.cloud.ibm.com."
}

variable "dataplatform_ui" {
  type        = string
  description = "The region's watsonx address for people, for example https://dataplatform.cloud.ibm.com."
}

variable "cos_crn" {
  type        = string
  description = "Object Storage instance the project keeps its files in."
}

variable "runtime" {
  type        = object({ name = string, guid = string, crn = string })
  description = "The watsonx.ai Runtime instance to connect."
}

variable "iam_token" {
  type        = string
  sensitive   = true
  description = "The deploying identity's IAM token, \"Bearer ...\"."
}

variable "member" {
  type        = object({ id = string, name = string })
  description = "The app's trusted profile, which becomes the project's Admin: its profile ID (\"Profile-...\") and name."
}

variable "known_project_id" {
  type        = string
  default     = ""
  description = "The project ID an earlier release kept in Terraform's state, which the app goes on with. While watsonx doesn't say it's gone (404), no project is made."
}

variable "renew" {
  type        = string
  default     = ""
  description = "Any new value runs the script again, so a deleted project comes back. With the project in place, no other is made."
}
