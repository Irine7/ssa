import { auditLimits } from "@ssa/contracts/audit-schema";
import { auditRpc, assertAuditNetwork, scanLedgerWindow, type AuditCapture } from "@ssa/stellar/ledger-audit";
import { reconcileShift } from "../../../packages/domain/src/reconcile-window.ts";
import { replayCapturedRpc } from "./recorded-rpc.ts";
import { auditAnchor, mixedScope, observeMixedTransaction, readMixedRequest, type MixedTerms } from "./mixed-audit-engine.ts";

export type Run = {orders:MixedTerms[]; receipts:{txHash:string;ledger:number}[]};
export type Capture = {run:Run; rpc:AuditCapture[]};

export async function scan(run:Run, recorded?:AuditCapture[]) {
  const {orders,receipts} = run;
  if (orders.length !== 5 || receipts.length !== 4 || new Set(orders.map(o=>o.account)).size !== 1 ||
      new Set(orders.map(o=>o.memo)).size !== orders.length) throw Error("BAD_SHIFT");
  const rpc:AuditCapture[] = [];
  const replay = recorded ? replayCapturedRpc(recorded) : null;
  const client = auditRpc(auditLimits,replay?.transport,row=>rpc.push(row));
  await assertAuditNetwork(client);
  const fromLedger = await auditAnchor(client,receipts[0]!.ledger);
  const toLedger = await auditAnchor(client,receipts[3]!.ledger);
  const range = {fromLedger,toLedger};
  const page = await scanLedgerWindow(client,range,auditLimits,true);
  replay?.ensureComplete();
  if (page.reason) throw Error(page.reason);
  const rows = orders.map((terms,i)=>{
    readMixedRequest({terms,scope:mixedScope,...range});
    const observed = page.transactions.flatMap(tx=>observeMixedTransaction(tx,terms));
    const accepted = observed.filter(row=>row.disposition==="ACCEPTED");
    if (observed.some(op=>op.disposition==="UNSUPPORTED") || accepted.length !== [1,2,1,1,0][i] ||
        accepted.some(op=>op.txHash!==receipts[i]?.txHash || op.ledger!==receipts[i]?.ledger)) throw Error("UNEXPECTED_RECEIPTS");
    return {orderId:terms.orderId,expectedUnits:terms.expectedUnits,covered:true,observed,
      report:accepted.map(({txHash,opIndex,units})=>({txHash,opIndex,units}))};
  });
  // The competing claim is a controlled alteration, never a second transfer.
  rows[4]!.report = rows[0]!.report.slice();
  const result = reconcileShift(rows);
  if (result.uniqueUnits!=="1210000000" || result.reportedUnits!=="2210000000" ||
      result.disputedUnits!=="1000000000" || result.canClose) throw Error("INVALID_SHIFT_RESULT");
  return {rpc,summary:{format:"ssa-shift/v1",mode:"RECORDED_TESTNET",from:fromLedger.sequence,to:toLedger.sequence,
    transactions:page.progress.observedTransactions,terms:orders,rows}};
}
