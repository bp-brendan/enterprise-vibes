# Workplane broker runbook

Operating the broker that meters the Workplane service on IBM Cloud. Everything here runs on the Cloudflare Workers
free plan and free GitHub Actions: there is no paid redundancy.

## Health

`GET https://broker.madewithbestpractice.com/health` (no auth, no customer data):

| `status` | HTTP | Meaning | First step |
| --- | --- | --- | --- |
| `ok` | 200 | D1 reachable, a metering run completed in the last 3 hours, no alerts in 26 h | none |
| `degraded` | 503 | A person is needed: an alert in the last 26 h (`alert_kinds`), two failed metering runs in a row, or `metering_stale` (none completed for 3 h) | [What makes it degraded](#what-makes-it-degraded) |
| `down` | 503 | D1 unreachable (`"d1": "unreachable"`) | check the [Cloudflare status page](https://www.cloudflarestatus.com/) and `npx wrangler tail` |

Fields: `metering` / `reconcile` (last run, `age_minutes`), `usage_backlog` (pending records, oldest, `submit_by` = when
IBM stops taking the oldest), `usage_expired` (records lost so far),
`orphans_stopped`, `alerts_last_24h`, `alert_kinds` (the last 26 hours, so alerts that repeat daily never lapse between
two runs).

```sh
cd teamspace-broker
npx wrangler d1 execute teamspace-broker --remote --command "SELECT * FROM alerts ORDER BY id DESC LIMIT 20"
npx wrangler d1 execute teamspace-broker --remote --command "SELECT kind, status, started_at, detail FROM runs ORDER BY id DESC LIMIT 20"
npx wrangler tail   # live logs: CPU or subrequest limit errors, "broker error", "health: D1 unreachable"
```

### What makes it degraded

| What | `alert_kinds` | Degraded for |
| --- | --- | --- |
| Two metering runs in a row failed | `metering` | until a run succeeds, and at least 26 h |
| No metering run completed for 3 h (cron stopped, or runs are killed midway) | none, `metering_stale` is true | until a run completes |
| Usage 12 hours old and still unsent (IBM's limit is 48) | `metering_expiring`, repeats every 12 h | until 26 h after the last repeat |
| Usage lost at 48 hours | `metering_expired` | 26 h; `usage_expired` keeps the count |
| Billing and state disagree | `period_mismatch`, repeats daily | until a day after it is fixed |
| Billed here, not listed by IBM; or any difference | `orphan`, `drift`, repeat daily | until a day after it is fixed |

`test/health.test.js` checks each one. What doesn't degrade it:

- **One failed metering run**: it is retried within the hour, with two days to spare.
- **A failed reconciliation** (`reconcile.status`). It fails every hour until `IBM_METERING_APIKEY` is set, which is expected.
  Once the key is set, look at `/health` yourself: if it still says `failed`, orphans and drift aren't being checked and
  nothing will alert you. Whether IBM lets our key list customers' instances is open (README, question 7).

## Outside check

[`.github/workflows/broker-uptime.yml`](../.github/workflows/broker-uptime.yml) calls the broker from GitHub's network, so it
also notices when Cloudflare itself is the problem. Free on this public repository, no secrets. It wants `200 ok` from
`/health` and `401` from `/v2/catalog` without credentials. It tries five times, a minute apart, so a deploy or a blip
is silent.

A real problem opens one issue labelled `broker-uptime` **and fails that run, which is what emails the owner**. While the
issue is open, later runs only edit it. A run fails again, with a new email, when there is a new cause or after another 24
hours. The first healthy run closes the issue. Issues and logs are public: they carry fixed texts and status codes only.

| The issue says | Do |
| --- | --- |
| no usable answer | [Cloudflare status](https://www.cloudflarestatus.com/), then `npx wrangler tail`; after a bad deploy, `npx wrangler rollback` |
| can't reach its database | as above; see [Recovery](#recovery) if data is gone |
| reports a problem that needs a person | `/health`, then [What makes it degraded](#what-makes-it-degraded) |
| the catalog didn't refuse a call without credentials | check `BROKER_AUTH_MODE` and the last deploy |
| Cloudflare challenged the check as a bot | below |

Run it by hand: Actions → *Broker uptime* → *Run workflow*. With *dry run* it only reports. Another address: repository
variable `BROKER_ORIGIN`.

### Cloudflare challenges the check

On 2026-12-15 Cloudflare answered every call from GitHub's runners with its "Just a moment..." page (`403`,
`cf-mitigated: challenge`), while the broker was healthy. **IBM also calls from data centres. If its calls are challenged,
provisioning and, worse, deletes fail before they reach the broker**, and nothing shows in the broker's own data. Fix this
before going live:

1. Cloudflare dashboard → `madewithbestpractice.com` → Security → Events. Filter on host
   `broker.madewithbestpractice.com` and read **Service**.
2. *Bot Fight Mode*: turn it off (Security → Settings → Bot traffic). It covers the whole domain and
   [can't be skipped by a rule](https://developers.cloudflare.com/bots/get-started/bot-fight-mode/). The broker has its own
   authentication. Anything else (a custom or managed rule, *Under Attack* mode): add an exception for that host.
3. Run the check by hand. It closes the issue when both calls get through.

### How GitHub treats it

- **Who gets the email**: the person who last edited the `cron` line, or who last re-enabled the workflow
  ([GitHub docs](https://docs.github.com/en/actions/concepts/workflows-and-actions/notifications-for-workflow-runs)). Their
  GitHub → Settings → Notifications → *Actions* must have email on; "only failed workflows" is enough. People watching
  the repository also get the issue.
- **Timing is best effort.** The schedule says every 10 minutes, but GitHub delays and drops scheduled runs when busy. The
  earlier version, set to every 30 minutes, ran once in its first 21 hours. Expect gaps of an hour or more. The broker keeps
  a problem visible for at least 26 hours, so a gap delays the news and rarely hides it; a short full outage can be missed.
  See how often it really runs with `gh run list --workflow broker-uptime.yml --event schedule`. If minutes matter, add an
  uptime service; IBM's own retries cover short outages.
- **After 60 days without repository activity** GitHub switches scheduled workflows off in public repositories. Turn it back on
  in the Actions tab. The daily backup workflow in the private Workplane repository fails if this check is off or hasn't run
  for 12 hours.

## Alerts in Slack (optional)

The outside check already covers every alert. `ALERT_WEBHOOK` adds a Slack message at once, with the cause, but says nothing
when the broker itself is down.

1. <https://api.slack.com/apps> → Create New App → From scratch → Incoming Webhooks → On → Add New Webhook → pick a channel,
   and copy the URL. Treat it as a password.
2. Test it: `curl -X POST -H 'content-type: application/json' -d '{"text":"Workplane broker test"}' '<URL>'`
3. In `teamspace-broker/`: `npx wrangler secret put ALERT_WEBHOOK` and paste the URL. It is live at once. To remove it:
   `npx wrangler secret delete ALERT_WEBHOOK`.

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

## Recovery

### 1. D1 Time Travel (first choice, the last 7 days)

Always on, free, to the minute. The Workers Free plan keeps
[7 days](https://developers.cloudflare.com/d1/platform/limits/) (Paid: 30). A restore **overwrites the database in place**
and cancels running queries.

```sh
cd teamspace-broker
# 1. Pick the last good moment, in UTC, and see what changed since: a restore forgets these. Keep the output private.
npx wrangler d1 execute teamspace-broker --remote --command "SELECT id, plan, enabled, created_at, updated_at, deleted_at FROM instances WHERE updated_at > unixepoch('2027-01-05T14:00:00Z') * 1000"
# 2. Write down the current bookmark: it undoes the restore.
npx wrangler d1 time-travel info teamspace-broker
# 3. Restore.
npx wrangler d1 time-travel restore teamspace-broker --timestamp=2027-01-05T14:00:00Z
curl -s https://broker.madewithbestpractice.com/health
# Undo:
npx wrangler d1 time-travel restore teamspace-broker --bookmark=<bookmark from step 2>
```

If a migration was applied after that moment, the restored database has the old schema: apply the migration again
(`npx wrangler d1 migrations apply teamspace-broker --remote`) or roll the Worker back.

### 2. The daily copy outside Cloudflare

For a deleted database, a lost Cloudflare account or damage older than 7 days. The private Workplane repository keeps 90 days of
encrypted daily copies; the steps are in its `broker-backup/README.md`. At most a day of changes is missing. Backups hold
customers' IBM account and IAM IDs, so they never go in this repository, its artifacts or its issues.

### After any restore

IBM doesn't send past calls again. Go through what changed since the restored moment (step 1 above, or ask IBM):

- **Created since**: the broker doesn't know the instance, so it isn't billed, and its DELETE is answered `410`. Add it back.
- **Deleted or disabled since**: it is billed again from the 1st of next month. Mark it deleted or disabled, and close its
  open `plan_periods` row, before then.
- **Records sent since** go out again with the same timestamp and IBM answers `409`, so nothing is billed twice. Ones over two
  days old become `expired` and raise `metering_expired` although IBM has them: check before calling it lost revenue.

### If everything were lost: can IBM's data rebuild the list?

**Not by ourselves, as far as we know today, so the backup is essential.** Resource Controller normally lists only the caller's own
account, and IBM hasn't confirmed that our service ID can list customers' instances (README, question 7). IBM certainly has
the list: open a case with IBM and ask for every instance of our service.

Such a list (instance ID, CRN with the account ID and region, plan, state, creation time) is enough to recreate `instances` and
one open `plan_periods` row each. It can't give back plan changes, suspensions, or which months were already submitted. So before
the hourly job runs on a rebuilt database, add a `sent` row to `usage_queue` for every month already reported: a new
record with a slightly different timestamp isn't a duplicate to IBM and could charge the customer twice.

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

### Migrations: expand, deploy, contract

The migration and the Worker never change at the same instant, so **the Worker that is live must keep working on the new
schema, and the new Worker must tolerate a rollback**. Migration 0003 broke this rule, and `/health` failed for under a
minute between the two commands. An IBM call in that gap gets a `503`.

1. **Expand**: the migration only adds: a new table, or a column that is nullable or has a default. To change a
   `CHECK`, rename or restructure, add a new table or column beside the old one. Apply it; the live Worker doesn't notice.
2. **Deploy** the Worker that uses the new shape and still copes with rows the old Worker wrote.
3. **Contract**: drop the old table or column in a later PR, once the new Worker has run for a few days and you won't
   roll back.

Prove step 1 in the PR by running the live code on the new schema:
`git checkout origin/main -- src && npm test; git checkout HEAD -- src`. Only tests of the new behaviour may fail.
Write down the bookmark (`npx wrangler d1 time-travel info teamspace-broker`) before applying any migration. If a change truly
can't be split, say so in the PR and run the two commands back to back, away from :05 and 03:17 UTC.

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
