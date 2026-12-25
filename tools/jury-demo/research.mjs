// Public Horizon GET only. No raw memos, accounts or transaction bodies are written.
import {createHash} from "node:crypto";
import {setTimeout as delay} from "node:timers/promises";
import {writeFile} from "node:fs/promises";
import assert from "node:assert/strict";
import {issuer} from "./mainnet-study.mjs";
const host="https://horizon.stellar.org/";
const [file,mode]=process.argv.slice(2);
assert(file);
async function get(path){
  for(let tries=0;tries<5;tries++){
    const r=await fetch(host+path,{method:"GET",redirect:"error",signal:AbortSignal.timeout(30000)}).catch(()=>null);
    if(r?.ok)return r.json();
    if(r && r.status<500 && r.status!==429)throw Error("HTTP "+r.status);
    await delay(Math.max(Number(r?.headers.get("retry-after"))||0,5*2**tries)*1000);
  }
  throw Error("Incomplete window");
}
const root=await get("");
assert.equal(root.network_passphrase,"Public Global Stellar Network ; September 2015");
const starts=mode==="daily"?[Number(root.history_latest_ledger)-1000]:Array.from({length:20},(_,i)=>65900000+i*13000);
const windows=[];
const pages=mode==="daily"?10:25;
for(const start of starts){
  const digest=createHash("sha256");
  let cursor=BigInt(start)<<32n;
  if(windows.length)assert(cursor>BigInt(windows.at(-1).cursor));
  const sets=new Map();
  const stats={start,records:0,direct:0,missingMemo:0,muxed:0,circle:0,otherUSDC:0};
  for(let page=0;page<pages;page++){
    const before=Date.now();
    const batch=(await get("payments?order=asc&limit=200&join=transactions&cursor="+cursor))._embedded.records;
    assert.equal(batch.length,200);
    for(const r of batch){
      assert(r.transaction_successful && BigInt(r.id)>cursor && r.transaction?.hash===r.transaction_hash);
      cursor=BigInt(r.id);stats.records++;
      stats.first??=r.created_at;stats.last=r.created_at;
      digest.update(r.id+":"+r.transaction_hash+"\n");
      if(r.type!=="payment")continue;
      stats.direct++;
      const tx=r.transaction_hash, to=r.to_muxed||r.to, asset=[r.asset_type,r.asset_code,r.asset_issuer];
      if(r.to_muxed)stats.muxed++;
      const memo=r.transaction.memo_type==="none"?null:[r.transaction.memo_type,r.transaction.memo];
      if(!memo)stats.missingMemo++;
      const circle=r.asset_code==="USDC"&&r.asset_issuer===issuer;
      if(r.asset_code==="USDC")stats[circle?"circle":"otherUSDC"]++;
      const keys={hash:[tx],hashRecipient:[tx,to],hashAmount:[tx,r.amount],hashRecipientAssetAmount:[tx,to,asset,r.amount],
        recipientAssetAmount:[to,asset,r.amount],operation:[r.id]};
      if(memo)keys.recipientAssetMemoAmount=[to,asset,memo,r.amount];
      if(circle)keys.circleExact=[tx,to,asset,r.amount];
      for(const [name,key] of Object.entries(keys)){
        const set=sets.get(name)??new Set();
        const value=JSON.stringify(key);
        stats[name]??=0;
        if(set.has(value)){stats[name]++;if(name==="hash")stats.example??=tx;}
        set.add(value);sets.set(name,set);
      }
    }
    await delay(Math.max(0,1100-(Date.now()-before)));
  }
  windows.push({...stats,cursor:String(cursor),sha256:digest.digest("hex")});
  console.log(windows.length,start,stats.direct);
  await writeFile(file,JSON.stringify({network:"PUBLIC_READ_ONLY",source:host+"payments",pages,issuer,windows},null,2)+"\n");
}
