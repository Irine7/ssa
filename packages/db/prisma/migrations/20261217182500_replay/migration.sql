BEGIN;

CREATE TABLE replay_states (
  run_id UUID PRIMARY KEY,
  intent_id UUID NOT NULL,
  mode "Mode" DEFAULT 'RECORDED_TESTNET' NOT NULL CHECK (mode = 'RECORDED_TESTNET'),
  capture_id TEXT NOT NULL,
  capture_digest TEXT NOT NULL CHECK (capture_digest ~ '^[0-9a-f]{64}$'),
  next_step INTEGER NOT NULL DEFAULT 0 CHECK (next_step >= 0),
  CONSTRAINT replay_states_run_id_mode_fkey FOREIGN KEY (run_id, mode)
    REFERENCES runs(id, mode) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT replay_states_run_id_intent_id_fkey FOREIGN KEY (run_id, intent_id)
    REFERENCES payment_intents(run_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE FUNCTION protect_replay_progress() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.run_id, NEW.intent_id, NEW.mode, NEW.capture_id, NEW.capture_digest)
        = (OLD.run_id, OLD.intent_id, OLD.mode, OLD.capture_id, OLD.capture_digest)
        AND NEW.next_step = OLD.next_step + 1 THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'Immutable replay source or invalid position' USING ERRCODE = '23514';
END $$;

CREATE TRIGGER replay_progress_guard BEFORE UPDATE OR DELETE ON replay_states
  FOR EACH ROW EXECUTE FUNCTION protect_replay_progress();

COMMIT;
