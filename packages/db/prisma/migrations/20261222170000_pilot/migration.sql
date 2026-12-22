BEGIN;

CREATE TABLE pilot_organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE CHECK (length(name) BETWEEN 1 AND 100)
);

CREATE TABLE pilot_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES pilot_organizations(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  role TEXT NOT NULL CHECK (role IN ('ADMIN', 'OPERATOR', 'AUDITOR')),
  digest TEXT NOT NULL UNIQUE CHECK (digest ~ '^[0-9a-f]{64}$'),
  created_at TIMESTAMPTZ(0) NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ(0)
);
CREATE INDEX pilot_keys_organization_id_idx ON pilot_keys(organization_id);

ALTER TABLE runs ADD COLUMN pilot_organization_id UUID REFERENCES pilot_organizations(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE runs ADD CONSTRAINT pilot_runs_live_only CHECK (pilot_organization_id IS NULL OR mode = 'LIVE_TESTNET');
ALTER TABLE runs ADD CONSTRAINT runs_pilot_organization_id_id_key UNIQUE (pilot_organization_id, id);

CREATE FUNCTION protect_pilot_run() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.pilot_organization_id IS DISTINCT FROM OLD.pilot_organization_id THEN
    RAISE EXCEPTION 'Cannot change organization on an existing run' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pilot_run_guard BEFORE UPDATE OF pilot_organization_id ON runs
  FOR EACH ROW EXECUTE FUNCTION protect_pilot_run();

CREATE TABLE pilot_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sequence BIGSERIAL NOT NULL UNIQUE,
  organization_id UUID NOT NULL,
  run_id UUID NOT NULL,
  intent_id UUID NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  state TEXT NOT NULL CHECK (state IN ('UNPAID', 'PARTIAL', 'EXACT', 'OVERPAID')),
  received_units NUMERIC(38, 0) NOT NULL CHECK (received_units >= 0),
  occurred_at TIMESTAMPTZ(0) NOT NULL DEFAULT now(),
  next_attempt_at TIMESTAMPTZ(0) NOT NULL DEFAULT now(),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  lease_token UUID,
  lease_until TIMESTAMPTZ(0),
  delivered_at TIMESTAMPTZ(0),
  failed_at TIMESTAMPTZ(0),
  UNIQUE (run_id, intent_id, version),
  FOREIGN KEY (organization_id, run_id) REFERENCES runs(pilot_organization_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  FOREIGN KEY (run_id, intent_id) REFERENCES payment_intents(run_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE INDEX pilot_outbox_organization_id_next_attempt_at_sequence_idx ON pilot_outbox(organization_id, next_attempt_at, sequence);

CREATE FUNCTION emit_pilot_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.version = OLD.version THEN
    RETURN NEW;
  END IF;
  INSERT INTO pilot_outbox (organization_id, run_id, intent_id, version, state, received_units)
    SELECT pilot_organization_id, NEW.run_id, NEW.intent_id, NEW.version, NEW.state, NEW.received_units
      FROM runs WHERE id = NEW.run_id AND pilot_organization_id IS NOT NULL;
  RETURN NEW;
END $$;
CREATE TRIGGER pilot_snapshot_outbox AFTER INSERT OR UPDATE OF version ON intent_snapshots
  FOR EACH ROW EXECUTE FUNCTION emit_pilot_snapshot();

COMMIT;
