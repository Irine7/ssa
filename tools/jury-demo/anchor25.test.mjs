import {test,expect} from "vitest";
import {controls25} from "./anchor25.mjs";
for(const [i,c] of controls25().entries())test("SEP-24 local "+i+" "+c.expected,()=>expect(c.actual).toBe(c.expected));
import {checkSdf25} from "../../packages/stellar/src/anchor25.ts";
import captured from "../../fixtures/recorded/jury-shop/anchor25.json" with {type:"json"};
test("independent test deposit, two observed states, exact SAC event",()=>{
  expect(checkSdf25(captured)).toBe("MATCH");
  expect(checkSdf25({...captured,report:{...captured.before,observed:captured.report.observed},payments:[]})).toBe("PENDING");
});
for(const [reason,alter] of [
  ["STATUS_LAG",d=>d.report.status="pending_anchor"],["REFERENCE",d=>d.report.stellar_transaction_id="0".repeat(64)],
  ["ROUTE",d=>d.report.to=d.report.id],["ASSET",d=>d.report.amount_out_asset="native"],
  ["ACCOUNTING",d=>d.quote.fee="0 USD"],["ACCOUNTING",d=>delete d.quote],
  ["ACCOUNTING",d=>d.report.amount_out="2"],["MISSING",d=>d.payments=[]],
  ["REPEAT",d=>d.payments.push(d.payments[0])],["AMBIGUOUS",d=>d.payments.push({...d.payments[0],id:"123"})],
  ["INVALID",d=>d.receipt.envelopeXdr="corrupted"]
])test("hold changed provider record "+reason,()=>{
  const d=structuredClone(captured);alter(d);expect(checkSdf25(d)).toBe(reason);
});
