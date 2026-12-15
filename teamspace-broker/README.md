# Workplane service broker

An [Open Service Broker API v2](https://github.com/openservicebrokerapi/servicebroker/blob/v2.17/spec.md) broker for the
**Workplane** IBM Cloud service (Partner Center *Service* product `teamspace`). It runs on the Cloudflare Workers
**free plan** with a D1 database, has no runtime dependencies and bills purely on instance existence: Workplane itself
never phones home.

| Plan | Price | Notes |
| --- | --- | --- |
| `lite` | $0 | One per IBM Cloud account (IBM's Lite rule; the broker also checks, `ENFORCE_ONE_LITE`) |
| `standard` | metered on `INSTANCE_HOURS` | US$149 / 119 / 89 per instance-month equivalent, see [Pricing](#pricing) |

## What it does

- **Broker authentication** (`BROKER_AUTH_MODE`, default `both`): IBM's recommended **Bearer CRN** scheme, with
  Basic as a deprecated fallback. Resource Controller sends `Authorization: Bearer <IAM access token>`; the broker
  verifies the RS256 signature with WebCrypto against IAM's keyset (`https://iam.cloud.ibm.com/identity/keys`, cached
  per isolate, re-read every 6 hours and on an unknown `kid` at most once a minute), checks `exp`/`iat`/`nbf` (60 s
  skew), `iss` = `https://iam.cloud.ibm.com/identity` (`BROKER_TOKEN_ISSUERS`), `aud` only if
  `BROKER_TOKEN_AUDIENCE` is set (IBM's CRN tokens carry none), and that the identity (`sub` with `sub_type: CRN`, or
  `iam_id` = `crn-<crn>`) is one of `ALLOWED_BROKER_CRNS`. Service ID entries (`ServiceId-...`) match IBM's older
  Bearer (API key) scheme. Claim checks run before the RSA verify, so junk tokens cost almost no CPU. Empty
  `ALLOWED_BROKER_CRNS` fails closed. `basic` accepts only Basic, `bearer_crn` only Bearer CRN.
- **OSB routes** (`X-Broker-API-Version` 2.11+ required, otherwise `412`):
  `GET /v2/catalog`, `PUT|PATCH|DELETE|GET /v2/service_instances/:id`, `GET /v2/service_instances/:id/last_operation`.
  Every operation is synchronous: `201` created, `200` identical repeat or plan change, `409` same ID with different
  attributes, `410` deleting something already gone. Bindings are refused (`bindable: false`).
- **Provision context**: stores `context.account_id`, `crn`, `platform`, `resource_group_crn` and the region (from
  `context.region`, else the CRN's location, else `target_crn`'s, else the first supported location), plus the IAM ID
  from `X-Broker-API-Originating-Identity` and the API version.
- **Locations**: `SUPPORTED_LOCATIONS` (default `us-south`) is listed in the catalog metadata (`locations`, service
  and plans); a provision in any other location is refused with `400 UnsupportedLocation`. Usage records carry the
  instance's region. Add a location here and on the plan in Partner Center together.
- **IBM lifecycle extension** (required by IBM): `GET` and `PUT /bluemix_v1/service_instances/:id`
  (`?service_id&plan_id`, body `{ "enabled": bool, "initiator_id", "reason_code" }`, response
  `{ "active", "enabled" }`, `410` for unknown or deleted instances). Disabling (`IBMCLOUD_ACCT_SUSPEND`,
  `IBMCLOUD_RECLAMATION_SCHEDULE`, ...) closes the open plan period, so metering stops at that instant; enabling
  (`IBMCLOUD_ACCT_ACTIVATE`, `IBMCLOUD_RECLAMATION_RESTORE`, ...) opens a new period on the current plan. A plan change
  while disabled is recorded and takes effect on enable. Every call is logged in `state_changes`. **Reclamation**:
  a deleted instance is first disabled (`IBMCLOUD_RECLAMATION_SCHEDULE`, soft delete; a restore re-enables it), and
  the final reclaim arrives as the normal OSB `DELETE`, which soft-deletes the row (`deleted_at`).
- **Dashboard**: `dashboard_url` points at `/dashboard/:id` on the same Worker, a static page with "open your
  Workplane" steps. It reads no data.
- **Dashboard SSO (optional, off)**: with `DASHBOARD_SSO_ENABLED=true`, `DASHBOARD_CLIENT_ID` and the secret
  `DASHBOARD_CLIENT_SECRET` (from Partner Center → Brokers → *Set up IBM Cloud SSO*, redirect URL
  `https://broker.madewithbestpractice.com/dashboard/callback`, or `DASHBOARD_REDIRECT_URI`), the catalog gains
  `dashboard_client` (`id`, `redirect_uri`; the secret is never returned) and `/dashboard/:id` follows IBM's
  authentication flow: discover `authorization_endpoint` (cached 1 hour), redirect with `client_id`, `redirect_uri`,
  `response_type=code` and a `state` bound to a `__Host-` cookie, then `/dashboard/callback` exchanges the code
  (`grant_type=authorization_code`, `response_type=cloud_iam`, `account=<instance account>`) and shows the page only if
  the token's `account.bss` is the instance's account. Tokens are not stored. If IAM discovery fails, the static page
  is shown.
- **Metering** (cron `5 * * * *`): every completed clock hour of Standard time becomes one usage record per instance
  (`quantity` = hours on Standard in that hour, so a mid-hour plan change or deletion bills the exact fraction). Records
  are queued in D1 (`UNIQUE(instance_id, window_start)` keeps it idempotent) and sent to
  `POST https://billing.cloud.ibm.com/v4/metering/resources/{SERVICE_ID}/usage` in batches of at most 100. Failures back
  off 1, 2, 4 ... 24 hours across runs; after `MAX_METERING_ATTEMPTS` (12) a record is marked `dead` and an alert is
  raised. Lite instances submit nothing.
- **Reconciliation** (cron `17 3 * * *`): reads IBM Resource Controller's instances of `SERVICE_ID` page by page and
  writes `drift` rows (`missing_in_ibm`, `missing_in_broker`, `plan_mismatch`). A pass that needs more pages than one
  invocation allows resumes on the next hourly run. **Orphans** (metered here, but absent, `removed` or
  `pending_reclamation` in Resource Controller, and older than an hour) stop metering at once: the plan period closes
  and the instance is disabled with `state_reason = BROKER_RECONCILE_ORPHAN` (logged in `state_changes`, `orphan`
  alert). If one is listed `active` again later it resumes. An empty list never stops several instances at once
  (`orphan_guard` alert instead).
- **Stopping billing**: metering stops at the moment the broker accepts a DELETE or a disable (reclamation soft
  delete, account suspension); the final partial hour is queued once (`UNIQUE(instance_id, window_start)`) and nothing
  after. Duplicate or late DELETEs are `410`. See [RUNBOOK.md](RUNBOOK.md#teardown-and-billing-stop).
- **Resilience**: stateless per request (all state in D1), every OSB call is idempotent, every outbound call has a
  timeout (10 s; 5 s on request paths), and any D1 or IBM failure returns `503` with `Retry-After: 30` at once instead
  of hanging. D1 batches are atomic, so IBM's retry after a `5xx` starts clean.
- **Monitoring**: `GET /health` (no auth, no customer data) checks D1 (`"d1": "ok"`; `"status": "down"` when
  unreachable), and shows the last metering and reconciliation runs (with `age_minutes`, `metering_stale` after 3 h),
  the usage backlog, orphans stopped and alerts in the last 24 hours; it returns `503` when degraded or down. Two
  metering failures in a row write one `alerts` row and, if `ALERT_WEBHOOK` is set, POST `{ "text": ... }` to it. A free
  external check, [`.github/workflows/broker-uptime.yml`](../.github/workflows/broker-uptime.yml), reads `/health` every
  30 minutes and opens a `broker-uptime` issue after three failed tries (see the runbook).

### Free-plan limits

- **≤ 50 subrequests per invocation**: every outbound call goes through a budget (`MAX_SUBREQUESTS`, default 45). An
  hourly run uses 1 IAM call + at most `MAX_METERING_BATCHES` (10) metering calls (1,000 records), and gives what is left
  to reconciliation. Catch-up after downtime is limited to `MAX_CATCH_UP_HOURS` (48) per run.
- **≤ 10 ms CPU**: work per request is a few D1 statements; D1 and fetch waits don't count as CPU. Metering builds rows
  in one pass over Standard plan periods. For many thousands of Standard instances, lower `MAX_CATCH_UP_HOURS`.
- **D1 free tier** (5 M rows read, 100 k rows written a day): about 2 writes per Standard instance-hour (queue insert and
  update), so roughly 2,000 Standard instances fit.
- **Two cron triggers**, no Durable Objects, Queues, KV or paid add-ons.
- **Bearer CRN** adds at most one subrequest (the IAM keyset) on a cold isolate; imported keys are cached in memory, so
  a warm request is one RSA verify (well under 1 ms).

## Test

```sh
cd teamspace-broker && npm test   # Node.js 22.13+, uses node:sqlite as a D1 stand-in with the real migration
```

## Deploy (not done yet: do these by hand when the service is registered)

1. `npx wrangler d1 create teamspace-broker`, then put the `database_id` in `wrangler.toml`.
2. `npx wrangler d1 migrations apply teamspace-broker --remote` (applies `0001.sql` and `0002.sql`, the lifecycle state)
3. Secrets: `npx wrangler secret put BROKER_USER`, `BROKER_PASSWORD` (long random value), `IBM_METERING_APIKEY` (API key
   of the provider **service ID** that Partner Center authorizes for metering), optionally `ALERT_WEBHOOK`.
4. Partner Center gives the service and plan IDs: set `SERVICE_ID`, `LITE_PLAN_ID`, `STANDARD_PLAN_ID` in `wrangler.toml`.
5. Set `ALLOWED_BROKER_CRNS` in `wrangler.toml` to the broker CRN Partner Center shows. Keep `BROKER_AUTH_MODE = "both"`
   until Partner Center's broker uses Bearer CRN and a test provision succeeds, then set `"bearer_crn"` and remove the
   Basic secrets.
6. Uncomment the `routes` line (custom domain `broker.madewithbestpractice.com`), then `npx wrangler deploy`.
7. Check `https://broker.madewithbestpractice.com/health` and
   `curl -u "$BROKER_USER:$BROKER_PASSWORD" -H 'X-Broker-API-Version: 2.12' https://broker.madewithbestpractice.com/v2/catalog`.

## Getting paid

IBM pays monthly by EFT, on the last day of the second month after the usage month (March usage is paid on May 31).
Usage must reach IBM's metering service to be paid, so keep the `usage_queue` backlog drained (see the runbook).

## Partner Center registration

1. **Product → Service** `teamspace` (separate from the Community deployable-architecture listings).
2. **Plans**: `lite` (Lite pricing, $0) and `standard` (Paid, metered). Paid plans can't go live until the Digital
   Platform Reseller Agreement is approved.
3. **Metric** on `standard`: `INSTANCE_HOURS`, unit "instance-hour", graduated tiers per account per month (below).
4. **Broker**: URL `https://broker.madewithbestpractice.com`, authentication scheme **Bearer CRN** (no username or
   password; copy the broker CRN into `ALLOWED_BROKER_CRNS`). Basic still works while `BROKER_AUTH_MODE = "both"`.
   Plan updateable: yes. Bindable: no. Location(s): the same list as `SUPPORTED_LOCATIONS`.
5. **Metering**: authorize the provider service ID whose API key is `IBM_METERING_APIKEY` to submit usage.

### Metering validation evidence

Partner Center asks for evidence that metered usage rates correctly (*Pricing → Test estimation and metering*):

1. After the initial pricing approval, provision a Standard instance in a test account and copy its CRN.
2. Dry run: `node scripts/submit-test-usage.mjs --service-id <service ID> --plan <standard plan ID> --instance <CRN>`
   prints the exact record (last full hour, `INSTANCE_HOURS` = 1, region `us-south`).
3. Send it: export `IBM_METERING_APIKEY` (the provider service ID key), then add `--send`. Each record must come back `201`;
   anything else, fix and resend. Screenshot the output (the submitted JSON and response).
4. Enter the same usage in *Test estimation and metering* → **Calculate cost**, screenshot the estimate.
5. After IBM's processing delay, screenshot **Manage → Billing and usage → Usage** in the test account showing the
   rated usage, and upload all three screenshots.

### Pricing

Hourly prices from the monthly price at 730 hours a month (round to IBM's allowed precision in Partner Center):

| Tier (instance-hours per account per month) | Instance-month equivalent | Price per instance-hour |
| --- | --- | --- |
| 0 – 3,650 (first 5 Workplanes) | US$149 | US$0.2041 |
| 3,650 – 10,950 (next 10) | US$119 | US$0.1630 |
| over 10,950 (16th onward) | US$89 | US$0.1219 |

The tier breakpoints are a proposal: confirm them in Partner Center before publishing.

## Test-stage checklist

- [ ] `npm test` passes; CI green.
- [ ] `/health` is `200` with no runs; `/v2/catalog` without auth is `401`; with `X-Broker-API-Version: 1.0` is `412`.
- [ ] Partner Center broker on Bearer CRN: test provision succeeds; a Basic call fails once `BROKER_AUTH_MODE = "bearer_crn"`.
- [ ] Suspend and reactivate (or delete and restore within reclamation): `GET /bluemix_v1/...` shows `enabled`, no
      usage for the disabled hours, `state_changes` rows written.
- [ ] Provision in a location outside `SUPPORTED_LOCATIONS` is refused.
- [ ] Partner Center test provision of Lite in a test account → `201`, row in `instances`, dashboard link opens.
- [ ] Second Lite in the same account is refused by IBM (and by the broker).
- [ ] Provision Standard, wait for the next hourly run: one `usage_queue` row per hour, `status = 'sent'`; the usage
      shows in the account's Billing and usage after IBM's delay.
- [ ] Plan change Lite → Standard → Lite mid-hour: the hour's quantity is the Standard fraction.
- [ ] Delete the instance: `410` on repeat, final partial hour billed, nothing after.
- [ ] Wrong `IBM_METERING_APIKEY` for two hours: one `alerts` row, webhook received, `/health` is `503`; restore the key
      and the backlog drains.
- [ ] Daily reconciliation run: `runs` row `ok`, no unexpected `drift` rows.
- [ ] `wrangler tail` shows no CPU-limit or subrequest-limit errors.

## Not verified against IBM documentation

- The metering request and response shapes (array of records; per-record `status` in `resources[]`, `409` for an
  already-recorded window) follow IBM's Usage Metering API as remembered: check the current API reference and adjust
  `src/ibm.js` (`submitUsage`) if needed. IBM may also limit how old a record can be; the retry window (about 8 days over 12 attempts)
  should be checked against it.
- Reconciliation assumes the provider service ID can list customer instances of the service through Resource
  Controller (`GET /v2/resource_instances?resource_id=`). Normally that API lists only the caller's own account; if
  IBM offers providers a different endpoint, set `RESOURCE_CONTROLLER_URL` or adapt `listInstancesPage`.
- Bearer CRN claims follow IBM's sample token (no `aud`; `client_id` `resource-controller`); the extension endpoint
  shapes follow IBM's OSB API reference. That reclamation disables first and deletes last is inferred from IBM's
  reason codes (`IBMCLOUD_RECLAMATION_SCHEDULE`/`_RESTORE`); confirm with a Partner Center test.
- IBM's exact `X-Broker-API-Originating-Identity` payload (assumed `ibmcloud <base64 {"iam_id": ...}>`) and whether
  `context.region` is sent (the broker falls back to the CRN's location).
