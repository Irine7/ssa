import {issuer} from "./mainnet-study.mjs";
import {createHash} from "node:crypto";
import {writeFile,rename,readFile} from "node:fs/promises";
import {setTimeout as delay} from "node:timers/promises";
import assert from "node:assert/strict";
const [file,mode]=process.argv.slice(2);
assert(file);
const source="https://horizon.stellar.org/";
async function get(path){
  for(let n=0;n<4;n++){
    const r=await fetch(source+path,{redirect:"error",signal:AbortSignal.timeout(20000)}).catch(()=>null);
    if(r?.ok)return r.json();
    if(r && r.status<500 && r.status!==429)throw Error("HTTP "+r.status);
    await delay(1000*Math.max(3*2**n,Number(r?.headers.get("retry-after"))||0));
  }
  throw Error("Provider unavailable");
}
const root=await get("");
assert.equal(root.network_passphrase,"Public Global Stellar Network ; September 2015");
const daily=mode==="daily",pages=daily?5:100;
const sample=mode==="resume"?JSON.parse(await readFile(file,"utf8")):{source,issuer,pages,windows:[]};
assert(sample.pages===pages && sample.source===source);
const empty=()=>({direct:0,firstPage:0,hashExtras:0,repeated:0,muxed:0,routeLoss:0});
const begin=Number(process.argv[4]??0),end=Number(process.argv[5]??25);
assert(Number.isInteger(begin) && Number.isInteger(end) && begin>=0 && end<=25 && begin<end);
for(let i=begin+sample.windows.length;i<(daily?1:end);i++){
  const start=daily?Number(root.history_latest_ledger)-1000:65900000+11000*i;
  let cursor=BigInt(start)<<32n;
  if(sample.windows.length)assert(cursor>BigInt(sample.windows.at(-1).cursor));
  const stats={start,records:0,xlm:empty(),circle:empty(),other:empty()};
  const seen=new Set(),routes=new Map(),digest=createHash("sha256");
  for(let page=0;page<pages;page++){
    const rows=(await get("payments?order=asc&limit=200&cursor="+cursor))._embedded.records;
    assert.equal(rows.length,200);
    for(const r of rows){
      assert(r.transaction_successful && BigInt(r.id)>cursor && /^[a-f0-9]{64}$/.test(r.transaction_hash));
      cursor=BigInt(r.id);stats.records++;
      stats.first??=r.created_at;stats.last=r.created_at;
      digest.update(r.id+":"+r.transaction_hash+"\n");
      if(r.type!=="payment")continue;
      const group=r.asset_type==="native"?"xlm":r.asset_code==="USDC"&&r.asset_issuer===issuer?"circle":"other";
      const s=stats[group],to=r.to_muxed||r.to;
      s.direct++;if(!page)s.firstPage++;if(r.to_muxed)s.muxed++;
      const asset=[r.asset_type,r.asset_code,r.asset_issuer];
      for(const [name,key] of [["hashExtras",[group,r.transaction_hash]],["repeated",[to,asset,r.amount]]]){
        const v=JSON.stringify(key);if(seen.has(v))s[name]++;seen.add(v);
      }
      const base=JSON.stringify([r.transaction_hash,r.to,asset,r.amount]);
      if(!routes.has(base))routes.set(base,new Set());
      const set=routes.get(base);
      if(set.size && !set.has(to))s.routeLoss++;
      set.add(to);
    }
    await delay(250);
  }
  sample.windows.push({...stats,cursor:String(cursor),sha256:digest.digest("hex")});
  await writeFile(file+".tmp",JSON.stringify(sample,null,2)+"\n");await rename(file+".tmp",file);
  console.log("Sample",i+1,stats.records,stats.circle.direct);
}
