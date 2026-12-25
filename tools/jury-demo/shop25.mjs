import {canonicalJson} from "../../packages/contracts/src/canonical-json.ts";
import {inspect25} from "../../packages/stellar/src/registry25.ts";
import {verifyCommitment} from "../../packages/stellar/src/merchant.mjs";
import {lookup} from "../../packages/stellar/src/inspector.ts";
import {checkStore,compareInputs,recorded24,summarize} from "./store24.mjs";

export async function inspectShop(d,{terms,proof},pin,live=false,progress){
  const {receipts}=await recorded24(d);
  const check=await checkStore(terms,live?undefined:receipts,progress);
  if(live)compareInputs(check.inputs,receipts);
  const {rows,unassigned}=summarize(check,true);
  const anchor=d.journal["merchant-trust"];
  if(live){
    for(const [name,r] of Object.entries(d.journal)){
      if(/^(deploy|upload|merchant-trust|register-)/.test(name))compareInputs([await lookup(r.txHash)],[r]);
    }
  }
  const registry=inspect25(check.store,JSON.stringify(proof),pin);
  const hash=verifyCommitment(anchor,d.merchant,registry.commitment);
  if(!registry.latest||unassigned.length||receipts.some(r=>r.ledger<=anchor.ledger)||
    check.store.first!==d.first||check.store.last!==d.last||check.store.contract!==d.contract||
    rows.length!==d.orders.length||rows.some((r,i)=>terms[i].order_id!=="WC-"+r.id||
      !["SETTLED","REFUNDED","PARTIAL_PAYMENT_REFUNDED"].includes(r.state)))throw Error("HOLD "+registry.reason);
  return {registry,rows,anchor:hash,events:check.events};
}

// WooCommerce state is a local observation. It must agree with the signed rows and exits.
export function checkTrace(checked,terms,trace){
  const {registry,rows,anchor}=checked;
  const {cancellation:c,race:r}=trace;
  if(trace.mode!=="LIVE_TESTNET"||trace.operators!==2||trace.anchor!==anchor||trace.commitment!==registry.commitment||
     c.cancelled!=="HOLD"||c.afterCancel.records!==0||c.afterCancel.notes!==0||c.afterCancel.status!=="cancelled"||
     c.afterCancel.paid!==false||r.before.records!==0||r.before.notes!==0||r.after.records!==1||r.after.notes!==1||
     r.after.paid!==false||r.after.status!=="pending"||r.retry!=="ALREADY_REVIEWED"||r.afterEdit!=="HOLD"||
     [...r.outcomes].sort().join()!=="ALREADY_REVIEWED,REVIEWED")throw Error("Trace mismatch");
  for(const [record,id] of [[c,"11"],[r,"13"]]){
    const row=rows.find(o=>o.id===id);
    if(!row?.review||record.commitment!==registry.commitment||record.snapshot!==registry.latest||record.exit!==row.close||
      canonicalJson(record.terms)!==canonicalJson(terms.find(o=>o.invoice_id===id)))throw Error("Wrong review binding");
  }
}
