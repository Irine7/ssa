import {Address,nativeToScVal} from "@stellar/stellar-sdk";
import {auditRpc,assertAuditNetwork} from "./ledger-audit.ts";
import {usdc} from "./inspector.ts";

// Only the two directed USDC transfer streams in this Testnet interval are asserted.
export async function buyerTransfers(payer:string,start:number,end:number,deposit:string,payment:string){
  const rpc=auditRpc({requests:50,networkBytes:2000000,milliseconds:60000,requestMilliseconds:12000,ledgers:10000,transactions:100});
  await assertAuditNetwork(rpc);
  const health=await rpc.call("getHealth");
  if(!(health.status==="healthy"&&Number(health.oldestLedger)>0&&Number(health.oldestLedger)<=start&&
    start<end&&end-start<10000&&Number(health.latestLedger)>=end))throw Error("Buyer history unavailable");
  const account=Address.fromString(payer).toScVal().toXdr("base64");
  const topic=nativeToScVal("transfer",{type:"symbol"}).toXdr("base64");
  for(const incoming of [true,false]){
    const topics=incoming?[topic,"*",account,"**"]:[topic,account,"**"];
    const page=await rpc.call("getEvents",{startLedger:start,endLedger:end+1,pagination:{limit:100},
      filters:[{type:"contract",contractIds:[usdc],topics:[topics]}]});
    const rows=page.events;
    if(!(Number(page.latestLedger)>=end&&Array.isArray(rows)&&rows.length===1&&rows[0].contractId===usdc&&
      rows[0].ledger===(incoming?start:end)&&rows[0].txHash===(incoming?deposit:payment)))throw Error("Buyer transfer history differs");
  }
}
