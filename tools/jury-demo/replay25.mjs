import {methods} from "./methods23.mjs";
import {decide,issue,practice} from "../../packages/domain/src/guard24.ts";
import {settle24} from "../../packages/domain/src/settlement24.ts";
export function guard(c){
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
export function versioned(c){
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
