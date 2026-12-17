# Enterprise Vibes Clubhouse: Company SSO (SAML)

Let people sign in to an existing Enterprise Vibes Clubhouse deployment (v2.1.0 or later) with their company account. A thin wrapper around [`modules/saml-sso`](../../modules/saml-sso/README.md). Owner guide: [docs/sso.md](../../docs/sso.md).

**The Clubhouse must sign people in with App ID.** Set its `signin_method` input to `app-id` and deploy it before this add-on; with passkeys (its default) there is no App ID instance, `appid_tenant_id` is empty and the plan stops. If you already use this add-on, set it **before you update the Clubhouse**, or the update removes the App ID instance. From January 1, 2027 IBM charges US$100 a month per App ID instance (graduated tier).

In IBM Cloud Projects, add it as a **second configuration in the same project** as the Clubhouse deployment: the catalog dependency fills `appid_tenant_id` and `region` from the Clubhouse `appid_tenant_id` and `appid_region` outputs. Paste your identity provider's metadata into `idp_metadata_xml`, deploy, and give your IT team the `sp_metadata` output.

**Use this or the Clubhouse deployment's `sso_*` inputs, never both.** **Undeploy this configuration before the Clubhouse deployment**: its destroy turns the App ID SAML provider off, which needs the App ID instance.

It works on any App ID instance it's pointed at, including an existing instance the Clubhouse deployment reused; on a shared instance, every app using it gets the company button.

## Deploy with Terraform directly

```bash
cd solutions/saml-sso
terraform init
terraform apply \
  -var appid_tenant_id=<appid_tenant_id output> \
  -var region=<appid_region output> \
  -var display_name="Acme SSO" \
  -var "idp_metadata_xml=$(cat idp-metadata.xml)"
```

| Input | Default | Meaning |
| --- | --- | --- |
| `appid_tenant_id` | (required) | The Clubhouse App ID instance GUID |
| `region` | `us-south` | Its region (also the provider region, so App ID management calls reach it) |
| `display_name` | `Company SSO` | Button name |
| `idp_metadata_xml` | `""` | Identity provider metadata XML |
| `idp_entity_id`, `idp_sign_in_url`, `idp_signing_certificate` | `""` | Explicit values; override the metadata |
| `authn_context_class` | `[]` | RequestedAuthnContext classes (empty: App ID's default) |
| `sign_request` | `false` | Sign App ID's requests |
| `provider_visibility` | `public` | Provider endpoints |

Outputs: `sp_metadata` (source of truth), `sp_entity_id` and `acs_url` (derived), `idp_entity_id`, `idp_sign_in_url`, `next_steps_text`.

The deployer needs App ID `Manager` on the instance. Providers are pinned to the same versions as `solutions/quickstart` (`IBM-Cloud/ibm` 2.11.0); `.terraform.lock.hcl` is committed and CI regenerates it as an artifact.
