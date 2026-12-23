import {hash,xdr} from "@stellar/stellar-sdk";
import {parseEvidenceJson,canonicalJson} from "@ssa/contracts/canonical-json";
import {hex} from "@ssa/stellar/ledger-audit";
import {explain,lookup,type Receipt} from "../../../packages/stellar/src/inspector.ts";
import {scan,type Capture} from "./shift-verifier.ts";
import {jurySummary,verifyJuryEvidence,type Bundle} from "./jury-verifier.ts";
import {reconcileShift} from "../../../packages/domain/src/reconcile-window.ts";

export function proof(receipt:Receipt,account:string) {
  const {txHash,ledger,status,resultXdr,resultMetaXdr,envelopeXdr}=receipt;
  const source={txHash,ledger,status,resultXdr,resultMetaXdr,envelopeXdr};
  const payload={format:"ssa-receipt/v1",source,account,calculation:explain(source,account)};
  return {...payload,sha256:hex(hash(canonicalJson(payload)))};
}
const same=(a:object,b:object)=>canonicalJson(a)===canonicalJson(b);
const failure="Network data differs from this archive";
// RPC providers can normalize ledger state changes. Compare all ordered events
// in each operation, plus the signed envelope, result and derived transfers.
export function receiptEvidence(doc:ReturnType<typeof proof>) {
  const {resultMetaXdr,...source}=doc.source;
  const meta=xdr.TransactionMeta.fromXdr(resultMetaXdr,"base64");
  if(meta.type!=="v4")throw Error("Unsupported transaction metadata");
  const events=meta.value.operations.map(op=>op.events.map(e=>e.toXdr("base64")));
  return {source,events,calculation:doc.calculation};
}
function orderEvidence(summary:ReturnType<typeof jurySummary>){
  const view=({scope,observed,progress}:typeof summary.early)=>{
    if(!progress) throw Error("Incomplete history");
    const {providerRange,...coverage}=progress;
    return {scope,observed,coverage};
  };
  return {...summary,early:view(summary.early),late:view(summary.late),paired:view(summary.paired)};
}
export async function verifyProof(bytes:Uint8Array,online=false) {
  if(bytes.length>8388608) throw Error("File exceeds 8 MiB");
  let raw:Uint8Array=bytes;
  if(bytes[0]===31 && bytes[1]===139) {
    const reader=new Blob([new Uint8Array(bytes)]).stream().pipeThrough(new DecompressionStream("gzip")).getReader();
    const chunks:Uint8Array[]=[];
    let size=0;
    for(;;) {
      const part=await reader.read();
      if(part.done) break;
      size+=part.value.length;
      if(size>33554432){await reader.cancel();throw Error("Archive exceeds 32 MiB");}
      chunks.push(part.value);
    }
    raw=new Uint8Array(size);
    let at=0;
    for(const chunk of chunks){raw.set(chunk,at); at+=chunk.length;}
  }
  const doc=parseEvidenceJson(new TextDecoder("utf-8",{fatal:true}).decode(raw),50) as Record<string,unknown>;
  if(doc?.format==="ssa-receipt/v1"){
    const input=doc.source as Receipt;
    const verified=proof(input,String(doc.account));
    if(!same(verified,doc)) throw Error("Changed receipt, inputs or calculation");
    if(online && !same(receiptEvidence(verified),receiptEvidence(proof(await lookup(input.txHash),verified.account)))) throw Error(failure);
    return {type:"Single transaction",result:"Calculation reproduced",details:verified.calculation};
  }
  if(doc?.format==="ssa-full-orbit-evidence/v2") {
    if(hex(hash(bytes))!=="b4ef183b688ccc72cfd940d8032771bb07a940bc00dbbd00d0b80dcd551117e4") throw Error("Not the original published order archive");
    const bundle=doc as Bundle;
    const replay=await verifyJuryEvidence(bundle);
    const summary=jurySummary(bundle,replay);
    if(online && !same(orderEvidence(summary),orderEvidence(jurySummary(bundle,await verifyJuryEvidence(bundle,true))))) throw Error(failure);
    return {type:"SALE-1042 and SALE-2042",result:"120 USDC received · 20 missing in the store report",details:summary};
  }
  if(doc?.run && doc.rpc) {
    if(hex(hash(bytes))!=="3bf38e91fdc335dfa14a08e7242f4901262bc39750065ffd58cbf081c70255c9") throw Error("Not the original published shift archive");
    const {run,rpc}=doc as Capture;
    if(!Array.isArray(rpc))throw Error("Missing archive");
    const {summary}=await scan(run,rpc);
    if(online && !same(summary,(await scan(run)).summary)) throw Error(failure);
    return {type:"Five orders",result:"121 USDC unique · 100 disputed",details:reconcileShift(summary.rows)};
  }
  throw Error("Choose a receipt package or original SSA archive");
}
