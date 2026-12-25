import {randomBytes,createHash} from "node:crypto";
import {writeFileSync} from "node:fs";
import {cases,patterns} from "./cases23.mjs";
import {review,reportFor} from "./settlement.mjs";
const [file,seed=randomBytes(16).toString("hex")]=process.argv.slice(2);
const identity=e=>e.hash+"#"+e.event;
const detail=e=>JSON.stringify([e.id,e.hash,e.event,e.kind,e.units,e.payer]);
const unique=(events,key)=>[...new Map(events.map(e=>[key(e),e])).values()];
function gross({orders,events},key){
  const deposits=events.filter(e=>e.kind==="DEPOSIT");
  const input=key?unique(deposits,key):deposits;
  return orders.map(o=>input.filter(e=>e.id===o.id).reduce((s,e)=>s+BigInt(e.units),0n)===BigInt(o.due));
}
function full({orders,events,complete,report}){
  const input=unique(events,identity);
  return orders.map(o=>{
    const rows=input.filter(e=>e.id===o.id);
    const sum=k=>rows.filter(e=>e.kind===k).reduce((s,e)=>s+BigInt(e.units),0n);
    const own=list=>list.filter(e=>e.id===o.id).map(detail).sort().join("|");
    return complete && input.every(e=>orders.some(x=>x.id===e.id)) && rows.every(e=>e.payer===o.payer) &&
      own(report)===own(rows) && sum("DEPOSIT")===BigInt(o.due) && sum("SETTLED")===BigInt(o.due) && sum("REFUNDED")===0n;
  });
}
function incremental({orders,events,complete,report}){
  const balances=new Map(orders.map(o=>[o.id,{paid:0n,settled:0n,returned:0n,missing:0,payer:o.payer}]));
  const seen=new Set(),pending=new Set(report.map(detail));
  for(const e of events){
    const row=balances.get(e.id);
    if(!row || row.payer!==e.payer){complete=false;continue;}
    if(seen.has(identity(e)))continue;
    seen.add(identity(e));
    if(!pending.delete(detail(e)))row.missing++;
    if(e.kind==="DEPOSIT")row.paid+=BigInt(e.units);
    else if(e.kind==="SETTLED")row.settled+=BigInt(e.units);
    else row.returned+=BigInt(e.units);
  }
  return orders.map(o=>{
    const row=balances.get(o.id);
    return complete && !row.missing && !report.some(e=>e.id===o.id && pending.has(detail(e))) &&
      row.paid===BigInt(o.due) && row.settled===row.paid && !row.returned;
  });
}
function ssa({orders,events,complete,report}){
  const rows=orders.map(o=>({...o,payments:[]}));
  for(const e of unique(events,identity)){
    const row=rows.find(r=>r.id===e.id);
    if(!row || row.payer!==e.payer){complete=false;continue;}
    if(e.kind==="DEPOSIT")row.payments.push(e);
    else Object.assign(row,{close:e.hash,event:e.event,release:e.kind,due:e.units===row.due?row.due:"0"});
  }
  for(const r of rows)if(r.payments.reduce((s,p)=>s+BigInt(p.units),0n)!==BigInt(r.due))r.release="HOLD";
  return review(rows,report,complete).map(r=>r.decision==="Eligible for review");
}
const methods={total:c=>gross(c),hash:c=>gross(c,e=>e.hash),events:c=>gross(c,identity),full,incremental,ssa};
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
