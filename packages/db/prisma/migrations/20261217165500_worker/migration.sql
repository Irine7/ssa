BEGIN;

ALTER TABLE tx_checks ADD COLUMN fee_bump BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE source_checkpoints
  ADD COLUMN scanned_at TIMESTAMPTZ(0),
  ADD COLUMN next_poll_at TIMESTAMPTZ(0),
  ADD COLUMN poll_failures INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN lease_until TIMESTAMPTZ(0),
  ADD COLUMN lease_token UUID;

ALTER TABLE work_items
  ADD COLUMN lease_token UUID,
  ADD COLUMN discovered_at TIMESTAMPTZ(0);

CREATE INDEX expired_work ON work_items(lease_until) WHERE status = 'RUNNING';
CREATE INDEX unresolved_discovery ON work_items(run_id) WHERE discovered_at IS NOT NULL AND status <> 'DONE';

CREATE TABLE worker_heartbeats (
  id UUID PRIMARY KEY,
  seen_at TIMESTAMPTZ(0) NOT NULL,
  ready BOOLEAN NOT NULL
);
CREATE INDEX worker_heartbeats_seen_at_idx ON worker_heartbeats(seen_at);

COMMIT;
