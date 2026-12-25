import {test,expect} from "vitest";
import {shiftIndex} from "./shift-index.ts";
import {reviewBatch} from "./reconcile-window.ts";
function order(id:string,n:number){
  const row={txHash:String(n).padStart(64,"0"),opIndex:0,units:"5"};
  return {orderId:id,expectedUnits:"5",covered:true,report:[row],observed:[{...row,ledger:1,rail:"classic" as const,disposition:"ACCEPTED" as const}]};
}
test("owner changes, missing reports and gap invalidation",()=>{
  const a=order("a",1), b=order("b",2);
  const index=shiftIndex([a,b]);
  expect(index.action).toBe("CLOSE");
  let rev=1;
  for(const patch of [order("a",2),{...order("a",2),report:[]},{...a,report:[]},{...a,covered:false},a]){
    expect(index.replace([patch],++rev)).toBe(reviewBatch([patch,b]).action);
  }
  expect(()=>index.replace([b],rev+2)).toThrow("REBUILD_REQUIRED");
  expect(()=>index.replace([b],rev+1)).toThrow("REBUILD_REQUIRED");
});
