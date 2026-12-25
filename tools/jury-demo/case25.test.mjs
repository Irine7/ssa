import {test,expect} from "vitest";
import {readFileSync} from "node:fs";
import {readCase} from "./case25.mjs";
import {shopPin} from "./pin25.mjs";
import {readTerms} from "../../packages/stellar/src/store24.ts";
import {inspect25} from "../../packages/stellar/src/registry25.ts";
const file=name=>readFileSync("fixtures/recorded/jury-shop/"+name);
test("published exercise matches detached CSV and pin, never a current approval",async()=>{
  const bytes=file("shop25.json.gz");
  const result=await readCase(bytes);
  expect(result).toMatchObject({reference:{binding:true,current:false},mismatch:{binding:false},decision:"HOLD",stale:"BLOCKED"});
  const store=readTerms(file("registry25.csv").toString()),raw=file("signature25.json").toString();
  expect(inspect25(store,raw,shopPin)).toEqual(result.reference);
  const a=store.rows[0],b=store.rows[1];
  [a.order_id,b.order_id]=[b.order_id,a.order_id];
  expect(inspect25(store,raw,shopPin).reason).toBe("BINDING_MISMATCH");
  bytes[40]^=1;
  await expect(readCase(bytes)).rejects.toThrow("Archive mismatch");
});
test("an old merchant trust transaction cannot prove a new document",async()=>{
  const {gunzipSync}=await import("node:zlib");
  const {verifyCommitment}=await import("../../packages/stellar/src/merchant.mjs");
  const d=JSON.parse(gunzipSync(file("store24.json.gz")));
  expect(()=>verifyCommitment(d.journal["merchant-trust"],d.merchant,"a".repeat(64))).toThrow("order commitment");
});
test("two operators and their exit events remain bound to the captured shop",async()=>{
  const {gunzipSync}=await import("node:zlib");
  const {inspectShop,checkTrace}=await import("./shop25.mjs");
  const f=JSON.parse(gunzipSync(file("shop25.json.gz")));
  const checked=await inspectShop(f.data,f,shopPin);
  expect(checked.events).toHaveLength(25);
  checkTrace(checked,f.terms,f.trace);
  const changed=structuredClone(f.trace);
  changed.race.exit=changed.cancellation.exit;
  expect(()=>checkTrace(checked,f.terms,changed)).toThrow("Wrong review binding");
  f.trace.race.after.notes++;
  expect(()=>checkTrace(checked,f.terms,f.trace)).toThrow("Trace mismatch");
});
