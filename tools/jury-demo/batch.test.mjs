import { readFileSync } from "node:fs";
import { test, expect } from "vitest";
import { reconcileShift, reconcileWindow } from "../../packages/domain/src/reconcile-window.ts";
import { cases, compare } from "./study.mjs";
import { batchRows, header, readBatch } from "./batch.mjs";

const data=JSON.parse(readFileSync(new URL("../../fixtures/recorded/jury-shop/shift.json",import.meta.url)));
const {rows}=data;
const csv=[header,...batchRows(data,rows).map(row=>row.join(","))].join("\r\n");

test("one receipt claimed by two orders holds both without double counting",()=>{
  const audit=reconcileShift(rows);
  expect(audit).toMatchObject({canClose:false,complete:true,reportedUnits:"2210000000",uniqueUnits:"1210000000",disputedUnits:"1000000000"});
  expect(audit.results.map(r=>r.issues)).toEqual([["SHARED_RECEIPT"],[],["UNDERPAID"],["OVERPAID"],["SHARED_RECEIPT","INVALID_CLAIM","UNDERPAID"]]);
  expect(reconcileShift(rows.slice(0,2)).canClose).toBe(true);
  expect(reconcileShift([rows[0],{...rows[0],orderId:"other"}]).canClose).toBe(false);
  expect(()=>reconcileShift([rows[0],rows[0]])).toThrow("INVALID_ORDER_SET");
});
test("gaps hide totals and conflicting evidence stops processing",()=>{
  expect(reconcileShift([{...rows[0],covered:false}])).toMatchObject({complete:false,uniqueUnits:null,disputedUnits:null,canClose:false});
  expect(()=>reconcileShift([rows[0],{...rows[0],orderId:"other",observed:[{...rows[0].observed[0],units:"1"}]}])).toThrow("CONFLICTING_OPERATION");
});
test("CSV import preserves operation indices, validates memos before lookup and fails on outages",async()=>{
  const read=async ({memo})=>rows[data.terms.findIndex(t=>t.memo===memo)].observed.filter(o=>o.disposition==="ACCEPTED");
  const parsed=await readBatch(csv,read);
  expect(batchRows(parsed,parsed.rows)).toEqual(batchRows(data,rows));
  expect(reconcileShift(parsed.rows).disputedUnits).toBe("1000000000");
  await expect(readBatch(csv.replaceAll(data.terms[1].memo,data.terms[0].memo),read)).rejects.toThrow("unique memos");
  await expect(readBatch(csv,()=>Array(7).fill(rows[0].observed[0]))).rejects.toThrow("exceed 30 rows");
  await expect(readBatch(csv,()=>{throw Error("offline");})).rejects.toThrow("offline");
});
test("fixed patterns and baselines separate missed errors from cleared history gaps",()=>{
  expect(cases()).toEqual(cases());
  const {scores,details}=compare(reconcileWindow);
  expect(details).toHaveLength(1000);
  expect(scores.map(({correct,falseClear,falseAlarm,gapClear,unknown})=>[correct,falseClear,falseAlarm,gapClear,unknown]))
    .toEqual([[500,400,0,100,0],[400,500,0,100,0],[600,300,0,100,0],[1000,0,0,0,100]]);
});
import {compareHistory} from "./history.mjs";
test("persistent review counts one operation once across reports and flags reuse across orders",()=>{
  const split=[{...data,rows:rows.slice(0,4)},{...data,rows:rows.slice(4)}];
  const result=compareHistory([...split,split[0]]);
  expect(result.receipts).toBe(5);
  expect(result.alerts.join(" ")).toContain("Shared claim");
  expect(result.orders[0].paid).toBe("1000000000");
  expect(()=>compareHistory([data,{...data,rows:[{...rows[0],covered:false}]}])).toThrow("Incomplete");
});
