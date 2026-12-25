import {scoreBatches} from "./shift-plan.mjs";
export function compareBatches(reviewBatch){
  function separately(orders){
    const checks=orders.map(order=>reviewBatch([order]));
    if(checks.some(r=>r.action==="HOLD"))return {action:"HOLD"};
    if(checks.every(r=>r.action==="CLOSE"))return {action:"CLOSE"};
    return {action:"COPY",copies:checks.map((r,i)=>r.copies?.[0]??orders[i].report)};
  }
  return {source:"SYNTHETIC",methods:[
    {name:"Check each order alone",...scoreBatches(separately)},
    {name:"Check all orders together",...scoreBatches(reviewBatch)}
  ]};
}

// All methods see the same preclassified rows. The independent controls never call SSA.
const id=(r,operation=false)=>[r.txHash,r.opIndex,operation?"":r.eventIndex??"-"].join("/");
const sum=rows=>rows.reduce((n,r)=>n+BigInt(r.units),0n);
const hold={action:"HOLD"};
function overlaps(orders,field){
  const seen=new Set();
  for(const order of orders){
    const keys=new Set(order[field].map(r=>id(r)));
    for(const key of keys){
      if(seen.has(key))return true;
      seen.add(key);
    }
  }
  return false;
}
function control(orders,kind){
  if(kind==="full" && overlaps(orders,"observed"))return hold;
  const copies=[];
  let changed=false;
  for(const {report,observed,covered,expectedUnits} of orders){
    if(!covered || observed.some(r=>r.disposition!=="ACCEPTED") || sum(observed)!==BigInt(expectedUnits))return hold;
    if(kind==="total"){
      if(sum(report)!==sum(observed))return hold;
      continue;
    }
    const key=r=>id(r,kind==="operation");
    const keys=new Set(observed.map(key));
    if(report.some(r=>!keys.has(key(r))))return hold;
    const signature=rows=>rows.map(r=>key(r)+"/"+r.units).sort().join(",");
    if(signature(report)!==signature(observed)){
      if(keys.size!==observed.length)return hold;
      changed=true;
    }
    copies.push(observed.map(({txHash,opIndex,eventIndex,units})=>({txHash,opIndex,eventIndex,units})));
  }
  return changed?{action:"COPY",copies}:{action:"CLOSE"};
}
export function extendedComparison(reviewBatch){
  const run=(name,fn)=>({name,...scoreBatches(fn,true)});
  return {source:"SYNTHETIC",methods:[
    run("Totals only",o=>control(o,"total")),
    run("Operation IDs",o=>control(o,"operation")),
    run("Event IDs per order",o=>control(o,"event")),
    run("Events + shared report IDs",o=>overlaps(o,"report")?hold:control(o,"event")),
    run("Independent full rebuild",o=>control(o,"full")),
    run("SSA joint review",reviewBatch)
  ]};
}
