-- 1. The "lite" plan becomes "free" (Partner Center has no Lite plans for new products). SQLite can't change a CHECK in
-- place, so the tables are rebuilt (plan_periods too: D1 enforces its foreign key, so instances can't be dropped while
-- it is referenced). Plan IDs (plan_id) are copied unchanged.
-- Never rerun this file by hand. It is applied once, by `wrangler d1 migrations apply`: a second run would drop the new
-- usage_queue and with it the record of which months were already submitted.
-- Apply right before deploying the matching Worker: the older Worker writes 'lite', which this schema refuses.

CREATE TABLE instances_new (
  id                    TEXT PRIMARY KEY,
  account_id            TEXT NOT NULL,
  plan                  TEXT NOT NULL CHECK (plan IN ('free', 'standard')),
  plan_id               TEXT NOT NULL,
  service_id            TEXT NOT NULL,
  region                TEXT NOT NULL,
  resource_instance_crn TEXT,
  resource_group_crn    TEXT,
  platform              TEXT,
  originating_iam_id    TEXT,
  api_version           TEXT,
  drift                 TEXT,
  created_at            INTEGER NOT NULL,
  updated_at            INTEGER NOT NULL,
  deleted_at            INTEGER,
  enabled               INTEGER NOT NULL DEFAULT 1,
  state_reason          TEXT,
  state_initiator       TEXT,
  state_changed_at      INTEGER
);
INSERT INTO instances_new (id, account_id, plan, plan_id, service_id, region, resource_instance_crn, resource_group_crn,
    platform, originating_iam_id, api_version, drift, created_at, updated_at, deleted_at, enabled, state_reason,
    state_initiator, state_changed_at)
  SELECT id, account_id, CASE plan WHEN 'lite' THEN 'free' ELSE plan END, plan_id, service_id, region,
    resource_instance_crn, resource_group_crn, platform, originating_iam_id, api_version, drift, created_at, updated_at,
    deleted_at, enabled, state_reason, state_initiator, state_changed_at
  FROM instances;
CREATE TABLE plan_periods_copy AS SELECT id, instance_id, plan, plan_id, start_ms, end_ms FROM plan_periods;
DROP TABLE plan_periods;
DROP TABLE instances;
ALTER TABLE instances_new RENAME TO instances;
CREATE INDEX instances_account_plan ON instances (account_id, plan) WHERE deleted_at IS NULL;
CREATE INDEX instances_crn ON instances (resource_instance_crn);

CREATE TABLE plan_periods (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  instance_id TEXT NOT NULL REFERENCES instances (id),
  plan        TEXT NOT NULL CHECK (plan IN ('free', 'standard')),
  plan_id     TEXT NOT NULL,
  start_ms    INTEGER NOT NULL,
  end_ms      INTEGER
);
INSERT INTO plan_periods (id, instance_id, plan, plan_id, start_ms, end_ms)
  SELECT id, instance_id, CASE plan WHEN 'lite' THEN 'free' ELSE plan END, plan_id, start_ms, end_ms FROM plan_periods_copy;
DROP TABLE plan_periods_copy;
CREATE INDEX plan_periods_open ON plan_periods (instance_id) WHERE end_ms IS NULL;
CREATE INDEX plan_periods_plan_time ON plan_periods (plan, start_ms, end_ms);

-- 2. Billing is monthly on IBM's Instance metric: one record per instance per UTC month it spent time on Standard.
-- The hourly queue is dropped, not converted: nothing was on sale and its records must never be sent. Check that it
-- is empty before applying this.
DROP TABLE usage_queue;
DELETE FROM meta WHERE key = 'metering_cursor';

CREATE TABLE usage_queue (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  instance_id           TEXT NOT NULL,
  month                 TEXT NOT NULL,                -- billing month, 'YYYY-MM' (UTC)
  resource_instance_crn TEXT NOT NULL,
  plan_id               TEXT NOT NULL,
  region                TEXT NOT NULL,
  at                    INTEGER NOT NULL,             -- first Standard moment of the month; sent as start and end
  measure               TEXT NOT NULL,
  quantity              INTEGER NOT NULL DEFAULT 1,
  -- 'expired' = not accepted within IBM's two days: lost revenue, kept for review
  status                TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'expired')),
  attempts              INTEGER NOT NULL DEFAULT 0,
  rejected              INTEGER NOT NULL DEFAULT 0,   -- 1 = IBM refused this record; 2 = it made IBM refuse the whole
                                                      -- request, so it is sent on its own
  next_attempt_at       INTEGER NOT NULL DEFAULT 0,
  last_error            TEXT,                         -- IBM's full answer: may name CRNs, never put it in an alert
  last_code             TEXT,                         -- status and code only: safe for alerts
  sent_at               INTEGER,
  UNIQUE (instance_id, month)                         -- never a second charge for a month
);
CREATE INDEX usage_queue_due ON usage_queue (status, at);
