# Enterprise Vibes Clubhouse: reference architecture

![Enterprise Vibes Clubhouse architecture on IBM Cloud](enterprise-vibes-architecture.svg)

A private studio and a separate site host, both scale-to-zero, in the customer's own IBM Cloud account, deployed and managed with IBM Cloud Projects.

---

## The pieces

| What it does for you | Component |
| --- | --- |
| Deploy, validate, estimate cost, change settings, detect drift | IBM Cloud Projects (Schematics underneath) |
| The studio: editor, preview, versions, sharing, AI, MCP | Code Engine app `<prefix>-studio` (`APP_ROLE=studio`) |
| Serves your pages on their own web address | Code Engine app `<prefix>-site` (`APP_ROLE=site`), read-only on the bucket |
| Stores the live site, versions (last 15 plus pinned) and app state | Cloud Object Storage (Lite) bucket: `live/*`, `versions/*`, `_meta/*` |
| Owner sign-in | A passkey (Face ID, Touch ID, security key or device PIN), checked by the studio itself. Optional, with `signin_method = "app-id"`: App ID `graduated-tier` for company SSO, Google or email and password |
| Identity without stored keys | Two IAM Trusted Profiles (studio: bucket `Writer` + watsonx.ai; site: bucket `Content Reader`) |
| Network rule on the bucket | Context-Based Restrictions, **enforced** by default, left out with `enable_cbr = false` |
| AI edits | watsonx.ai Runtime Lite + Studio free plan (Granite) |
| The app image | `ghcr.io/bp-brendan/enterprise-vibes:v2.6.0` (GitHub Container Registry) |
| Internal Tools (optional): colleague sign-in and saved data | One-time invite links and passkeys (or App ID users with `app-id`); site-user tickets; Cloudant Lite database behind the site's `/_data` API (both trusted profiles: database-scoped `Writer`, IAM only) |

Both apps run the same zero-dependency Node.js 22 image as non-root UID 1000, scale from 0 to 2 instances, and take 10–20 seconds to answer after being idle.

## Flows (numbers match the diagram)

1. **Deploy.** The owner adds the tile to a project. All inputs are prefilled (and hidden, except the optional `sso_*` inputs in Carbon and Internal Tools); **Validate** runs a plan and a \$0 estimate, **Deploy** applies it.
2. **Provision.** Schematics creates the two apps, the bucket (or reuses an existing Lite COS / watsonx.ai instance), the trusted profiles and the CBR rule (plus App ID when `signin_method = "app-id"`), and returns outputs including `next_step_primary_url` (**Open your studio**) and the sensitive `studio_launch_url`.
3. **Owner opens the studio.** First visit via the one-time launch link (valid for 7 days), which creates the owner's passkey; later visits with that passkey. With `app-id`, later visits use App ID instead (company SSO, Google, or email and password).
4. **Visitors open shared pages.** Share links point at the **site** origin: `<site_origin_url>/s/<token>/`. In `public` mode the bare site address also works. Revibe links open a read-only page on the studio that frames the site and offers the source and a ZIP.
5. **Sign-in and identity.** The studio checks the owner's passkey against the public key it stored (with `app-id`: App ID OIDC with PKCE, nonce and a verified `id_token`); each app exchanges its Code Engine compute-resource token for its trusted profile's IAM token.
6. **Storage.** The studio writes the bucket; the site only reads it. The CBR rule covers the bucket and reports (does not block) by default.
7. **AI.** The studio calls watsonx.ai server-side with the owner's prompt and file, within the 300,000-token monthly Lite allowance, and publishes the result with a diff and an Undo (or waits for the owner's approval when automatic apply is off).
8. **Agents.** A coding agent calls the studio's MCP endpoint (`/api/mcp`) with an expiring `ev_agent_…` key from the one prompt Agent Connect generates.
9. **Deploy from a repo.** A connected repo publishes on every push, with an `ev_deploy_…` key from CI or through the HMAC-checked GitHub webhook.

## Internal Tools flow (optional)

1. An invited colleague opens the site address; the site sends the browser (top level) to the studio's sign-in with a hash of a nonce it keeps in its own cookie.
2. The studio checks their passkey (or, with App ID, their email) against the owner and the invite list, then redirects back with a 60-second, single-use ticket bound to that nonce.
3. The site sets its own sign-in cookie and serves the tools. Pages call `/_data/<collection>` on the site origin; the site checks the collection rule and reads or writes Cloudant with its trusted profile.

The diagram shows the Cloudant database as optional (dashed).

## Why two apps

Hosted pages are arbitrary HTML and JavaScript. Serving them from a different origin than the studio means a page's scripts can't read the studio's cookies or call its API, and the site app's identity can't change site files (with Vibes Data it writes only to its own database). The studio passes `SITE_ORIGIN` to itself; the site derives the studio origin from Code Engine's injected `CE_SUBDOMAIN` / `CE_DOMAIN` so it can allow the studio to frame previews.

## Managed with IBM Cloud Projects

- Change settings (share mode, region, Carbon mode, CBR mode, model, sign-in method) in the configuration's advanced or hidden inputs, then validate and deploy.
- Resources are tagged with `env:<project_environment>` and, when `project_id` is set, `ibm-project:<project_id>`.
- Projects reports drift when resources are changed outside it; avoid console edits.

## About the diagram

All catalog diagrams are generated by [`build-diagrams.py`](build-diagrams.py) (`python3 reference-architectures/build-diagrams.py`): self-contained SVG with system fonts and Carbon colours. Dashed boxes are optional; dashed arrows happen behind the scenes.
