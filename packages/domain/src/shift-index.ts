import {receiptKey, reviewBatch, type ShiftOrder} from "./reconcile-window.ts";

// One in-memory shift. Input deltas are whole replacement orders with a contiguous revision.
// On a missed notification rebuild from an authoritative snapshot, never reuse stale decisions.
export function shiftIndex(initial:ShiftOrder[]){
  const records=new Map<string,{keys:Set<string>;action:string}>();
  const owners=new Map<string,Set<string>>();
  const conflicts=new Set<string>();
  let holds=0,copies=0,revision=0,stale=false;
  function replace(orders:ShiftOrder[],next:number){
    if(stale || next!==revision+1){stale=true; throw Error("REBUILD_REQUIRED");}
    if(!orders.length || new Set(orders.map(o=>o.orderId)).size!==orders.length)throw Error("INVALID_ORDER_SET");
    const prepared=orders.map(order=>({
      id:order.orderId,action:reviewBatch([order]).action,
      keys:new Set([...order.report,...order.observed.filter(r=>r.disposition==="ACCEPTED")].map(receiptKey))
    }));
    for(const entry of prepared){
      const old=records.get(entry.id);
      if(old){
        if(old.action==="HOLD")holds--;
        if(old.action==="COPY")copies--;
        for(const key of old.keys){
          const group=owners.get(key)!;
          group.delete(entry.id);
          if(group.size<2)conflicts.delete(key);
          if(!group.size)owners.delete(key);
        }
      }
      records.set(entry.id,entry);
      if(entry.action==="HOLD")holds++;
      if(entry.action==="COPY")copies++;
      for(const key of entry.keys){
        const group=owners.get(key)??new Set<string>();
        group.add(entry.id);
        owners.set(key,group);
        if(group.size>1)conflicts.add(key);
      }
    }
    revision=next;
    return holds || conflicts.size?"HOLD":copies?"COPY":"CLOSE";
  }
  const action=replace(initial,1);
  return {action,replace};
}
