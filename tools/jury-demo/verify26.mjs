import {readFileSync,writeFileSync} from "node:fs";
import {read26} from "./case26.mjs";
import {damage26,plan26,apply26,parse26,csv26} from "./recovery26.mjs";
import assert from "node:assert/strict";
const [archive,...args]=process.argv.slice(2);
const {file,reference,route,checked,scope,live}=await read26(readFileSync(archive),args.includes("--online"));
const {trace}=file;
console.log(live?"LIVE TESTNET":"OFFLINE",checked.rows.length,"orders",reference.length,"events. Historical only. HOLD.");
console.log("SEP-24 deposit",file.deposit.receipt.txHash,"WC-13",route.payment.hash,"exit",route.exit.hash+"#"+route.exit.event);
console.log("WooCommerce capture",trace.ordinary.state,trace.cancellation.cancelled,trace.race.outcomes.join("/"),trace.race.retry);
assert.equal(trace.recovery.repairs,4);
assert.equal(trace.recovery.reimport,"UNCHANGED");
for(const mode of ["equal","erase","conflict"]){
  const plan=plan26(reference,damage26(reference,mode),scope);
  if(mode==="conflict"){assert.equal(plan.reason,"CONFLICT");assert.equal(plan.copy,null);}
  else{
    assert.equal(plan.changes.length,mode==="erase"?205:4);
    assert.equal(apply26(reference,plan,scope),csv26(reference));
  }
  console.log(mode,plan.reason,plan.changes.length);
}
if(args.includes("--input")){
  const rows=parse26(readFileSync(args[args.indexOf("--input")+1],"utf8"));
  const plan=plan26(reference,rows,scope);
  console.log(plan.reason,plan.changes.length);
  const repaired=apply26(reference,plan,scope);
  if(args.includes("--output"))writeFileSync(args[args.indexOf("--output")+1],repaired,{flag:"wx"});
}
