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

Fields: `metering` / `reconcile` (last run, `age_minutes`), `usage_backlog` (pending records, oldest window),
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
  `Retry-After: 30` straight away. IBM retries failed broker calls; after a failed provision it sends a DELETE
  (orphan mitigation), which is `410` because nothing was written.
- Cron runs are idempotent too: a missed hour is caught up from `metering_cursor` (up to `MAX_CATCH_UP_HOURS` a run)
  and a usage record per instance per hour can only be queued once.
- Data recovery: D1 Time Travel restores the database to any minute in the retention window of the free plan
  (`npx wrangler d1 time-travel info teamspace-broker`, then `... restore teamspace-broker --timestamp=<ISO time>`).
  After a restore the cursor and `UNIQUE` keys keep metering from double-billing; run reconciliation to catch up on
  instances created or deleted since.

## Teardown and billing stop

**How it stops.** Deleting a Workplane deployment (`terraform destroy`, undeploying its configuration in IBM Cloud
Projects, or a self-destruct undeploy) deletes the `ibm_resource_instance.workplane` resource in
`modules/team-console-core/subscription.tf`. That resource has no `prevent_destroy` or `ignore_changes`, and nothing
references it, so Terraform deletes it in its first wave even if another resource fails to delete
(`test/teardown.test.js` guards this). IBM then calls the broker:

1. **Soft delete** (accounts with reclamation): `PUT /bluemix_v1/service_instances/:id` `enabled: false`,
   `IBMCLOUD_RECLAMATION_SCHEDULE`. The open plan period closes: metering stops at that timestamp.
2. **Restore** within the reclamation period: `enabled: true`, `IBMCLOUD_RECLAMATION_RESTORE`. A new period opens:
   metering resumes.
3. **Final delete**: OSB `DELETE /v2/service_instances/:id` → `200`, row soft-deleted (`deleted_at`). Without
   reclamation this is the only call and metering stops here.

The final partial hour is queued by the next hourly run, sent once, and nothing more is ever queued for the instance.
A duplicate or late DELETE is `410` and changes nothing.

**If the broker was down when IBM deleted.** IBM keeps retrying; metering stops when the broker accepts the call, so
at most the outage is billed. For a billing question, the instance's `usage_queue` rows show exactly which hours
were submitted.

**Orphans.** The daily reconciliation compares D1 with Resource Controller. An instance still metered here but absent,
`removed` or `pending_reclamation` there (and older than an hour) is stopped at once
(`state_reason = BROKER_RECONCILE_ORPHAN`, an `orphan` alert). If Resource Controller later lists it `active` again it
resumes by itself. If the list came back empty while several instances would be stopped, nothing is stopped and an
`orphan_guard` alert asks you to look:

```sh
npx wrangler d1 execute teamspace-broker --remote --command "SELECT id, account_id, plan, enabled, state_reason, drift FROM instances WHERE drift IS NOT NULL OR state_reason LIKE 'BROKER_%'"
```

## Metering backlog

`usage_backlog.pending` should be near zero after each hourly run. Records back off 1, 2, 4 ... 24 hours and go `dead`
after 12 attempts (alert `metering_dead`). Check `IBM_METERING_APIKEY` (`npx wrangler secret put IBM_METERING_APIKEY`)
and the `last_error` column:

```sh
npx wrangler d1 execute teamspace-broker --remote --command "SELECT status, COUNT(*), MIN(window_start), MAX(last_error) FROM usage_queue GROUP BY status"
```

To retry dead records after fixing the cause:
`UPDATE usage_queue SET status = 'pending', attempts = 0, next_attempt_at = 0 WHERE status = 'dead'`.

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

Support boundary: this broker and Workplane are supported by the Workplane provider; IBM Cloud account, billing and
platform issues go to IBM Cloud Support.
