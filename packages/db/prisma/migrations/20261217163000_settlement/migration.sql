BEGIN;

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Mode" AS ENUM ('SYNTHETIC', 'RECORDED_TESTNET', 'LIVE_TESTNET');

-- CreateEnum
CREATE TYPE "Coverage" AS ENUM ('READY', 'DEGRADED', 'NEEDS_RESYNC');

-- CreateTable
CREATE TABLE "runs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "mode" "Mode" NOT NULL,
    "merchant_g" TEXT NOT NULL,
    "network_id" TEXT NOT NULL DEFAULT 'testnet',
    "asset_code" TEXT NOT NULL,
    "issuer_g" TEXT NOT NULL,
    "started_at" TIMESTAMPTZ(0) NOT NULL,
    "as_of" TIMESTAMPTZ(0) NOT NULL,
    "coverage" "Coverage" NOT NULL DEFAULT 'DEGRADED',
    "rules_version" TEXT NOT NULL DEFAULT 'v1',

    CONSTRAINT "runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_intents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "run_id" UUID NOT NULL,
    "external_id" TEXT NOT NULL,
    "memo" TEXT NOT NULL,
    "expected_units" BIGINT NOT NULL,
    "due_at" TIMESTAMPTZ(0) NOT NULL,
    "created_at" TIMESTAMPTZ(0) NOT NULL,

    CONSTRAINT "payment_intents_pkey" PRIMARY KEY ("run_id","id")
);

-- CreateTable
CREATE TABLE "tx_checks" (
    "run_id" UUID NOT NULL,
    "hash" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "provenance" "Mode" NOT NULL,
    "ledger" BIGINT,
    "application_order" INTEGER,
    "closed_at" TIMESTAMPTZ(0),
    "envelope_xdr" TEXT,
    "digest" TEXT,
    "observed_at" TIMESTAMPTZ(0) NOT NULL,
    "provider" TEXT NOT NULL,

    CONSTRAINT "tx_checks_pkey" PRIMARY KEY ("run_id","hash")
);

-- CreateTable
CREATE TABLE "observations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "run_id" UUID NOT NULL,
    "tx_hash" TEXT NOT NULL,
    "op_index" INTEGER NOT NULL,
    "from_g" TEXT NOT NULL,
    "to_g" TEXT NOT NULL,
    "asset_code" TEXT NOT NULL,
    "issuer_g" TEXT,
    "units" BIGINT NOT NULL,
    "memo_type" TEXT NOT NULL,
    "memo" TEXT,
    "disposition" TEXT NOT NULL,
    "reason" TEXT,
    "intent_id" UUID,

    CONSTRAINT "observations_pkey" PRIMARY KEY ("run_id","id")
);

-- CreateTable
CREATE TABLE "allocations" (
    "run_id" UUID NOT NULL,
    "observation_id" UUID NOT NULL,
    "intent_id" UUID NOT NULL,
    "allocated_at" TIMESTAMPTZ(0) NOT NULL,

    CONSTRAINT "allocations_pkey" PRIMARY KEY ("run_id","observation_id")
);

-- CreateTable
CREATE TABLE "intent_snapshots" (
    "run_id" UUID NOT NULL,
    "intent_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "received_units" DECIMAL(38,0) NOT NULL DEFAULT 0,
    "state" TEXT NOT NULL DEFAULT 'UNPAID',
    "computed_at" TIMESTAMPTZ(0) NOT NULL,
    "rules_version" TEXT NOT NULL,

    CONSTRAINT "intent_snapshots_pkey" PRIMARY KEY ("run_id","intent_id")
);

-- CreateTable
CREATE TABLE "exceptions" (
    "run_id" UUID NOT NULL,
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "dedupe_key" TEXT NOT NULL,
    "intent_id" UUID,
    "observation_id" UUID,
    "code" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "version" INTEGER NOT NULL DEFAULT 1,
    "opened_at" TIMESTAMPTZ(0) NOT NULL,
    "resolved_at" TIMESTAMPTZ(0),
    "reason" TEXT,

    CONSTRAINT "exceptions_pkey" PRIMARY KEY ("run_id","id")
);

-- CreateTable
CREATE TABLE "audit_events" (
    "run_id" UUID NOT NULL,
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "event_no" BIGSERIAL NOT NULL,
    "actor" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "entity_id" UUID NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "reason" TEXT,
    "occurred_at" TIMESTAMPTZ(0) NOT NULL,

    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("run_id","id")
);

-- CreateTable
CREATE TABLE "idempotency" (
    "run_id" UUID NOT NULL,
    "route" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "request_digest" TEXT NOT NULL,
    "response_status" INTEGER NOT NULL,
    "response_body" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(0) NOT NULL,

    CONSTRAINT "idempotency_pkey" PRIMARY KEY ("run_id","route","key")
);

-- CreateTable
CREATE TABLE "source_checkpoints" (
    "run_id" UUID NOT NULL,
    "source" TEXT NOT NULL,
    "cursor" TEXT,
    "scanned_ledger" BIGINT,
    "last_ok_at" TIMESTAMPTZ(0),
    "last_attempt_at" TIMESTAMPTZ(0),
    "coverage" "Coverage" NOT NULL DEFAULT 'DEGRADED',
    "last_error_code" TEXT,

    CONSTRAINT "source_checkpoints_pkey" PRIMARY KEY ("run_id","source")
);

-- CreateTable
CREATE TABLE "work_items" (
    "run_id" UUID NOT NULL,
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "available_at" TIMESTAMPTZ(0) NOT NULL,
    "lease_until" TIMESTAMPTZ(0),
    "last_error" TEXT,

    CONSTRAINT "work_items_pkey" PRIMARY KEY ("run_id","id")
);

-- CreateTable
CREATE TABLE "verification_requests" (
    "run_id" UUID NOT NULL,
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "intent_id" UUID NOT NULL,
    "tx_hash" TEXT NOT NULL,
    "job_id" UUID NOT NULL,
    "status" TEXT NOT NULL,
    "result" JSONB,
    "requested_at" TIMESTAMPTZ(0) NOT NULL,

    CONSTRAINT "verification_requests_pkey" PRIMARY KEY ("run_id","id")
);

-- CreateIndex
CREATE UNIQUE INDEX "runs_id_mode_key" ON "runs"("id", "mode");

-- CreateIndex
CREATE INDEX "payment_intents_run_id_due_at_idx" ON "payment_intents"("run_id", "due_at");

-- CreateIndex
CREATE UNIQUE INDEX "payment_intents_run_id_external_id_key" ON "payment_intents"("run_id", "external_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_intents_run_id_memo_key" ON "payment_intents"("run_id", "memo");

-- CreateIndex
CREATE UNIQUE INDEX "observations_run_id_tx_hash_op_index_key" ON "observations"("run_id", "tx_hash", "op_index");

-- CreateIndex
CREATE INDEX "allocations_run_id_intent_id_idx" ON "allocations"("run_id", "intent_id");

-- CreateIndex
CREATE UNIQUE INDEX "exceptions_run_id_dedupe_key_key" ON "exceptions"("run_id", "dedupe_key");

-- CreateIndex
CREATE INDEX "audit_events_run_id_entity_id_idx" ON "audit_events"("run_id", "entity_id");

-- CreateIndex
CREATE UNIQUE INDEX "audit_events_run_id_event_no_key" ON "audit_events"("run_id", "event_no");

-- CreateIndex
CREATE INDEX "work_items_status_available_at_idx" ON "work_items"("status", "available_at");

-- CreateIndex
CREATE UNIQUE INDEX "work_items_run_id_kind_key_key" ON "work_items"("run_id", "kind", "key");

-- AddForeignKey
ALTER TABLE "payment_intents" ADD CONSTRAINT "payment_intents_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tx_checks" ADD CONSTRAINT "tx_checks_run_id_provenance_fkey" FOREIGN KEY ("run_id", "provenance") REFERENCES "runs"("id", "mode") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "observations" ADD CONSTRAINT "observations_run_id_tx_hash_fkey" FOREIGN KEY ("run_id", "tx_hash") REFERENCES "tx_checks"("run_id", "hash") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "observations" ADD CONSTRAINT "observations_run_id_intent_id_fkey" FOREIGN KEY ("run_id", "intent_id") REFERENCES "payment_intents"("run_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "allocations" ADD CONSTRAINT "allocations_run_id_observation_id_fkey" FOREIGN KEY ("run_id", "observation_id") REFERENCES "observations"("run_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "allocations" ADD CONSTRAINT "allocations_run_id_intent_id_fkey" FOREIGN KEY ("run_id", "intent_id") REFERENCES "payment_intents"("run_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "intent_snapshots" ADD CONSTRAINT "intent_snapshots_run_id_intent_id_fkey" FOREIGN KEY ("run_id", "intent_id") REFERENCES "payment_intents"("run_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "exceptions" ADD CONSTRAINT "exceptions_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "exceptions" ADD CONSTRAINT "exceptions_run_id_intent_id_fkey" FOREIGN KEY ("run_id", "intent_id") REFERENCES "payment_intents"("run_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "exceptions" ADD CONSTRAINT "exceptions_run_id_observation_id_fkey" FOREIGN KEY ("run_id", "observation_id") REFERENCES "observations"("run_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "idempotency" ADD CONSTRAINT "idempotency_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "source_checkpoints" ADD CONSTRAINT "source_checkpoints_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "work_items" ADD CONSTRAINT "work_items_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "verification_requests" ADD CONSTRAINT "verification_requests_run_id_intent_id_fkey" FOREIGN KEY ("run_id", "intent_id") REFERENCES "payment_intents"("run_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "verification_requests" ADD CONSTRAINT "verification_requests_run_id_job_id_fkey" FOREIGN KEY ("run_id", "job_id") REFERENCES "work_items"("run_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Checks and partial indexes that are not expressible in the generated client.
ALTER TABLE runs
  ADD CHECK (network_id = 'testnet' AND merchant_g <> issuer_g),
  ADD CHECK (as_of >= started_at);
CREATE UNIQUE INDEX one_live_merchant ON runs(merchant_g) WHERE mode = 'LIVE_TESTNET';

ALTER TABLE payment_intents
  ADD CHECK (expected_units > 0 AND due_at > created_at),
  ADD CHECK (memo ~ '^[0-9a-f]{24}$');
ALTER TABLE tx_checks
  ADD CHECK (status IN ('SUCCESS','NOT_FOUND','FAILED','UNVERIFIED')),
  ADD CHECK (status <> 'SUCCESS' OR (
    ledger IS NOT NULL AND ledger > 0 AND application_order IS NOT NULL AND application_order >= 0
    AND closed_at IS NOT NULL AND closed_at <= observed_at AND digest IS NOT NULL));
ALTER TABLE observations
  ADD CHECK (op_index >= 0 AND units > 0),
  ADD CHECK (issuer_g IS NOT NULL OR asset_code = 'XLM'),
  ADD CHECK (disposition <> 'ACCEPTED' OR (intent_id IS NOT NULL AND reason IS NULL));
ALTER TABLE intent_snapshots
  ADD CHECK (version > 0 AND received_units >= 0),
  ADD CHECK (state IN ('UNPAID','PARTIAL','EXACT','OVERPAID'));
ALTER TABLE exceptions
  ADD CHECK (version > 0 AND status IN ('OPEN','ACKNOWLEDGED','RESOLVED','AUTO_RESOLVED'));
CREATE INDEX pending_work ON work_items(available_at) WHERE status = 'PENDING';

CREATE FUNCTION require_accepted_observation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM observations o
    JOIN tx_checks t ON t.run_id = o.run_id AND t.hash = o.tx_hash
    JOIN payment_intents i ON i.run_id = o.run_id AND i.id = o.intent_id
    JOIN runs r ON r.id = o.run_id
    WHERE o.run_id = NEW.run_id AND o.id = NEW.observation_id AND o.intent_id = NEW.intent_id
      AND o.disposition = 'ACCEPTED' AND t.status = 'SUCCESS' AND t.closed_at >= i.created_at
      AND o.memo_type = 'text' AND o.memo = i.memo AND o.to_g = r.merchant_g
      AND o.asset_code = r.asset_code AND o.issuer_g = r.issuer_g
      AND o.from_g NOT IN (r.merchant_g, r.issuer_g)
  ) THEN
    RAISE EXCEPTION 'Invalid allocation' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER validate_allocation BEFORE INSERT ON allocations
  FOR EACH ROW EXECUTE FUNCTION require_accepted_observation();

CREATE FUNCTION prevent_rewrite() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Immutable settlement record' USING ERRCODE = '23514';
END $$;
CREATE TRIGGER preserve_success BEFORE UPDATE OR DELETE ON tx_checks
  FOR EACH ROW WHEN (OLD.status = 'SUCCESS') EXECUTE FUNCTION prevent_rewrite();
CREATE TRIGGER immutable_intents BEFORE UPDATE OR DELETE ON payment_intents
  FOR EACH ROW EXECUTE FUNCTION prevent_rewrite();
CREATE TRIGGER immutable_observations BEFORE UPDATE OR DELETE ON observations
  FOR EACH ROW EXECUTE FUNCTION prevent_rewrite();
CREATE TRIGGER immutable_allocations BEFORE UPDATE OR DELETE ON allocations
  FOR EACH ROW EXECUTE FUNCTION prevent_rewrite();
CREATE TRIGGER immutable_audit BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION prevent_rewrite();

COMMIT;
