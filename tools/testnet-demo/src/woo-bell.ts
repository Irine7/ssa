import {execFileSync} from "node:child_process";
import assert from "node:assert/strict";
import {Address,nativeToScVal} from "@stellar/stellar-sdk";
import {decodeOrders,wooDestination,type BellCase} from "../../../packages/stellar/src/bell.ts";
import {lookup,usdc} from "../../../packages/stellar/src/inspector.ts";

export function shop<T>(action:string,contract:string,fields:object={}):T{
  if(!/^ssa-woo-[a-f0-9]{12}$/.test(process.env.COMPOSE_PROJECT_NAME??""))throw Error("SANDBOX_REQUIRED");
  const raw=execFileSync("docker",["compose","exec","-T","shop","php","-d","memory_limit=512M","/opt/ssa/bridge.php"],
    {encoding:"utf8",timeout:90000,input:JSON.stringify({action,contract,...fields})});
  const result=raw.split("\n").find(line=>line.startsWith("SSA_RESULT "));
  if(!result)throw Error("NO_WOO_RESPONSE");
  return JSON.parse(result.slice(11));
}
export async function invoices(contract:string,count=20,varied=false){
  for(const action of ["install","activate","plugin"])
    assert.deepEqual(Object.values(shop<object>(action,contract,{hpos:process.env.SSA_HPOS==="1"})),[true]);
  const refs=shop<{text:string;digest:string}[]>("new-invoices",contract,{count,varied});
  assert.equal(refs.length,count);
  return Promise.all(refs.map(async ({text,digest})=>{
    const {order,address,due}=await wooDestination(text,digest);
    return {id:order.slice(3),address,due,item:order,fingerprint:digest};
  }));
}

export async function discover(recipient:string,start:number,end:number){
  const events=new Map<string,number>();
  // Fixed ledger slices. Split full pages instead of advancing a cursor past the requested window.
  async function scan(from:number,to:number){
    const params={startLedger:from,endLedger:to+1,pagination:{limit:100},filters:[{type:"contract",contractIds:[usdc],
      topics:[[nativeToScVal("transfer",{type:"symbol"}).toXdr("base64"),"*",Address.fromString(recipient).toScVal().toXdr("base64"),"**"]]}]};
    const response=await fetch("https://soroban-testnet.stellar.org",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({jsonrpc:"2.0",id:1,method:"getEvents",params}),signal:AbortSignal.timeout(15000)});
    const {result}=await response.json() as {result?:{latestLedger:number;events:{txHash:string;ledger:number}[]}};
    if(!response.ok || !result || !(result.latestLedger>=to) || !Array.isArray(result.events))throw Error("INCOMPLETE_WINDOW");
    if(result.events.length>=100){
      if(from===to)throw Error("LEDGER_OVERFLOW");
      const mid=Math.floor((from+to)/2);
      await scan(from,mid);
      await scan(mid+1,to);
      return;
    }
    for(const event of result.events){
      if(!(event.ledger>=from && event.ledger<=to) || events.has(event.txHash))throw Error("AMBIGUOUS_EVENT");
      events.set(event.txHash,event.ledger);
    }
  }
  for(let i=start;i<=end;i+=500)await scan(i,Math.min(end,i+499));
  const receipts=[];
  for(const [hash,ledger] of events){
    const r=await lookup(hash);
    assert.equal(r.ledger,ledger);
    receipts.push(r);
  }
  return receipts;
}

export function record(data:BellCase,start:number,end:number){
  const {rows,transfers}=decodeOrders(data);
  const windows=rows.map(({id,address,due})=>{
    const fingerprint=(data.orders.find(o=>o.id===id) as {fingerprint?:string})?.fingerprint;
    const events=Object.fromEntries(transfers.filter(t=>t.actual===id).map(t=>[t.hash+"#0#"+t.event,t.units]));
    return {id,address,due,events,fingerprint,start,end,network:"TESTNET"};
  });
  const result=shop<{id:number;result:string;received:string;status:string;paid:boolean;notes:number}[]>("store-windows",data.recipient,{windows});
  assert.equal(result.length,windows.length);
  for(const [i,state] of result.entries()){
    const row=rows[i]!;
    assert.equal(String(state.id),row.id);
    assert.equal(state.paid,false);
    assert.equal(state.status,"pending");
    assert.equal(state.result,row.received===BigInt(row.due)?"EXACT":row.received>BigInt(row.due)?"OVERPAYMENT":row.received?"PARTIAL":"UNPAID");
    assert.equal(BigInt(state.received.replace(".","")),row.received);
  }
  return result;
}
