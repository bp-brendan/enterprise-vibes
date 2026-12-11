# saml-sso module

Adds a company identity provider (SAML 2.0) to an App ID instance, for Enterprise Vibes Clubhouse sign-in. Used by both [`solutions/quickstart`](../../solutions/quickstart) (its `sso_*` inputs) and the stacked [`solutions/saml-sso`](../../solutions/saml-sso) product. Owner guide: [docs/sso.md](../../docs/sso.md).

```hcl
module "saml_sso" {
  source           = "../../modules/saml-sso"
  appid_tenant_id  = "<App ID GUID>"
  region           = "us-south"
  display_name     = "Acme SSO"
  idp_metadata_xml = file("idp-metadata.xml")
}
```

## Inputs

| Name | Default | Meaning |
| --- | --- | --- |
| `appid_tenant_id` | (required) | App ID instance GUID |
| `region` | (required) | App ID region; used for the derived outputs |
| `display_name` | `Company SSO` | Button name on the App ID sign-in page |
| `idp_metadata_xml` | `""` | The identity provider's metadata XML |
| `idp_entity_id`, `idp_sign_in_url`, `idp_signing_certificate` | `""` | Explicit values; each overrides the one read from the metadata |
| `authn_context_class` | `[]` | RequestedAuthnContext classes; empty sends no block (App ID then applies its default, `PasswordProtectedTransport` / `exact`) |
| `authn_context_comparison` | `exact` | `exact`, `minimum`, `maximum` or `better` |
| `sign_request` | `false` | Sign App ID's AuthnRequests |

The IBM provider (2.11.0) has no metadata import, so the module parses the XML with regular expressions: the first `EntityDescriptor`'s `entityID`; the `SingleSignOnService` `Location` with the HTTP-Redirect binding, else HTTP-POST; and the `X509Certificate` values of `KeyDescriptor`s whose `use` is `signing` or unset (at most two: primary and secondary), wrapped as PEM. Preconditions fail the plan with a clear message if the entity ID, an https sign-in URL or a certificate is missing. `encrypt_response` and `include_scoping` are always `false`.

## Outputs

| Name | Meaning |
| --- | --- |
| `sp_metadata` | App ID's SP metadata XML (`ibm_appid_idp_saml_metadata`, i.e. `GET /management/v4/<tenant>/config/saml_metadata`). Source of truth |
| `sp_entity_id` | Derived: `urn:ibm:cloud:services:appid:<tenant>` |
| `acs_url` | Derived: `https://<region>.appid.cloud.ibm.com/saml2/v1/<tenant>/login-acs` |
| `idp_entity_id`, `idp_sign_in_url`, `display_name` | The values App ID was given |

## Identity provider requirements

NameID format `emailAddress`; assertions signed with RSA-SHA256; no encrypted assertions; `name` and `email` attributes.

## Removal

Destroying the module (removing it, or clearing the inputs that enable it) sets the SAML provider back to App ID's defaults with `is_active = false` (the provider's delete does this). The App ID instance must still exist at that point.

The deployer needs App ID `Manager` (or `Writer`) on the instance.
