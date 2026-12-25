import {test} from "vitest";
import assert from "node:assert/strict";
import {gunzipSync} from "node:zlib";
import {readFileSync} from "node:fs";
import {recover,movementRecords} from "../../packages/stellar/src/recover.mjs";
import {reportFor,review} from "./settlement.mjs";

const {contract,merchant,source,orders,...archive}=JSON.parse(gunzipSync(readFileSync(new URL("../../fixtures/recorded/jury-shop/merchant.json.gz",import.meta.url))));
const registry={contract,merchant,source,orders};
const receipts=movementRecords(archive);
const rows=recover(registry,receipts);
test("registrations and raw transfers suffice without Woo outcomes, local guards or journal labels",()=>{
  const results=review(rows,reportFor(rows),true);
  assert.equal(results.filter(r=>r.decision==="Eligible for review").length,49);
  assert.equal(results.find(r=>r.id==="59").decision,"Do not ship");
  assert.deepEqual(rows.slice(-5,-1).map(r=>r.event),[0,1,2,3]);
});
test("wrong exit, copied deposit and history gap cannot authorize review",()=>{
  const copy=reportFor(rows);
  copy.find(r=>r.kind==="REFUNDED").id="58";
  assert.deepEqual(review(rows,copy,true).slice(-2).map(r=>r.decision),["Check report","Do not ship"]);
  const originals=reportFor(rows);
  assert.equal(review(rows,[...originals,originals[0]],true)[0].decision,"Check report");
  assert(review(rows,originals,false).every(r=>r.decision==="Incomplete history"));
});
test("concurrent delivery snapshots merge without duplicate credit, conflicting copies fail",async()=>{
  const workers=await Promise.all([Promise.resolve(receipts),Promise.resolve(receipts.toReversed())]);
  assert.deepEqual(recover(registry,workers.flat()),rows);
  assert.throws(()=>recover(registry,[...receipts,{...receipts[0],resultXdr:"bad"}]),/Conflicting duplicate/);
});
test("refuse missing payment part, missing refund or invalid invoice binding",()=>{
  for(const name of ["pay-51","refund","settle-45"]){
    assert.throws(()=>recover(registry,receipts.filter(r=>r!==archive.journal[name])));
  }
  const changed=structuredClone(registry);
  changed.orders[0].address=orders[1].address;
  assert.throws(()=>recover(changed,receipts),/Invalid payment/);
});
