import {decimal} from "./report.mjs";

const sameTerms=(a,b)=>a.order===b.order && a.account===b.account && a.memo===b.memo && a.due===b.due;
export async function readReference(text,fingerprint){
  if(text.length>4096 || !/^[a-f0-9]{64}$/.test(fingerprint))throw Error("Copy the full checksum from the order in WooCommerce.");
  const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text)));
  if(Array.from(digest,x=>x.toString(16).padStart(2,"0")).join("")!==fingerprint)
    throw Error("Checksum differs from WooCommerce. Get the original order record.");
  const r=JSON.parse(text);
  if(r?.format!=="ssa-order/v1" || r.network!=="TESTNET" || r.asset!=="USDC" ||
     ![r.order,r.account,r.memo,r.due].every(x=>typeof x==="string") ||
     !/^WC-[1-9]\d{0,16}$/.test(r.order) || !/^G[A-Z2-7]{55}$/.test(r.account) ||
     !/^[a-f0-9]{24}$/.test(r.memo) || !decimal(r.due) || !Number.isSafeInteger(r.from) ||
     !Number.isSafeInteger(r.to) || r.from<1 || r.to<r.from || r.to-r.from>=100)
    throw Error("Expected a WooCommerce USDC Testnet order with 1 to 100 ledgers.");
  return {order:r.order,account:r.account,memo:r.memo,from:r.from,to:r.to,due:decimal(r.due),source:"WooCommerce checksum",fingerprint};
}
export function checkReference(reference,terms){
  if(reference && (!sameTerms(reference,terms)||reference.from!==terms.from||reference.to!==terms.to))
    throw Error("Order details differ from "+reference.order+". Load its original store record or switch to manual review.");
}
const receipt=r=>r.txHash+"#"+r.opIndex;
export function nextRegister(entries,terms,observed,data){
  const current={order:terms.order,account:terms.account,due:terms.due,memo:terms.memo};
  const verified=observed.map(receipt);
  const claims=new Map(data.claims??data.report.map(row=>[receipt(row),current.order]));
  for(const key of verified)claims.set(key,current.order);
  let existing;
  for(const row of entries){
    for(const key of row.keys){
      const other=claims.get(key);
      if(other && other!==row.order)throw Error("Shared receipt across files. "+row.order+" and "+other+" use "+key+". Keep both orders open.");
    }
    if(row.account!==current.account)continue;
    if(row.memo===current.memo && row.order!==current.order)
      throw Error("Memo is already linked to "+row.order+". Hold "+current.order+" and compare the store records.");
    if(row.order===current.order){
      if(!sameTerms(row,current))throw Error("Stored amount or memo differs for "+row.order+". Keep open.");
      existing=row;
    }
  }
  if(!verified.length)return entries;
  const keys=[...new Set([...(existing?.keys??[]),...verified])];
  if(keys.length>5000 || (!existing && entries.length>=500))throw Error("Browser register full. Keep open.");
  return [...entries.filter(r=>r!==existing),{...current,keys}];
}

// IndexedDB serializes read/compare/write across tabs on this origin.
export async function register(terms,observed,data,active){
  if(!globalThis.indexedDB)throw Error("Browser storage unavailable. Cross-file checks require IndexedDB.");
  const db=await new Promise((resolve,reject)=>{
    const req=indexedDB.open("ssa-classic-testnet-v1",1);
    req.onupgradeneeded=()=>req.result.createObjectStore("register");
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(Error("Cannot open the local register. Keep open."));
  });
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("register","readwrite");
    const store=tx.objectStore("register");
    const req=store.get("orders");
    let problem,summary;
    tx.onabort=()=>{db.close();reject(problem??Error("Register update failed. Keep open."));};
    tx.oncomplete=()=>{db.close();resolve(summary);};
    req.onsuccess=()=>{
      try{
        if(!active())throw Error("Inputs changed.");
        const entries=nextRegister(req.result??[],terms,observed,data);
        summary={orders:entries.length,receipts:entries.reduce((n,r)=>n+r.keys.length,0)};
        store.put(entries,"orders");
      }catch(e){problem=e;tx.abort();}
    };
  });
}
