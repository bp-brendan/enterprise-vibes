variable "ibmcloud_api_key" {
  type        = string
  description = "IBM Cloud API key used to deploy. Optional when deploying through IBM Cloud Projects authentication or IC_API_KEY."
  default     = null
  sensitive   = true
}

variable "appid_tenant_id" {
  type        = string
  description = "GUID (tenant ID) of the Enterprise Vibes Clubhouse App ID instance: its appid_tenant_id output. Filled in automatically when deployed as part of the Enterprise Vibes Clubhouse project. Empty when that Clubhouse uses passkeys: set its signin_method input to app-id and deploy it first."

  validation {
    condition     = trimspace(var.appid_tenant_id) != ""
    error_message = "There is no App ID instance to configure: the Enterprise Vibes Clubhouse signs people in with passkeys. Set its signin_method input to app-id, deploy it, then deploy this add-on."
  }
}

variable "region" {
  type        = string
  description = "Region of that App ID instance: the Enterprise Vibes Clubhouse appid_region output. Filled in automatically when deployed as part of the project."
  default     = "us-south"

  validation {
    condition     = contains(["us-south", "eu-de", "eu-gb", "jp-tok", "au-syd"], var.region)
    error_message = "region must be one of: us-south, eu-de, eu-gb, jp-tok, au-syd."
  }
}

variable "display_name" {
  type        = string
  description = "Name of the company sign-in button on the sign-in page, for example \"Acme SSO\"."
  default     = "Company SSO"
}

variable "idp_metadata_xml" {
  type        = string
  description = "Your identity provider's SAML 2.0 metadata XML (the whole document). The entity ID, sign-in URL and signing certificates are read from it. Leave empty to set the three idp_* inputs instead."
  default     = ""
  nullable    = false
}

variable "idp_entity_id" {
  type        = string
  description = "Your identity provider's entity ID (issuer). Overrides the one in idp_metadata_xml."
  default     = ""
  nullable    = false
}

variable "idp_sign_in_url" {
  type        = string
  description = "Your identity provider's SAML single sign-on URL (https). Overrides the one in idp_metadata_xml."
  default     = ""
  nullable    = false
}

variable "idp_signing_certificate" {
  type        = string
  description = "Your identity provider's signing certificate (PEM). Overrides the certificates in idp_metadata_xml."
  default     = ""
  nullable    = false
}

variable "authn_context_class" {
  type        = list(string)
  description = "Optional SAML authentication context classes to request, for example [\"urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport\"]. Empty (default): let your identity provider decide."
  default     = []
  nullable    = false
}

variable "sign_request" {
  type        = bool
  description = "Sign App ID's authentication requests. Only if your identity provider requires it."
  default     = false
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
