import {randomBytes,createHash} from "node:crypto";
import {writeFileSync} from "node:fs";
import {cases,patterns} from "./cases23.mjs";
import {methods} from "./methods23.mjs";
import {review,reportFor} from "./settlement.mjs";
const [file,seed=randomBytes(16).toString("hex")]=process.argv.slice(2);
const stats={},digest=createHash("sha256");
for(const [name,fn] of Object.entries(methods)){
  for(const c of cases("warmup"))fn(c);
  const timings=[],byType=Object.fromEntries(patterns.map(k=>[k,0]));
  const row=stats[name]={correct:0,unsafe:0,unnecessary:0,exposedUnits:0n,byType};
  for(const c of cases(seed)){
    const start=performance.now(),actual=fn(c);
    timings.push((performance.now()-start)*1000);
    digest.update(JSON.stringify([name,c.type,actual,c.expected]));
    if(actual.every((b,i)=>b===c.expected[i])){row.correct++;byType[c.type]++;}
    actual.forEach((b,i)=>{
      if(b && !c.expected[i]){row.unsafe++;row.exposedUnits+=BigInt(c.orders[i].due);}
      if(!b && c.expected[i])row.unnecessary++;
    });
  }
  row.exposedUnits=String(row.exposedUnits);
  timings.sort((a,b)=>a-b);
  row.medianUs=timings[599];row.p95Us=timings[1139];
}
// Same normalized review at shift scale. A missing settlement line every 20th order.
const scale=[];
for(const count of [50,100000]){
  const rows=Array.from({length:count},(_,i)=>({id:String(i),due:"10000000",release:i%20?"SETTLED":"REFUNDED",
    payments:[{hash:"in"+i,event:0,units:"10000000"}],close:"out"+i,event:0}));
  const lines=reportFor(rows),report=lines.filter(e=>e.kind!=="REFUNDED");
  const times=[];
  let results;
  for(let n=0;n<5;n++){
    const start=performance.now();
    results=review(rows,report,true);times.push(performance.now()-start);
  }
  scale.push({count,lines:report.length,missing:lines.length-report.length,
    reviewCandidates:results.filter(r=>r.decision!=="Eligible for review").length,
    correctedLines:review(rows,lines,true).filter(r=>!r.matched).length,
    samplesMs:times,processPeakKiB:process.resourceUsage().maxRSS});
}
const out={seed,patterns,stats,scale,decisionDigest:digest.digest("hex"),batches:1200,networkReads:0};
console.table(Object.entries(stats).map(([name,{correct,unsafe,unnecessary}])=>({name,correct,unsafe,unnecessary})));
writeFileSync(file,JSON.stringify(out,null,2)+"\n");
