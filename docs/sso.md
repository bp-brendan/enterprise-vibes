# Company sign-in (SAML SSO)

Sign in to Enterprise Vibes Clubhouse with your company account: Okta, Microsoft Entra ID (Azure AD), Google Workspace, ADFS, PingFederate or any other SAML 2.0 identity provider. The sign-in page gets a button with your company's name next to email and password.

**Company sign-in uses IBM Cloud App ID, which costs money.** From January 1, 2027 IBM charges US$100 a month per App ID instance (graduated tier). Without it, people sign in with a passkey (Face ID, Touch ID, security key or device PIN), which needs no extra service.

Company sign-in never widens access:

- **The studio** still admits only its owner (`admin_email`).
- **Internal Tools** still admits only the owner and the colleagues you invited in **⋮ → People**. Colleagues can then use company sign-in instead of a password.
- **If the studio can't confirm that company sign-in is on, SAML sign-ins are refused.** The studio asks App ID every minute; nothing else changes.

It's off by default, and the normal one-click deploy is unchanged.

## Switching from passkeys

- **You get a new launch link.** Turning company sign-in on switches the deployment to App ID and issues a new `studio_launch_url`, so you can always get in, even if the identity provider isn't set up right yet.
- **Passkeys stop being used,** yours and your colleagues'. Invite each colleague again in **⋮ → People**.
- **Turning it off** goes back to `signin_method`. With the default (`passkey`), the deploy removes the App ID instance this deployment created, and you create a passkey with a new launch link. Set `signin_method = "app-id"` to keep App ID for Google or passwords.

## What you need from your IT team

Ask for your identity provider's **SAML metadata XML** (often called "IdP metadata" or "Federation metadata"). If they can't export it, ask for three values instead: the **entity ID** (issuer), the **single sign-on URL**, and the **signing certificate** (PEM).

Your identity provider must be set up like this (App ID's requirements):

| Setting | Value |
| --- | --- |
| NameID format | `urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress` (the person's work email) |
| Assertions | Signed, RSA-SHA256 |
| Assertion encryption | Off (App ID doesn't accept encrypted assertions) |
| Attributes | `name` and `email` (App ID maps them into the sign-in token) |
| Audience / entity ID, reply (ACS) URL | From the `sp_metadata` output (below) |
| Authentication context | App ID asks for password over HTTPS (`PasswordProtectedTransport`, exact) unless you set another class. If your identity provider refuses that (passwordless or MFA-only sign-ins), use the add-on (way B) and set its hidden `authn_context_class` input |

The email your identity provider sends must be exactly the owner's email (or an invited colleague's) for the sign-in to work.

## Two ways to turn it on

Both use the same Terraform module ([`modules/saml-sso`](../modules/saml-sso/README.md)). **Use one or the other, never both**: they would fight over the same App ID setting.

### A. Edit your existing deployment (simplest)

1. In IBM Cloud Projects, open your Enterprise Vibes Clubhouse configuration → **Edit** → hidden inputs.
2. Paste the metadata XML into `sso_idp_metadata_xml`. Optionally set `sso_display_name` (the button name, default "Company SSO").
   Without metadata, set `sso_idp_entity_id`, `sso_idp_sign_in_url` and `sso_idp_signing_certificate` instead. These fields also override what's in the metadata.
3. **Validate** and **Deploy**. Any `sso_idp_*` input switches sign-in to App ID, whatever `signin_method` says. `sso_display_name` alone changes nothing.
4. Give your IT team the `sso_sp_metadata` output (App ID's service provider metadata). `sso_sp_entity_id` and `sso_acs_url` show the two values most identity providers ask for; they are derived from App ID's URL pattern, so if they ever differ from the metadata, the metadata wins.

**To remove it:** clear `sso_idp_metadata_xml` and `sso_idp_entity_id`, then deploy. The button disappears, and sign-in goes back to `signin_method` (see [above](#switching-from-passkeys)).

This only works on App ID instances the deployment created (or manages with `manage_existing_appid_settings = true`). Otherwise the plan warns and nothing is changed.

### B. Add the "Company SSO (SAML)" add-on

A separate catalog product, *Enterprise Vibes Clubhouse: Company SSO (SAML)*, for teams that want SSO as its own configuration (for example, owned by IT).

1. Open the project that holds your Enterprise Vibes Clubhouse deployment (v2.1.0 or later). **Set its hidden input `signin_method` to `app-id` and deploy it first.** The add-on needs the App ID instance, and with passkeys there is none: its plan then stops with a message that says so.
   **Already using the add-on? Set `signin_method = "app-id"` on the Clubhouse before you update it.** It can't see the add-on, so with the default the update would remove the App ID instance and company sign-in with it.
2. **Add configuration** → *Enterprise Vibes Clubhouse: Company SSO (SAML)*. The App ID instance ID and region are filled in from your Clubhouse deployment's `appid_tenant_id` and `appid_region` outputs.
3. Paste the metadata XML (or the three fields), optionally a button name, then **Validate** and **Deploy**.
4. Give your IT team the `sp_metadata` output.

**To remove it:** undeploy the add-on configuration.

**Undeploy the add-on before the main deployment.** Its undeploy turns the App ID SAML provider off, which needs the App ID instance to still exist. Undeploying the main deployment first deletes App ID, and the add-on's undeploy then fails (remove it from the project instead).

Deploying straight from Terraform: `solutions/saml-sso` takes `appid_tenant_id` and `region` as inputs; see its [README](../solutions/saml-sso/README.md).

## Signing in

1. Open your studio (or, with Internal Tools, your tools address) and press **Sign in**. When company sign-in is on, the studio's sign-in page says "Sign in with *your button name*".
2. On App ID's sign-in page, choose your company button and sign in as usual.
3. Changes take up to a minute to reach the studio (it caches App ID's answer for 60 seconds).

## What it costs

- From January 1, 2027 IBM charges US$100 a month per App ID instance (graduated tier). Until then, its first 1,000 authentication events and 1,000 authorized users each month are free, and each SAML sign-in counts as one event.
- IBM's App ID pricing page lists its paid **advanced security** features as multi-factor authentication, runtime activity tracking and password policy management. **SAML isn't one of them**, so company sign-in adds nothing on top of the instance's price.
- MFA done by your company identity provider is not App ID MFA and isn't billed by App ID.

## How it works (for reviewers)

- Terraform sets App ID's SAML identity provider (`ibm_appid_idp_saml`) from the metadata. The IBM provider has no metadata import, so the module reads `entityID`, the `SingleSignOnService` location (HTTP-Redirect preferred, else HTTP-POST) and the signing `X509Certificate`s (encryption-only keys skipped, at most two) with regular expressions, and wraps the certificates as PEM. Explicit inputs win. Missing values fail the plan with a clear message.
- The `sp_metadata` output comes from App ID (`ibm_appid_idp_saml_metadata`, the management API's `GET /config/saml_metadata`).
- The studio never trusts a deploy-time flag. When an App ID token says it came from SAML (`amr` contains `saml`), the studio reads `GET /management/v4/<tenant>/config/idps/saml` with its trusted profile (App ID `Reader`, or `Writer` where it already has it), cached 60 seconds, and accepts the sign-in only if `isActive` is true and the token carries an email that matches the owner (or, for Internal Tools, the invite list). Any failure to read the setting refuses SAML sign-ins (fail-closed); password and Google sign-ins are unaffected.
- App ID may not send `email_verified` for SAML sign-ins. The studio accepts the email from SAML because your company identity provider asserts it, but only after the checks above.
