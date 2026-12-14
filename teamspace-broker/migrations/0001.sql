-- Teamspace broker schema (Cloudflare D1 / SQLite). Apply with:
--   wrangler d1 migrations apply teamspace-broker --remote
-- Times are epoch milliseconds (UTC).

-- One row per IBM Cloud service instance the broker has provisioned. Rows are soft-deleted (deleted_at) so
-- metering can bill the final partial hour and reconciliation can tell "deleted" from "never seen".
CREATE TABLE instances (
  id                    TEXT PRIMARY KEY,           -- OSB instance_id (IBM sends the resource instance GUID)
  account_id            TEXT NOT NULL,              -- context.account_id
  plan                  TEXT NOT NULL CHECK (plan IN ('lite', 'standard')),
  plan_id               TEXT NOT NULL,              -- global catalog plan ID
  service_id            TEXT NOT NULL,
  region                TEXT NOT NULL,
  resource_instance_crn TEXT,                       -- context.crn
  resource_group_crn    TEXT,
  platform              TEXT,                       -- context.platform ("ibmcloud")
  originating_iam_id    TEXT,                       -- from X-Broker-API-Originating-Identity (last change)
  api_version           TEXT,                       -- X-Broker-API-Version (last change)
  drift                 TEXT,                       -- latest reconciliation finding, NULL when in step
  created_at            INTEGER NOT NULL,
  updated_at            INTEGER NOT NULL,
  deleted_at            INTEGER
);
CREATE INDEX instances_account_plan ON instances (account_id, plan) WHERE deleted_at IS NULL;
CREATE INDEX instances_crn ON instances (resource_instance_crn);

-- Plan history: one row per stretch of time an instance spent on a plan (end_ms NULL = still on it).
-- Metering bills only 'standard' periods, so a plan switch mid-hour bills the exact fraction.
CREATE TABLE plan_periods (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  instance_id TEXT NOT NULL REFERENCES instances (id),
  plan        TEXT NOT NULL,
  plan_id     TEXT NOT NULL,
  start_ms    INTEGER NOT NULL,
  end_ms      INTEGER
);
CREATE INDEX plan_periods_open ON plan_periods (instance_id) WHERE end_ms IS NULL;
CREATE INDEX plan_periods_plan_time ON plan_periods (plan, start_ms, end_ms);

-- Usage records waiting for (or already accepted by) IBM's Usage Metering API. One row per instance per
-- clock hour: the UNIQUE key makes enqueueing idempotent, and the hour window makes resubmission safe.
CREATE TABLE usage_queue (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  instance_id           TEXT NOT NULL,
  resource_instance_crn TEXT NOT NULL,
  plan_id               TEXT NOT NULL,
  region                TEXT NOT NULL,
  window_start          INTEGER NOT NULL,
  window_end            INTEGER NOT NULL,
  measure               TEXT NOT NULL,
  quantity              REAL NOT NULL,
  status                TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'dead')),
  attempts              INTEGER NOT NULL DEFAULT 0,
  next_attempt_at       INTEGER NOT NULL DEFAULT 0,
  last_error            TEXT,
  sent_at               INTEGER,
  UNIQUE (instance_id, window_start)
);
CREATE INDEX usage_queue_due ON usage_queue (status, next_attempt_at);

-- One row per scheduled job run, for /health and monitoring.
CREATE TABLE runs (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  kind             TEXT NOT NULL CHECK (kind IN ('metering', 'reconcile')),
  started_at       INTEGER NOT NULL,
  finished_at      INTEGER,
  status           TEXT NOT NULL CHECK (status IN ('running', 'ok', 'partial', 'failed')),
  records_enqueued INTEGER NOT NULL DEFAULT 0,
  records_sent     INTEGER NOT NULL DEFAULT 0,
  records_failed   INTEGER NOT NULL DEFAULT 0,
  subrequests      INTEGER NOT NULL DEFAULT 0,
  detail           TEXT
);
CREATE INDEX runs_kind_started ON runs (kind, started_at);

CREATE TABLE alerts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at  INTEGER NOT NULL,
  kind        TEXT NOT NULL,
  message     TEXT NOT NULL,
  notified_at INTEGER
);

-- Reconciliation: instances IBM's Resource Controller reports, collected page by page across runs.
CREATE TABLE recon_seen (
  guid       TEXT PRIMARY KEY,
  crn        TEXT,
  plan_id    TEXT,
  state      TEXT,
  account_id TEXT
);

-- Reconciliation findings, one generation per completed pass.
CREATE TABLE drift (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  gen         INTEGER NOT NULL,
  instance_id TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('missing_in_ibm', 'missing_in_broker', 'plan_mismatch')),
  detail      TEXT,
  detected_at INTEGER NOT NULL
);
CREATE INDEX drift_gen ON drift (gen);

-- Small key/value state: metering cursor, reconciliation progress.
CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
