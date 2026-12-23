import { readFile, writeFile } from "node:fs/promises";
import { gzipSync, gunzipSync } from "node:zlib";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { auditLimits } from "@ssa/contracts/audit-schema";
import { auditRpc, assertAuditNetwork, scanLedgerWindow, type AuditCapture } from "@ssa/stellar/ledger-audit";
import { reconcileShift } from "../../../packages/domain/src/reconcile-window.ts";
import { replayCapturedRpc } from "./audit-replay.ts";
import { auditAnchor, mixedScope, observeMixedTransaction, readMixedRequest, type MixedTerms } from "./mixed-audit-engine.ts";

type Run = {orders:MixedTerms[]; receipts:{txHash:string;ledger:number}[]};
type Capture = {run:Run; rpc:AuditCapture[]};

async function scan(run:Run, recorded?:AuditCapture[]) {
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

export async function verifyShift(file:string,online=false) {
  const {run,rpc}:Capture = JSON.parse(gunzipSync(await readFile(file),{maxOutputLength:64*1024*1024}).toString());
  const {summary} = await scan(run,rpc);
  if (online && !isDeepStrictEqual(summary,(await scan(run)).summary)) throw Error("SHIFT_NETWORK_MISMATCH");
  return summary;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [action,file,target] = process.argv.slice(2);
  if (action==="--record" && file && target) {
    const run:Run = JSON.parse(await readFile(file,"utf8"));
    const {rpc,summary} = await scan(run);
    const archive = target+"/shift.json.gz";
    await writeFile(archive,gzipSync(JSON.stringify({run,rpc})),{flag:"wx"});
    if (!isDeepStrictEqual(summary,await verifyShift(archive))) throw Error("BAD_REPLAY");
    await writeFile(target+"/shift.json",JSON.stringify(summary,null,2)+"\n",{flag:"wx"});
  } else if (action==="--verify" && file && (!target || target==="--online")) {
    const summary = await verifyShift(file,!!target);
    console.log(JSON.stringify({online:!!target,transactions:summary.transactions,...reconcileShift(summary.rows)},null,2));
  } else throw Error("Use --record <run.json> <directory> or --verify <shift.json.gz> [--online]");
}
