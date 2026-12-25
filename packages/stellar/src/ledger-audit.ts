import { hash as sha256, FeeBumpTransaction, Networks, TransactionBuilder, xdr } from "@stellar/stellar-sdk";

const provider = "https://soroban-testnet.stellar.org";
const hashPattern = /^[0-9a-f]{64}$/;
const pageLimit = 100;
type Reason = "CONTRACT_UNVERIFIED" | "ANCHOR_MISMATCH" | "HISTORY_UNAVAILABLE" | "NETWORK_MISMATCH" |
  "PROVIDER_UNAVAILABLE" | "RATE_LIMITED" | "TIME_LIMIT" | "SIZE_LIMIT" | "REQUEST_LIMIT" |
  "TRANSACTION_LIMIT" | "LEDGER_GAP" | "TRANSACTION_GAP" | "CURSOR_STALLED" | "TRANSACTION_CONFLICT";
type Method = "getHealth" | "getNetwork" | "getLatestLedger" | "getLedgers" | "getTransactions" | "getTransaction" | "getEvents";
export type AuditCapture = { method: Method; params?: object; status: number; body: string };
export type Limits = { requestMilliseconds?: number; ledgers: number; transactions: number; requests: number; milliseconds: number; networkBytes: number };
type Anchor = { sequence: number; hash: string; closedAt: string };
type Window = { fromLedger: Anchor; toLedger: Anchor };

export class LedgerAuditError extends Error {
  declare readonly code: Reason;
  constructor(code: Reason) {
    super(code);
    this.code = code;
  }
}

function require(condition: unknown, code: Reason = "CONTRACT_UNVERIFIED"): asserts condition {
  if (!condition) throw new LedgerAuditError(code);
}

function object(value: unknown): Record<string, unknown> {
  require(value !== null && typeof value === "object" && !Array.isArray(value));
  return value as Record<string, unknown>;
}

function uint(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 0xffffffff;
}

function isHash(value: unknown): value is string {
  return typeof value === "string" && hashPattern.test(value);
}

export function hex(bytes: Uint8Array) {
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

function digest(bytes: Uint8Array) {
  return hex(sha256(bytes));
}

function closeTime(value: unknown) {
  require(typeof value === "number" || (typeof value === "string" && /^[1-9][0-9]{0,11}$/.test(value)));
  const time = Number(value);
  require(Number.isSafeInteger(time) && time > 0 && time <= 253402300799);
  return time;
}

export function auditRpc(limits: Limits, transport: typeof fetch = fetch, capture?: (row: AuditCapture) => void) {
  const deadline = AbortSignal.timeout(limits.milliseconds);
  const start = performance.now();
  let requests = 0;
  let bytes = 0;
  function ensureTime() {
    require(!deadline.aborted && performance.now() - start < limits.milliseconds, "TIME_LIMIT");
  }
  async function call(method: Method, params?: object) {
    ensureTime();
    require(requests < limits.requests, "REQUEST_LIMIT");
    const id = ++requests;
    const signal = AbortSignal.any([deadline, AbortSignal.timeout(limits.requestMilliseconds ?? 8_000)]);
    try {
      const response = await transport(provider, {
        method: "POST", headers: { "content-type": "application/json" }, redirect: "error", signal,
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params })
      });
      if (!response.ok) {
        await response.body?.cancel();
        capture?.({ method, ...(params && { params }), status: response.status, body: "" });
        throw new LedgerAuditError(response.status === 429 ? "RATE_LIMITED" : "PROVIDER_UNAVAILABLE");
      }
      const reader = response.body?.getReader();
      require(reader, "PROVIDER_UNAVAILABLE");
      const decoder = new TextDecoder("utf-8", { fatal: true });
      const chunks: string[] = [];
      try {
        for (;;) {
          const item = await reader.read();
          if (item.done) break;
          bytes += item.value.byteLength;
          require(bytes <= limits.networkBytes, "SIZE_LIMIT");
          chunks.push(decoder.decode(item.value, { stream: true }));
        }
      } finally {
        await reader.cancel().catch(() => undefined);
      }
      chunks.push(decoder.decode());
      const body = chunks.join("");
      capture?.({ method, ...(params && { params }), status: response.status, body });
      const json = object(JSON.parse(body));
      require(json.id === id && json.jsonrpc === "2.0");
      if (json.error !== undefined) {
        const error = object(json.error);
        const outsideHistory = error.code === -32600 && typeof error.message === "string" &&
          error.message.includes("oldest ledger");
        throw new LedgerAuditError(outsideHistory ? "HISTORY_UNAVAILABLE" : "PROVIDER_UNAVAILABLE");
      }
      ensureTime();
      return object(json.result);
    } catch (error) {
      if (error instanceof LedgerAuditError) throw error;
      if (signal.aborted) throw new LedgerAuditError("TIME_LIMIT");
      if (error instanceof SyntaxError) throw new LedgerAuditError("CONTRACT_UNVERIFIED");
      throw new LedgerAuditError("PROVIDER_UNAVAILABLE");
    }
  }
  return { call, ensureTime, usage: () => ({ requests, bytes }) };
}
export type AuditRpc = ReturnType<typeof auditRpc>;

export async function assertAuditNetwork(rpc: AuditRpc) {
  require((await rpc.call("getNetwork")).passphrase === Networks.TESTNET, "NETWORK_MISMATCH");
}

export async function latestAuditAnchor(rpc: AuditRpc): Promise<Anchor> {
  const { sequence, id, closeTime: time } = await rpc.call("getLatestLedger");
  require(uint(sequence) && isHash(id));
  return { sequence, hash: id, closedAt: new Date(closeTime(time) * 1000).toISOString().replace(".000Z", "Z") };
}

function base64(value: unknown): string {
  require(typeof value === "string" && value.length > 0 && btoa(atob(value)) === value);
  return value;
}

function metadata(value: unknown) {
  const { sequence, hash, ledgerCloseTime, headerXdr, metadataXdr } = object(value);
  require(uint(sequence) && isHash(hash));
  const timestamp = closeTime(ledgerCloseTime);
  const header = xdr.LedgerHeaderHistoryEntry.fromXdr(base64(headerXdr), "base64");
  const meta = xdr.LedgerCloseMeta.fromXdr(base64(metadataXdr), "base64");
  require(meta.type === "v2");
  require(header.hash.toString() === hash && digest(header.header.toXdr()) === hash &&
    header.header.ledgerSeq === sequence && header.header.scpValue.closeTime === BigInt(timestamp) &&
    meta.value.ledgerHeader.toXdr("base64") === headerXdr);
  const processing = meta.value.txProcessing;
  const pairs = processing.map(item => item.result);
  const resultSet = new xdr.TransactionResultSet({ results: pairs });
  require(digest(resultSet.toXdr()) === header.header.txSetResultHash.toString());
  const ordered = processing.map(item => ({ hash: item.result.transactionHash.toString(), result: item.result.result,
    meta: item.txApplyProcessing }));
  require(new Set(ordered.map(item => item.hash)).size === ordered.length);
  return { sequence, hash, timestamp, previous: header.header.previousLedgerHash.toString(), ordered };
}
type Metadata = ReturnType<typeof metadata>;

function readHistory(page: Record<string, unknown>) {
  const { oldestLedger, latestLedger } = page;
  require(uint(oldestLedger) && uint(latestLedger) && oldestLedger <= latestLedger);
  return { oldestLedger, latestLedger };
}

function nextCursor(page: Record<string, unknown>, cursors: Set<string>) {
  const { cursor } = page;
  require(typeof cursor === "string" && cursor.length > 0 && cursor.length <= 128);
  require(!cursors.has(cursor), "CURSOR_STALLED");
  cursors.add(cursor);
  return cursor;
}

function pageArgs(from: number, cursor: string | undefined, limit: number) {
  return cursor ? { pagination: { cursor, limit } } : { startLedger: from, pagination: { limit } };
}

export type LedgerAuditTransaction = {
  txHash: string; ledger: number; applicationOrder: number; createdAt: number;
  status: "SUCCESS" | "FAILED"; feeBump: boolean; envelopeXdr: string; metaXdr?: string
};

function readTransaction(row: Record<string, unknown>, owner: Metadata, includeMeta: boolean): LedgerAuditTransaction {
  const { txHash, applicationOrder, status, feeBump, resultXdr } = row;
  require(isHash(txHash) && uint(applicationOrder) && (status === "SUCCESS" || status === "FAILED") &&
    typeof feeBump === "boolean");
  const createdAt = closeTime(row.createdAt);
  const expected = owner.ordered[applicationOrder - 1];
  require(expected && expected.hash === txHash && expected.result.toXdr("base64") === resultXdr &&
    createdAt === owner.timestamp, "TRANSACTION_CONFLICT");
  const resultCode = expected.result.result.type;
  const success = resultCode === "txSuccess" || resultCode === "txFeeBumpInnerSuccess";
  require(status === (success ? "SUCCESS" : "FAILED"), "TRANSACTION_CONFLICT");
  const envelopeXdr = base64(row.envelopeXdr);
  const decoded = readAuditEnvelope(envelopeXdr);
  require(decoded.hash === txHash && decoded.feeBump === feeBump, "TRANSACTION_CONFLICT");
  const tx: LedgerAuditTransaction = { txHash, ledger: owner.sequence, applicationOrder, createdAt, status, feeBump, envelopeXdr };
  if (!includeMeta) return tx;
  const metaXdr = base64(row.resultMetaXdr);
  const supplied = xdr.TransactionMeta.fromXdr(metaXdr, "base64");
  // RPC may normalize state changes. The audit consumes the ordered operation events.
  require(expected.meta.type === "v4" && supplied.type === "v4", "CONTRACT_UNVERIFIED");
  const operations = supplied.value.operations;
  require(expected.meta.value.operations.length === operations.length && expected.meta.value.operations.every((op, index) => {
    const theirs = operations[index]?.events;
    return theirs?.length === op.events.length && op.events.every((event, position) =>
      event.toXdr("base64") === theirs[position]?.toXdr("base64"));
  }), "TRANSACTION_CONFLICT");
  return { ...tx, metaXdr };
}

export function readAuditEnvelope(envelopeXdr: string) {
  const envelope = xdr.TransactionEnvelope.fromXdr(envelopeXdr, "base64");
  const tx = TransactionBuilder.fromXdr(envelope, Networks.TESTNET);
  const feeBump = tx instanceof FeeBumpTransaction;
  return { hash: hex(tx.hash()), feeBump, transaction: feeBump ? tx.innerTransaction : tx };
}

export async function scanLedgerWindow(rpc: AuditRpc, scope: Window, limits: Limits, includeMeta = false) {
  const { fromLedger: from, toLedger: to } = scope;
  const ledgers = new Map<number, Metadata>();
  const transactions = new Map<string, LedgerAuditTransaction>();
  const progress: { ledgers: number; expectedTransactions: number; observedTransactions: number; pages: number;
    providerRange?: ReturnType<typeof readHistory> } = { ledgers: 0, expectedTransactions: 0, observedTransactions: 0, pages: 0 };
  function recordHistory(page: Record<string, unknown>) {
    const range = readHistory(page);
    progress.providerRange = range;
    require(range.oldestLedger <= from.sequence && range.latestLedger >= to.sequence, "HISTORY_UNAVAILABLE");
  }
  let reason: Reason | null = null;
  try {
    require(from.sequence <= to.sequence && to.sequence - from.sequence < limits.ledgers);
    let cursor: string | undefined;
    const ledgerCursors = new Set<string>();
    let expectedLedger = from.sequence;
    while (expectedLedger <= to.sequence) {
      progress.pages++;
      const page = await rpc.call("getLedgers", pageArgs(from.sequence, cursor, Math.min(10, to.sequence - expectedLedger + 1)));
      recordHistory(page);
      require(Array.isArray(page.ledgers) && page.ledgers.length, "LEDGER_GAP");
      cursor = nextCursor(page, ledgerCursors);
      for (const row of page.ledgers) {
        require(object(row).sequence === expectedLedger, "LEDGER_GAP");
        const entry = metadata(row);
        const anchor = expectedLedger === from.sequence ? from : expectedLedger === to.sequence ? to : undefined;
        if (anchor) require(entry.hash === anchor.hash && entry.timestamp === Date.parse(anchor.closedAt) / 1000, "ANCHOR_MISMATCH");
        if (expectedLedger === to.sequence) {
          require(entry.hash === to.hash && entry.timestamp === Date.parse(to.closedAt) / 1000, "ANCHOR_MISMATCH");
        }
        const previous = ledgers.get(expectedLedger - 1);
        if (previous) require(entry.previous === previous.hash && entry.timestamp > previous.timestamp, "ANCHOR_MISMATCH");
        ledgers.set(entry.sequence, entry);
        progress.ledgers++;
        progress.expectedTransactions += entry.ordered.length;
        require(progress.expectedTransactions <= limits.transactions, "TRANSACTION_LIMIT");
        expectedLedger++;
        if (expectedLedger > to.sequence) break;
      }
    }
    cursor = undefined;
    const txCursors = new Set<string>();
    while (transactions.size < progress.expectedTransactions) {
      progress.pages++;
      const page = await rpc.call("getTransactions", pageArgs(from.sequence, cursor, pageLimit));
      recordHistory(page);
      require(Array.isArray(page.transactions) || page.transactions === null);
      require(page.transactions?.length, "TRANSACTION_GAP");
      cursor = nextCursor(page, txCursors);
      let beyond = false;
      for (const value of page.transactions) {
        const row = object(value);
        require(uint(row.ledger) && row.ledger >= from.sequence, "TRANSACTION_CONFLICT");
        if (row.ledger > to.sequence) {
          beyond = true;
          continue;
        }
        const owner = ledgers.get(row.ledger);
        require(owner, "TRANSACTION_CONFLICT");
        const tx = readTransaction(row, owner, includeMeta);
        const previous = transactions.get(tx.txHash);
        require(!previous || (previous.ledger === tx.ledger && previous.applicationOrder === tx.applicationOrder &&
          previous.envelopeXdr === tx.envelopeXdr), "TRANSACTION_CONFLICT");
        transactions.set(tx.txHash, tx);
      }
      if (beyond) require(transactions.size === progress.expectedTransactions, "TRANSACTION_GAP");
    }
    rpc.ensureTime();
  } catch (error) {
    reason = error instanceof LedgerAuditError ? error.code : "CONTRACT_UNVERIFIED";
  }
  progress.observedTransactions = transactions.size;
  return { progress, reason, transactions: [...transactions.values()].sort((a, b) =>
    a.ledger - b.ledger || a.applicationOrder - b.applicationOrder) };
}
