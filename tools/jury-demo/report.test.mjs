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
