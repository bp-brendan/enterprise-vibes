-- IBM Cloud lifecycle extension (PUT/GET /bluemix_v1/service_instances/:id): an instance can be disabled
-- (account suspension, reclamation scheduled, admin request) and re-enabled without being deleted.
-- While disabled no plan period is open, so metering stops; re-enabling opens a new period on the current plan.
ALTER TABLE instances ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE instances ADD COLUMN state_reason TEXT;        -- last reason_code IBM sent (e.g. IBMCLOUD_ACCT_SUSPEND)
ALTER TABLE instances ADD COLUMN state_initiator TEXT;     -- initiator_id from the last state change
ALTER TABLE instances ADD COLUMN state_changed_at INTEGER; -- epoch ms of the last enable/disable

-- History of enable/disable calls, for support and billing questions.
CREATE TABLE state_changes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  instance_id TEXT NOT NULL,
  enabled     INTEGER NOT NULL,
  reason_code TEXT,
  initiator   TEXT,
  at          INTEGER NOT NULL
);
CREATE INDEX state_changes_instance ON state_changes (instance_id, at);
