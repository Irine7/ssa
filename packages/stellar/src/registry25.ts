import {Keypair,hash} from "@stellar/stellar-sdk";
import {canonicalJson,parseEvidenceJson} from "../../contracts/src/canonical-json.ts";
import {readTerms} from "./store24.ts";

type Registry=ReturnType<typeof readTerms>;
export type Pin={shop:string,key:string,latest:string|null};
export type Proof={shop:string,issued:number,checked:number,expires:number,binding:string,snapshot:string};
export const bytes25=(body:object)=>hash(new TextEncoder().encode(canonicalJson(body)));
export const digest25=(body:object)=>Array.from(bytes25(body),n=>n.toString(16).padStart(2,"0")).join("");
const sorted=(store:Registry)=>[...store.rows].sort((a,b)=>a.invoice_id<b.invoice_id?-1:1);
export function binding25(store:Registry,shop:string,issued:number){
  return {purpose:"ssa/testnet/order-binding/v1",shop,issued,network:"TESTNET",
    rows:sorted(store).map(({status,ledger_start,ledger_end,amount,...order})=>order)};
}
export function snapshot25(store:Registry,commitment:string,checked:number,expires:number){
  return {purpose:"ssa/testnet/order-snapshot/v1",commitment,checked,expires,first:store.first,last:store.last,
    rows:sorted(store).map(({invoice_id,status,revision})=>({invoice_id,status,revision}))};
}
export function inspect25(store:Registry,raw:string,pin:Pin|null,now=Date.now()){
  const hold=(reason:string)=>({binding:false,current:false,reason,commitment:"",latest:""});
  if(!raw)return hold("UNSIGNED");
  if(!pin)return hold("NO_TRUST");
  try{
    if(raw.length>4096)return hold("FORMAT");
    const p=parseEvidenceJson(raw,2) as Proof;
    if(Object.keys(p).sort().join()!=="binding,checked,expires,issued,shop,snapshot"||
       ![p.issued,p.checked,p.expires,now].every(Number.isSafeInteger)||p.issued<=0||
       p.checked<p.issued||p.expires<=p.checked||p.expires-p.checked>300000)return hold("FORMAT");
    if(p.shop!==pin.shop||store.rows.some(r=>[r.merchant,r.payer].includes(pin.key)))return hold("WRONG_SHOP_OR_KEY");
    const key=Keypair.fromPublicKey(pin.key);
    function valid(body:object,signature:string){
      if(typeof signature!=="string"||!/^[a-f0-9]{128}$/.test(signature))return false;
      const bytes=Uint8Array.from(signature.match(/../g)!,x=>parseInt(x,16));
      return key.verify(bytes25(body),bytes);
    }
    const body=binding25(store,p.shop,p.issued);
    if(!valid(body,p.binding))return hold("BINDING_MISMATCH");
    const commitment=digest25({body,key:pin.key,signature:p.binding});
    const snapshot=snapshot25(store,commitment,p.checked,p.expires);
    if(!valid(snapshot,p.snapshot))return {...hold("SNAPSHOT_MISMATCH"),binding:true,commitment};
    const latest=digest25(snapshot);
    const reason=latest!==pin.latest?"HISTORICAL":now<p.checked?"FUTURE":now>=p.expires?"EXPIRED":"CURRENT";
    return {binding:true,current:reason==="CURRENT",reason,commitment,latest};
  }catch{return hold("FORMAT");}
}
