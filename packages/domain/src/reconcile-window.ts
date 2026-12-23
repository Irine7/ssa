export type StatementEntry = { txHash: string; opIndex: number; eventIndex?: number; units: string };
export type ObservedEntry = StatementEntry & {
  ledger: number;
  rail: "classic" | "sac";
  disposition: "ACCEPTED" | "WRONG_REFERENCE" | "WRONG_ASSET" | "WRONG_CONTRACT" | "SELF_PAYMENT" | "UNSUPPORTED";
};

export const receiptKey = ({ txHash, opIndex, eventIndex }: StatementEntry) =>
  `${txHash}:${opIndex}` + (eventIndex === undefined ? "" : ":" + eventIndex);
const key = receiptKey;
const entry = ({ txHash, opIndex, units, eventIndex }: StatementEntry) =>
  ({ txHash, opIndex, units, ...(eventIndex === undefined ? {} : { eventIndex }) });

export function reconcileWindow(report: StatementEntry[], observed: ObservedEntry[], covered: boolean) {
  const accepted = new Map<string, ObservedEntry>();
  const claimed = new Map<string, StatementEntry>();
  const duplicateRows = new Set<string>();
  for (const row of observed) {
    if (row.disposition !== "ACCEPTED") continue;
    const identity = key(row);
    const previous = accepted.get(identity);
    if (previous && (previous.units !== row.units || previous.ledger !== row.ledger || previous.rail !== row.rail)) {
      throw new Error("CONFLICTING_OPERATION");
    }
    accepted.set(identity, row);
  }
  for (const row of report) {
    const identity = key(row);
    if (claimed.has(identity)) duplicateRows.add(identity);
    claimed.set(identity, row);
  }
  const missing = [...accepted.values()].filter(row => !claimed.has(key(row)));
  const unsupportedClaims = report.filter(row => accepted.get(key(row))?.units !== row.units);
  const sum = (rows: Iterable<StatementEntry>) => {
    let total = 0n;
    for (const row of rows) total += BigInt(row.units);
    return total;
  };
  const reportedUnits = sum(report);
  const observedUnits = sum(accepted.values());
  const differenceUnits = observedUnits - reportedUnits;
  const complete = covered && !observed.some(row => row.disposition === "UNSUPPORTED");
  const outcome = !complete ? "INCONCLUSIVE" : missing.length || unsupportedClaims.length || duplicateRows.size
    ? "MISMATCH" : "MATCH";
  return { outcome, reportedUnits: String(reportedUnits), observedUnits: String(observedUnits),
    differenceUnits: String(differenceUnits), missing, unsupportedClaims, duplicateRows: [...duplicateRows] };
}

type Change = {
  action: "ADD_MISSING" | "REMOVE_DUPLICATE" | "CORRECT_AMOUNT" | "EXCLUDE_REFERENCE" | "REVIEW";
  line: number | null;
  receipt: StatementEntry;
  before: string | null;
  after: string | null;
};

// Propose edits to a statement only. Never change the order, receipts or allocations.
export function reviewStatement(report: StatementEntry[], observed: ObservedEntry[], covered: boolean, expectedUnits: string) {
  const result = reconcileWindow(report, observed, covered);
  const changes: Change[] = [];
  if (result.outcome === "INCONCLUSIVE") return { result, changes, copy: null, orderDifference: null };
  const orderDifference = String(BigInt(result.observedUnits) - BigInt(expectedUnits));
  const byId = new Map<string, ObservedEntry>();
  for (const row of observed) {
    const previous = byId.get(key(row));
    if (previous && (previous.disposition !== row.disposition || previous.units !== row.units)) {
      throw new Error("CONFLICTING_OPERATION");
    }
    byId.set(key(row), row);
  }
  const copy: StatementEntry[] = [];
  // Prefer the first exact posting. If none matches, correct just the first row.
  const keep = new Map<string, number>();
  report.forEach((claim, index) => {
    const id = key(claim);
    const previous = keep.get(id);
    const units = byId.get(id)?.units;
    if (previous === undefined || (report[previous]?.units !== units && claim.units === units)) keep.set(id, index);
  });
  report.forEach((claim, index) => {
    const id = key(claim);
    const receipt = byId.get(id);
    const line = { line: index + 1, receipt: entry(receipt ?? claim), before: claim.units, after: null };
    if (!receipt || receipt.disposition !== "ACCEPTED") {
      changes.push({ ...line, action: receipt?.disposition === "WRONG_REFERENCE" ? "EXCLUDE_REFERENCE" : "REVIEW" });
    } else if (keep.get(id) !== index) {
      changes.push({ ...line, action: "REMOVE_DUPLICATE" });
    } else {
      copy.push(entry(receipt));
      if (claim.units !== receipt.units) changes.push({ ...line, action: "CORRECT_AMOUNT", after: receipt.units });
    }
  });
  for (const row of result.missing) {
    changes.push({ line: null, action: "ADD_MISSING", receipt: entry(row), before: null, after: row.units });
    copy.push(entry(row));
  }
  return { result, changes, copy: changes.some(change => change.action === "REVIEW") ? null : copy, orderDifference };
}

// A delayed notification carries the order snapshot, never an amount to add.
// Only verified operations from the same complete window can enter the local register.
export function merchantRegister(observed: ObservedEntry[], covered: boolean) {
  let rows: StatementEntry[] = [];
  let version = 0;
  const status = () => reconcileWindow(rows, observed, covered);
  function recover() {
    const { copy } = reviewStatement(rows, observed, covered, "0");
    if (!copy) throw new Error("RECOVERY_UNAVAILABLE");
    rows = copy;
    return status();
  }
  function notify(snapshot: { version: number; receivedUnits: string }) {
    if (!Number.isSafeInteger(snapshot.version) || snapshot.version <= 0) throw new Error("INVALID_VERSION");
    if (snapshot.version <= version) return "REPLAY_IGNORED";
    const check = status();
    if (check.outcome === "INCONCLUSIVE" || snapshot.receivedUnits !== check.observedUnits) {
      throw new Error("SNAPSHOT_MISMATCH");
    }
    version = snapshot.version;
    return check.outcome === "MATCH" ? "ALREADY_RECORDED" : "REVIEW_REQUIRED";
  }
  return { status, recover, notify };
}

export type ShiftOrder = {
  orderId: string; expectedUnits: string; report: StatementEntry[]; observed: ObservedEntry[]; covered: boolean;
};

// Observations belong to independently scoped orders. Never infer ownership from a CSV.
export function reconcileShift(orders: ShiftOrder[]) {
  if (!orders.length || new Set(orders.map(o => o.orderId)).size !== orders.length) throw Error("INVALID_ORDER_SET");
  const claims = new Map<string, Set<string>>();
  const owners = new Map<string, Set<string>>();
  const unique = new Map<string, ObservedEntry>();
  function add(map: Map<string, Set<string>>, id: string, order: string) {
    if (!map.has(id)) map.set(id, new Set());
    map.get(id)!.add(order);
  }
  for (const order of orders) {
    for (const row of order.report) add(claims, key(row), order.orderId);
    for (const row of order.observed) {
      if (row.disposition !== "ACCEPTED") continue;
      const previous = unique.get(key(row));
      if (previous && (previous.units !== row.units || previous.ledger !== row.ledger || previous.rail !== row.rail)) {
        throw Error("CONFLICTING_OPERATION");
      }
      unique.set(key(row), row);
      add(owners, key(row), order.orderId);
    }
  }
  const conflicts = [...new Set([...owners.keys(), ...claims.keys()])].flatMap(id => {
    const claimedBy = [...(claims.get(id) ?? [])];
    const acceptedBy = [...(owners.get(id) ?? [])];
    return new Set([...claimedBy, ...acceptedBy]).size > 1
      ? [{id, claimedBy, acceptedBy, units: unique.get(id)?.units ?? null}] : [];
  });
  const results = orders.map(order => {
    const {result, orderDifference, copy} = reviewStatement(order.report, order.observed, order.covered, order.expectedUnits);
    const issues: string[] = [];
    if (result.outcome === "INCONCLUSIVE") issues.push("INCOMPLETE");
    const shared = conflicts.some(c => c.claimedBy.includes(order.orderId) || c.acceptedBy.includes(order.orderId));
    if (shared) issues.push("SHARED_RECEIPT");
    if (orderDifference !== null) {
      if (result.duplicateRows.length) issues.push("DUPLICATE");
      if (result.missing.length) issues.push("MISSING");
      if (result.unsupportedClaims.length) issues.push("INVALID_CLAIM");
      if (BigInt(orderDifference) < 0n) issues.push("UNDERPAID");
      if (BigInt(orderDifference) > 0n) issues.push("OVERPAID");
    }
    return {orderId:order.orderId, expectedUnits:order.expectedUnits, result, issues, copy: shared ? null : copy};
  });
  const complete = !results.some(row => row.issues.includes("INCOMPLETE"));
  return {
    results, conflicts, complete, canClose:results.every(row => !row.issues.length),
    reportedUnits:String(results.reduce((sum,row) => sum + BigInt(row.result.reportedUnits), 0n)),
    uniqueUnits:complete ? String([...unique.values()].reduce((sum,row) => sum + BigInt(row.units), 0n)) : null,
    disputedUnits:complete && conflicts.every(c => c.units !== null)
      ? String(conflicts.reduce((sum,c) => sum + BigInt(c.units!), 0n)) : null
  };
}

// An all-or-nothing batch proposal. A row match alone never authorizes fulfillment.
export function reviewBatch(orders: ShiftOrder[]) {
  const shift = reconcileShift(orders);
  const hold = {action:"HOLD" as const, copies:null};
  if (!shift.complete || shift.conflicts.length || shift.results.some(row =>
    !row.copy || row.result.observedUnits !== row.expectedUnits)) return hold;
  if (shift.canClose) return {action:"CLOSE" as const, copies:null};
  const copies = shift.results.map(row => row.copy!);
  const checked = reconcileShift(orders.map((order,i) => ({...order, report:copies[i]!})));
  return checked.canClose ? {action:"COPY" as const, copies} : hold;
}
