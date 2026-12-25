import {randomBytes,createHash} from "node:crypto";
import {writeFileSync,readFileSync} from "node:fs";
import {cases24,patterns24} from "./cases24.mjs";
import {methods} from "./methods23.mjs";
import {decide,issue,practice} from "../../packages/domain/src/guard24.ts";
import {settle24} from "../../packages/domain/src/settlement24.ts";
import assert from "node:assert/strict";
const [file,seed=randomBytes(16).toString("hex"),rounds="1"]=process.argv.slice(2);
assert(file&&/^[a-f0-9]{32}$/.test(seed)&&["1","5"].includes(rounds));
const digest=createHash("sha256");
function guard(c){
  // Event delivery order can differ from canonical part and exit order.
  const sorted=c.events.toSorted((a,b)=>Number(b.kind==="DEPOSIT")-Number(a.kind==="DEPOSIT"));
  const parts=new Map(),index=new Map();
  const entries=sorted.map(e=>{
    const key=e.hash+"#"+e.event;
    if(!index.has(key)){
      const part=parts.get(e.id)??0;
      index.set(key,part);parts.set(e.id,part+1);
    }
    return {...e,part:index.get(key),kind:e.kind==="DIRECT"?"UNASSIGNED":e.kind};
  });
  const result=settle24(c.orders.map(o=>({invoice_id:o.id,due:o.due,status:"pending"})),entries,c.complete);
  const same=(o,list)=>list.filter(e=>e.id===o.id).map(e=>[e.hash,e.event,e.kind,e.units,e.payer].join("/")).sort().join("|");
  const distinct=[...new Map(c.events.map(e=>[e.hash+"#"+e.event,e])).values()];
  return c.orders.map((o,i)=>{
    const row=result.rows[i];
    const original={...practice().snapshot,order:o.id,units:o.due,exit:row.close,state:row.state,
      covered:row.review&&same(o,distinct)===same(o,c.report)&&distinct.every(e=>e.id!==o.id||e.payer===o.payer)};
    const ticket=issue(original,0,"first");
    const {delay=0,...changed}=c.changes[i];
    const current={...original,...changed};
    const accepted=decide(current,ticket,delay,null)==="REVIEWED";
    let count=accepted?1:0;
    if(c.attempts===2){
      const recorded=accepted?"first":null;
      const prior=c.type==="restart"?JSON.parse(JSON.stringify(recorded)):recorded;
      if(decide(current,issue(original,0,"second"),delay,prior)==="REVIEWED")count++;
    }
    return count;
  });
}
function versioned(c){
  const valid=methods.full(c);
  const seen=new Set(),counts=[0,0];
  for(let attempt=0;attempt<c.attempts;attempt++)c.orders.forEach((o,i)=>{
    const x={revision:1,units:o.due,covered:true,delay:0,status:"pending",...c.changes[i]};
    if(!seen.has(o.id)&&valid[i]&&x.revision===1&&x.units===o.due&&x.covered&&x.delay<60000&&x.status==="pending"){
      counts[i]++;seen.add(o.id);
    }
  });
  return counts;
}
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
