# Teamspace service broker

An [Open Service Broker API v2](https://github.com/openservicebrokerapi/servicebroker/blob/v2.17/spec.md) broker for the
**Teamspace** IBM Cloud service (Partner Center *Service* product `teamspace`). It runs on the Cloudflare Workers
**free plan** with a D1 database, has no runtime dependencies and bills purely on instance existence: Teamspace itself
never phones home.

| Plan | Price | Notes |
| --- | --- | --- |
| `lite` | $0 | One per IBM Cloud account (IBM's Lite rule; the broker also checks, `ENFORCE_ONE_LITE`) |
| `standard` | metered on `INSTANCE_HOURS` | US$49 / 39 / 29 per instance-month equivalent, see [Pricing](#pricing) |

## What it does

- **OSB routes** (Basic auth, `X-Broker-API-Version` 2.11+ required, otherwise `412`):
  `GET /v2/catalog`, `PUT|PATCH|DELETE|GET /v2/service_instances/:id`, `GET /v2/service_instances/:id/last_operation`.
  Every operation is synchronous: `201` created, `200` identical repeat or plan change, `409` same ID with different
  attributes, `410` deleting something already gone. Bindings are refused (`bindable: false`).
- **Provision context**: stores `context.account_id`, `crn`, `platform`, `resource_group_crn` and the region (from
  `context.region` or the CRN), plus the IAM ID from `X-Broker-API-Originating-Identity` and the API version.
- **Dashboard**: `dashboard_url` points at `/dashboard/:id` on the same Worker, a static page with "open your
  Teamspace" steps. It reads no data.
- **Metering** (cron `5 * * * *`): every completed clock hour of Standard time becomes one usage record per instance
  (`quantity` = hours on Standard in that hour, so a mid-hour plan change or deletion bills the exact fraction). Records
  are queued in D1 (`UNIQUE(instance_id, window_start)` keeps it idempotent) and sent to
  `POST https://billing.cloud.ibm.com/v4/metering/resources/{SERVICE_ID}/usage` in batches of at most 100. Failures back
  off 1, 2, 4 ... 24 hours across runs; after `MAX_METERING_ATTEMPTS` (12) a record is marked `dead` and an alert is
  raised. Lite instances submit nothing.
- **Reconciliation** (cron `17 3 * * *`): reads IBM Resource Controller's instances of `SERVICE_ID` page by page and
  writes `drift` rows (`missing_in_ibm`, `missing_in_broker`, `plan_mismatch`). A pass that needs more pages than one
  invocation allows resumes on the next hourly run.
- **Monitoring**: `GET /health` (no auth, no customer data) shows the last metering and reconciliation runs, the usage
  backlog and alerts in the last 24 hours; it returns `503` when degraded. Two metering failures in a row write one
  `alerts` row and, if `ALERT_WEBHOOK` is set, POST `{ "text": ... }` to it.

### Free-plan limits

- **≤ 50 subrequests per invocation**: every outbound call goes through a budget (`MAX_SUBREQUESTS`, default 45). An
  hourly run uses 1 IAM call + at most `MAX_METERING_BATCHES` (10) metering calls (1,000 records), and gives what is left
  to reconciliation. Catch-up after downtime is limited to `MAX_CATCH_UP_HOURS` (48) per run.
- **≤ 10 ms CPU**: work per request is a few D1 statements; D1 and fetch waits don't count as CPU. Metering builds rows
  in one pass over Standard plan periods. For many thousands of Standard instances, lower `MAX_CATCH_UP_HOURS`.
- **D1 free tier** (5 M rows read, 100 k rows written a day): about 2 writes per Standard instance-hour (queue insert and
  update), so roughly 2,000 Standard instances fit.
- **Two cron triggers**, no Durable Objects, Queues, KV or paid add-ons.

## Test

```sh
cd teamspace-broker && npm test   # Node.js 22.13+, uses node:sqlite as a D1 stand-in with the real migration
```

## Deploy (not done yet: do these by hand when the service is registered)

1. `npx wrangler d1 create teamspace-broker`, then put the `database_id` in `wrangler.toml`.
2. `npx wrangler d1 migrations apply teamspace-broker --remote`
3. Secrets: `npx wrangler secret put BROKER_USER`, `BROKER_PASSWORD` (long random value), `IBM_METERING_APIKEY` (API key
   of the provider **service ID** that Partner Center authorizes for metering), optionally `ALERT_WEBHOOK`.
4. Partner Center gives the service and plan IDs: set `SERVICE_ID`, `LITE_PLAN_ID`, `STANDARD_PLAN_ID` in `wrangler.toml`.
5. Uncomment the `routes` line (custom domain `broker.madewithbestpractice.com`), then `npx wrangler deploy`.
6. Check `https://broker.madewithbestpractice.com/health` and
   `curl -u "$BROKER_USER:$BROKER_PASSWORD" -H 'X-Broker-API-Version: 2.12' https://broker.madewithbestpractice.com/v2/catalog`.

## Partner Center registration

1. **Product → Service** `teamspace` (separate from the Community deployable-architecture listings).
2. **Plans**: `lite` (Lite pricing, $0) and `standard` (Paid, metered). Paid plans can't go live until the Digital
   Platform Reseller Agreement is approved.
3. **Metric** on `standard`: `INSTANCE_HOURS`, unit "instance-hour", graduated tiers per account per month (below).
4. **Broker**: URL `https://broker.madewithbestpractice.com`, authentication **Basic**, the `BROKER_USER` and
   `BROKER_PASSWORD` values. Plan updateable: yes. Bindable: no.
5. **Metering**: authorize the provider service ID whose API key is `IBM_METERING_APIKEY` to submit usage.

### Pricing

Hourly prices from the monthly price at 730 hours a month (round to IBM's allowed precision in Partner Center):

| Tier (instance-hours per account per month) | Instance-month equivalent | Price per instance-hour |
| --- | --- | --- |
| 0 – 3,650 (first 5 Teamspaces) | US$49 | US$0.0671 |
| 3,650 – 14,600 (next 15) | US$39 | US$0.0534 |
| over 14,600 (21st onward) | US$29 | US$0.0397 |

The tier breakpoints are a proposal: confirm them in Partner Center before publishing.

## Test-stage checklist

- [ ] `npm test` passes; CI green.
- [ ] `/health` is `200` with no runs; `/v2/catalog` without auth is `401`; with `X-Broker-API-Version: 1.0` is `412`.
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
- IBM's exact `X-Broker-API-Originating-Identity` payload (assumed `ibmcloud <base64 {"iam_id": ...}>`) and whether
  `context.region` is sent (the broker falls back to the CRN's location).
