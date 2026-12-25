import {readTerms} from "../../packages/stellar/src/store24.ts";
import {gunzipSync} from "node:zlib";
import {readFileSync} from "node:fs";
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
// A legacy archive lacks the prepayment document. Even a matching network scan stays on hold.
for(const id of [10,11,13,59])assert.equal(shop("guard24",d.contract,{id,op:"check"}).state,"HOLD");
console.log("PASS legacy import, 50 invoices, unsigned registry held");
