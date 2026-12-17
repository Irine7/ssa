import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, expect, test } from "vitest";
import { evidence, evidenceDigest } from "@ssa/contracts/evidence";
import { replayImported } from "@ssa/contracts/replay";
import { prefix } from "@ssa/contracts/v1";
import { startLocalApi, type LocalApi } from "../../../tools/testnet-demo/src/local-api.ts";
import { read } from "../../../tools/testnet-demo/src/merchant.ts";

const cli = promisify(execFile);
const script = new URL("../../../tools/testnet-demo/src/verify.ts", import.meta.url);
let api: LocalApi;

beforeAll(async () => { api = await startLocalApi(); });
afterAll(async () => { await api?.stop(); });

test("A12 verifies the saved A08 evidence and T14 detects each kind of tampering", async () => {
  const { runId, intentId } = replayImported.parse(await read(await api.post(prefix + "/replay/import", {
    captureId: "sale-1042-v1"
  }), 201));
  const run = prefix + "/runs/" + runId;
  for (let step = 1; step <= 3; step++) {
    await read(await api.post(run + "/replay/next", {}, "evidence-" + step), 200);
  }
  const endpoint = run + "/intents/" + intentId + "/evidence";
  const response = await api.get(endpoint);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-disposition")).toBe('attachment; filename="' + intentId + '-evidence.json"');
  const saved = await response.text();
  expect(await (await api.get(endpoint)).text()).toBe(saved);
  const doc = evidence.parse(JSON.parse(saved));
  expect(doc.result).toMatchObject({ received: "100.0000000", amountState: "EXACT", readyForReviewFreeFulfillment: true });
  expect(doc.operations.map(op => op.units)).toEqual(["600000000", "400000000"]);
  expect(doc.transactions.every(tx => tx.envelopeXdr && tx.verification === "RECORDED_RPC")).toBe(true);
  expect(doc.exceptions).toMatchObject([{ code: "SHORT_PAYMENT", status: "AUTO_RESOLVED" }]);
  const other = replayImported.parse(await read(await api.post(prefix + "/replay/import", {
    captureId: "sale-1042-v1"
  }), 201));
  expect((await api.get(prefix + "/runs/" + other.runId + "/intents/" + intentId + "/evidence")).status).toBe(404);
  expect((await cli(process.execPath, [script.pathname, "--run", runId, "--api", api.origin])).stdout)
    .toContain("LOCAL_MATCH SALE-1042 RECORDED_TESTNET");

  const directory = await mkdtemp(join(tmpdir(), "ssa-evidence-"));
  try {
    async function verify(name: string, value: string) {
      const path = join(directory, name + ".json");
      await writeFile(path, value);
      return cli(process.execPath, [script.pathname, "--file", path], { env: { ...process.env, SSA_API_ORIGIN: "" } });
    }
    expect((await verify("saved", saved)).stdout).toContain("LOCAL_MATCH SALE-1042 RECORDED_TESTNET");
    const { digest, ...payload } = doc;
    const changed = { ...payload, result: { ...payload.result, received: "101.0000000" } };
    await expect(verify("changed", JSON.stringify({ ...changed, digest })))
      .rejects.toMatchObject({ code: 1, stderr: "LOCAL_MISMATCH DIGEST_MISMATCH\n" });
    await expect(verify("redigested", JSON.stringify({ ...changed, digest: evidenceDigest(changed) })))
      .rejects.toMatchObject({ code: 1, stderr: "LOCAL_MISMATCH SETTLEMENT_MISMATCH\n" });

    const changedOp = { ...payload, operations: [{ ...payload.operations[0]!, units: "610000000" }, payload.operations[1]!] };
    await expect(verify("contradicts-envelope", JSON.stringify({ ...changedOp, digest: evidenceDigest(changedOp) })))
      .rejects.toMatchObject({ code: 1, stderr: "LOCAL_MISMATCH OPERATION_MISMATCH\n" });
    await expect(verify("duplicated-key", saved.replace('"schemaVersion":1', '"schemaVersion":2,"schemaVersion":1')))
      .rejects.toMatchObject({ code: 1, stderr: "LOCAL_MISMATCH DUPLICATE_JSON_KEYS\n" });
  } finally { await rm(directory, { recursive: true, force: true }); }
});
