import {review} from "./settlement.mjs";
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
export const methods={total:c=>gross(c),hash:c=>gross(c,e=>e.hash),events:c=>gross(c,identity),full,incremental,ssa};
