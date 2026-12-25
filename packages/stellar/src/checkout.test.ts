import {expect,test} from "vitest";
import bell from "../../../fixtures/recorded/jury-shop/bell.json" with {type:"json"};
import {assess,draft,preflight} from "./checkout.ts";
import {usdc} from "./inspector.ts";
import {decodeOrders,orderAddress} from "./bell.ts";
const {recipient,source}=bell;
const orders=["7","500","18446744073709551615"].map(id=>({id,item:id,address:orderAddress(recipient,id),due:"123000001"}));
const entries=orders.map(o=>({reported:o.id,key:o.id,destination:o.address,units:o.due,asset:usdc}));
test("arbitrary shop sizes, sub-unit amounts, partials and conflicting owners",()=>{
  expect(assess(recipient,orders,entries,true).every(x=>x.decision==="MATCH")).toBe(true);
  for(const bad of [{asset:recipient},{units:"1"},{units:"123000002"},{destination:"?"},{key:"500"}]){
    expect(assess(recipient,orders,[{...entries[0]!,...bad},...entries.slice(1)],true)[0]?.decision).toBe("HOLD");
  }
  expect(assess(recipient,orders,entries,false).every(x=>x.decision==="HOLD")).toBe(true);
  expect(decodeOrders({...bell,orders:[...bell.orders,...orders],receipts:bell.receipts.slice(0,1)}).rows[0]?.received).toBe(500000000n);
});
test("reject altered intent, wrong route, asset, repeat payment and network",()=>{
  const invoice=orders[0]!;
  const good=draft(source,invoice.address,"123000000");
  const check=(input:typeof good,paid=1n)=>preflight(source,recipient,invoice,paid,input);
  expect(check(good)).toEqual(good);
  for(const bad of [{...good,network:"PUBLIC"},{...good,xdr:good.xdr+"A"},draft(source,invoice.address,"45"),
    draft(source,orders[1]!.address,"123000000"),draft(source,invoice.address,"123000000",recipient)])expect(()=>check(bad)).toThrow();
  expect(()=>check(good,123000001n)).toThrow();
});
