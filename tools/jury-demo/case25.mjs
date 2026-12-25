import {shopPin,archivePin} from "./pin25.mjs";
import {inspectShop,checkTrace} from "./shop25.mjs";
import {inspect25} from "../../packages/stellar/src/registry25.ts";
import {readTerms} from "../../packages/stellar/src/store24.ts";
import {recorded24,checkStore,compareInputs} from "./store24.mjs";
import {issue,decide} from "../../packages/domain/src/guard24.ts";

export async function readCase(bytes,live=false){
  const checksum=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
  if(checksum!==archivePin)throw Error("Archive mismatch");
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  const file=await new Response(stream).json();
  const {terms,proof,data,captured,trace}=file;
  let rows;
  if(captured){
    const checked=await inspectShop(data,file,shopPin,live);
    checkTrace(checked,terms,trace);
    rows=checked.rows;
  }else{
    const archive=await recorded24(data);
    rows=archive.rows;
    if(JSON.stringify(archive.terms)!==JSON.stringify(terms))throw Error("Registry mismatch");
    if(live)compareInputs((await checkStore(terms)).inputs,archive.receipts);
  }
  const verify=list=>inspect25(readTerms(JSON.stringify(list)),JSON.stringify(proof),shopPin);
  const reference=verify(terms);
  if(!reference.latest||reference.current)throw Error("Expected a signed historical snapshot");
  const swapped=structuredClone(terms);
  const [a,b]=["11","13"].map(id=>swapped.find(o=>o.invoice_id===id));
  [a.order_id,b.order_id]=[b.order_id,a.order_id];
  const mismatch=verify(swapped);
  const row=rows.find(r=>r.id==="11");
  if(mismatch.binding||!row.review||!rows.find(r=>r.id==="13").review)throw Error("Unsafe swap");
  const snapshot={store:shopPin.shop,order:"WC-11",revision:1,units:row.paid,asset:"TESTNET-USDC",
    recipient:data.merchant,ledger:data.last,exit:row.close,state:row.state,status:"pending",covered:true,refund:false};
  const ticket=issue(snapshot,100,"practice");
  const stale=decide({...snapshot,status:"cancelled",revision:2},ticket,200,null);
  if(stale!=="BLOCKED")throw Error("Unsafe cancellation");
  return {source:captured?"PREPAYMENT_COMMITMENT":"TRAINING_SIGNATURE_AFTER_CAPTURE",live,
    checksum,reference,mismatch,stale,trace,order:snapshot.order,exit:row.close,invoice:"11",paid:row.paid,
    otherExit:rows.find(r=>r.id==="13").close,proof,decision:"HOLD"};
}
