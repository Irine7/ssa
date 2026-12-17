import * as v1 from "@ssa/contracts/v1";

type Schema<T> = { parse(input: unknown): T };
export type Run = ReturnType<typeof v1.run.parse>;
export type Order = ReturnType<typeof v1.orders.parse>["items"][number];
export type OrderDetail = ReturnType<typeof v1.detail.parse>;
export type Summary = ReturnType<typeof v1.summary.parse>;
export const runsPath = v1.prefix + "/runs";
export const runPath = (id: string) => runsPath + "/" + encodeURIComponent(id);

const messages: Record<string, string> = {
  INVALID_INPUT: "Check the highlighted information and try again.",
  DUE_AT_NOT_FUTURE: "Choose a deadline in the future.",
  EXTERNAL_ID_EXISTS: "An order with this external ID already exists.",
  IDEMPOTENCY_CONFLICT: "This request key is already associated with a different order.",
  FORBIDDEN: "This request was denied. Refresh the page and try again.",
  NOT_FOUND: "The requested record was not found in this run.",
  SERVICE_UNAVAILABLE: "The settlement service is unavailable. Try again shortly.",
  WORKER_NOT_READY: "The Testnet worker is unavailable. Try again shortly.",
  READ_ONLY: "Recorded orders are read-only.",
  REPLAY_COMPLETE: "All recorded steps have already been processed.",
  VERSION_CONFLICT: "This case changed. Review the latest status before trying again.",
  INVALID_REVIEW_TRANSITION: "This action is unavailable in the case's current status.",
  AUTO_RESOLVE_ONLY: "This case closes automatically when the order is fully paid.",
  NEEDS_RESYNC: "This run needs resynchronization before it can verify more payments.",
  RATE_LIMITED: "Too many requests. Wait a minute before trying again."
};

export class ApiError extends Error {
  code: string;
  constructor(code: string) {
    super(messages[code] ?? "The API could not complete this request.");
    this.code = code;
  }
}

async function body<T>(response: Response, schema: Schema<T>) {
  const data: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const error = v1.error.safeParse(data);
    throw new ApiError(error.success ? error.data.error.code : "SERVICE_UNAVAILABLE");
  }
  return schema.parse(data);
}

export async function get<T>(path: string, schema: Schema<T>, signal?: AbortSignal) {
  return body(await fetch(path, { cache: "no-store", ...(signal ? { signal } : {}) }), schema);
}

export async function post<T>(path: string, schema: Schema<T>, input: unknown, key?: string, signal?: AbortSignal) {
  const init = signal ? { signal } : {};
  const session = await fetch(runsPath + "?limit=1", { cache: "no-store", ...init });
  if (!session.ok) await body(session, v1.runs);
  const token = session.headers.get("x-ssa-csrf");
  if (!token) throw new ApiError("FORBIDDEN");
  const headers = { "Content-Type": "application/json", "X-SSA-CSRF": token, ...(key ? { "Idempotency-Key": key } : {}) };
  return body(await fetch(path, { method: "POST", headers, body: JSON.stringify(input), ...init }), schema);
}

export function message(error: unknown) {
  return error instanceof ApiError ? error.message : "The settlement service could not be reached. Try again.";
}

export function href(path: string, runId?: string, values: Record<string, string | undefined> = {}) {
  const params = new URLSearchParams();
  if (runId) params.set("run", runId);
  for (const [key, value] of Object.entries(values)) if (value) params.set(key, value);
  return path + (params.size ? "?" + params.toString() : "");
}

export const modeLabel = { SYNTHETIC: "Synthetic demo", RECORDED_TESTNET: "Recorded Testnet", LIVE_TESTNET: "Live Testnet" } as const;
export const stateLabel = { UNPAID: "Unpaid", PARTIAL: "Partial", EXACT: "Exact", OVERPAID: "Overpaid" } as const;
export const stateOptions = Object.keys(stateLabel) as (keyof typeof stateLabel)[];
export function label(code: string) {
  const names: Record<string, string> = {
    SHORT_PAYMENT: "Short payment", OVERPAYMENT: "Overpayment", LATE_RECEIPT: "Late receipt",
    WRONG_ISSUER: "Wrong issuer", ACCEPTED: "Accepted", RECONCILED: "Payment reconciled",
    INTENT_CREATED: "Order created", ALREADY_PROCESSED: "Already processed", NOT_FOUND: "Not found in available RPC history",
    ACK: "Acknowledged", RESOLVE: "Resolved", EXCEPTION_OPENED: "Case opened", EXCEPTION_UPDATED: "Case updated",
    AUTO_RESOLVED: "Closed automatically"
  };
  return names[code] ?? code.charAt(0).toUpperCase() + code.slice(1).toLowerCase().replaceAll("_", " ");
}

export function timestamp(iso: string) {
  return iso.replace("T", " ").replace("Z", " UTC");
}
