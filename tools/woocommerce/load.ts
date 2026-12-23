import {createHash} from "node:crypto";
import assert from "node:assert/strict";
import {formatAmount,parseAmount} from "../../packages/domain/src/money.ts";
import {reviewStatement, type ObservedEntry} from "../../packages/domain/src/reconcile-window.ts";
import type mock from "./horizon-test.json";

type Op = typeof mock.ops._embedded.records[number];
type Row = {ledger:number;paging_token:string;memo_type:string;hash:string;memo:string;successful:boolean;operation_count:number};
type Run = {phase:string;calls:{pages:number;roots:number;operations:number};ms:number;results:unknown[][]};
type Result = {woocommerce:string;php:string;runs:Run[]};
const phases = ["separate","batch","repeat","gap","recovery","staggeredSeparate","staggered","late","lateRepeat","wrongIssuer"];
const issuer="GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

export function loadFixture(sample:typeof mock){
  const plans=Array.from({length:20},(_,i)=>[[],["60"],["100"],["60","40"],["60","40","20"]][i%5]!);
  const starts=plans.map((_,i)=>100+7*i);
  const transactions:Row[]=[];
  const operations:Record<string,Op[]>={};
  function add(i:number,amount:string,other=false){
    const n=transactions.length,ledger=100+Math.floor(n/10);
    const hash=createHash("sha256").update("ssa-synthetic-"+n).digest("hex");
    transactions.push({...sample.tx,ledger,hash,memo:"load-"+i,paging_token:String((BigInt(ledger)<<32n)+BigInt((n%10+1)*4096))});
    const base=sample.ops._embedded.records[0]!;
    operations[hash]=[{...base,id:String(n),transaction_hash:hash,amount:formatAmount(parseAmount(amount)),to:other?base.from:sample.account}];
  }
  // Twenty early receipts count only for the common start, except order 0.
  for(let i=0;i<20;i++)add(i,"1");
  while(transactions.length<2971){
    const n=transactions.length;
    transactions.push({...sample.tx,hash:createHash("sha256").update("filler"+n).digest("hex"),memo:"unrelated",ledger:100+Math.floor(n/10),
      paging_token:String((BigInt(100+Math.floor(n/10))<<32n)+BigInt((n%10+1)*4096))});
  }
  add(0,"5",true);
  plans.forEach((plan,i)=>plan.forEach(v=>add(i,v)));
  assert.equal(transactions.length,3000);
  add(2,"20");
  const last=transactions.at(-1)!.hash;
  const variant={...operations[last]![0]!,asset_issuer:sample.account};
  return {starts,transactions,operations,phases,account:sample.account,variant};
}

export function checkLoad(input:ReturnType<typeof loadFixture>,response:Result){
  const {transactions,operations,starts,account}=input;
  assert.deepEqual(response.runs.map(r=>r.phase),phases);
  const runs=response.runs.map(({results,...run},index)=>{
    const staggered=index>=5,late=index>=7;
    const expected=starts.map((start,i)=>{
      const observed:ObservedEntry[]=[];
      let complete=run.phase!=="gap";
      for(const tx of transactions){
        if(tx.ledger<(staggered?start:100) || tx.ledger>(late?400:399) || tx.memo_type!=="text" || tx.memo!=="load-"+i)continue;
        const ops=run.phase==="wrongIssuer" && tx.hash===input.variant.transaction_hash ? [input.variant] : operations[tx.hash]!;
        assert(tx.successful && ops.length===tx.operation_count);
        for(const [opIndex,op] of ops.entries()){
          assert(op.type==="payment" && op.transaction_hash===tx.hash && op.transaction_successful);
          if(op.to!==account)continue;
          if(op.asset_issuer!==issuer || op.asset_type!=="credit_alphanum4" || op.asset_code!=="USDC" ||
             op.source_account!==op.from || op.from===account || op.from===issuer)complete=false;
          observed.push({txHash:tx.hash,opIndex,units:String(parseAmount(op.amount)),ledger:tx.ledger,rail:"classic",disposition:"ACCEPTED"});
        }
      }
      const {result,orderDifference}=reviewStatement([],observed,complete,"1000000000");
      if(orderDifference===null)return ["INCONCLUSIVE","","pending",[]];
      const total=BigInt(result.observedUnits);
      const status=!total?"WAITING":BigInt(orderDifference)<0n?"PARTIAL":orderDifference==="0"?"EXACT":"OVERPAYMENT";
      return [status,formatAmount(total),"pending",!observed.length?[]:Object.fromEntries(observed.map(o=>[o.txHash+"#"+o.opIndex,formatAmount(BigInt(o.units))]))];
    });
    assert.deepEqual(results,expected,run.phase);
    return {...run,orders:results.length,matched:results.length,inconclusive:results.filter(r=>r[0]==="INCONCLUSIVE").length,
      operationDigest:createHash("sha256").update(JSON.stringify(results)).digest("hex"),order2:results[2]!.slice(0,3)};
  });
  assert.equal(runs[0]!.calls.pages,2020);
  assert.equal(runs[1]!.calls.pages,101);
  for(const [a,b] of [[0,1],[1,2],[1,4],[5,6],[7,8]] as const)assert.equal(runs[a]!.operationDigest,runs[b]!.operationDigest);
  assert.equal(runs[6]!.order2[0],"EXACT");
  assert.equal(runs[7]!.order2[0],"OVERPAYMENT");
  assert.equal(runs[9]!.inconclusive,1);
  return {format:"ssa-woo-load/v2",source:"SYNTHETIC_HORIZON_IN_WORDPRESS",woocommerce:response.woocommerce,php:response.php,
    transactions:3000,lateTransactions:1,accountCount:1,starts,runs};
}
export type LoadResult=Result;
