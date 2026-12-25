import {reference26,parse26,apply26,damage26,plan26} from "../jury-demo/recovery26.mjs";
import assert from "node:assert/strict";

// WooCommerce's importer consumes windows, never a user's unchecked CSV.
export function recoverWindows(d,checked,input){
  const scope={bound:checked.registry.binding&&Boolean(checked.registry.latest),covered:true};
  const reference=reference26(d.orders.map(o=>({invoice_id:o.id,order_id:o.item})),checked.events);
  const plan=plan26(reference,input??damage26(reference),scope);
  const copy=parse26(apply26(reference,plan,scope));
  const windows=d.orders.map(o=>{
    const rows=copy.filter(r=>r.id===o.id);
    const deposits=rows.filter(r=>r.kind==="DEPOSIT");
    const exits=rows.filter(r=>r.kind!=="DEPOSIT");
    assert.equal(exits.length,1);
    assert(deposits.length>0&&rows.every(r=>r.order===o.item));
    return {...o,merchant:d.merchant,network:"TESTNET",start:d.first,end:d.last,
      events:Object.fromEntries(deposits.map(e=>[e.hash+"#0#"+e.event,e.units])),
      release:exits[0].kind,closeHash:exits[0].hash};
  });
  return {windows,repairs:plan.changes.length};
}
