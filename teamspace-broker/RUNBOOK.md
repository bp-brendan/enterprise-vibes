# Workplane broker runbook

Operating the broker that meters the Workplane service on IBM Cloud. Everything here runs on the Cloudflare Workers
free plan and free GitHub Actions: there is no paid redundancy.

## Health

`GET https://broker.madewithbestpractice.com/health` (no auth, no customer data):

| `status` | HTTP | Meaning | First step |
| --- | --- | --- | --- |
| `ok` | 200 | D1 reachable, last metering run fine and under 3 hours old, no alerts in 24 h | none |
| `degraded` | 503 | An alert in the last 24 h, a failed metering run, or `metering_stale` (no run for 3 h) | read `alerts`, `runs` below |
| `down` | 503 | D1 unreachable (`"d1": "unreachable"`) | check the [Cloudflare status page](https://www.cloudflarestatus.com/) and `npx wrangler tail` |

Fields: `metering` / `reconcile` (last run, `age_minutes`), `usage_backlog` (pending records, oldest, `submit_by` = when
IBM stops taking the oldest), `usage_expired` (records lost so far),
`orphans_stopped`, `alerts_last_24h`.

```sh
cd teamspace-broker
npx wrangler d1 execute teamspace-broker --remote --command "SELECT * FROM alerts ORDER BY id DESC LIMIT 20"
npx wrangler d1 execute teamspace-broker --remote --command "SELECT kind, status, started_at, detail FROM runs ORDER BY id DESC LIMIT 20"
npx wrangler tail   # live logs: CPU or subrequest limit errors, "broker error", "health: D1 unreachable"
```

## External uptime check (free)

[`.github/workflows/broker-uptime.yml`](../.github/workflows/broker-uptime.yml) runs on GitHub Actions (free for this
public repo) at :11 and :41 every hour. It reads `/health` up to three times, a minute apart. If none is `200 ok` it
opens one issue labelled `broker-uptime` (later failures add nothing while it is open) and the next healthy run closes
it. GitHub emails repo watchers about new issues.

- Different URL: set the repository variable `BROKER_HEALTH_URL`. Run it by hand: Actions → *Broker uptime* → *Run workflow*.
- GitHub pauses scheduled workflows after 60 days without repository activity; re-enable it from the Actions tab.
- Scheduled runs can start a few minutes late when GitHub is busy. Pair it with `ALERT_WEBHOOK` for metering alerts.

## Resilience (built in, free)

- Workers run in every Cloudflare location with automatic failover; there is no server to restart. Each request is
  stateless and all state is in D1.
- Every OSB call is idempotent: a repeated provision is `200` (`409` if attributes differ), a repeated or late
  deprovision is `410`, a repeated enable/disable changes nothing. D1 batches are atomic, so a request that failed
  halfway left nothing written.
- Nothing hangs: outbound calls time out (10 s, 5 s on request paths), and any D1 or IBM failure answers `503` with
  `Retry-After: 30` straight away. IBM retries failed broker calls; after a failed provision a platform sends a
  DELETE (orphan mitigation). After a `5xx` nothing was written, so that DELETE is `410`. After a timeout the instance
  may exist, so it is `200` and removes it; deleted (or disabled) within 5 minutes of its creation, it is never billed.
- Cron runs are idempotent too: every run queues whatever this month and the last one still owe, and an instance can
  only be queued once a month. Usage survives an outage of under two days; after that IBM refuses it.
- Data recovery: D1 Time Travel restores the database to any minute in the retention window of the free plan
  (`npx wrangler d1 time-travel info teamspace-broker`, then `... restore teamspace-broker --timestamp=<ISO time>`).
  After a restore, records sent since then go out again with the same timestamp and IBM answers `409`, so nothing is
  billed twice; run reconciliation to catch up on
  instances created or deleted since.

## Teardown and billing stop

**How it stops.** Deleting a Workplane deployment (`terraform destroy`, undeploying its configuration in IBM Cloud
Projects, or a self-destruct undeploy) deletes the `ibm_resource_instance.workplane` resource in
`modules/team-console-core/subscription.tf`. That resource has no `prevent_destroy` or `ignore_changes`, and nothing
references it, so Terraform deletes it in its first wave even if another resource fails to delete
(`test/teardown.test.js` guards this). IBM then calls the broker:

1. **Soft delete** (accounts with reclamation): `PUT /bluemix_v1/service_instances/:id` `enabled: false`,
   `IBMCLOUD_RECLAMATION_SCHEDULE`. The open plan period closes: no later month is billed.
2. **Restore** within the reclamation period: `enabled: true`, `IBMCLOUD_RECLAMATION_RESTORE`. A new period opens:
   nothing more in a month already billed, otherwise one record at the restore time.
3. **Final delete**: OSB `DELETE /v2/service_instances/:id` → `200`, row soft-deleted (`deleted_at`). Without
   reclamation this is the only call and billing stops here.

The month of deletion stays as reported (no refund, no closing record) and nothing more is ever queued for the instance.
An instance that still exists at 00:00 UTC on the 1st is charged for the full month, unless its Standard time began less
than an hour before it ended.
A duplicate or late DELETE is `410` and changes nothing.

**If the broker was down when IBM deleted.** IBM keeps retrying and billing stops when the broker accepts the call. It only
matters across the turn of a month: the broker then queues a record for the new month, which IBM should refuse (`400`,
outside the instance's life). For a billing question, the instance's `usage_queue` rows show which months were submitted.

**Orphans (alert only).** The daily reconciliation compares D1 with Resource Controller. An instance billed here but
absent, `removed` or `pending_reclamation` there (and older than an hour) raises an `orphan` alert. Billing goes on,
because IBM hasn't confirmed that our service ID can list customers' instances: if it can't, every customer looks like an
orphan, and the alert repeats daily and keeps `/health` degraded. Check each one with IBM before acting. (An instance that
an earlier version of the job stopped, `state_reason = BROKER_RECONCILE_ORPHAN`, resumes when Resource Controller lists
it as active.)

```sh
npx wrangler d1 execute teamspace-broker --remote --command "SELECT id, account_id, plan, enabled, state_reason, drift FROM instances WHERE drift IS NOT NULL OR state_reason LIKE 'BROKER_%'"
```

**Period mismatch.** A `period_mismatch` alert means billing and state disagree for an instance. It points at a bug, so
find the cause before correcting anything. List them with:

```sh
npx wrangler d1 execute teamspace-broker --remote --command "SELECT i.id, i.plan, i.enabled, i.deleted_at, COUNT(p.id) AS open_periods FROM instances i LEFT JOIN plan_periods p ON p.instance_id = i.id AND p.end_ms IS NULL GROUP BY i.id HAVING open_periods <> (i.enabled = 1 AND i.deleted_at IS NULL)"
```

## Metering backlog

`usage_backlog.pending` should be near zero after each hourly run (on the 1st it can take a few). Unsent records are
retried every hour. **IBM refuses a record more than two days after its timestamp**, and each one is a month's charge:

| Alert | When | Do |
| --- | --- | --- |
| `metering` | two runs in a row failed | check `IBM_METERING_APIKEY` and [IBM Cloud status](https://cloud.ibm.com/status) |
| `metering_expiring` | a record is 12 hours old and still unsent; repeats every 12 hours | fix it before the time in the alert (`submit_by` in `/health`) |
| `metering_expired` | a record passed two days | lost revenue: review it, below |

```sh
npx wrangler d1 execute teamspace-broker --remote --command "SELECT id, instance_id, month, datetime(at / 1000, 'unixepoch') AS billed_from, status, attempts, rejected, last_error FROM usage_queue WHERE status <> 'sent' ORDER BY at"
```

- `400`: the metric ID is wrong (`METERING_MEASURE`), or the timestamp is outside the instance's life. If IBM deleted the
  instance before that timestamp, nothing is owed. If IBM shows a slightly later creation time, set `at` to a moment
  after it on the same day: IBM stored nothing, so the corrected record is safe to send.
- "returned HTTP 400" or "404" on a record with `rejected = 2`: IBM refused the whole request because of it, so it is
  sent alone.
- `404`: the metering definition isn't onboarded, or `SERVICE_ID` or the plan ID is wrong. `424`: IBM's metadata for the
  instance is broken; open a case.
- `409` is success: IBM already has the record. Accepted records can't be changed, so never edit a `sent` row.
- `expired` rows are never sent again and their month is closed. Don't submit a replacement with a later timestamp without
  asking IBM: the customer may be charged from that day, or twice.

## Getting paid

IBM pays monthly by EFT on the last day of the second month after the usage month: March usage is paid on May 31.
Only usage IBM's metering service has accepted is rated and paid, so drain the backlog before month end.

## Deploying a change

```sh
cd teamspace-broker && npm test
npx wrangler d1 migrations apply teamspace-broker --remote   # only when migrations/ has a new file
npx wrangler deploy
curl -s https://broker.madewithbestpractice.com/health
```

**Never run a migration file by hand or twice**; `migrations apply` tracks what is done. Rerunning 0003 would drop the
record of which months were already submitted.

**Migration 0003** (Free plan, monthly billing) drops the hourly `usage_queue`, and it and the matching Worker need each
other: with only one of them in, Free provisions answer `503` and metering runs fail, so run the two commands back to
back. Check first that
no hourly record exists (both counts must be 0):

```sh
npx wrangler d1 execute teamspace-broker --remote --command "SELECT (SELECT COUNT(*) FROM usage_queue) AS queued, (SELECT COUNT(*) FROM instances WHERE plan = 'standard') AS standard"
```

Support boundary: this broker and Workplane are supported by the Workplane provider; IBM Cloud account, billing and
platform issues go to IBM Cloud Support.
