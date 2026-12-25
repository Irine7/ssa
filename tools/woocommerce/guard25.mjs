import {execFileSync,spawn} from "node:child_process";
import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {shop,invoices} from "../testnet-demo/src/woo-bell.ts";
import {sign25} from "../testnet-demo/src/sign25.ts";
import {inspectShop} from "../jury-demo/shop25.mjs";
import {inspect25} from "../../packages/stellar/src/registry25.ts";
import {readTerms} from "../../packages/stellar/src/store24.ts";
const dir=process.argv[2],live=process.argv.includes("--live");
const read=name=>JSON.parse(readFileSync(join(dir,name+".json")));
const d=read("shop24"),windows=read("windows"),contract=d.contract;
const call=(action,args)=>shop(action,contract,args);
if(!live){
  assert.deepEqual(await invoices(contract,d.orders.length,true),d.orders.map(({payer,...o})=>o));
  assert.deepEqual(call("store-windows",{windows}),d.states);
}
const hpos=process.env.SSA_HPOS==="1";
assert.equal(call("storage24"),hpos);
const terms=call("registry24",{ids:d.orders.map(o=>o.id)});
const signed=read("signed25"),pin=read("pin25");
assert.deepEqual(terms,signed.terms);
const {rows,registry,anchor}=await inspectShop(d,signed,pin,live);
if(live)assert(registry.current,registry.reason);
// Rehearsal has a different in-memory signing key. Never renew a historic shop lease.
const local=live?{...signed,pin}:sign25(terms,"isolated-rehearsal").finish(terms);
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
for(const id of [10,11,13,15,17,19])assert.equal(refresh(id),true);
for(const id of [10,19])assert.equal(run(id,"check").state,"HOLD");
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
const retry=call("guard24",pair.find(r=>r.state==="REVIEWED").input).state;
assert.equal(retry,"ALREADY_REVIEWED");
assert.deepEqual(history(13),after);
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
const trace={mode:live?"LIVE_TESTNET":"SIMULATED_LEASE",hpos,anchor,operators:2,commitment:verdict.commitment,
  cancellation:{...proof(11),cancelled,afterCancel},race:{...proof(13),before,outcomes,after,retry,afterEdit:"HOLD"}};
writeFileSync(join(dir,"trace-"+(live?"live":hpos?"hpos":"legacy")+".json"),JSON.stringify(trace,null,2));
console.log(trace.mode,"HPOS",hpos,cancelled,outcomes,retry);
