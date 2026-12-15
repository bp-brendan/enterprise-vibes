# Workplane service broker

An [Open Service Broker API v2](https://github.com/openservicebrokerapi/servicebroker/blob/v2.17/spec.md) broker for the
**Workplane** IBM Cloud service (Partner Center *Service* product `teamspace`). It runs on the Cloudflare Workers
**free plan** with a D1 database, has no runtime dependencies and bills purely on instance existence: Workplane itself
never phones home.

| Plan | Price | Notes |
| --- | --- | --- |
| `free` | $0 | One per IBM Cloud account. **This broker enforces it** (`ENFORCE_ONE_LITE`), not IBM, see [Free plan](#free-plan) |
| `standard` | US$149 / 119 / 89 a month each | IBM's *Instance* metric, first month prorated, see [Pricing](#pricing) |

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
  `IBMCLOUD_RECLAMATION_SCHEDULE`, ...) closes the open plan period, so no later month is billed; enabling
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
- **Metering** (cron `5 * * * *`): one usage record per Standard instance per month, on IBM's *Instance* metric, see
  [What is submitted](#what-is-submitted). Records are queued in D1 (`UNIQUE (instance_id, month)`) and sent to
  `POST https://billing.cloud.ibm.com/v4/metering/resources/{SERVICE_ID}/usage` in batches of at most 100. The job is
  hourly so that new instances are reported within the hour and everything unsent is retried every run. IBM refuses
  records more than two days old: after 12 hours unsent (`METERING_WARN_HOURS`) a `metering_expiring` alert is raised and
  repeated every 12 hours, and at 48 hours the record becomes `expired` (lost revenue, `metering_expired` alert) and is
  never sent again. `409` means IBM already has the record, so it counts as sent. When IBM refuses a
  whole request, the broker halves it until the record at fault stands alone; the rest go through in the same run and
  that record is sent on its own from then on (only if IBM accepted something in that run: in an outage that refuses
  everything, no record is singled out). Alerts carry only IBM's status and code; its message stays in D1
  (`last_error`), because it can name CRNs and accounts. Free instances submit nothing.
- **Reconciliation** (cron `17 3 * * *`): reads IBM Resource Controller's instances of `SERVICE_ID` page by page and
  writes `drift` rows (`missing_in_ibm`, `missing_in_broker`, `plan_mismatch`). A pass that needs more pages than one
  invocation allows resumes on the next hourly run. **Orphans** (billed here, but absent, `removed` or
  `pending_reclamation` in Resource Controller, and older than an hour) raise an `orphan` alert. **Billing is never
  stopped**, see question 7 in [Open questions](#open-questions-for-ibm). The daily job also checks D1 itself: an enabled
  Standard instance with no open plan period (not billed), or a disabled or deleted one with an open period (billed when
  it shouldn't be), raises a `period_mismatch` alert.
- **Stopping billing**: after a DELETE or a disable (reclamation soft delete, account suspension) no later month is
  reported. The month already reported stands. Duplicate or late DELETEs are `410`. See
  [RUNBOOK.md](RUNBOOK.md#teardown-and-billing-stop).
- **Resilience**: stateless per request (all state in D1), every OSB call is idempotent, every outbound call has a
  timeout (10 s; 5 s on request paths), and any D1 or IBM failure returns `503` with `Retry-After: 30` at once instead
  of hanging. D1 batches are atomic, so IBM's retry after a `5xx` starts clean.
- **Monitoring**: `GET /health` (no auth, no customer data) checks D1 (`"d1": "ok"`; `"status": "down"` when
  unreachable), and shows the last metering and reconciliation runs (with `age_minutes`, `metering_stale` after 3 h),
  the usage backlog (with `submit_by`, when its oldest record is lost), `usage_expired`, orphans stopped and recent alerts.
  It returns `503` when degraded or down, and is degraded only when a person is needed: an alert in the last 26 hours
  (`alert_kinds`), two failed metering runs in a row, or none completed for 3 hours. `ALERT_WEBHOOK` (optional) also gets
  every alert as `{ "text": ... }`, for Slack.
- **Outside check**: [`.github/workflows/broker-uptime.yml`](../.github/workflows/broker-uptime.yml) calls `/health` and
  `/v2/catalog` from GitHub's network, about every 10 minutes at best, and emails the owner once per problem
  ([runbook](RUNBOOK.md#outside-check)).
- **Recovery**: D1 Time Travel for the last 7 days, then a daily encrypted copy outside Cloudflare
  ([runbook](RUNBOOK.md#recovery)). There is no second live broker: two could bill a customer twice.

### Free-plan limits

- **≤ 50 subrequests per invocation**: every outbound call goes through a budget (`MAX_SUBREQUESTS`, default 45). An
  hourly run uses 1 IAM call + at most `MAX_METERING_BATCHES` (10) metering calls (1,000 records), and gives what is left
  to reconciliation. On the 1st every Standard instance is due at once: 1,000 an hour still clears 40,000 in two days.
- **≤ 10 ms CPU**: work per request is a few D1 statements; D1 and fetch waits don't count as CPU. Metering
  queues a month's records in two SQL statements.
- **D1 free tier** (5 M rows read, 100 k rows written a day): about 2 writes per Standard instance a month (queue insert
  and update), plus a few per hourly run.
- **Two cron triggers**, no Durable Objects, Queues, KV or paid add-ons.
- **Bearer CRN** adds at most one subrequest (the IAM keyset) on a cold isolate; imported keys are cached in memory, so
  a warm request is one RSA verify (well under 1 ms).

## Test

```sh
cd teamspace-broker && npm test   # Node.js 22.13+, uses node:sqlite as a D1 stand-in with the real migrations
```

## Deploy (not done yet: do these by hand when the service is registered)

1. `npx wrangler d1 create teamspace-broker`, then put the `database_id` in `wrangler.toml`.
2. `npx wrangler d1 migrations apply teamspace-broker --remote` (applies `0001.sql`, `0002.sql`, the lifecycle state, and
   `0003.sql`, the Free plan and monthly billing)
3. Secrets: `npx wrangler secret put BROKER_USER`, `BROKER_PASSWORD` (long random value), `IBM_METERING_APIKEY` (API key
   of the provider **service ID** that Partner Center authorizes for metering), optionally `ALERT_WEBHOOK`.
4. Partner Center gives the service and plan IDs: set `SERVICE_ID`, `FREE_PLAN_ID`, `STANDARD_PLAN_ID` in `wrangler.toml`.
   Until then they hold placeholders. An ID IBM has been given never changes, whatever the plan is called (the Free
   plan's placeholder still says `lite`).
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
2. **Plans**: `free` (type **Free**) and `standard` (type **Usage-based**). Partner Center has no Lite type for new
   products ([IBM docs](https://cloud.ibm.com/docs/sell?topic=sell-migrated-products)). Paid plans can't go live until the Digital
   Platform Reseller Agreement is approved.
3. **Metric** on `standard`: **Instance** (IBM's list, metering model `monthlyproration`), graduated tiers per account
   (below, unconfirmed). If the metric ID Partner Center shows isn't `INSTANCE`, set `METERING_MEASURE`.
4. **Broker**: URL `https://broker.madewithbestpractice.com`, authentication scheme **Bearer CRN** (no username or
   password; copy the broker CRN into `ALLOWED_BROKER_CRNS`). Basic still works while `BROKER_AUTH_MODE = "both"`.
   Plan updateable: yes. Bindable: no. Location(s): the same list as `SUPPORTED_LOCATIONS`.
5. **Metering**: authorize the provider service ID whose API key is `IBM_METERING_APIKEY` to submit usage.

### Metering validation evidence

Partner Center asks for evidence that metered usage rates correctly (*Pricing → Test estimation and metering*):

1. After the initial pricing approval, provision a Standard instance in a test account and copy its CRN.
2. Dry run: `node scripts/submit-test-usage.mjs --service-id <service ID> --plan <standard plan ID> --instance <CRN>`
   prints the exact record (`INSTANCE` = 1, `start` = `end` = now, region `us-south`). For another moment in the
   instance's life, add `--at <epoch ms>`. The broker also reports this instance within the hour; a second record in the
   same month may be rated twice, so use an instance the broker doesn't meter or take the broker's own record as evidence.
3. Send it: export `IBM_METERING_APIKEY` (the provider service ID key), then add `--send`. Each record must come back `201`;
   anything else, fix and resend. Screenshot the output (the submitted JSON and response).
4. Enter the same usage in *Test estimation and metering* → **Calculate cost**, screenshot the estimate.
5. After IBM's processing delay, screenshot **Manage → Billing and usage → Usage** in the test account showing the
   rated usage, and upload all three screenshots.

### Pricing

Standard is priced per Workplane per month. The tiers count the Standard instances in an account, and each price applies
only to the instances in its range:

| Standard instances in the account | Price each, per month |
| --- | --- |
| 1 to 5 | US$149 |
| 6 to 15 | US$119 |
| 16 and up | US$89 |

What follows is our reading of IBM's public docs for the *Instance* metric, not yet confirmed by IBM. It uses
[monthly proration](https://cloud.ibm.com/docs/sell?topic=sell-service-metering-integration#meter-integration-type-monthlyproration):

- **First month**: price x days left in the month, counting the creation day (UTC) / days in the month. Created on the
  16th of a 30-day month: 15/30, US$74.50.
- **Every later month**: the full price, however short the use. An instance deleted one minute into the 1st (UTC) pays
  for the whole month.
- **Deletion**: no refund for the rest of the month, and nothing from the next month on.

**Not confirmed by IBM yet**: the metric on our plan, and the tiers. See [Open questions](#open-questions-for-ibm).

### What is submitted

One record per instance per UTC month in which it spent any time on Standard: `quantity` 1 and `start` = `end` = the
first such moment. IBM requires the two to be equal and treats that day as the first one billed. IBM does the proration;
the broker never does. The moment is always inside the instance's life, because IBM answers `400` otherwise. A queued
record never changes, so a resend is identical and IBM answers `409`.

| Case | What the broker submits | What we expect IBM to charge |
| --- | --- | --- |
| Create on Standard | one record at the creation time | prorated from that day |
| Still there on the 1st | one record at 00:00 UTC on the 1st | full month |
| Delete, or disable and delete later, within 5 minutes of creating | nothing, ever (see below) | nothing |
| On Standard for under an hour across the turn of the month | one record, for the old month only (see below) | prorated from that day |
| Delete | nothing, and no record for later months | the month already reported stands |
| Delete and recreate in one month | one record each: they are two instances | both, each prorated from its own day if new this month |
| Free to Standard | one record at the time of the change | from that day, or the full month if the instance is from an earlier month (unconfirmed) |
| Standard to Free | nothing more; no record from the next month. Within 5 minutes of creating: no record at all | the month already reported stands |
| Standard, Free, Standard in one month | still one record | once |
| Disable (suspension, reclamation) | nothing more; no record for a month disabled throughout | the month already reported stands |
| Enable or restore, same month | nothing more | once |
| Enable or restore, later month | one record at that time | full month, by IBM's formula (unconfirmed) |
| IBM or the broker unavailable | resent hourly for two days; a missed turn of the month is caught up | once |

**Five-minute grace.** If a platform gives up waiting for the broker's answer to a provision, it deletes the instance
again ([OSB orphan mitigation](https://github.com/openservicebrokerapi/servicebroker/blob/v2.17/spec.md#orphan-mitigation)),
and nobody should pay for it. IBM documents no timeout; the OSB spec says "typically 60 seconds". So an instance is
reported only once it is 5 minutes old (`PROVISION_GRACE_MS`), and never if its
Standard time ended before that, whether by a delete, a disable (IBM's reclamation, with the delete days later) or a
move to Free. Restored or moved back later, it is billed from then.

**Turn of the month.** Created at 23:58 UTC on the last day and deleted at 00:04, an instance would cost a prorated day
plus a full month. Standard time that began last month is therefore reported for the new month only once it has lasted an
hour (`TURN_GRACE_MS`). This is our choice, not an IBM rule. The record still carries 00:00 on the 1st and goes out at
most an hour or so later, well inside IBM's two days.

### Free plan

Partner Center supports no Lite plans for new products, so the plan is a *Free* plan. IBM's
[one-instance block](https://cloud.ibm.com/docs/account?topic=account-nosecondlite) is documented only for Lite plans,
so nothing on IBM's side stops a second Free Workplane: **this broker's check is the only limit**. It is part of the
D1 statement that creates the instance or changes its plan, so requests that arrive together can't both pass. A disabled
instance keeps its slot, including one deleted but still restorable in reclamation. `ENFORCE_ONE_LITE = "false"` turns
the limit off (the variable keeps its name from when the plan was called Lite).

## Test-stage checklist

- [ ] `npm test` passes; CI green.
- [ ] `/health` is `200` with no runs; `/v2/catalog` without auth is `401`; with `X-Broker-API-Version: 1.0` is `412`.
- [ ] The outside check gets through: no Cloudflare bot challenge on the broker's host, which could stop IBM's calls too
      ([runbook](RUNBOOK.md#cloudflare-challenges-the-check)).
- [ ] Partner Center broker on Bearer CRN: test provision succeeds; a Basic call fails once `BROKER_AUTH_MODE = "bearer_crn"`.
- [ ] Suspend and reactivate (or delete and restore within reclamation): `GET /bluemix_v1/...` shows `enabled`, no
      second row for the month, `state_changes` rows written.
- [ ] Provision in a location outside `SUPPORTED_LOCATIONS` is refused.
- [ ] Partner Center test provision of Free in a test account → `201`, row in `instances`, dashboard link opens.
- [ ] Second Free in the same account is refused by the broker (`FreeLimitReached`) and the console shows our message.
- [ ] Provision Standard, wait for the next hourly run: one `usage_queue` row for the month, `status = 'sent'`; the usage
      shows in the account's Billing and usage after IBM's delay.
- [ ] Plan change Free → Standard → Free → Standard in one month: one row. Note what IBM charges for it.
- [ ] Delete the instance: `410` on repeat, no row for the next month. Note what IBM charges for the month.
- [ ] Wrong `IBM_METERING_APIKEY` for two hours: one `alerts` row, webhook received, `/health` is `503`; restore the key
      and the backlog drains.
- [ ] Daily reconciliation run: `runs` row `ok`, no unexpected `drift` rows.
- [ ] `wrangler tail` shows no CPU-limit or subrequest-limit errors.

## Not verified against IBM documentation

- Whether IBM's record of an instance's creation is never later than the moment the broker got the provision call. If it
  is, the first record is refused with `400` (see the runbook to correct and resend it).
- Bearer CRN claims follow IBM's sample token (no `aud`; `client_id` `resource-controller`); the extension endpoint
  shapes follow IBM's OSB API reference. That reclamation disables first and deletes last is inferred from IBM's
  reason codes (`IBMCLOUD_RECLAMATION_SCHEDULE`/`_RESTORE`); confirm with a Partner Center test.
- IBM's exact `X-Broker-API-Originating-Identity` payload (assumed `ibmcloud <base64 {"iam_id": ...}>`) and whether
  `context.region` is sent (the broker falls back to the CRN's location).

## Open questions for IBM

None of this is confirmed. We are asking IBM about 1 and 2 now; raise the rest in the same case:

1. **Metric**: is *Instance* with `monthlyproration` right for a monthly price per instance, what is its metric ID
   (`INSTANCE` is our assumption), and is `quantity` plain `1`? One IBM example for an instance measure sends
   `{ "previous": 0, "current": 1 }`.
2. **Tiers**: can *Instance* use graduated tiers (1 to 5, 6 to 15, 16 and up), counted across the account and not per
   instance? Does a prorated instance count as one or as its fraction?
3. **First month after a plan change**: for Free to Standard, is the charge prorated from the record's `end` or from the
   day the instance was provisioned (full price if that was an earlier month)? IBM's page says both, and the metering API
   reference adds that an instance keeps "the same pricing plan for the entire billing period".
4. **Deletion**: is the month of deletion always charged as reported, with no closing record expected from us?
5. **Enterprise accounts**: are the tiers counted per account or across the enterprise?
6. **Reporting frequency**: IBM's docs say "for metered plans, all providers must submit usage hourly" and "for fixed
   monthly fee plans, providers must submit usage data once per month". Does a usage-based plan on *Instance* with
   `monthlyproration` count as a fixed monthly fee plan? We submit once a month. If it must be hourly, do repeated
   records of quantity 1 in a month still rate as one?
7. **Reconciliation**: can our service ID list customers' instances of the service through Resource Controller
   (`GET /v2/resource_instances?resource_id=`)? Normally that API lists only the caller's own account. If IBM offers
   providers another endpoint, set `RESOURCE_CONTROLLER_URL` or adapt `listInstancesPage`. **Until this is confirmed,
   orphan handling is alert-only**: a customer's instance missing from the list may only mean we can't see it, and
   stopping its billing would be wrong.
