import {execFileSync,spawn} from "node:child_process";
import assert from "node:assert/strict";
import {mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {shop,invoices} from "../testnet-demo/src/woo-bell.ts";
import {sign25} from "../testnet-demo/src/sign25.ts";
import {inspectShop} from "../jury-demo/shop25.mjs";
import {inspect25} from "../../packages/stellar/src/registry25.ts";
import {readTerms} from "../../packages/stellar/src/store24.ts";
const dir=process.argv[2],live=process.argv.includes("--live");
const read=name=>JSON.parse(readFileSync(join(dir,name+".json")));
const replay=process.argv.includes("--recovery");
if(replay){
  assert(!live);
  mkdirSync(dir);
}
const capture=replay?await (await import("../jury-demo/case26.mjs")).read26(
  readFileSync("fixtures/recorded/jury-shop/shop26.json.gz")):null;
const d=replay?capture.file.data:read("shop24"),contract=d.contract;
const signed=replay?capture.file:read("signed25");
const checked=replay?capture.checked:await inspectShop(d,signed,read("pin25"),live);
const {rows,registry,anchor}=checked;
if(live)assert(registry.current,registry.reason);
const restore=replay||process.env.SSA_SHOP26==="1";
const restored=restore?(await import("./recover26.mjs")).recoverWindows(d,checked):null;
const windows=replay?restored.windows:read("windows");
const call=(action,args)=>shop(action,contract,args);
if(!live){
  assert.deepEqual(await invoices(contract,d.orders.length,true),d.orders.map(({payer,...o})=>o));
  assert.deepEqual(call("store-windows",{windows}),d.states);
}
const hpos=process.env.SSA_HPOS==="1";
assert.equal(call("storage24"),hpos);
const terms=call("registry24",{ids:d.orders.map(o=>o.id)});
assert.deepEqual(terms,signed.terms);
let recovery;
if(restore){
  assert.deepEqual(restored.windows,windows);
  assert.deepEqual(call("store-windows",{windows:restored.windows}),d.states);
  recovery={repairs:restored.repairs,orders:windows.length,reimport:"UNCHANGED"};
}
// Rehearsal has a different in-memory signing key. Never renew a historic shop lease.
const local=live?{...signed,pin:read("pin25")}:sign25(terms,"isolated-rehearsal").finish(terms);
const verdict=inspect25(readTerms(JSON.stringify(terms)),JSON.stringify(local.proof),local.pin);
assert(verdict.current);
const [a,b,denied]=call("operators25");
assert.equal(new Set([a,b,denied]).size,3);
const run=(id,op,operator=a,ticket)=>call("guard24",{id,op,operator,ticket});
const ticket=(id,op)=>{
  const reply=run(id,"check",op);
  assert.equal(reply.state,"CHECKED",JSON.stringify(reply));
  return reply.ticket;
};
const proof=id=>({commitment:verdict.commitment,snapshot:verdict.latest,terms:terms.find(t=>+t.invoice_id===id),exit:rows.find(r=>+r.id===id).close});
const refresh=(id,p=proof(id))=>call("guard24",{id,op:"refresh",proof:p,until:Math.floor(local.proof.expires/1000)});
const history=id=>run(id,"history");
assert.equal(run(11,"check").state,"HOLD");
assert.equal(refresh(11,proof(13)),false);
const returned=Number(d.orders.at(-1).id);
for(const id of [10,11,13,15,17,returned])assert.equal(refresh(id),true);
for(const id of [10,returned])assert.equal(run(id,"check").state,"HOLD");
const first=ticket(11,a);
ticket(11,b);
assert.equal(run(11,"confirm",b,first).state,"HOLD");
assert.equal(run(11,"confirm",denied,first).state,"HOLD");
run(11,"cancel",b);
const cancelled=run(11,"confirm",a,first).state;
assert.equal(cancelled,"HOLD");
const afterCancel=history(11);
assert.deepEqual(afterCancel,{notes:0,records:0,status:"cancelled",paid:false});
const exp=ticket(13,a);
run(13,"expire-ticket",a,exp);
assert.equal(run(13,"confirm",a,exp).state,"HOLD");
assert.equal(run(13,"db-error").state,"HOLD");
const before=history(13);
function concurrent(operator){
  const input={action:"guard24",contract,id:13,op:"confirm",operator,ticket:ticket(13,operator)};
  return ()=>new Promise((resolve,reject)=>{
    const task=spawn("docker",["compose","exec","-T","shop","php","-d","memory_limit=512M","/opt/ssa/bridge.php"]);
    let text="";
    task.stdout.on("data",chunk=>text+=chunk);
    task.on("close",code=>{
      const row=text.split("\n").find(s=>s.startsWith("SSA_RESULT "));
      if(code||!row)return reject(Error("Bridge failed"));
      resolve({state:JSON.parse(row.slice(11)).state,input});
    });
    task.stdin.end(JSON.stringify(input));
  });
}
const pair=await Promise.all([a,b].map(concurrent).map(start=>start()));
const outcomes=pair.map(r=>r.state);
assert.deepEqual([...outcomes].sort(),["ALREADY_REVIEWED","REVIEWED"]);
const after=history(13);
assert.deepEqual(after,{notes:1,records:1,status:"pending",paid:false});
execFileSync("docker",["compose","restart","shop"],{stdio:"pipe"});
if(replay){
  execFileSync("docker",["compose","restart","db"],{stdio:"pipe"});
  execFileSync("docker",["compose","up","-d","--wait","--wait-timeout","90","db"],{stdio:"pipe"});
  recovery.databaseRestart=true;
}
const retry=call("guard24",pair.find(r=>r.state==="REVIEWED").input).state;
assert.equal(retry,"ALREADY_REVIEWED");
assert.deepEqual(history(13),after);
let ordinary;
if(d.orders.length===100){
  assert(refresh(12));
  const approval=ticket(12,a);
  const state=run(12,"confirm",a,approval).state;
  assert.equal(state,"REVIEWED");
  const duplicate=run(12,"confirm",a,approval).state;
  assert.equal(duplicate,"ALREADY_REVIEWED");
  const saved=history(12);
  assert.deepEqual(saved,{notes:1,records:1,status:"pending",paid:false});
  ordinary={...proof(12),state,duplicate,saved,returned:history(returned),returnedId:returned};
}
const toRevoke=ticket(15,b);
run(15,"revoke",b);
assert.equal(run(15,"confirm",b,toRevoke).state,"HOLD");
run(13,"address");
assert.equal(run(13,"check").state,"HOLD");
assert.equal(history(13).notes,1);
for(const [id,change] of [[15,"amount"],[17,"expire"],[17,"address"]]){
  const t=ticket(id,a);run(id,change);
  assert.equal(run(id,"confirm",a,t).state,"HOLD");
  if(change==="expire")assert(refresh(id));
}
if(replay){
  // A local accounting refund changes the order but does not move Testnet money.
  assert(refresh(14));
  const pending=ticket(14,a);
  assert.equal(run(14,"partial-refund").state,"REFUNDED_LOCALLY");
  assert.equal(run(14,"confirm",a,pending).state,"HOLD");
  assert.equal(history(14).records,0);
  recovery.partialRefund="HOLD";
  console.log("Recovered",windows.length,"orders in a clean shop. Reimport unchanged. Partial refund held.");
}
const trace={mode:live?"LIVE_TESTNET":"SIMULATED_LEASE",hpos,anchor,operators:2,commitment:verdict.commitment,
  recovery,ordinary,cancellation:{...proof(11),cancelled,afterCancel},race:{...proof(13),before,outcomes,after,retry,afterEdit:"HOLD"}};
writeFileSync(join(dir,"trace-"+(live?"live":hpos?"hpos":"legacy")+".json"),JSON.stringify(trace,null,2));
console.log(trace.mode,"HPOS",hpos,cancelled,outcomes,retry);
