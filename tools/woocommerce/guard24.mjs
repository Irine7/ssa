import {readTerms} from "../../packages/stellar/src/store24.ts";
import {gunzipSync} from "node:zlib";
import {readFileSync} from "node:fs";
import {spawn} from "node:child_process";
import assert from "node:assert/strict";
import {invoices,shop} from "../testnet-demo/src/woo-bell.ts";
import {online,scope,compareArchive,recover,movementRecords} from "../../packages/stellar/src/recover.mjs";
const d=JSON.parse(gunzipSync(readFileSync("fixtures/recorded/jury-shop/merchant.json.gz")));
const replay=process.argv.includes("--replay");
const rows=replay?recover(d,movementRecords(d)):(await online(d)).rows;
await compareArchive(d,rows);
assert.deepEqual(await invoices(d.contract,50),d.orders);
assert.equal(shop("storage24",d.contract),process.env.SSA_HPOS==="1");
const windows=rows.map((r,i)=>({...d.orders[i],network:"TESTNET",start:scope.first,end:scope.last,
  events:Object.fromEntries(r.payments.map(p=>[p.hash+"#0#"+p.event,p.units])),
  closeHash:r.close,closeEvent:r.event,release:r.release,merchant:d.merchant,payer:d.source}));
const states=shop("store-windows",d.contract,{windows});
assert.deepEqual(states,d.states);
const registry=shop("registry24",d.contract,{ids:rows.map(r=>r.id)});
assert.equal(readTerms(JSON.stringify(registry)).rows.length,50);
const guard=(id,op,ticket)=>shop("guard24",d.contract,{id,op,ticket});
for(const [id,change] of [[10,"cancel"],[11,"amount"],[12,"address"]]){
  assert.equal(guard(id,"check").state,"HOLD");
  guard(id,"refresh");
  const checked=guard(id,"check");
  assert.equal(checked.state,"CHECKED",JSON.stringify(checked));
  guard(id,change);
  assert.equal(guard(id,"confirm",checked.ticket).state,"HOLD");
}
guard(59,"refresh");
assert.equal(guard(59,"check").state,"HOLD");
guard(13,"refresh");
const attempts=[guard(13,"check"),guard(13,"check")];
function concurrent({ticket}){
  assert(ticket);
  return new Promise((resolve,reject)=>{
    const task=spawn("docker",["compose","exec","-T","shop","php","-d","memory_limit=512M","/opt/ssa/bridge.php"]);
    let text="";
    task.stdout.on("data",chunk=>text+=chunk);
    task.on("close",code=>{
      const row=text.split("\n").find(s=>s.startsWith("SSA_RESULT "));
      if(code||!row)return reject(Error("Bridge failed"));
      resolve(JSON.parse(row.slice(11)).state);
    });
    task.stdin.end(JSON.stringify({action:"guard24",contract:d.contract,id:13,op:"confirm",ticket}));
  });
}
assert.deepEqual((await Promise.all(attempts.map(concurrent))).sort(),["ALREADY_REVIEWED","REVIEWED"]);
assert.equal(guard(13,"confirm",attempts[0].ticket).state,"ALREADY_REVIEWED");
console.log(replay?"Recorded fixture with simulated verification lease":"Live verification", "PASS WooCommerce: 50 orders. No lease, cancellation, amount, address and refund held. One review in two PHP processes. Repeated confirmation ignored.");
