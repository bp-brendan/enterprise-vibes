variable "appid_tenant_id" {
  type        = string
  description = "GUID (tenant ID) of the App ID instance that signs people in to Enterprise Vibes Clubhouse."
  nullable    = false

  validation {
    condition     = can(regex("^[0-9a-fA-F-]{36}$", trimspace(var.appid_tenant_id)))
    error_message = "appid_tenant_id must be the App ID instance GUID (36 characters, for example 1a2b3c4d-...), such as the appid_tenant_id output of the Enterprise Vibes Clubhouse deployment."
  }
}

variable "region" {
  type        = string
  description = "Region of the App ID instance (for example us-south). Used for the derived sp_entity_id and acs_url outputs."
  nullable    = false

  validation {
    condition     = can(regex("^[a-z]{2}-[a-z]+$", trimspace(var.region)))
    error_message = "region must be an IBM Cloud region name such as us-south or eu-de."
  }
}

variable "display_name" {
  type        = string
  description = "Name of the sign-in button people see on the App ID sign-in page, for example \"Acme SSO\"."
  default     = "Company SSO"
  nullable    = false

  validation {
    condition     = length(trimspace(var.display_name)) > 0 && length(trimspace(var.display_name)) <= 50
    error_message = "display_name must be 1 to 50 characters."
  }
}

variable "idp_metadata_xml" {
  type        = string
  description = "Your identity provider's SAML 2.0 metadata XML (the EntityDescriptor document). The entity ID, sign-in URL (HTTP-Redirect, else HTTP-POST SingleSignOnService) and signing certificates are read from it. Leave empty to use the three idp_* fields instead."
  default     = ""
  nullable    = false

  validation {
    condition     = trimspace(var.idp_metadata_xml) == "" || can(regex("<([A-Za-z0-9_]+:)?EntityDescriptor[\\s>]", var.idp_metadata_xml))
    error_message = "idp_metadata_xml does not look like SAML metadata: it has no <EntityDescriptor> element. Paste the whole metadata XML from your identity provider (not its URL), or leave it empty and set idp_entity_id, idp_sign_in_url and idp_signing_certificate."
  }
}

variable "idp_entity_id" {
  type        = string
  description = "The identity provider's entity ID (issuer). Overrides the value read from idp_metadata_xml."
  default     = ""
  nullable    = false
}

variable "idp_sign_in_url" {
  type        = string
  description = "The identity provider's SAML single sign-on URL. Overrides the value read from idp_metadata_xml."
  default     = ""
  nullable    = false

  validation {
    condition     = trimspace(var.idp_sign_in_url) == "" || can(regex("^https://[^\\s]+$", trimspace(var.idp_sign_in_url)))
    error_message = "idp_sign_in_url must be an https:// URL."
  }
}

variable "idp_signing_certificate" {
  type        = string
  description = "The identity provider's signing certificate, PEM (-----BEGIN CERTIFICATE-----) or bare base64. Overrides the certificates read from idp_metadata_xml."
  default     = ""
  nullable    = false

  validation {
    condition     = trimspace(var.idp_signing_certificate) == "" || can(regex("^[A-Za-z0-9+/=]{100,}$", replace(replace(var.idp_signing_certificate, "/-----(BEGIN|END) CERTIFICATE-----/", ""), "/\\s+/", "")))
    error_message = "idp_signing_certificate must be one X.509 certificate in PEM format (-----BEGIN CERTIFICATE----- ... -----END CERTIFICATE-----) or its base64 body."
  }
}

variable "authn_context_class" {
  type        = list(string)
  description = "SAML authentication context classes App ID requests (RequestedAuthnContext), for example [\"urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport\"]. Empty (default) sends none, so the identity provider applies its own policy (MFA included)."
  default     = []
  nullable    = false
}

variable "authn_context_comparison" {
  type        = string
  description = "How the identity provider compares authn_context_class: exact, minimum, maximum or better. Only used when authn_context_class is set."
  default     = "exact"
  nullable    = false

  validation {
    condition     = contains(["exact", "minimum", "maximum", "better"], var.authn_context_comparison)
    error_message = "authn_context_comparison must be exact, minimum, maximum or better."
  }
}

variable "sign_request" {
  type        = bool
  description = "Sign App ID's authentication requests. Turn on only if your identity provider requires signed requests; it then needs App ID's signing certificate from the sp_metadata output."
  default     = false
  nullable    = false
}
