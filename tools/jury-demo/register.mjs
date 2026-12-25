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
  return {order:r.order,account:r.account,memo:r.memo,from:r.from,to:r.to,due:decimal(r.due),source:"WooCommerce checksum",fingerprint,text};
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

// A dispute is a durable result, not a transaction error. Keep v1 order rows intact.
export function updateRegister(entries,holds,request){
  const {terms,verified,claims,resolve}=request;
  const {account,order,memo}=terms;
  const relevant=h=>h.account===account && h.orders.includes(order);
  if(request.statusOnly)return {entries,holds,conflict:holds.find(relevant)};
  const disputes=holds.filter(relevant);
  const matches=new Set(verified);
  const owned=new Map(claims);
  for(const key of verified)owned.set(key,order);
  if(resolve){
    if(!disputes.length || !matches.size || disputes.some(h=>!h.keys.length || h.keys.some(k=>!matches.has(k))))
      throw Error("The confirmed order must cover every disputed receipt. Keep both orders open.");
    const rivals=new Set(disputes.flatMap(h=>h.orders).filter(id=>id!==order));
    entries=entries.flatMap(row=>{
      if(row.account!==account || !rivals.has(row.order))return [row];
      const keys=row.keys.filter(k=>!matches.has(k));
      if(keys.length && row.memo===memo)throw Error("Other receipts still use this memo. Review the full store interval.");
      return keys.length?[{...row,keys}]:[];
    });
    holds=holds.filter(h=>!relevant(h));
  }
  for(const row of entries){
    if(row.account!==account)continue;
    const owners=new Set(row.keys.map(k=>owned.get(k)).filter(id=>id && id!==row.order));
    if(row.memo===memo && row.order!==order)owners.add(order);
    for(const other of owners){
      const orders=[row.order,other].sort();
      const keys=row.keys.filter(k=>owned.get(k)===other || (row.memo===memo && other===order));
      const prior=holds.find(h=>h.account===account && h.orders[0]===orders[0] && h.orders[1]===orders[1]);
      if(prior)prior.keys=[...new Set([...prior.keys,...keys])];
      else holds.push({account,orders,keys});
    }
  }
  if(holds.length>1000)throw Error("Register full. Keep open.");
  const conflict=holds.find(relevant);
  if(conflict){
    if(resolve)throw Error("Conflicting claims remain. Keep both orders open.");
    return {entries,holds,conflict};
  }
  const rows=verified.map(key=>{
    const [txHash,opIndex]=key.split("#");
    return {txHash,opIndex};
  });
  const result=nextRegister(entries,terms,rows,{claims});
  return {entries:result,holds};
}

const local=()=>document.documentElement.dataset.register==="postgres";
const channel=typeof window!=="undefined" && "BroadcastChannel" in window?new BroadcastChannel("ssa-receipts"):null;
export function onDispute(notify){
  if(channel)channel.onmessage=e=>notify(e.data);
}
async function browserUpdate(request,active){
  if(!globalThis.indexedDB)throw Error("Local storage unavailable. Keep open.");
  const db=await new Promise((resolve,reject)=>{
    const req=indexedDB.open("ssa-classic-testnet-v1",1);
    req.onupgradeneeded=()=>req.result.createObjectStore("register");
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(Error("Cannot open the local register. Keep open."));
  });
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("register","readwrite");
    const store=tx.objectStore("register");
    const rows=store.get("orders"), disputes=store.get("holds");
    let problem,result;
    tx.onabort=()=>{db.close();reject(problem??Error("Register update failed. Keep open."));};
    tx.oncomplete=()=>{db.close();resolve(result);};
    disputes.onsuccess=()=>{
      try{
        if(!active())throw Error("Inputs changed.");
        const {entries,holds,conflict}=updateRegister(rows.result??[],disputes.result??[],request);
        store.put(entries,"orders");
        store.put(holds,"holds");
        result=summary(entries,conflict);
      }catch(e){problem=e;tx.abort();}
    };
  });
}
export function summary(entries,conflict){
  return {orders:entries.length,receipts:entries.reduce((n,r)=>n+r.keys.length,0),conflict};
}
async function sharedUpdate(request,active){
  const path="/api/v1/demo/receipt-register";
  const session=await fetch(path,{cache:"no-store"});
  if(!session.ok || !active())throw Error("Shared register unavailable. Keep open.");
  const response=await fetch(path,{method:"POST",headers:{"Content-Type":"application/json","X-SSA-CSRF":session.headers.get("X-SSA-CSRF")},body:JSON.stringify(request)});
  if(!response.ok)throw Error("Cannot confirm shared register. Check store details and retry.");
  return response.json();
}
export const warning=h=>"Shared receipt across files. "+h.orders.join(" and ")+" use "+h.keys[0]+". Keep both orders open.";
export async function register(terms,observed,data,active,resolve=null){
  const request={terms,verified:observed.map(receipt),claims:[...(data.claims??data.report.map(row=>[receipt(row),terms.order]))],resolve};
  return submitRegister(request,active);
}
export function readHold({account,order,memo,due,from,to},active){
  return submitRegister({terms:{account,order,memo,due,from,to},verified:[],claims:[],resolve:null,statusOnly:true},active);
}
async function submitRegister(request,active){
  const action=()=>local()?sharedUpdate(request,active):browserUpdate(request,active);
  const result=local() && navigator.locks?await navigator.locks.request("ssa-session",action):await action();
  if(result.conflict){
    if(!request.statusOnly)channel?.postMessage(result.conflict);
    throw Object.assign(Error(warning(result.conflict)),{conflict:true});
  }
  return result;
}

export async function validateResolution({resolve,terms,verified},samples){
  if(!resolve)return;
  if(resolve.source==="WooCommerce checksum"){
    checkReference(await readReference(resolve.text,resolve.fingerprint),terms);
    const {classicPayments}=await import("./report.mjs");
    const keys=(await classicPayments(terms)).map(receipt);
    if(keys.sort().join()!==[...verified].sort().join())throw Error("Receipts differ.");
  }else{
    const sample=samples.find(r=>"WC-"+r.id===terms.order);
    if(!sample)throw Error("Unknown sample.");
    checkReference({...sample.scope,due:sample.due,order:terms.order},terms);
    if(sample.observed.map(receipt).sort().join()!==[...verified].sort().join())throw Error("Sample differs.");
  }
}
