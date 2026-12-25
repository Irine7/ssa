import {randomBytes,createHash} from "node:crypto";
import {writeFileSync,readFileSync} from "node:fs";
import {cases24,patterns24} from "./cases24.mjs";
import {methods} from "./methods23.mjs";
import {guard,versioned} from "./replay25.mjs";
import assert from "node:assert/strict";
const [file,seed=randomBytes(16).toString("hex"),rounds="1"]=process.argv.slice(2);
assert(file&&/^[a-f0-9]{32}$/.test(seed)&&["1","5"].includes(rounds));
const digest=createHash("sha256");
const entries=Object.entries(methods).map(([name,fn])=>[name,c=>fn(c).map(positive=>positive?c.attempts:0)]);
const stats={},percentile=(a,p)=>a[Math.ceil(a.length*p)-1];
const all=[...cases24(seed,+rounds)];
for(const [name,fn] of [...entries,["versioned",versioned],["guard",guard]]){
  const row=stats[name]={correct:0,unsafe:0,holds:0,duplicates:0,errorsByType:{}},us=[];
  for(const c of all.slice(0,240))fn(c);
  for(const c of all){
    const start=performance.now(),counts=fn(c);
    us.push((performance.now()-start)*1000);
    if(counts.every((v,i)=>v===Number(c.expected[i])))row.correct++;
    else row.errorsByType[c.type]=(row.errorsByType[c.type]??0)+1;
    counts.forEach((v,i)=>{
      if(v&&!c.expected[i])row.unsafe++;
      if(!v&&c.expected[i])row.holds++;
      row.duplicates+=Math.max(0,v-1);
    });
    digest.update(JSON.stringify([name,c.type,c.expected,counts]));
  }
  us.sort((a,b)=>a-b);
  row.p50us=percentile(us,.5);row.p95us=percentile(us,.95);
}
const sha=file=>createHash("sha256").update(readFileSync(new URL(file,import.meta.url))).digest("hex");
const out={seed,rounds:+rounds,pairs:all.length,patterns:patterns24,stats,decisionDigest:digest.digest("hex"),networkReads:0,
  inputBytes:Buffer.byteLength(JSON.stringify(all)),peakKiB:process.resourceUsage().maxRSS,
  protocol:sha("protocol-24.md"),generator:sha("cases24.mjs"),base:sha("cases23.mjs")};
writeFileSync(file,JSON.stringify(out,null,2)+"\n");
console.table(Object.entries(stats).map(([name,{correct,unsafe,holds,duplicates}])=>({name,correct,unsafe,holds,duplicates})));
console.log(out.pairs,out.seed,out.decisionDigest);
