import {inspectShop,checkTrace} from "./shop25.mjs";
import {compareInputs} from "./store24.mjs";
import {checkSdf25} from "../../packages/stellar/src/anchor25.ts";
import {lookup} from "../../packages/stellar/src/inspector.ts";
import {buyerTransfers} from "../../packages/stellar/src/buyer26.ts";
import {reference26} from "./recovery26.mjs";
import {archivePin,shopPin} from "./pin26.mjs";

export function linked26({deposit,link,data,terms},events){
  if(checkSdf25(deposit)!=="MATCH")throw Error("SDF evidence mismatch");
  const order=terms.find(t=>t.invoice_id===link.invoice);
  const moves=events.filter(e=>e.id===link.invoice);
  const [payment,exit]=moves;
  if(!order||link.invoice!=="13"||deposit.request.account!==link.payer||order.payer!==link.payer||
     link.before!=="1.8000000"||link.after!=="0.8000000"||moves.length!==2||
     payment.kind!=="DEPOSIT"||payment.units!=="10000000"||payment.hash!==link.hash||
     exit.kind!=="SETTLED"||exit.units!==payment.units)throw Error("Invalid buyer route");
  const records=new Map(Object.values(data.journal).map(r=>[r.txHash,r.ledger]));
  const start=deposit.receipt.ledger,end=records.get(payment.hash);
  if(!(start<end&&end<records.get(exit.hash)&&end<data.journal["fund-0"].ledger))throw Error("Invalid payment sequence");
  return {start,end,payment,exit};
}

export async function read26(bytes,live=false,progress){
  const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
  if(Array.from(digest,n=>n.toString(16).padStart(2,"0")).join("")!==archivePin)throw Error("Wrong shop archive");
  const file=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).json();
  const {data,terms,trace,deposit,link}=file;
  const checked=await inspectShop(data,file,shopPin,live,progress);
  if(checked.registry.current||terms.length!==100||checked.events.length!==205)throw Error("Unexpected scope");
  checkTrace(checked,terms,trace);
  const route=linked26(file,checked.events);
  const a=trace.ordinary,r=checked.rows.find(o=>o.id==="12");
  if(!r?.review||a.terms.order_id!=="WC-12"||a.exit!==r.close||a.commitment!==checked.registry.commitment||
     a.snapshot!==checked.registry.latest||a.saved.notes!==1||a.saved.records!==1||a.saved.paid!==false||
     a.state!=="REVIEWED"||a.duplicate!=="ALREADY_REVIEWED"||a.returned.records!==0||
     !checked.rows.some(o=>o.id===String(a.returnedId)&&o.state==="REFUNDED"))throw Error("Store trace mismatch");
  if(live){
    compareInputs([await lookup(deposit.receipt.txHash)],[deposit.receipt]);
    await buyerTransfers(link.payer,route.start,route.end,deposit.receipt.txHash,link.hash);
  }
  const reference=reference26(terms,checked.events);
  return {file,reference,route,checked,live,scope:{bound:checked.registry.binding,covered:true}};
}
