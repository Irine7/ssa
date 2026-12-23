// Separate read-only research. Do not feed public-network data into Testnet settlement.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const base="https://horizon.stellar.org/";
const starts=Array.from({length:15},(_,i)=>66010000+i*10000);
export const issuer="GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
export function usdcStats(rows){
  const tagged=rows.filter(r=>r.type==="payment" && r.asset_code==="USDC");
  const circle=tagged.filter(r=>r.asset_type==="credit_alphanum4" && r.asset_issuer===issuer);
  const seen=new Map();
  let sameRecipient=null;
  for(const row of circle){
    const key=row.transaction_hash+":"+(row.to_muxed||row.to);
    const prev=seen.get(key);
    if(prev && !sameRecipient)sameRecipient={hash:row.transaction_hash,ids:[prev.id,row.id],amounts:[prev.amount,row.amount]};
    seen.set(key,row);
  }
  return {codeOnly:tagged.length,otherIssuers:tagged.length-circle.length,circle:measure(circle),sameRecipient};
}

async function read(path){
  const res=await fetch(base+path,{method:"GET",redirect:"error",signal:AbortSignal.timeout(20000)});
  if(!res.ok)throw Error("Horizon HTTP "+res.status);
  return res.json();
}
export function measure(rows){
  const hashes=new Map(),destinations=new Set(),equal=new Map(),digest=createHash("sha256");
  let payments=0,repeatedRecipient=0,repeatedAmount=0,example=null,equalExample=null;
  for(const row of rows){
    const {id,transaction_hash:hash}=row;
    assert.equal(row.transaction_successful,true);
    assert.match(hash,/^[a-f0-9]{64}$/);
    digest.update(JSON.stringify([id,hash,row.type])+"\n");
    if(row.type!=="payment")continue;
    assert.ok(row.to && row.amount && (row.asset_type==="native" || (row.asset_code && row.asset_issuer)));
    payments++;
    if(!example && hashes.has(hash))example={hash,operations:[hashes.get(hash),id]};
    hashes.set(hash,id);
    const recipient=JSON.stringify([hash,row.to_muxed||row.to,row.asset_type,row.asset_code,row.asset_issuer]);
    if(destinations.has(recipient))repeatedRecipient++;
    destinations.add(recipient);
    const amount=recipient+"|"+row.amount;
    if(equal.has(amount)){
      repeatedAmount++;
      equalExample??={hash,operations:[equal.get(amount),id]};
    }
    equal.set(amount,id);
  }
  return {records:rows.length,payments,hashes:hashes.size,hashOnlyOmissions:payments-hashes.size,
    repeatedRecipient,repeatedAmount,example,equalExample,orderedIdDigest:digest.digest("hex")};
}
export async function windowAt(start,get=read,pages=10){
  const rows=[];
  let cursor=BigInt(start)<<32n;
  for(let page=0;page<pages;page++){
    const data=await get("payments?order=asc&limit=200&cursor="+cursor);
    const batch=data._embedded.records;
    assert.equal(batch.length,200,"Incomplete research sample");
    for(const row of batch){
      assert.ok(row.paging_token===row.id && /^\d+$/.test(row.id) && BigInt(row.id)>cursor,"Invalid payment cursor");
      cursor=BigInt(row.id);
      rows.push(row);
    }
  }
  return {start,first:rows[0].created_at,last:rows.at(-1).created_at,lastCursor:String(cursor),...measure(rows),...usdcStats(rows)};
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  assert.equal((await read("")).network_passphrase,"Public Global Stellar Network ; September 2015");
  const windows=[];
  for(const start of starts){
    if(windows.length)assert.ok(BigInt(windows.at(-1).lastCursor)<(BigInt(start)<<32n));
    windows.push(await windowAt(start));
  }
  const result={format:"ssa-mainnet-study/v2",issuer,source:base+"payments",windows};
  if(process.argv[2]==="--verify"){
    const saved=await readFile(new URL("../../fixtures/recorded/jury-shop/mainnet-v2.json",import.meta.url),"utf8");
    assert.deepEqual(result,JSON.parse(saved));
  }
  console.log(JSON.stringify(result,null,2));
}
