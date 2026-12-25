import { it, expect, describe } from "vitest";
import { parseClassic, columns, classicPayments } from "./report.mjs";
import { reviewStatement, reconcileWindow } from "../../packages/domain/src/reconcile-window.ts";
import fixture from "../../fixtures/recorded/jury-shop/evidence-summary.json" with {type:"json"};
const {scope,observed} = fixture.paired;
const {account, memo} = scope.terms;
const from = scope.fromLedger.sequence;
const hash = observed[0].txHash;
const line = ["SALE-2042",from,from,hash,0,"10"].join(",");
const input = {account,memo,from,to:from};
const network = {history_latest_ledger:from,history_elder_ledger:1,network_passphrase:"Test SDF Network ; September 2015"};
const tx = {hash,successful:true,ledger:from,paging_token:String((BigInt(from)<<32n)+4096n),memo,memo_type:"text",operation_count:2};
const op = {type:"payment",from:"payer",source_account:"payer",to:account,transaction_hash:hash,transaction_successful:true,
  amount:"10.0000000",asset_type:"credit_alphanum4",asset_code:"USDC",asset_issuer:"GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"};
function api(root=network,items=[tx],ops=[op,op]) {
  const pages = [root,{_embedded:{records:items}},{_embedded:{records:ops}}];
  return async () => ({ok:true,json:async()=>pages.shift()});
}
describe("Classic CSV",()=>{
  it("finds a repeated operation at equal totals and rechecks the copy",async()=>{
    const {report} = parseClassic([columns,line,line].join("\r\n"));
    const rows = await classicPayments(input,api());
    expect(rows).toEqual(observed);
    const review = reviewStatement(report,rows,true,"200000000");
    expect(review.result).toMatchObject({outcome:"MISMATCH",differenceUnits:"0"});
    expect(review.copy.map(row=>row.opIndex)).toEqual([0,1]);
    expect(reconcileWindow(review.copy,rows,true).outcome).toBe("MATCH");
  });
  it.each([line+",",line.replace("SALE","=SALE"),line+"e1",line+".12345678",line.replace("2042","2043")])("rejects malformed or mixed CSV %#", bad=>{
    expect(()=>parseClassic([columns,line,bad].join("\n"))).toThrow();
  });
  it("never confirms other networks, partial history or unsupported transfers",async()=>{
    for (const transport of [api({...network,network_passphrase:"other"}),api({...network,history_latest_ledger:from-1}),
      api(network,[tx],[op]),api(network,[tx],[op,{...op,asset_issuer:"wrong"}]),api(network,[{...tx,successful:false}]),
      api(network,[tx],[op,{...op,type:"create_account"}]),api(network,[tx],[op,{...op,to_muxed:"M"}])]) {
      await expect(classicPayments(input,transport)).rejects.toThrow();
    }
  });
  it("ignores another memo and requires manual review for unknown hashes",async()=>{
    const rows = await classicPayments(input,api(network,[{...tx,memo:"another"}]));
    expect(rows).toEqual([]);
    expect(reviewStatement(parseClassic(columns+"\n"+line).report,rows,true,"1").copy).toBeNull();
  });
});

import {statement,checkJournal,checkClaims,readCase,readJournal} from "./books.mjs";
import books from "../../fixtures/recorded/jury-shop/books.json" with {type:"json"};
describe("Store-defined interval and hledger imports",()=>{
  const text=books.delayed.journal;
  it("detects the delayed insertion and rechecks the copy",()=>{
    const check=readCase(books,reviewStatement);
    expect(check.changes.map(c=>c.action)).toEqual(["REMOVE_DUPLICATE","ADD_MISSING"]);
    expect(check.orderDifference).toBe("200000000");
    expect(readJournal(text.replaceAll("\n","\r\n"),"WC-36")).toHaveLength(3);
  });
  it("blocks shared claims in either order and on a missing receipt before repair",()=>{
    const other=books.control.journal.replaceAll("WC-36","A-10");
    for(const input of [other+text,text+other])expect(()=>statement(input,"WC-36","17","20")).toThrow(/Shared receipt/);
    const missing=other.trim().split(/\n\s*\n/)[1];
    const data=statement(text+"\n"+missing,"WC-36","17","20");
    expect(()=>checkClaims(data,books.observed)).toThrow(/A-10 and WC-36/);
  });
  it("selects different order IDs and amounts from balanced multi-order books",()=>{
    const other=books.control.journal.replaceAll("WC-36","A-10").replaceAll("60.0000000","61.2");
    const report=statement(text.replaceAll("_0","_1")+other,"A-10","17","20").report;
    expect(report.map(r=>r.units)).toEqual(["612000000","400000000","200000000"]);
    expect(readJournal(other.replace("USDC61.2","61.2 USDC"),"A-10")).toEqual(report);
  });
  it("never silently drops unsupported or unbalanced entries",()=>{
    for(const bad of [text+"include more",text.replace("USDC60","USDC59"),text.replace("USDC-","USDC"),
      text.replace(books.date,"2026-02-31"),text.repeat(11),text.replace("assets:stellar","income:store"),text.replace("USDC","USD")])
      expect(()=>readJournal(bad,"WC-36")).toThrow();
    expect(()=>statement(text,"WC-36","","")).toThrow();
    expect(()=>statement(text,"WC-99","1","101")).toThrow();
    expect(()=>statement(books.operationCsv,"WC-99","1","2")).toThrow();
  });
  it("cannot narrow the authorized order interval by changing CSV bounds",()=>{
    const early=books.operationCsv.trim().split("\n").slice(0,3).join("\n").replaceAll(String(books.scope.to),String(books.snapshots[1].to));
    expect(statement(early,"","","").unbound).toBe(true);
    const check=statement(early,"WC-36",String(books.scope.from),String(books.scope.to));
    expect(check).toMatchObject({to:books.scope.to,rangeChanged:true});
    expect(reviewStatement(check.report,books.observed,true,books.due).orderDifference).toBe("200000000");
  });
});

import {repairs} from "./repairs.mjs";
it("replays the fixed cases and checks copies against independent operation identities",()=>{
  const results=repairs(reviewStatement);
  expect(results.inputs).toHaveLength(60);
  expect(results.scores.map(s=>[s.correct,s.falseMatch,s.repaired,s.manualRows])).toEqual([[54,6,18,69],[60,0,36,18],[60,0,36,18]]);
  for(const s of results.scores)expect(s).toMatchObject({wrongCopy:0,unstable:0,missedExcess:0});
  expect(results.details.filter(r=>r.name==="SSA"&&r.unresolved).every(r=>r.scenario==="unknown")).toBe(true);
});

it("checks UTC payment dates and exact posting accounts for the selected order",async()=>{
  const text=books.control.journal;
  const parse=text=>statement(text,"WC-36","17","20");
  const receipts=books.observed.map(row=>({...row,postedUTC:books.date}));
  expect(checkJournal(parse(text),receipts)).toContain("match");
  expect(()=>checkJournal(parse(text.replace(books.date,"2025-01-01")),receipts)).toThrow(/Expected/);
  expect(()=>checkJournal(parse(text),books.observed)).toThrow(/verified payment date/);
  for(const bad of [text.replace("assets:stellar","expenses:travel"),text.replace("income:store","assets:cash")])
    expect(()=>parse(bad)).toThrow(/posting accounts/);
  const scope={...input,postings:[]};
  await expect(classicPayments(scope,api())).rejects.toThrow();
  const result=await classicPayments(scope,api(network,[{...tx,created_at:"2026-01-01T00:00:00Z"}]));
  expect(result[0].postedUTC).toBe("2026-01-01");
});

import second from "../../fixtures/recorded/jury-shop/books-second.json" with {type:"json"};
for(const sample of [books,second])for(const [i,receipt] of sample.observed.entries()){
  it("keeps the correct row for WC-"+sample.id+" receipt "+i+" at every insertion point",()=>{
    for(let position=0;position<=3;position++){
      const rows=readJournal(sample.control.journal,"WC-"+sample.id);
      rows.splice(position,0,{...receipt,units:"170000000"});
      const review=reviewStatement(rows,sample.observed,true,sample.due);
      expect(review.changes).toMatchObject([{action:"REMOVE_DUPLICATE",line:position+1}]);
      expect(reviewStatement(review.copy,sample.observed,true,sample.due).changes).toEqual([]);
    }
  });
}

import {challenge} from "./repairs.mjs";
it("replays the frozen challenge by rail and abstains on incomplete or unknown inputs",()=>{
  const {runs,seed}=challenge(reviewStatement);
  expect(seed).toBe(949920311);
  for(const run of runs){
    expect(run.inputs).toHaveLength(240);
    expect(run.details).toHaveLength(720);
    expect(run.details.some(r=>r.manualViolation||r.unstable||r.wrongCopy||r.missed)).toBe(false);
    const perfect=[240,0,140,20];
    expect(run.scores.map(s=>[s.correct,s.falseMatch,s.repaired,s.unresolved])).toEqual([
      run.rail==="classic"?perfect:[220,20,0,160],perfect,perfect]);
  }
});

import {readReference,checkReference,nextRegister} from "./register.mjs";
const terms={...second.scope,order:"WC-38",due:second.due};
it("checks independent WooCommerce fields and the separately supplied checksum",async()=>{
  const text=JSON.stringify({...terms,format:"ssa-order/v1",network:"TESTNET",asset:"USDC",due:"60"});
  const fingerprint=Buffer.from(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text))).toString("hex");
  const record=await readReference(text,fingerprint);
  checkReference(record,terms);
  for(const field of ["order","account","memo","due","from","to"])
    expect(()=>checkReference(record,{...terms,[field]:"changed"})).toThrow(/differ/);
  await expect(readReference(text.replace("38","99"),fingerprint)).rejects.toThrow(/Checksum/);
});
it("guards separate files, repeat scans, missing claims and reused memos",()=>{
  const input={report:second.observed};
  const rows=nextRegister([],terms,second.observed,input);
  expect(nextRegister(rows,terms,second.observed,input)).toEqual(rows);
  const extra={...terms,order:"WC-99"};
  expect(()=>nextRegister(rows,extra,second.observed,input)).toThrow(/WC-38 and WC-99/);
  expect(()=>nextRegister(rows,extra,[],{report:[]})).toThrow(/Memo/);
  expect(()=>nextRegister(rows,{...terms,memo:"another"},[],{report:[]})).toThrow(/differs/);
  expect(nextRegister(rows,{...extra,memo:"another"},[],{report:[]})).toEqual(rows);
});

import {compareStore} from "./books.mjs";
import records from "../../fixtures/recorded/jury-shop/store-comparison.json" with {type:"json"};
it("rebuilds clean and swapped books for both still-pending orders",()=>{
  expect(records.map(r=>compareStore(r,reviewStatement).excess)).toEqual(["200000000","600000000"]);
  const changed=structuredClone(records[0]);
  changed.beforeScans[0].paid=true;
  expect(()=>compareStore(changed,reviewStatement)).toThrow();
});

import {handoff,verifyHandoff} from "./books.mjs";
it("separates the journal adjustment from the store excess and rejects edits",()=>{
  const packet=handoff(records[1],reviewStatement);
  expect(packet.accounting.adjustment).toBe("-400000000");
  expect(packet.store.excess).toBe("600000000");
  expect(verifyHandoff(JSON.stringify(packet),records[1],reviewStatement)).toEqual(packet);
  packet.store.excess="0";
  expect(()=>verifyHandoff(JSON.stringify(packet),records[1],reviewStatement)).toThrow();
});

import {updateRegister,validateResolution} from "./register.mjs";
it("holds both files until the reference owner explicitly rechecks every disputed receipt",async()=>{
  const verified=second.observed.map(r=>r.txHash+"#"+r.opIndex);
  const a={terms,verified,claims:[],resolve:null};
  const b={...a,terms:{...terms,order:"WC-99"}};
  for(const [first,last] of [[a,b],[b,a]]){
    const start=updateRegister([],[],first);
    const conflict=updateRegister(start.entries,[],last);
    for(const input of [a,b]){
      const retry=updateRegister(conflict.entries,structuredClone(conflict.holds),input);
      expect(retry.conflict.orders).toEqual(["WC-38","WC-99"]);
      expect(retry.holds).toHaveLength(1);
    }
    const resolve={source:"Recorded WooCommerce order"};
    await expect(validateResolution({...b,resolve},[second])).rejects.toThrow();
    await validateResolution({...a,resolve},[second]);
    expect(()=>updateRegister(conflict.entries,conflict.holds,{...a,resolve,verified:verified.slice(1)})).toThrow();
    const restored=updateRegister(conflict.entries,conflict.holds,{...a,resolve});
    expect(restored.holds).toEqual([]);
    expect(restored.entries.map(r=>r.order)).toEqual(["WC-38"]);
    expect(updateRegister(restored.entries,[],b).conflict).toBeTruthy();
  }
});
