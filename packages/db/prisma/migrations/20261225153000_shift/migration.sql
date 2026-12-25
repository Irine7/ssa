-- Derived, advisory only. Source rows and allocation rules remain authoritative.
CREATE TABLE shift_heads (
  run_id uuid PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
  revision bigint NOT NULL DEFAULT 0, applied bigint NOT NULL DEFAULT -1,
  action text NOT NULL DEFAULT 'HOLD', touched integer NOT NULL DEFAULT 0,
  pending_since timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE shift_changes (
  run_id uuid REFERENCES shift_heads(run_id) ON DELETE CASCADE,
  revision bigint NOT NULL, intent_id uuid NOT NULL, PRIMARY KEY(run_id, revision)
);
INSERT INTO shift_heads(run_id) SELECT DISTINCT run_id FROM intent_snapshots;
CREATE FUNCTION queue_shift_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v bigint;
BEGIN
  INSERT INTO shift_heads(run_id,revision) VALUES(NEW.run_id,1)
  ON CONFLICT(run_id) DO UPDATE SET revision=shift_heads.revision+1,
    pending_since=CASE WHEN shift_heads.revision=shift_heads.applied THEN now() ELSE shift_heads.pending_since END
  RETURNING revision INTO v;
  INSERT INTO shift_changes VALUES(NEW.run_id,v,NEW.intent_id);
  RETURN NEW;
END $$;
CREATE TRIGGER shift_changed AFTER INSERT OR UPDATE ON intent_snapshots
FOR EACH ROW EXECUTE FUNCTION queue_shift_change();
CREATE INDEX shift_pending ON shift_heads(pending_since) WHERE revision<>applied;
