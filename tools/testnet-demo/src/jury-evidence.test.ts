import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { merchantRegister, reconcileWindow, reviewStatement } from "@ssa/domain";
import { describe, expect, it } from "vitest";
import { jurySummary, readJuryBundle, verifyJuryEvidence } from "./jury-evidence.ts";
import { runDeliveryDrill } from "./delivery-drill.ts";

const path = fileURLToPath(new URL("../../../fixtures/recorded/jury/ssa-full-orbit-evidence.json.gz", import.meta.url));

describe("portable Full Orbit audit", () => {
  it("reconciles the WooCommerce register with the published Testnet capture", async () => {
    const source = path.replace("/jury/", "/jury-shop/");
    const bundle = await readJuryBundle(source);
    const audit = await verifyJuryEvidence(bundle);
    const store = JSON.parse(await readFile(source.replace("ssa-full-orbit-evidence.json.gz", "woocommerce.json"), "utf8"));
    expect(store).toMatchObject({fresh:true, checkedOnline:true, reference:bundle.late.request.terms.orderId,
      status:"pending", before:bundle.report, repeat:"DUPLICATE_IGNORED", delayed:"RECORDED"});
    expect(Date.parse(store.createdAt)).toBeLessThan(Date.parse(bundle.late.request.fromLedger.closedAt));
    expect(Date.parse(store.capturedAt)).toBeGreaterThan(Date.parse(bundle.late.request.toLedger.closedAt));
    expect(store.note).toContain(audit.late.missing[0]!.txHash);
    expect(audit.late.progress).toMatchObject({expectedTransactions:169,observedTransactions:169});
    const result = reviewStatement(store.before,audit.late.observed,audit.late.reason === null,store.expectedUnits);
    expect(result.orderDifference).toBe(store.excessUnits);
    expect(result.copy).toEqual(store.after);
    expect(reconcileWindow(store.after,audit.late.observed,true)).toMatchObject({outcome:"MATCH",reportedUnits:"1200000000"});
  });

  it("replays both orders and reproduces the browser summary from the raw archive", async () => {
    const bundle = await readJuryBundle(path);
    const result = await verifyJuryEvidence(bundle);
    const { early, late, equalTotals, paired, duplicate, single } = result;
    expect(Object.keys(bundle).sort()).toEqual(["capturedAt", "early", "format", "late", "paired", "report"]);
    expect(jurySummary(bundle, result)).toEqual(JSON.parse(await readFile(path.replace("ssa-full-orbit-evidence.json.gz", "evidence-summary.json"), "utf8")));
    expect(early).toMatchObject({ mode: "RECORDED_TESTNET", outcome: "MATCH", observedUnits: "1000000000" });
    expect(late).toMatchObject({ mode: "RECORDED_TESTNET", outcome: "MISMATCH", reportedUnits: "1000000000",
      observedUnits: "1200000000", differenceUnits: "200000000", progress: { observedTransactions: 179 } });
    expect(late.observed.map(({ rail, disposition }) => [rail, disposition])).toEqual([
      ["classic", "ACCEPTED"], ["sac", "ACCEPTED"], ["sac", "ACCEPTED"], ["sac", "WRONG_REFERENCE"]
    ]);
    expect(equalTotals).toMatchObject({ outcome: "MISMATCH", reportedUnits: "1200000000", observedUnits: "1200000000",
      differenceUnits: "0", duplicateRows: [`${bundle.report[0]?.txHash}:0`],
      missing: [{ units: "400000000" }, { units: "200000000" }] });
    expect(paired.outcome).toBe("MATCH");
    expect(paired.observed.map(op => [op.txHash, op.opIndex])).toEqual([[bundle.paired.hash, 0], [bundle.paired.hash, 1]]);
    expect(duplicate).toMatchObject({ outcome: "MISMATCH", differenceUnits: "0", missing: [{ opIndex: 1 }] });
    expect(single).toMatchObject({ outcome: "MISMATCH", differenceUnits: "100000000", missing: [{ opIndex: 1 }] });
    expect(result.corrected?.outcome).toBe("MATCH");
    expect(result.orderDifference).toBe("200000000");
  });

  it("repairs only a copy and preserves source line numbers even for conflicting claims", async () => {
    const bundle = await readJuryBundle(path);
    const { late } = await verifyJuryEvidence(bundle);
    const a = bundle.report[0]!;
    const draft = [{ ...a, units: "800000000" }, a, late.observed[3]!];
    const saved = structuredClone(draft);
    const review = (report: typeof draft, complete = true) => reviewStatement(report, late.observed, complete, "1000000000");
    const result = review(draft);
    expect(result.changes.map(c => [c.line, c.action])).toEqual([[1, "REMOVE_DUPLICATE"],
      [3, "EXCLUDE_REFERENCE"], [null, "ADD_MISSING"], [null, "ADD_MISSING"]]);
    expect(result.changes[0]?.before).toBe("800000000");
    expect(result.copy?.[0]).toMatchObject(a);
    expect(draft).toEqual(saved);
    expect(review(result.copy!)).toMatchObject({ result: { outcome: "MATCH" }, changes: [], orderDifference: "200000000" });
    expect(review(draft, false)).toMatchObject({ changes: [], copy: null, orderDifference: null });
    expect(review([{ ...a, opIndex: 4 }]).copy).toBeNull();
    expect(review([]).changes).toHaveLength(3);
    expect(review([draft[0]!, bundle.report[1]!]).result).toMatchObject({ differenceUnits: "0", outcome: "MISMATCH" });
  });

  it("recovers both operations before signed HTTP retries and never credits the snapshot", async () => {
    const { paired } = await verifyJuryEvidence(await readJuryBundle(path));
    const drill = await runDeliveryDrill(paired.observed);
    expect(drill).toMatchObject({ delayed: { status: 503 }, before: { reportedUnits: "0" },
      retry: { status: 200, result: "ALREADY_RECORDED" }, replay: { status: 200, result: "REPLAY_IGNORED" },
      final: { reportedUnits: "200000000", outcome: "MATCH" } });
    expect(() => merchantRegister(paired.observed, false).recover()).toThrow("RECOVERY_UNAVAILABLE");
    const merchant = merchantRegister(paired.observed, true);
    expect(() => merchant.notify({ version: 2, receivedUnits: "1" })).toThrow("SNAPSHOT_MISMATCH");
    expect(merchant.recover()).toEqual(merchant.recover());
  });

  it("does not convert a repeated observation or incomplete window into extra credit", () => {
    const row = { txHash: "a".repeat(64), opIndex: 0, ledger: 1, rail: "classic" as const,
      units: "600000000", disposition: "ACCEPTED" as const };
    expect(reconcileWindow([row], [row, row], true)).toMatchObject({
      outcome: "MATCH", observedUnits: "600000000", differenceUnits: "0"
    });
    expect(reconcileWindow([row, row], [row], true).outcome).toBe("MISMATCH");
    expect(reconcileWindow([row], [row], false).outcome).toBe("INCONCLUSIVE");
    expect(() => reconcileWindow([row], [row, { ...row, units: "1" }], true)).toThrow("CONFLICTING_OPERATION");
  });
});
