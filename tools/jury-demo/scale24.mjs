import {gunzipSync} from "node:zlib";
import {readFileSync,writeFileSync} from "node:fs";
import assert from "node:assert/strict";
import {recorded24,csvTerms} from "./store24.mjs";
import {readTerms} from "../../packages/stellar/src/store24.ts";
import {orderAddress} from "../../packages/stellar/src/bell.ts";
import {settle24} from "../../packages/domain/src/settlement24.ts";
const {terms}=await recorded24(JSON.parse(gunzipSync(readFileSync("fixtures/recorded/jury-shop/store24.json.gz"))));
const rows=[];
for(const count of [1,2,50,100,1000,10000]){
  const registry=Array.from({length:count},(_,i)=>{
    const original=terms[i%terms.length],id=String(i+1);
    return {...original,invoice_id:id,order_id:"WC-"+id,destination:orderAddress(original.contract,id)};
  });
  const csv=csvTerms(registry);
  const start=performance.now();
  const result=readTerms(csv);
  const ms=performance.now()-start;
  assert.equal(result.rows.length,count);
  rows.push({count,csvBytes:Buffer.byteLength(csv),ms});
}
const invoices=Array.from({length:50000},(_,i)=>({invoice_id:String(i+1),status:"pending",due:"10000000"}));
const events=invoices.flatMap(({invoice_id:id,due},i)=>[
  {id,part:0,kind:"DEPOSIT",units:due,event:0,hash:"in-"+id},
  {id,kind:i%20?"SETTLED":"REFUNDED",units:due,event:i%5,hash:"out-"+Math.floor(i/5)}
]);
const times=[];
for(let i=0;i<5;i++){
  const start=performance.now();
  const result=settle24(invoices,events,true);
  times.push(performance.now()-start);
  assert.equal(result.rows.filter(r=>r.review).length,47500);
  assert(result.rows.every(r=>r.balance==="0"));
}
const summary={origin:"SYNTHETIC",registry:rows,events:events.length,invoices:invoices.length,timesMs:times,processPeakKiB:process.resourceUsage().maxRSS};
console.log(summary);
writeFileSync(process.argv[2],JSON.stringify(summary,null,2)+"\n");
