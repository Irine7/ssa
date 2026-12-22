import { expect, test } from "vitest";
import { auditRpc } from "@ssa/stellar/ledger-audit";
import replay from "../../../fixtures/recorded/runs/216f78cf1fb9f377155972c13b15cfd7b4c7bafa917b77f1b71b9a9284008df1.json" with { type: "json" };
import { checkArchive } from "../src/archive-availability.ts";

test("archive availability reports exact, missing and conflicting RPC receipts independently", async () => {
  const [first, second] = replay.transactions;
  const calls: string[] = [];
  const transport: typeof fetch = async (_url, init) => {
    const request = JSON.parse(String(init?.body));
    calls.push(request.method);
    const result = request.method === "getNetwork" ? { passphrase: "Test SDF Network ; September 2015" }
      : request.params.hash === first!.expected.hash ? first!.receipt
      : request.params.hash === second!.expected.hash ? { status: "NOT_FOUND" }
      : { ...first!.receipt, txHash: request.params.hash };
    return Response.json({ jsonrpc: "2.0", id: request.id, result });
  };
  const status = await checkArchive(auditRpc({
    ledgers: 0, transactions: 3, requests: 4, milliseconds: 3000, networkBytes: 64 * 1024
  }, transport));
  expect(calls).toEqual(["getNetwork", "getTransaction", "getTransaction", "getTransaction"]);
  expect(status.receipts.map(row => row.status)).toEqual(["CONFIRMED", "NOT_FOUND", "MISMATCH"]);
});
