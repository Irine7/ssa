import { requireTestnet, validAccount } from "../../../packages/stellar/src/index.ts";
import type { Page } from "../../../packages/db/src/worker.ts";

const horizon = "https://horizon-testnet.stellar.org";
const rpc = "https://soroban-testnet.stellar.org";
const pageSize = 100;
export const validHash = /^[a-f0-9]{64}$/i;

export class ProviderError extends Error {
  readonly code: string;
  readonly retryAfterMs: number;
  constructor(code: string, retryAfterMs = 0) {
    super(code);
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

export function retryAfter(value: string | null, now: number) {
  if (!value) return 0;
  if (/^[0-9]+$/.test(value)) return Math.min(Number(value), 86400) * 1000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.min(86400000, Math.max(0, date - now)) : 0;
}

async function json(url: string | URL, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(10_000) })
    .catch(() => { throw new ProviderError("PROVIDER_UNAVAILABLE"); });
  if (!response.ok) throw new ProviderError("HTTP_" + response.status, retryAfter(response.headers.get("retry-after"), Date.now()));
  return response.json().catch(() => { throw new ProviderError("INVALID_PROVIDER_JSON"); });
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ProviderError("INVALID_PROVIDER_DATA");
  return value as Record<string, unknown>;
}

async function call(method: string, params = {}) {
  const id = "ssa-" + method;
  const body = object(await json(rpc, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params })
  }));
  if (body.id !== id || body.jsonrpc !== "2.0" || body.error) throw new ProviderError("RPC_ERROR");
  return object(body.result);
}

function ledger(value: unknown) {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0 || value > 0xffffffff) {
    throw new ProviderError("INVALID_LEDGER");
  }
  return value;
}

function timestamp(value: unknown, fromSeconds = false) {
  const ms = typeof value !== "string" ? NaN : fromSeconds
    ? (/^[1-9][0-9]{0,11}$/.test(value) ? Number(value) * 1000 : NaN) : Date.parse(value);
  if (!Number.isSafeInteger(ms) || ms < 0 || ms > 253402300799000) throw new ProviderError("INVALID_LEDGER_TIME");
  return new Date(ms);
}

export type ProviderState = {
  passphrase: string;
  closedAt: Date;
  horizonOldest: number;
  oldestHorizonAt: Date;
  oldestRpcAt: Date;
  horizonLatest: number;
  rpcLatest: number;
  lag: number;
};

export function testnetProviders() {
  let oldest: { ledger: number; time: Date } | undefined;
  return {
    async state(): Promise<ProviderState> {
      const [root, network, health] = await Promise.all([
        json(horizon).then(object), call("getNetwork"), call("getHealth")
      ]);
      let passphrase: string;
      try { passphrase = requireTestnet(network.passphrase, root.network_passphrase); }
      catch { throw new ProviderError("NETWORK_MISMATCH"); }
      if (health.status !== "healthy") throw new ProviderError("RPC_NOT_READY");
      const horizonLatest = ledger(root.history_latest_ledger);
      const rpcLatest = ledger(health.latestLedger);
      const horizonOldest = ledger(root.history_elder_ledger);
      if (horizonOldest > horizonLatest || ledger(health.oldestLedger) > rpcLatest) {
        throw new ProviderError("INVALID_LEDGER_WINDOW");
      }
      const hClose = timestamp(root.history_latest_ledger_closed_at);
      const rClose = timestamp(health.latestLedgerCloseTime, true);
      const oldestRpcAt = timestamp(health.oldestLedgerCloseTime, true);
      if (oldest?.ledger !== horizonOldest || oldest.time > hClose) {
        const first = object(await json(horizon + "/ledgers/" + horizonOldest));
        if (ledger(first.sequence) !== horizonOldest) throw new ProviderError("INVALID_LEDGER_WINDOW");
        oldest = { ledger: horizonOldest, time: timestamp(first.closed_at) };
      }
      return {
        passphrase, horizonLatest, rpcLatest, horizonOldest, oldestHorizonAt: oldest.time, oldestRpcAt,
        closedAt: new Date(Math.min(+hClose, +rClose)), lag: Math.max(0, rpcLatest - horizonLatest)
      };
    },
    async page(merchant: string, cursor: string | null): Promise<Page> {
      if (!validAccount(merchant)) throw new ProviderError("INVALID_MERCHANT");
      const url = new URL("/accounts/" + merchant + "/payments", horizon);
      url.search = new URLSearchParams({ order: "asc", limit: String(pageSize), include_failed: "true" }).toString();
      if (cursor !== null) url.searchParams.set("cursor", cursor);
      const records = object(object(await json(url))._embedded).records;
      if (!Array.isArray(records) || records.length > pageSize) throw new ProviderError("INVALID_PAYMENT_PAGE");
      const seen = new Set([cursor]);
      const candidates = new Map<string, Date>();
      for (const raw of records) {
        const row = object(raw);
        if (typeof row.paging_token !== "string" || !row.paging_token ||
            row.paging_token.length > 256 || seen.has(row.paging_token) ||
            typeof row.type !== "string" || typeof row.transaction_successful !== "boolean" ||
            typeof row.transaction_hash !== "string" || !validHash.test(row.transaction_hash)) {
          throw new ProviderError("INVALID_PAYMENT_ROW");
        }
        seen.add(row.paging_token);
        cursor = row.paging_token;
        const closedAt = timestamp(row.created_at);
        if (row.type === "create_account") continue;
        if (["payment", "path_payment_strict_receive", "path_payment_strict_send"].includes(row.type)) {
          if (typeof row.to !== "string" || typeof row.from !== "string") throw new ProviderError("INVALID_PAYMENT_ROW");
          if (row.to !== merchant) continue;
        }
        candidates.set(row.transaction_hash.toLowerCase(), closedAt);
      }
      return { cursor, drained: records.length < pageSize,
        candidates: [...candidates].map(([hash, closedAt]) => ({ hash, closedAt })) };
    },
    receipt: (hash: string) => call("getTransaction", { hash })
  };
}

export type Providers = ReturnType<typeof testnetProviders>;
