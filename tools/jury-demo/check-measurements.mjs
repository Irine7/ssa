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
const sample=await load("public23");
assert.equal(sample.windows.length,25);
for(const [i,w] of sample.windows.entries()){
  assert.equal(w.start,65900000+11000*i);
  assert.equal(w.records,20000);
  assert(/^[a-f0-9]{64}$/.test(w.sha256));
  if(i)assert(BigInt(sample.windows[i-1].cursor)<BigInt(w.start)<<32n);
}
for(const [key,direct,extra,repeated] of [["circle",26196,5011,4562],["xlm",161423,146831,12980],["other",158150,138987,11771]]){
  const sum=field=>sample.windows.reduce((n,w)=>n+w[key][field],0);
  assert.deepEqual(["direct","hashExtras","repeated"].map(sum),[direct,extra,repeated]);
}
for(const [name,count,both,zero] of [["circle",1270,282,169],["xlm",2032,553,211]]){
  const data=await load(name);
  assert.deepEqual([data.start,data.endExclusive,data.events,data.twoWay,data.offsetToZero],[66184200,66184300,count,both,zero]);
}
const comparison=await load("study23");
for(const method of ["full","incremental","ssa"]){
  const s=comparison.stats[method];
  assert.deepEqual([s.correct,s.unsafe,s.unnecessary],[1200,0,0]);
}
console.log("Verified SSA 2.3 sample totals, non-overlap and comparison summary.");
const {createHash}=await import("node:crypto");
for(const file of ["study24","study24-large"]){
  const r=await load(file);
  assert.equal(r.pairs,file==="study24"?2400:12000);
  assert.equal(r.patterns.length,24);
  assert.equal(Object.keys(r.stats).length,8);
  for(const name of ["versioned","guard"]){
    const row=r.stats[name];
    assert.deepEqual([row.correct,row.unsafe,row.holds,row.duplicates],[r.pairs,0,0,0]);
  }
  for(const [key,path] of [["generator","cases24.mjs"],["base","cases23.mjs"],["protocol","protocol-24.md"]]){
    assert.equal(r[key],createHash("sha256").update(await readFile(new URL(path,import.meta.url))).digest("hex"));
  }
}
console.log("Verified SSA 2.4 sample sizes, ties, generators and protocol.");
