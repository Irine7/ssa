import { readFileSync } from "node:fs";
import { test, expect } from "vitest";
import { reconcileShift, reconcileWindow } from "../../packages/domain/src/reconcile-window.ts";
import { cases, compare, eventCases } from "./study.mjs";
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
    .toEqual([[500,400,0,100,0],[400,500,0,100,0],[600,300,0,100,0],...Array(3).fill([1000,0,0,0,100])]);
});
test("operation matching misses repeated events but event matching ties SSA",()=>{
  expect(compare(reconcileWindow,eventCases()).scores.slice(-3).map(s=>[s.name,s.correct,s.falseClear]))
    .toEqual([["Operation",100,100],["Event",200,0],["SSA",200,0]]);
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

import {measure,windowAt} from "./mainnet-study.mjs";
test("Mainnet study separates global, destination and equal-amount collisions",()=>{
  const base={transaction_hash:"c".repeat(64),type:"payment",transaction_successful:true,asset_type:"native",to:"A",amount:"4"};
  const result=measure([{}, {to:"B"},{amount:"7"},{to_muxed:"M"}, {},{type:"invoke_host_function"}].map((r,i)=>({...base,...r,id:String(i)})));
  expect(result).toMatchObject({payments:5,hashes:1,hashOnlyOmissions:4,repeatedRecipient:2,repeatedAmount:1,equalExample:{operations:["0","4"]}});
});
test("reject truncated pages and stalled cursors",async()=>{
  await expect(windowAt(1,async()=>({_embedded:{records:[]}}),1)).rejects.toThrow("Incomplete");
  const row={id:"4294967297",paging_token:"4294967297"};
  await expect(windowAt(1,async()=>({_embedded:{records:Array(200).fill(row)}}),1)).rejects.toThrow("cursor");
});

import {issuer,usdcStats} from "./mainnet-study.mjs";
import {reviewStatement} from "../../packages/domain/src/reconcile-window.ts";
import {readCase,readJournal} from "./books.mjs";
const books=JSON.parse(readFileSync(new URL("../../fixtures/recorded/jury-shop/books.json",import.meta.url)));
test("hledger delayed export hides the excess, while append-only and repaired copies match",()=>{
  const audit=readCase(books,reviewStatement);
  expect(audit.result.reportedUnits).toBe(books.due);
  expect(audit.changes.map(c=>[c.action,c.receipt.units])).toEqual([["REMOVE_DUPLICATE","200000000"],["ADD_MISSING","400000000"]]);
  expect(reconcileWindow(audit.copy,books.observed,true).outcome).toBe("MATCH");
  expect(books.store).toMatchObject({status:"pending",paid:false});
  expect(readJournal(books.control.journal,"WC-36",books.date).map(r=>r.units)).toEqual(["600000000","400000000","200000000"]);
});
test("reject different order, unbalanced entry, changed export or inconsistent metadata",()=>{
  expect(()=>readJournal(books.control.journal,"WC-37",books.date)).toThrow();
  expect(()=>readJournal(books.control.journal.replace("-60.","-61."),"WC-36",books.date)).toThrow();
  expect(()=>readCase({...books,delayed:books.control},reviewStatement)).toThrow();
  expect(()=>readCase({...books,operationCsv:books.operationCsv.replace("60.","70.")},reviewStatement)).toThrow();
  expect(()=>readCase({...books,observed:books.observed.slice(1)},reviewStatement)).toThrow();
});
test("separate issuer, same recipient, and amount in 15 read-only windows",()=>{
  const base={transaction_hash:"c".repeat(64),type:"payment",transaction_successful:true,asset_type:"credit_alphanum4",asset_code:"USDC",asset_issuer:issuer,to:"A",amount:"4"};
  const m=usdcStats([{}, {asset_issuer:"other"},{amount:"7"},{to_muxed:"M"}].map((r,i)=>({...base,...r,id:String(i)})));
  expect(m).toMatchObject({codeOnly:4,otherIssuers:1,circle:{payments:3,repeatedRecipient:1,repeatedAmount:0}});
  const {windows,issuer:id}=JSON.parse(readFileSync(new URL("../../fixtures/recorded/jury-shop/mainnet-v2.json",import.meta.url)));
  expect(id).toBe(issuer);
  expect(windows).toHaveLength(15);
  expect(windows.reduce((n,w)=>n+w.circle.payments,0)).toBe(2295);
  expect(windows.reduce((n,w)=>n+w.circle.repeatedAmount,0)).toBe(0);
  expect(windows.find(w=>w.sameRecipient).sameRecipient.amounts).toEqual(["5.2700000","0.0500000"]);
});

test("a missing receipt already claimed on a different order holds both orders",()=>{
  const audit=reconcileShift([{...rows[0],report:[]},rows[4]]);
  expect(audit.canClose).toBe(false);
  for(const item of audit.results){
    expect(item.issues).toContain("SHARED_RECEIPT");
    expect(item.copy).toBeNull();
  }
});

import {checkRoundTrip} from "./event-check.mjs";
import {explain} from "../../packages/stellar/src/inspector.ts";
import receipt from "../../fixtures/recorded/jury-shop/roundtrip.json" with {type:"json"};
test("raw Testnet event substitution passes the operation control but changes the apparent net",()=>{
  const info=explain(receipt,null);
  expect(checkRoundTrip(info,false)).toMatchObject({operationMatch:true,outcome:"MATCH",reportedNet:"0",changes:[]});
  expect(checkRoundTrip(info,true)).toMatchObject({operationMatch:true,outcome:"MISMATCH",reportedNet:"12200000000",
    verifiedNet:"0",changes:[{action:"REMOVE_DUPLICATE",receipt:{eventIndex:2}},{action:"ADD_MISSING",receipt:{eventIndex:3}}]});
  expect(()=>checkRoundTrip({...info,moves:info.moves.slice(1)},true)).toThrow();
});

test("history sees claims for another order even when the owner omitted the receipt",()=>{
  const owner={...data,rows:[{...rows[0],report:[]}]}, foreign={...data,rows:[rows[4]]};
  for(const pair of [[owner,foreign],[foreign,owner]])expect(compareHistory(pair).alerts.join(" ")).toContain("claims a payment for");
});

import pair from "../../fixtures/recorded/jury-shop/equal-events.json" with {type:"json"};
import {checkTwins} from "./event-check.mjs";
test("same source, asset, direction, amount and destination cannot identify repeated event IDs",()=>{
  const info=explain(pair);
  expect(checkTwins(info,false)).toMatchObject({outcome:"MATCH",changes:[]});
  expect(checkTwins(info,true)).toMatchObject({directionAndAmountMatch:true,merchantCredit:false,pairUnits:"200000",
    outcome:"MISMATCH",changes:[{action:"REMOVE_DUPLICATE",line:2},{action:"ADD_MISSING",receipt:{eventIndex:9}}]});
  expect(()=>checkTwins(explain(receipt),false)).toThrow();
});

import {reviewBatch} from "../../packages/domain/src/reconcile-window.ts";
import {compareBatches} from "./multi.mjs";
import {batches} from "./shift-plan.mjs";
test("holds an entire shift on ambiguous ownership or insufficient evidence",()=>{
  for(const sample of batches()){
    if(sample.expected==="HOLD")expect(reviewBatch(sample.orders)).toEqual({action:"HOLD",copies:null});
  }
  const [single,all]=compareBatches(reviewBatch).methods;
  expect(single.unsafe).toBe(20);
  expect(all).toMatchObject({total:320,correct:320,unsafe:0,holds:180,copies:100});
});

import {extendedComparison} from "./multi.mjs";
import {checkBell} from "../../packages/stellar/src/bell.ts";
import bell from "../../fixtures/recorded/jury-shop/bell.json" with {type:"json"};
test("extended controls expose shared observations missing from the input reports",()=>{
  const {methods}=extendedComparison(reviewBatch);
  expect(methods.map(m=>m.correct)).toEqual([240,300,380,400,440,440]);
  expect([...new Set(methods[3].trials.filter(t=>t.unsafe).map(t=>t.pattern))].sort()).toEqual(["bothMissing","oneMissing"]);
  for(const method of methods.slice(-2))expect(method).toMatchObject({total:440,unsafe:0,copies:120,holds:260});
});
test("Protocol 30 verifies both events, destination ID, source and distinct transfers",()=>{
  expect(checkBell(bell).rows.map(r=>r.received)).toEqual([1000000000n,0n]);
  const unsigned=structuredClone(bell);
  const bytes=Buffer.from(unsigned.receipts[0].envelopeXdr,"base64");
  bytes[bytes.length-1]^=1;
  unsigned.receipts[0].envelopeXdr=bytes.toString("base64");
  expect(()=>checkBell(unsigned)).toThrow(/signature/);
  const wrongId=structuredClone(bell);
  const meta=Buffer.from(wrongId.receipts[0].resultMetaXdr,"base64");
  const marker=meta.indexOf("to_muxed_id");
  expect(marker).toBeGreaterThan(0);
  const idOffset=meta.indexOf(Buffer.from("0000000000000411","hex"),marker);
  expect(idOffset).toBeGreaterThan(marker);
  meta.writeBigUInt64BE(1042n,idOffset);
  wrongId.receipts[0].resultMetaXdr=meta.toString("base64");
  expect(()=>checkBell(wrongId)).toThrow();
  for(const edit of [d=>d.receipts.pop(),d=>d.receipts[0]=d.receipts[1],d=>d.orders.reverse(),
    d=>d.orders[0].address=d.orders[1].address,d=>d.network="PUBLIC",d=>d.receipts[1].status="FAILED",
    d=>d.receipts[0].resultMetaXdr="",d=>d.receipts[0].txHash="0".repeat(64)]){
    const changed=structuredClone(bell);
    edit(changed);
    expect(()=>checkBell(changed)).toThrow();
  }
});

import {orderAddress,wooDestination} from "../../packages/stellar/src/bell.ts";
import {route,checkRoute} from "../../packages/stellar/src/inspector.ts";
test("WooCommerce Protocol 30 reference keeps uint64 precision and refuses a different order",async()=>{
  for(const id of ["0","1041","9007199254740993","18446744073709551615"])
    expect(route(orderAddress(bell.recipient,id))).toEqual({base:bell.recipient,id});
  for(const id of ["-1","1.1","01","18446744073709551616"])expect(()=>orderAddress(bell.recipient,id)).toThrow();
  for(const order of bell.orders){
    const text=JSON.stringify({format:"ssa-woo-bell/v1",network:"TESTNET",asset:"USDC",contract:bell.recipient,id:order.id,units:order.due});
    const digest=Buffer.from(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text))).toString("hex");
    const ref=await wooDestination(text,digest);
    expect(ref.address).toEqual(order.address);
    expect(checkRoute(bell.receipts[0],ref.address,"","USDC",ref.due).result).toBe(order.id==="1041"?"CONTRACT_DEPOSIT_ONLY":"NO_MATCH");
    await expect(wooDestination(text+" ",digest)).rejects.toThrow();
  }
});
