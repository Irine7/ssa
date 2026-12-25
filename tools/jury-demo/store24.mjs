import {readTerms,columns,movements,discoverStore} from "../../packages/stellar/src/store24.ts";
import {scope,movementRecords,recover,compareArchive} from "../../packages/stellar/src/recover.mjs";
import {circle} from "../../packages/stellar/src/inspector.ts";
import {units} from "./report.mjs";

export async function legacyStore(data){
  const receipts=movementRecords(data);
  await compareArchive(data,recover(data,receipts));
  const terms=data.orders.map(o=>Object.fromEntries(columns.map((key,i)=>[key,[o.item,o.id,data.source,o.address,units(o.due),"USDC",circle.getIssuer(),data.contract,data.merchant,"1","pending",String(scope.first),String(scope.last)][i]])));
  return {terms,receipts};
}
export function csvTerms(terms){
  return [columns.join(","),...terms.map(o=>columns.map(k=>o[k]).join(","))].join("\n");
}
export async function checkStore(terms,receipts,progress){
  const store=readTerms(typeof terms==="string"?terms:JSON.stringify(terms));
  const inputs=receipts??await discoverStore(store,undefined,progress);
  const events=movements(store,inputs);
  return {store,events,inputs};
}
import {settle24} from "../../packages/domain/src/settlement24.ts";
import {stableMetadata} from "../../packages/stellar/src/merchant.mjs";
export function compareInputs(actual,archive){
  const expected=new Map(archive.map(r=>[r.txHash,r]));
  if(expected.size!==actual.length)throw Error("Missing or extra transactions");
  for(const r of actual){
    const original=expected.get(r.txHash);
    if(!original||["status","ledger","envelopeXdr","resultXdr"].some(k=>original[k]!==r[k])||
      stableMetadata(r.resultMetaXdr)!==stableMetadata(original.resultMetaXdr))throw Error("Archive conflict");
    expected.delete(r.txHash);
  }
  if(expected.size)throw Error("Incomplete comparison");
}
export function summarize(result,covered){
  return settle24(result.store.rows,result.events,covered);
}
export async function seal(terms,receipts){
  const payload=JSON.stringify({network:"TESTNET",terms,receipts});
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(payload));
  return {format:"ssa-store/v1",sha256:Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join(""),payload};
}
export async function unseal(bundle){
  if(bundle.format!=="ssa-store/v1")throw Error("Wrong archive format");
  const {terms,receipts}=JSON.parse(bundle.payload);
  const check=await seal(terms,receipts);
  if(!Array.isArray(receipts)||check.sha256!==bundle.sha256||check.payload!==bundle.payload)throw Error("Archive checksum mismatch");
  return {terms,receipts};
}
import {verifyRegistration} from "../../packages/stellar/src/merchant.mjs";
import {decodeReceipt,usdc} from "../../packages/stellar/src/inspector.ts";
export async function recorded24(d){
  verifyRegistration(d);
  const terms=d.orders.map(o=>Object.fromEntries(columns.map((key,i)=>[key,[o.item,o.id,o.payer,o.address,units(o.due),"USDC",circle.getIssuer(),d.contract,d.merchant,"1","pending",String(d.first),String(d.last)][i]])));
  const receipts=Object.values(d.journal).filter(r=>decodeReceipt(r).moves.some(m=>m.contract===usdc&&(m.source===d.contract||m.destination===d.contract)));
  const result=await checkStore(terms,receipts);
  const {rows,unassigned}=summarize(result,true);
  if(unassigned.length||rows.length!==d.states.length||rows.some((r,i)=>{
    const state=d.states[i];
    return r.id!==String(state.id)||state.status!=="pending"||state.paid!==false||state.notes!==1||
      r.balance!=="0"||!["SETTLED","REFUNDED","PARTIAL_PAYMENT_REFUNDED"].includes(r.state)||
      state.release!==(r.state==="SETTLED"?"SETTLED":"REFUNDED")||state.result!==(r.paid===d.orders[i].due?"EXACT":"PARTIAL")||
      state.received.replace(".","").replace(/^0+/,"")!==r.paid;
  }))throw Error("Store records differ from settlement");
  return {terms,receipts,rows};
}
export const journalHeader="invoice_id,transaction_hash,event,kind,units";
export const journalLine=e=>[e.id,e.hash,e.event,e.kind,e.units].join(",");
export function journalDifferences(events,text){
  const [header,...lines]=text.replace(/\r?\n$/,"").split(/\r?\n/);
  if(header!==journalHeader||text.length>6_000_000)throw Error("Expected an SSA movement journal");
  const counts=new Map();
  function add(row,n){counts.set(row,(counts.get(row)??0)+n);}
  for(const entry of events)add(journalLine(entry),1);
  for(const line of lines){
    if(!/^\d{0,19},[a-f0-9]{64},\d{1,8},(DEPOSIT|SETTLED|REFUNDED|UNASSIGNED),[1-9]\d{0,18}$/.test(line))throw Error("Invalid movement row");
    add(line,-1);
  }
  return new Set([...counts].filter(([,n])=>n!==0).map(([row])=>row.split(",")[0]));
}
