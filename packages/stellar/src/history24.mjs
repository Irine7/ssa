import {auditRpc,assertAuditNetwork} from "./ledger-audit.ts";
import {scope,online} from "./recover.mjs";
import {circle,decodeReceipt} from "./inspector.ts";

export async function coverage(first,last,rpc=auditRpc({requests:2,milliseconds:16000,networkBytes:32768})){
  await assertAuditNetwork(rpc);
  const {oldestLedger,latestLedger,status}=await rpc.call("getHealth");
  if(status!=="healthy" || !Number.isSafeInteger(oldestLedger) || !Number.isSafeInteger(latestLedger) ||
     oldestLedger<1 || latestLedger<oldestLedger || latestLedger<last)throw Error("Unavailable ledger window");
  return oldestLedger<=first;
}

// Only the pinned fixture is accepted here. Horizon lacks result_meta_xdr and cannot establish completeness.
export async function historical(data,progress=()=>{},read=fetch){
  const base="https://horizon-testnet.stellar.org/transactions/";
  const saved=Object.values(data.journal);
  let checked=0;
  async function get(path){
    let r;
    try{r=await read(base+path,{signal:AbortSignal.timeout(9000),redirect:"error"});}
    catch{return null;}
    if(!r.ok)return null;
    return r.json();
  }
  for(let i=0;i<saved.length;i+=4){
    const results=await Promise.all(saved.slice(i,i+4).map(async r=>{
      const h=await get(r.txHash);
      if(!h)return false;
      if(h.hash!==r.txHash || h.successful!==true || h.ledger!==r.ledger ||
        h.envelope_xdr!==r.envelopeXdr || h.result_xdr!==r.resultXdr)throw Error("Horizon conflict "+r.txHash);
      checked++;
      return true;
    }));
    progress(checked);
    if(results.includes(false))return {mode:"OFFLINE",checked};
  }
  const r=data.journal.refund;
  const effects=await get(r.txHash+"/effects");
  if(!effects)return {mode:"OFFLINE",checked};
  const move=decodeReceipt(r).moves[0];
  const rows=effects._embedded.records.filter(e=>e.asset_code==="USDC" && e.asset_issuer===circle.getIssuer());
  if(rows.length!==2 || !rows.every(e=>/^\d+\.\d{7}$/.test(e.amount) && BigInt(e.amount.replace(".",""))===BigInt(move.units)) ||
     !rows.some(e=>e.type==="contract_debited" && e.contract===move.source) ||
     !rows.some(e=>e.type==="account_credited" && e.account===move.destination))throw Error("Refund conflict");
  return {mode:"HISTORICAL",checked};
}
export async function verifyWindow(data,progress,expired=false){
  if(expired || !await coverage(scope.first,scope.last))return historical(data,progress);
  return {...await online(data,progress),mode:"LIVE"};
}
