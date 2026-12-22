import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Account, Asset, BASE_FEE, Keypair, Memo, Networks, Operation, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { expect } from "vitest";
import { sealAuditEvidence, sealAuditRequest, type AuditRequest } from "@ssa/contracts/audit";
import { evidenceDigest, type Evidence, type EvidencePayload } from "@ssa/contracts/evidence";
import { formatAmount, parseAmount } from "@ssa/domain";
import { auditVersion, seconds, utc } from "./audit-comparison.ts";

export const original: Evidence = JSON.parse(readFileSync(
  new URL("../../../fixtures/recorded/evidence/sale-1042-v1.json", import.meta.url), "utf8"));
const created = seconds(original.order.createdAt);
export const { order } = original;
const context = { ...auditVersion, type: "audit-request", requestId: "12345678-4321-4321-8765-123456789012",
  network: "testnet", intentId: order.id, externalId: order.externalId, destination: order.destination,
  asset: order.asset, memoType: order.memoType, memo: order.memo, expected: order.expected,
  createdAt: order.createdAt, dueAt: utc(created + 15), rulesVersion: original.rulesVersion } as const;
export const payer = original.operations[0]!.source;
export const alternate = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 1)).publicKey();
const zero = "0".repeat(64);
const signed = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

export function payment(ledger: number, index: number, amounts: string[], options: {
  status?: "FAILED"; memo?: string; issuer?: string; unsupported?: boolean; feeBump?: boolean; destination?: string;
} = {}) {
  const asset = new Asset(order.asset.code, options.issuer ?? order.asset.issuer);
  const builder = new TransactionBuilder(new Account(payer, String(ledger * 100 + index)), { fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET });
  builder.addMemo(Memo.text(options.memo ?? order.memo));
  for (const amount of amounts) builder.addOperation(Operation.payment({ destination: options.destination ?? order.destination, asset, amount }));
  if (options.unsupported) builder.addOperation(Operation.manageData({ name: "test", value: "test" }));
  const inner = builder.setTimeout(0).build();
  const tx = options.feeBump
    ? TransactionBuilder.buildFeeBumpTransaction(payer, BASE_FEE, inner, Networks.TESTNET) : inner;
  const code = options.status === "FAILED" ? xdr.TransactionResultResult.txFailed([]) : xdr.TransactionResultResult.txSuccess([]);
  const result = new xdr.TransactionResult({ feeCharged: 100n, result: code, ext: xdr.TransactionResultExt.v0() });
  const createdAt = created + (ledger - 101) * 5;
  return {
    txHash: signed(tx.hash()), ledger, applicationOrder: index, status: options.status ?? "SUCCESS", createdAt,
    feeBump: !!options.feeBump, envelopeXdr: tx.toEnvelope().toXdr("base64"), resultXdr: result.toXdr("base64"), result
  };
}
export type Payment = ReturnType<typeof payment>;

export function mockLedger(sequence: number, previous: string, payments: Payment[]) {
  const results = payments.map(tx => new xdr.TransactionResultPair({ transactionHash: tx.txHash, result: tx.result }));
  const txResultSet = new xdr.TransactionResultSet({ results });
  const time = created + (sequence - 101) * 5;
  const header = new xdr.LedgerHeader({
    ledgerVersion: 30, previousLedgerHash: previous, txSetResultHash: createHash("sha256").update(txResultSet.toXdr()).digest("hex"),
    scpValue: new xdr.StellarValue({ txSetHash: zero, closeTime: BigInt(time), upgrades: [], ext: xdr.StellarValueExt.stellarValueBasic() }),
    bucketListHash: zero, ledgerSeq: sequence, totalCoins: 0n, feePool: 0n, inflationSeq: 0, idPool: 0n,
    baseFee: 100, baseReserve: 5000000, maxTxSetSize: 1000, skipList: [zero, zero, zero, zero],
    ext: xdr.LedgerHeaderExt.v0()
  });
  const hash = createHash("sha256").update(header.toXdr()).digest("hex");
  const entry = new xdr.LedgerHeaderHistoryEntry({ hash, header, ext: xdr.LedgerHeaderHistoryEntryExt.v0() });
  const meta = xdr.LedgerCloseMeta.v2(new xdr.LedgerCloseMetaV2({
    ext: xdr.LedgerCloseMetaExt.v0(),
    txSet: xdr.GeneralizedTransactionSet.v1TxSet(new xdr.TransactionSetV1({ previousLedgerHash: previous, phases: [] })),
    ledgerHeader: entry, txProcessing: results.map(result => new xdr.TransactionResultMetaV1({
      ext: xdr.ExtensionPoint.v0(), result, feeProcessing: [],
      txApplyProcessing: xdr.TransactionMeta.operations([]), postTxApplyFeeProcessing: []
    })), upgradesProcessing: [], scpInfo: [], totalByteSizeOfLiveSorobanState: 0n, evictedKeys: []
  }));
  return { sequence, hash, ledgerCloseTime: String(time), headerXdr: entry.toXdr("base64"), metadataXdr: meta.toXdr("base64") };
}

export function fixture(payments = [payment(101, 1, ["60"]), payment(102, 1, ["40"]), payment(104, 1, ["20"])]) {
  const ledgers: ReturnType<typeof mockLedger>[] = [];
  for (const sequence of [100, 101, 102, 103, 104, 105]) {
    ledgers.push(mockLedger(sequence, ledgers.at(-1)?.hash ?? zero, payments.filter(tx => tx.ledger === sequence)));
  }
  function anchor(sequence: number) {
    const row = ledgers[sequence - 100]!;
    return { sequence, hash: row.hash, closedAt: utc(Number(row.ledgerCloseTime)) };
  }
  function request(to: number) {
    const end = anchor(to);
    return sealAuditRequest({ ...context, fromLedger: anchor(100), toLedger: end, cutoffTime: end.closedAt });
  }
  function transport(behavior?: (method: string, cursor: string | undefined, result: Record<string, unknown>) => number | undefined) {
    const seen: string[] = [];
    const fetchMock: typeof fetch = async (_url, init) => {
      const { id, method, params } = JSON.parse(String(init?.body));
      seen.push(method);
      const cursor = params?.pagination?.cursor as string | undefined;
      const offset = cursor !== undefined ? Number(cursor) : 0;
      if (cursor !== undefined) expect(params.startLedger).toBeUndefined();
      const result: Record<string, unknown> = { oldestLedger: 100, latestLedger: 105 };
      if (method === "getNetwork") result.passphrase = Networks.TESTNET;
      if (method === "getLedgers") {
        expect(cursor ?? params.startLedger).toBe(cursor ?? 100);
        result.ledgers = ledgers.slice(offset, offset + 2);
        result.cursor = String(offset + 2);
      }
      if (method === "getTransactions") {
        expect(cursor ?? params.startLedger).toBe(cursor ?? 100);
        result.transactions = payments.slice(offset, offset + 2).map(({ result: _result, ...tx }) => tx);
        result.cursor = String(offset + 2);
      }
      if (method === "getTransaction") {
        const tx = payments.find(tx => tx.txHash === params.hash);
        Object.assign(result, tx ? { ...tx, createdAt: String(tx.createdAt), result: undefined } : { status: "NOT_FOUND" });
      }
      const status = behavior?.(method, cursor, result);
      return Response.json({ jsonrpc: "2.0", id, result }, status ? { status } : undefined);
    };
    return { transport: fetchMock, seen };
  }
  return { request, transport, payments };
}

export function report(request: AuditRequest, entries: [Payment, string[]][], asOf = request.cutoffTime) {
  const operations: Evidence["operations"] = [];
  const transactions: Evidence["transactions"] = [];
  let received = 0n;
  let late = false;
  for (const [tx, amounts] of entries) {
    const position = { txHash: tx.txHash, ledger: tx.ledger, applicationOrder: tx.applicationOrder, closedAt: utc(tx.createdAt) };
    transactions.push({ ...position, observedAt: position.closedAt, status: "SUCCESS", feeBump: false,
      envelopeXdr: tx.envelopeXdr, verification: "TESTNET_RPC" });
    for (const [opIndex, amount] of amounts.entries()) {
      const units = parseAmount(amount);
      received += units;
      late ||= position.closedAt > request.dueAt;
      operations.push({ ...position, opIndex, source: payer, destination: request.destination, asset: request.asset,
        units: String(units), memo: { type: "text", value: request.memo }, disposition: "ACCEPTED", allocated: true });
    }
  }
  transactions.sort((a, b) => a.txHash.localeCompare(b.txHash));
  const expected = parseAmount(request.expected);
  const amountState = received === 0n ? "UNPAID" : received < expected ? "PARTIAL" : received === expected ? "EXACT" : "OVERPAID";
  const reasons = ([] as Evidence["exceptions"][number]["code"][]).concat(
    late ? ["LATE_RECEIPT"] : [], amountState === "PARTIAL" ? ["SHORT_PAYMENT"] : [], amountState === "OVERPAID" ? ["OVERPAYMENT"] : []
  ).sort();
  const payload: EvidencePayload = {
    schemaVersion: 1, rulesVersion: "v1", runId: original.runId, mode: "LIVE_TESTNET", networkId: "testnet",
    asOf, coverage: "READY", order: { ...order, id: request.intentId, externalId: request.externalId, memo: request.memo, asset: request.asset,
      destination: request.destination, dueAt: request.dueAt, expected: request.expected },
    operations, transactions, exceptions: reasons.map((code, index) => ({
      id: "11111111-1111-4111-8111-11111111111" + index, code, status: "OPEN", version: 1,
      openedAt: asOf, resolvedAt: null, operation: null
    })), result: {
      received: formatAmount(received), excess: formatAmount(received > expected ? received - expected : 0n),
      outstanding: formatAmount(expected > received ? expected - received : 0n), amountState, lateReceipt: late,
      openReasons: reasons, overdue: false, reviewRequired: !!reasons.length,
      readyForReviewFreeFulfillment: amountState === "EXACT" && !reasons.length
    }
  };
  const evidence = { ...payload, digest: evidenceDigest(payload) };
  return sealAuditEvidence({ ...auditVersion, type: "audit-evidence", fromLedger: request.fromLedger,
    toLedger: request.toLedger, cutoffTime: request.cutoffTime, provenance: "OBSERVATION_PROJECTION", evidence });
}
