import {receiptKey,reconcileShift} from "../../packages/domain/src/reconcile-window.ts";
import {units} from "./report.mjs";

// A log entry never writes an allocation. Rebuild the view after each additional window.
export function compareHistory(batches){
  const orders=new Map(),claimed=new Map(),seen=new Map(),alerts=new Set();
  for(const [index,batch] of batches.entries()){
    if(!batch.rows.every(r=>r.covered)) throw Error("Incomplete period");
    for(const [i,row] of batch.rows.entries()){
      const term=batch.terms.find(t=>t.orderId===row.orderId);
      const key=term.account+"/"+row.orderId;
      let order=orders.get(key);
      if(!order){
        order={id:row.orderId,account:term.account,memo:term.memo,expected:term.expectedUnits,paid:0n,through:0};
        orders.set(key,order);
      }
      if(order.memo!==term.memo || order.expected!==term.expectedUnits)throw Error("Order terms changed for "+row.orderId);
      if(order.through>=batch.from)alerts.add(row.orderId+" · overlapping windows, repeated operations counted once");
      if(order.through && batch.from>order.through+1)alerts.add(row.orderId+" · gap between periods, coverage incomplete");
      for(const entry of row.report){
        const id=receiptKey(entry);
        const first=claimed.get(id);
        if(first && first.key!==key)alerts.add("Shared claim · "+first.id+" and "+row.orderId+" · "+id);
        else if(first && first.index!==index)alerts.add(row.orderId+" · repeated claim in a later report · "+id);
        else claimed.set(id,{key,index,id:row.orderId});
      }
      for(const op of row.observed.filter(o=>o.disposition==="ACCEPTED")){
        const id=receiptKey(op);
        const owner=seen.get(id);
        if(owner){
          if(owner.key!==key || owner.units!==op.units)throw Error("Conflicting ownership or amount. Review "+id);
          continue;
        }
        if(order.through && op.ledger>order.through && order.paid>=BigInt(order.expected)){
          alerts.add(row.orderId+" · late receipt after full payment · "+units(op.units)+" USDC · "+id);
        }
        seen.set(id,{key,units:op.units,orderId:row.orderId});
        order.paid+=BigInt(op.units);
      }
      order.through=Math.max(order.through,batch.to);
    }
    const audit=reconcileShift(batch.rows);
    if(!audit.complete)throw Error("Incomplete period");
    for(const row of audit.results)if(row.result.outcome!=="MATCH")alerts.add("Report "+(index+1)+" · "+row.orderId+" · statement mismatch");
  }
  for(const [id,owner] of seen){
    const claim=claimed.get(id);
    if(claim && claim.key!==owner.key)alerts.add("Shared claim · "+claim.id+" claims a payment for "+owner.orderId+" · "+id);
  }
  return {orders:[...orders.values()].map(o=>({...o,paid:String(o.paid)})),receipts:seen.size,alerts:[...alerts]};
}
export async function registerHistory(event){
  const db=await new Promise((resolve,reject)=>{
    const req=indexedDB.open("ssa-window-journal-v1",1);
    req.onupgradeneeded=()=>req.result.createObjectStore("journal",{autoIncrement:true});
    req.onerror=()=>reject(req.error);req.onsuccess=()=>resolve(req.result);
  });
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("journal",event?"readwrite":"readonly");
    const store=tx.objectStore("journal");
    const req=store.getAll();
    let result,error;
    tx.onabort=()=>{db.close();reject(error||tx.error);};
    tx.oncomplete=()=>{db.close();resolve(result);};
    req.onsuccess=()=>{
      try{
        const entries=req.result;
        if(event && !entries.some(e=>event.batch && JSON.stringify(e.batch)===JSON.stringify(event.batch))){
          if(entries.length>=200)throw Error("Local journal limit reached. Export a copy.");
          const row={...event,at:new Date().toISOString()};
          store.add(row);entries.push(row);
        }
        result={entries,summary:compareHistory(entries.filter(e=>e.batch).map(e=>e.batch))};
      }catch(e){error=e;tx.abort();}
    };
  });
}
