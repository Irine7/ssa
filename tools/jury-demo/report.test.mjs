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

import {statement,readCase,readJournal} from "./books.mjs";
import books from "../../fixtures/recorded/jury-shop/books.json" with {type:"json"};
describe("Store-defined interval and hledger imports",()=>{
  const text=books.delayed.journal;
  it("detects the delayed insertion and rechecks the copy",()=>{
    const check=readCase(books,reviewStatement);
    expect(check.changes.map(c=>c.action)).toEqual(["REMOVE_DUPLICATE","ADD_MISSING"]);
    expect(check.orderDifference).toBe("200000000");
    expect(readJournal(text.replaceAll("\n","\r\n"),"WC-36")).toHaveLength(3);
  });
  it("selects different order IDs and amounts from balanced multi-order books",()=>{
    const other=books.control.journal.replaceAll("WC-36","A-10").replaceAll("60.0000000","61.2");
    const report=statement(text+other,"A-10","17","20").report;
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
