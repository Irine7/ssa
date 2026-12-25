import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
const load=async file=>JSON.parse(await readFile("fixtures/recorded/jury-shop/"+file+".json","utf8"));
const {windows}=await load("research");
assert.equal(windows.length,20);
for(const [i,w] of windows.entries()){
  assert(w.start===65900000+i*13000 && w.records===5000 && w.operation===0 && /^[a-f0-9]{64}$/.test(w.sha256));
  if(i)assert(BigInt(windows[i-1].cursor)<BigInt(w.start)<<32n);
}
for(const [key,n] of Object.entries({direct:64195,hash:53720,hashRecipientAssetAmount:2210,circle:5771,circleExact:0})){
  assert.equal(windows.reduce((sum,w)=>sum+(w[key]??0),0),n);
}
const e=await load("events");
assert.deepEqual([e.endExclusive-e.start,e.events,e.uniqueHashes,e.uniqueOperations],[100,1270,781,894]);
const {rows}=await load("db");
assert.equal(rows.length,12);
for(const size of [1000,10000,100000])for(const count of [1,5,100,1000]){
  const row=rows.find(r=>r.size===size && r.count===count);
  for(const key of ["deltaMs","coldMs","memoryMs","specializedMs","writeMs"]){
    const {samples,p50,p95}=row[key];
    assert(samples.length===5 && samples.every(t=>Number.isFinite(t) && t>0));
    const sorted=samples.toSorted((a,b)=>a-b);
    assert.deepEqual([p50,p95],[sorted[2],sorted[4]]);
  }
}
console.log("Verified recorded window totals and PostgreSQL timing summaries.");
