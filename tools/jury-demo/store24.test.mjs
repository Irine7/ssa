import {test,expect} from "vitest";
import {gunzipSync} from "node:zlib";
import {readFileSync} from "node:fs";
import {movementRecords,scope} from "../../packages/stellar/src/recover.mjs";
import {columns,readTerms,discoverStore,movements} from "../../packages/stellar/src/store24.ts";
import {network,circle} from "../../packages/stellar/src/inspector.ts";
const data=JSON.parse(gunzipSync(readFileSync("fixtures/recorded/jury-shop/merchant.json.gz")));
const terms=data.orders.map(o=>[o.item,o.id,data.source,o.address,"1","USDC",circle.getIssuer(),data.contract,data.merchant,"1","pending",scope.first,scope.last].join(","));
const csv=columns+"\n"+terms.join("\n");
const store=readTerms(csv);
test("variable registry, CSV/JSON, replay and bounds",()=>{
  expect(readTerms(columns+"\n"+terms[2]).rows).toHaveLength(1);
  expect(readTerms(JSON.stringify(store.rows.map(({due,...o})=>o)))).toEqual(store);
  const receipts=movementRecords(data);
  expect(movements(store,[...receipts,...receipts].reverse())).toHaveLength(125);
  for(const bad of [csv+"\n"+terms[0],csv.replace(",1,USDC",",0,USDC"),csv.replace("USDC","EUR"),csv.replace(data.source,data.merchant)])expect(()=>readTerms(bad)).toThrow();
});
test("split full pages, refuse missing and overflowing pages",async()=>{
  let pages=0;
  const rpc={call:async(method,p)=>method==="getNetwork"?{passphrase:network}:method==="getHealth"?{status:"healthy",oldestLedger:1,latestLedger:scope.last}:
    {latestLedger:scope.last,events:++pages===1?Array(100):[]}};
  expect(await discoverStore(store,rpc)).toEqual([]);
  expect(pages).toBe(4);
  pages=0;
  await expect(discoverStore({...store,first:store.last},rpc)).rejects.toThrow("overflow");
  await expect(discoverStore(store,{call:async m=>m==="getEvents"?{}:rpc.call(m)})).rejects.toThrow("Missing");
});
import {settle24} from "../../packages/domain/src/settlement24.ts";
test("partial return, finality, duplication and stray funds",()=>{
  const terms=[{invoice_id:"1",due:"10",status:"pending"}];
  const pay={hash:"a",event:0,kind:"DEPOSIT",units:"6",part:0,id:"1"};
  const exit={hash:"b",event:0,kind:"REFUNDED",units:"6",id:"1"};
  const state=(...events)=>settle24(terms,events,true).rows[0];
  expect(state(pay,pay,exit)).toMatchObject({state:"PARTIAL_PAYMENT_REFUNDED",balance:"0",review:false});
  expect(state(pay,{...exit,units:"10"}).state).toBe("CONFLICT");
  expect(state(pay,{...exit,kind:"SETTLED"}).state).toBe("CONFLICT");
  expect(state(pay,exit,{...pay,hash:"c"}).state).toBe("CONFLICT");
  expect(state({...pay,units:"10"},{...exit,kind:"SETTLED",units:"10"},{...pay,hash:"c",id:"",kind:"UNASSIGNED"}).review).toBe(false);
  expect(state({...pay,units:"11"}).state).toBe("OVERPAID");
  expect(settle24(terms,[pay],false).rows[0].state).toBe("INCOMPLETE");
  expect(()=>state(pay,{...pay,units:"4"})).toThrow();
});
import {legacyStore,checkStore,compareInputs,seal,unseal,summarize} from "./store24.mjs";
test("portable archive, checksum and held returns",async()=>{
  const {terms,receipts}=await legacyStore(data);
  const a=await seal(terms,receipts);
  const b=await unseal(a);
  const result=await checkStore(b.terms,b.receipts);
  expect(summarize(result,true).rows.filter(o=>o.review)).toHaveLength(49);
  expect(()=>compareInputs(receipts.slice(1),receipts)).toThrow();
  await expect(unseal({...a,payload:a.payload.replace("WC-10","WC-11")})).rejects.toThrow();
});
import {journalHeader,journalLine,journalDifferences} from "./store24.mjs";
test("move a real refund without changing totals or repeat one event",()=>{
  const events=movements(store,movementRecords(data));
  const csv=[journalHeader,...events.map(journalLine)].join("\n");
  expect(journalDifferences(events,csv).size).toBe(0);
  expect([...journalDifferences(events,csv.replace(/^59,(.*REFUNDED)/m,"58,$1"))].sort()).toEqual(["58","59"]);
  expect(journalDifferences(events,csv+"\n"+journalLine(events[0])).size).toBe(1);
});
import {recorded24} from "./store24.mjs";
test("five public keys, registered amounts and partial refunds are bound to their actual exits",async()=>{
  const d=JSON.parse(gunzipSync(readFileSync("fixtures/recorded/jury-shop/store24.json.gz")));
  const {rows}=await recorded24(d);
  expect(new Set(d.orders.map(r=>r.payer)).size).toBe(5);
  expect(rows.filter(r=>r.state==="PARTIAL_PAYMENT_REFUNDED")).toHaveLength(5);
  expect(rows.filter(r=>r.state==="REFUNDED")).toHaveLength(1);
  expect(rows.every(r=>r.balance==="0")).toBe(true);
  for(const mutate of [x=>x.orders[0].payer=x.orders.at(-1).payer,x=>x.orders[0].due="3",x=>delete x.journal["refund-0"],x=>x.states[0].release="SETTLED"]){
    const altered=structuredClone(d);mutate(altered);
    await expect(recorded24(altered)).rejects.toThrow();
  }
});
import {LedgerAuditError} from "../../packages/stellar/src/ledger-audit.ts";
test("one bounded retry on an interrupted read, none for conflicting data",async()=>{
  for(const [code,limit] of [["TIME_LIMIT",2],["PROVIDER_UNAVAILABLE",2],["TRANSACTION_CONFLICT",1],["RATE_LIMITED",1]]){
    let calls=0;
    const rpc={ensureTime(){},async call(){calls++;throw new LedgerAuditError(code);}};
    await expect(discoverStore(store,rpc)).rejects.toThrow(code);
    expect(calls).toBe(limit);
  }
});
import {parseEvidenceJson} from "../../packages/contracts/src/canonical-json.ts";
test("large evidence strings keep escaped separators and duplicate key checks",()=>{
  const text='a:"'.repeat(100000);
  expect(parseEvidenceJson(JSON.stringify({text})).text).toBe(text);
  const registry=JSON.stringify(store.rows.map(({due,...o})=>o));
  expect(()=>readTerms(registry.replace('{"order_id"', '{"order_id":"extra","order_id"'))).toThrow("DUPLICATE_JSON_KEYS");
});
import {usdc,decodeReceipt} from "../../packages/stellar/src/inspector.ts";
test("bounded reads preserve event page order even when the first reply arrives last",async()=>{
  const inputs=movementRecords(data).filter(r=>decodeReceipt(r).moves.length===1).slice(0,7);
  expect(inputs).toHaveLength(7);
  const events=inputs.map((r,i)=>({id:String(i),contractId:usdc,ledger:r.ledger,txHash:r.txHash}));
  let pages=0,active=0,peak=0;
  const rpc={async call(method,p){
    if(method==="getNetwork")return {passphrase:network};
    if(method==="getHealth")return {status:"healthy",oldestLedger:1,latestLedger:scope.last};
    if(method==="getEvents")return {latestLedger:scope.last,events:pages++?[]:events};
    peak=Math.max(peak,++active);
    if(p.hash===inputs[0].txHash)await new Promise(resolve=>setTimeout(resolve,30));
    else await Promise.resolve();
    active--;
    return inputs.find(r=>r.txHash===p.hash);
  }};
  const progress=[];
  expect(await discoverStore(store,rpc,n=>progress.push(n))).toEqual(inputs);
  expect(peak).toBe(4);
  expect(progress).toEqual([1,2,3,4,5,6,7]);
});
