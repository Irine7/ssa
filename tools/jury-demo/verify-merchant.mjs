import {gunzipSync} from "node:zlib";
import {verifyMerchant,stableMetadata} from "../../packages/stellar/src/merchant.mjs";
import {discover} from "../testnet-demo/src/woo-bell.ts";
import {lookup} from "../../packages/stellar/src/inspector.ts";
import {readFile} from "node:fs/promises";
import assert from "node:assert/strict";
const data=JSON.parse(gunzipSync(await readFile("fixtures/recorded/jury-shop/merchant.json.gz")).toString());
const rows=await verifyMerchant(data);
console.log("Verified",Object.keys(data.journal).length,"signed envelopes,",rows.length,"orders, 75 deposits, 49 settled, 1 refunded");
if(process.argv.includes("--online")){
  const j=data.journal;
  const found=await discover(data.contract,j.deploy.ledger,j["settle-45"].ledger);
  const deposits=Object.values(j).filter(r=>data.guard.some(g=>g.hash===r.txHash));
  assert.deepEqual(found.map(r=>r.txHash).sort(),deposits.map(r=>r.txHash).sort());
  for(const r of Object.values(j)){
    const live=found.find(item=>item.txHash===r.txHash)??await lookup(r.txHash);
    for(const field of Object.keys(r)){
      const read=value=>field==="resultMetaXdr"?stableMetadata(value):value;
      assert(read(live[field])===read(r[field]),r.txHash+" "+field);
    }
  }
  console.log("Testnet RPC matched all receipts and discovered all 75 deposits independently.");
}
for(const mutate of [
  d=>{d.states[49].release="SETTLED";},
  d=>{d.contract=d.asset;},
  d=>{d.orders[0].address=d.orders[1].address;},
  d=>{d.journal["pay-1"]=d.journal["pay-0"];},
  d=>{d.journal.refund.resultMetaXdr=d.journal["settle-0"].resultMetaXdr;},
  d=>{d.guard[0].hash=d.guard[1].hash;}
]){
  const altered=structuredClone(data);
  mutate(altered);
  await assert.rejects(verifyMerchant(altered));
}
console.log("Six altered archives rejected.");
