import { afterAll, beforeAll, expect, test } from "vitest";
import { MAX_UNITS, parseAmount } from "@ssa/domain";
import { epoch, payment, success } from "../../../tests/domain/synthetic.ts";
import { connect, createIntent, getIntent, record, summary } from "../src/index.ts";
import { verifySnapshots } from "../src/integrity.ts";

const url = new URL(process.env.DATABASE_URL!);
if (url.hostname !== "127.0.0.1" || url.pathname !== "/ssa_test") throw new Error("Expected disposable ssa_test");
url.searchParams.set("application_name", "ssa-settlement-scenarios");
const db = connect(url.href);
const at = (second: number) => new Date((epoch + second) * 1000);

beforeAll(async () => {
  const [info] = await db.$queryRaw<{ name: string; major: number }[]>`
    SELECT current_database() AS name, current_setting('server_version_num')::int / 10000 AS major`;
  expect(info).toEqual({ name: "ssa_test", major: 16 });
});
afterAll(() => db.$disconnect());

function session() {
  return db.run.create({ data: {
    mode: "SYNTHETIC", coverage: "READY", merchantG: "M", issuerG: "A", assetCode: "SSAUSD",
    startedAt: at(0), asOf: at(10)
  } });
}

function order(runId: string, externalId = "SALE-1042") {
  return { runId, key: externalId, externalId, expectedUnits: parseAmount("100"), createdAt: at(0), dueAt: at(100) };
}

function delivery(runId: string, intent: { id: string; memo: string }, hash: string, ...amounts: string[]) {
  return {
    runId, intentId: intent.id, provider: "SYNTHETIC", observedAt: at(10),
    event: success(runId, hash, 1, amounts.map(amount => payment(amount)), {
      memo: { type: "text", value: intent.memo }
    })
  };
}

// Hold the order until PostgreSQL itself sees every competing transaction waiting.
async function race(runId: string, id: string, inputs: ReturnType<typeof delivery>[]) {
  let results: Promise<string[]> | undefined;
  await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM payment_intents WHERE run_id = ${runId}::uuid AND id = ${id}::uuid FOR UPDATE`;
    results = Promise.all(inputs.map(item => record(db, item)));
    const deadline = Date.now() + 8000;
    do {
      const [row] = await tx.$queryRaw<{ waiting: number }[]>`
        SELECT count(*)::int AS waiting FROM pg_stat_activity
         WHERE datname = current_database() AND application_name = current_setting('application_name')
           AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`;
      if (row?.waiting === inputs.length) return;
      await new Promise(resolve => setTimeout(resolve, 30));
      await tx.$queryRaw`SELECT 1 FROM pg_stat_clear_snapshot()`;
    } while (Date.now() < deadline);
    throw new Error("PostgreSQL did not observe all concurrent writers");
  }, { timeout: 10_000 });
  return results!;
}

test("T15: 20 concurrent deliveries allocate each original index once", async () => {
  const { id } = await session();
  const intent = await createIntent(db, order(id));
  const input = delivery(id, intent, "H1", "25", "35");
  const outcomes = await race(id, intent.id, Array(20).fill(input));
  expect(outcomes.filter(code => code === "ACCEPTED")).toHaveLength(1);
  expect(outcomes.filter(code => code === "ALREADY_PROCESSED")).toHaveLength(19);
  expect(await race(id, intent.id, Array(20).fill(input))).toEqual(Array(20).fill("ALREADY_PROCESSED"));
  const where = { runId: id };
  expect(await db.txCheck.count({ where })).toBe(1);
  expect(await db.observation.findMany({ where, orderBy: { opIndex: "asc" }, select: { opIndex: true } }))
    .toEqual([{ opIndex: 0 }, { opIndex: 1 }]);
  expect(await db.allocation.count({ where })).toBe(2);
  expect(await db.auditEvent.count({ where: { ...where, action: "RECONCILED" } })).toBe(1);
  expect((await getIntent(db, id, intent.id)).snapshot).toMatchObject({ version: 2, state: "PARTIAL" });
  expect((await summary(db, id)).receivedUnits).toBe(parseAmount("60"));
});

test("T15: two distinct hashes update the same order without lost money", async () => {
  const { id } = await session();
  const intent = await createIntent(db, order(id));
  const outcomes = await race(id, intent.id, [delivery(id, intent, "H1", "60"), delivery(id, intent, "H2", "40")]);
  expect(outcomes).toEqual(["ACCEPTED", "ACCEPTED"]);
  const row = await getIntent(db, id, intent.id);
  expect(row.snapshot).toMatchObject({ version: 3, state: "EXACT" });
  expect(row.snapshot.receivedUnits.toFixed(0)).toBe(String(parseAmount("100")));
  expect(await db.allocation.count({ where: { runId: id } })).toBe(2);
  expect(await db.exception.findMany({ where: { runId: id } })).toMatchObject([
    { code: "SHORT_PAYMENT", status: "AUTO_RESOLVED" }
  ]);
});

test("T15: a failure at the final audit write rolls the entire envelope back", async () => {
  const { id } = await session();
  const intent = await createIntent(db, order(id));
  const input = delivery(id, intent, "T15-ROLLBACK", "25", "35");
  const where = { runId: id };
  // Scope the fault to this fixture so concurrent integration suites can write audit rows.
  await db.$executeRaw`ALTER TABLE audit_events ADD CONSTRAINT inject_audit_failure
    CHECK (action <> 'RECONCILED' OR "after"->>'hash' <> 'T15-ROLLBACK') NOT VALID`;
  try {
    await expect(record(db, input)).rejects.toThrow(/inject_audit_failure/);
  } finally {
    await db.$executeRaw`ALTER TABLE audit_events DROP CONSTRAINT inject_audit_failure`;
  }
  expect(await db.txCheck.count({ where })).toBe(0);
  expect(await db.observation.count({ where })).toBe(0);
  expect(await db.allocation.count({ where })).toBe(0);
  expect(await db.exception.count({ where })).toBe(0);
  expect(await db.auditEvent.count({ where })).toBe(1);
  expect((await getIntent(db, id, intent.id)).snapshot).toMatchObject({ version: 1, state: "UNPAID" });
  expect((await summary(db, id)).receivedUnits).toBe(0n);
  expect(await record(db, input)).toBe("ACCEPTED");
  expect((await summary(db, id)).receivedUnits).toBe(parseAmount("60"));
});

test("T17: foreign run lookups return 404 and composite foreign keys reject cross-run references", async () => {
  const a = await session(), b = await session();
  const first = await createIntent(db, order(a.id));
  const second = await createIntent(db, order(b.id));
  expect(first.id).not.toBe(second.id);
  const input = delivery(a.id, first, "H1", "60");
  await expect(record(db, { ...input, event: { ...input.event, mode: "RECORDED_TESTNET" } }))
    .rejects.toMatchObject({ status: 404 });
  await record(db, input);
  await expect(getIntent(db, b.id, first.id)).rejects.toMatchObject({ status: 404 });
  await expect(record(db, { ...input, runId: b.id })).rejects.toMatchObject({ status: 404 });
  await expect(record(db, delivery(b.id, first, "H1", "60"))).rejects.toMatchObject({ status: 404 });
  await expect(db.exception.create({ data: {
    runId: b.id, intentId: first.id, code: "SHORT_PAYMENT", dedupeKey: "foreign", openedAt: at(1)
  } })).rejects.toMatchObject({ code: "P2003" });
  expect((await summary(db, b.id)).receivedUnits).toBe(0n);
  expect(await record(db, delivery(b.id, second, "H1", "40"))).toBe("ACCEPTED");
  expect((await summary(db, b.id)).receivedUnits).toBe(parseAmount("40"));
  expect((await summary(db, a.id)).receivedUnits).toBe(parseAmount("60"));
});

test("a corrupted projection blocks only its own run and leaves allocations untouched", async () => {
  const a = await session(), b = await session();
  const intent = await createIntent(db, order(a.id));
  await record(db, delivery(a.id, intent, "H1", "60"));
  await verifySnapshots(db);
  const where = { runId_intentId: { runId: a.id, intentId: intent.id } };
  await db.intentSnapshot.update({ where, data: { receivedUnits: "0" } });
  await expect(verifySnapshots(db)).rejects.toThrow("SNAPSHOT_MISMATCH");
  expect((await getIntent(db, a.id, intent.id)).run.coverage).toBe("NEEDS_RESYNC");
  expect((await db.run.findUniqueOrThrow({ where: { id: b.id } })).coverage).toBe("READY");
  expect(await db.auditEvent.count({ where: { runId: a.id, action: "SNAPSHOT_MISMATCH" } })).toBe(1);
  expect(await db.allocation.count({ where: { runId: a.id } })).toBe(1);
  await db.intentSnapshot.update({ where, data: { receivedUnits: String(parseAmount("60")) } });
});

test("T18: order-level shortfall and excess survive aggregation", async () => {
  const { id } = await session();
  const low = await createIntent(db, order(id));
  const high = await createIntent(db, order(id, "SALE-1043"));
  const extra = delivery(id, high, "H2", "140");
  expect(await record(db, { ...extra, intentId: low.id })).toBe("REFERENCE_MISMATCH");
  await Promise.all([record(db, delivery(id, low, "H1", "60")), record(db, extra)]);
  expect((await getIntent(db, id, low.id)).snapshot.state).toBe("PARTIAL");
  expect((await getIntent(db, id, high.id)).snapshot.state).toBe("OVERPAID");
  expect(await summary(db, id)).toEqual({
    expectedUnits: parseAmount("200"), receivedUnits: parseAmount("200"),
    outstandingUnits: parseAmount("40"), excessUnits: parseAmount("40")
  });
  const cases = await db.exception.findMany({ where: { runId: id, status: "OPEN" } });
  expect(cases.map(item => [item.intentId, item.code])).toEqual(expect.arrayContaining([
    [low.id, "SHORT_PAYMENT"], [high.id, "OVERPAYMENT"]
  ]));
});

test("intent creation replays a stable response and rejects key reuse with another amount", async () => {
  const { id } = await session();
  const input = order(id);
  const [one, two] = await Promise.all([createIntent(db, input), createIntent(db, input)]);
  expect(one).toEqual(two);
  await expect(createIntent(db, { ...input, expectedUnits: 1n }))
    .rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT", status: 409 });
  await expect(createIntent(db, { ...input, key: "another" }))
    .rejects.toMatchObject({ code: "EXTERNAL_ID_EXISTS", status: 409 });
  expect(await db.paymentIntent.count({ where: { runId: id } })).toBe(1);
  expect(await db.idempotency.count({ where: { runId: id } })).toBe(1);
});

test("equal amounts with distinct hashes accumulate exactly above int64", async () => {
  const { id } = await session();
  const intent = await createIntent(db, { ...order(id), expectedUnits: MAX_UNITS });
  for (const hash of ["H1", "H2"]) {
    expect(await record(db, delivery(id, intent, hash, "922337203685.4775807"))).toBe("ACCEPTED");
  }
  expect(await summary(db, id)).toEqual({
    receivedUnits: 2n * MAX_UNITS, expectedUnits: MAX_UNITS, outstandingUnits: 0n, excessUnits: MAX_UNITS
  });
});

test("a missing lookup can succeed later, but success cannot be overwritten by stale or conflicting data", async () => {
  const { id } = await session();
  const intent = await createIntent(db, order(id));
  const input = delivery(id, intent, "H1", "100");
  const miss = { ...input, event: { ...input.event, status: "NOT_FOUND" as const } };
  expect(await record(db, miss)).toBe("NOT_FOUND");
  expect(await record(db, input)).toBe("ACCEPTED");
  expect(await record(db, miss)).toBe("ALREADY_PROCESSED");
  expect(await record(db, delivery(id, intent, "H1", "100", "40"))).toBe("HASH_MISMATCH");
  const row = await getIntent(db, id, intent.id);
  expect(row.run.coverage).toBe("NEEDS_RESYNC");
  expect(row.snapshot.version).toBe(2);
  expect((await summary(db, id)).receivedUnits).toBe(parseAmount("100"));
  const where = { runId: id };
  await expect(db.txCheck.updateMany({ where, data: { status: "NOT_FOUND" } }))
    .rejects.toThrow(/Immutable settlement record/);
  await expect(db.allocation.deleteMany({ where })).rejects.toThrow(/Immutable settlement record/);
  const observation = await db.observation.findFirstOrThrow({ where });
  await expect(db.allocation.create({ data: {
    runId: id, observationId: observation.id, intentId: intent.id, allocatedAt: at(10)
  } })).rejects.toMatchObject({ code: "P2002" });
});

test("advisory shift index rebuilds after a missed revision and never clears incomplete coverage",async()=>{
  const {shiftWorker,shiftReview}=await import("../src/shift.ts");
  const {id}=await session(),advance=shiftWorker(db);
  const a=await createIntent(db,order(id,"A-21")),b=await createIntent(db,order(id,"B-22"));
  expect(await advance(id)).toMatchObject({action:"HOLD",rebuild:true,touched:2});
  await record(db,delivery(id,a,"SH-1","40","60"));
  expect(await advance(id)).toMatchObject({action:"HOLD",rebuild:false,touched:1});
  await record(db,delivery(id,b,"SH-2","100"));
  expect((await shiftReview(db,id)).action).toBe("HOLD");
  await db.$executeRaw`DELETE FROM shift_changes WHERE run_id=${id}::uuid`;
  expect(await advance(id)).toMatchObject({action:"CLOSE",rebuild:true,touched:2});
  await db.run.update({where:{id},data:{coverage:"DEGRADED"}});
  expect((await shiftReview(db,id)).action).toBe("HOLD");
  await record(db,delivery(id,b,"SH-3","1"));
  const pair=await Promise.all([advance(id),shiftWorker(db)(id)]);
  expect(pair.filter(Boolean)).toHaveLength(1);
  expect((await shiftReview(db,id)).action).toBe("HOLD");
});
