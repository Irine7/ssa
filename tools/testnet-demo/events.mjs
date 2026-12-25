// Fixed, end-exclusive PUBLIC ledger range. No wallet access or transaction submission.
import {Asset,Networks,nativeToScVal,scValToNative,xdr} from "@stellar/stellar-sdk";
import {createHash} from "node:crypto";
import {writeFile} from "node:fs/promises";
import assert from "node:assert/strict";
import {issuer} from "../jury-demo/mainnet-study.mjs";
const endpoint="https://mainnet.sorobanrpc.com";
async function query(method,params={}){
  const res=await fetch(endpoint,{method:"POST",redirect:"error",signal:AbortSignal.timeout(20000),
    headers:{"Content-Type":"application/json"},body:JSON.stringify({method,jsonrpc:"2.0",id:1,params})});
  const data=await res.json();
  assert(res.ok && data.result,JSON.stringify(data.error));
  return data.result;
}
assert.equal((await query("getNetwork")).passphrase,Networks.PUBLIC);
const contract=(process.argv[4]==="xlm"?Asset.native():new Asset("USDC",issuer)).contractId(Networks.PUBLIC);
const flows=new Map(),counts=new Map();
function accumulate(hash,account,delta){
  const key=hash+"#"+account;
  const row=flows.get(key)??{incoming:0n,outgoing:0n};
  if(delta>0n)row.incoming+=delta;else row.outgoing-=delta;
  flows.set(key,row);
}
const decode=value=>scValToNative(xdr.ScVal.fromXdr(value,"base64"));
const topic=nativeToScVal("transfer",{type:"symbol"}).toXdr("base64");
const seen=new Set(),hashes=new Set(),ops=new Set(),digest=createHash("sha256");
async function scan(startLedger,endLedger){
  const {events,latestLedger}=await query("getEvents",{startLedger,endLedger,filters:[
    {type:"contract",contractIds:[contract],topics:[[topic,"**"]]}],pagination:{limit:1000}});
  assert(latestLedger>=endLedger-1 && events.length<=1000);
  if(events.length===1000){
    assert(endLedger-startLedger>1,"Overflow in a single ledger");
    const mid=Math.floor((startLedger+endLedger)/2);
    await scan(startLedger,mid);await scan(mid,endLedger);
    return;
  }
  for(const e of events){
    assert(e.ledger>=startLedger && e.ledger<endLedger && e.contractId===contract && e.topic[0]===topic && e.id && !seen.has(e.id));
    assert(/^[a-f0-9]{64}$/.test(e.txHash) && Number.isInteger(e.operationIndex));
    const op=e.txHash+"#"+e.operationIndex;
    seen.add(e.id);hashes.add(e.txHash);ops.add(op);
    counts.set(op,(counts.get(op)??0)+1);
    const amount=decode(e.value),units=amount.amount??amount;
    const from=decode(e.topic[1]),to=decode(e.topic[2]);
    assert(typeof units==="bigint" && units>=0n && typeof from==="string" && typeof to==="string");
    accumulate(e.txHash,from,-units);
    accumulate(e.txHash,to,units);
    digest.update(e.id+":"+e.txHash+"\n");
  }
}
const end=process.argv[3]==="daily"?(await query("getLatestLedger")).sequence-10:66184300;
await scan(end-100,end);
const result={network:"PUBLIC_READ_ONLY",endpoint,contract,start:end-100,endExclusive:end,events:seen.size,
  uniqueHashes:hashes.size,uniqueOperations:ops.size,sha256:digest.digest("hex"),
  multiEventOperations:[...counts.values()].filter(n=>n>1).length,
  accountTransactionPairs:flows.size,
  twoWay:[...flows.values()].filter(r=>r.incoming>0n && r.outgoing>0n).length,
  offsetToZero:[...flows.values()].filter(r=>r.incoming>0n && r.incoming===r.outgoing).length};
console.log(result);
await writeFile(process.argv[2],JSON.stringify(result,null,2)+"\n");
