import {createHash} from "node:crypto";
import {gunzipSync} from "node:zlib";
import {readFileSync} from "node:fs";
import {performance} from "node:perf_hooks";
import {recorded24,checkStore,compareInputs,summarize} from "./store24.mjs";
import {settle24} from "../../packages/domain/src/settlement24.ts";
import assert from "node:assert/strict";
const bytes=readFileSync(process.argv[2]);
assert.equal(createHash("sha256").update(bytes).digest("hex"),"b705523121dcf82045d45865f8e51122c69b483ef04b0cc656aab0a8cd7f2d27","Use the released store24.json.gz");
const d=JSON.parse(gunzipSync(bytes,{maxOutputLength:32000000}));
const {terms,receipts,rows}=await recorded24(d);
const proof=await checkStore(terms,receipts);
const payers=new Set(terms.map(t=>t.payer));
const states=Object.groupBy(rows,r=>r.state);
assert.equal(payers.size,5);
assert.equal(states.PARTIAL_PAYMENT_REFUNDED.length,5);
assert.equal(states.REFUNDED.length,1);
assert.equal(states.SETTLED.length,terms.length-6);
console.log("Recorded Testnet",terms.length,"orders,",payers.size,"buyers,",proof.events.length,"events.",
  states.SETTLED.length,"settled, 5 returned installments and 1 full refund.",bytes.length,"compressed bytes.");
const times=[];
for(let i=0;i<100;i++){
  const start=performance.now();
  const copy=settle24(proof.store.rows,[...proof.events,...proof.events],true);
  times.push(performance.now()-start);
  assert.deepEqual(copy.rows,rows);
}
times.sort((a,b)=>a-b);
console.log("100 empty in-memory books with duplicate classified events. p50/p95 ms",times[49],times[94]);
if(process.argv.includes("--online")){
  const result=await checkStore(terms,undefined,n=>{
    if(n%25===0)console.log("Read",n,"movement transactions. Verification pending.");
  });
  compareInputs(result.inputs,receipts);
  assert.deepEqual(summarize(result,true).rows,rows);
  console.log("Live Testnet discovery matched",result.inputs.length,"movement transactions and",result.events.length,"events.");
}else console.log("Offline consistency only. No live coverage, approval or shipping.");
