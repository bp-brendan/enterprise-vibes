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

variable "deployer_iam_id" {
  type        = string
  description = "The deploying identity's IAM ID: IBMid-... for a person, iam-ServiceId-... for a service ID."
}

variable "account_id" {
  type        = string
  description = "The IBM Cloud account."
}

variable "owner_email" {
  type        = string
  default     = ""
  description = "Who should be the project's Admin besides its creator. Empty: nobody."
}
