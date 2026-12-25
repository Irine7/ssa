import {test,expect} from "vitest";
import {plan26,reference26,damage26,csv26,parse26,apply26} from "./recovery26.mjs";
const ref=reference26(["11","13","15","17"].map(invoice_id=>({invoice_id,order_id:"WC-"+invoice_id})),
  ["11","13","15","17"].map((id,i)=>({id,hash:(i<2?"1":String(i)).repeat(64),event:i%2,
    units:i<2?"10000000":"5000000",kind:i<2?"SETTLED":"REFUNDED"})));
const scope={covered:true,bound:true};
test("preserves totals, repairs by event, verifies copy and does not change original",()=>{
  const broken=damage26(ref),saved=csv26(broken);
  const plan=plan26(ref,parse26(saved),scope);
  expect(plan.changes).toHaveLength(4);
  expect(apply26(ref,plan,scope)).toBe(csv26(ref));
  expect(csv26(broken)).toBe(saved);
  expect(plan26(ref,ref.toReversed(),scope).changes).toHaveLength(0);
  expect(apply26(ref,plan26(ref,[],scope),scope)).toBe(csv26(ref));
  plan.copy[0].event=1;
  expect(()=>apply26(ref,plan,scope)).toThrow();
});
test("conflicts, untrusted or incomplete evidence cannot produce a copy",()=>{
  for(const entry of [{bound:false},{covered:false},{stale:true}]){
    expect(plan26(ref,[],{...scope,...entry}).copy).toBeNull();
  }
  expect(plan26(ref,damage26(ref,"conflict"),scope).reason).toBe("CONFLICT");
  expect(plan26(ref,[{...ref[0],event:8}],scope).reason).toBe("UNKNOWN_EVENT");
  expect(()=>plan26([...ref,ref[0]],[],scope)).toThrow();
  for(const value of ["=cmd","+1"," WC","x,y","a\nb"])expect(()=>parse26(csv26(ref).replace("WC-11",value))).toThrow();
});

import {readFileSync} from "node:fs";
import {linked26,read26} from "./case26.mjs";
import {recoverWindows} from "../woocommerce/recover26.mjs";
import {checkSdf25} from "../../packages/stellar/src/anchor25.ts";
test("recover all orders from pinned receipts and distinguish the buyer deposit from the merchant exit",async()=>{
  const bytes=readFileSync("fixtures/recorded/jury-shop/shop26.json.gz");
  const {file,checked,reference}=await read26(bytes);
  const {events}=checked;
  expect(reference).toHaveLength(205);
  expect(checked.registry.current).toBe(false);
  expect(recoverWindows(file.data,checked,[]).windows).toHaveLength(100);
  expect(()=>recoverWindows(file.data,checked,damage26(reference,"conflict"))).toThrow();
  for(const change of [{invoice:"11"},{payer:file.data.merchant},{before:"2"},{after:"1"},{hash:file.deposit.receipt.txHash}]){
    expect(()=>linked26({...file,link:{...file.link,...change}},events)).toThrow();
  }
  for(const key of ["DEPOSIT","SETTLED"]){
    expect(()=>linked26(file,events.filter(e=>e.id!=="13"||e.kind!==key))).toThrow();
  }
  const p=file.deposit;
  for(const [patch,reason] of [[{payments:[]},"MISSING"],[{payments:[...p.payments,...p.payments]},"REPEAT"],
    [{payments:[...p.payments,{...p.payments[0],id:"4"}]},"AMBIGUOUS"],
    [{report:{...p.report,status:"pending_anchor"}},"STATUS_LAG"],[{report:{...p.report,status:"pending_anchor"},payments:[]},"PENDING"],
    [{report:{...p.report,amount_out:"2"}},"ACCOUNTING"],[{report:{...p.report,amount_out_asset:"native"}},"ASSET"]]){
    expect(checkSdf25({...p,...patch})).toBe(reason);
  }
  bytes[10]^=1;
  await expect(read26(bytes)).rejects.toThrow("Wrong shop archive");
});
