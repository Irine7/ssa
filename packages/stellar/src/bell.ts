import {Address,Asset,Keypair,Networks,StrKey,xdr} from "@stellar/stellar-sdk";
import {decodeReceipt,lookup,route,usdc,type Receipt} from "./inspector.ts";
import {readAuditEnvelope} from "./ledger-audit.ts";

export type BellCase={
  network:string; source:string; recipient:string;
  orders:{id:string;address:string;due:string;item:string}[];
  receipts:Receipt[];
};

// This archive has an explicit two-line store report. The shared decoder also accepts new WC runs.
export function checkBell(data:BellCase){
  if(data.orders.length!==2 || data.receipts.length!==2 || data.orders.some((o,i)=>o.id!==String(1041+i) || o.due!=="500000000"))
    throw Error("Incomplete reference archive");
  return decodeOrders(data,data.orders.map(o=>o.id));
}
export function decodeOrders(data:BellCase,report?:string[]){
  const {network,orders,receipts,recipient,source}=data;
  if(network!=="TESTNET" || new Asset("SSADEMO",source).contractId(Networks.TESTNET)!==recipient ||
    !orders.length || new Set(orders.map(o=>o.id)).size!==orders.length || new Set(receipts.map(r=>r.txHash)).size!==receipts.length)
    throw Error("Incomplete or repeated Testnet evidence");
  const rows=orders.map(order=>{
    const dest=route(order.address);
    if(!order.address.startsWith("W") || dest.base!==recipient || dest.id!==order.id ||
       !/^[1-9][0-9]{0,18}$/.test(order.due) || BigInt(order.due)>9223372036854775807n)throw Error("Invalid order reference");
    return {...order,received:0n};
  });
  const transfers=receipts.map((receipt,i)=>{
    const {transaction}=readAuditEnvelope(receipt.envelopeXdr);
    const [signature]=transaction.signatures;
    if(!signature || transaction.signatures.length!==1 ||
       !Keypair.fromPublicKey(source).verify(transaction.hash(),signature.signature.toBytes()))
      throw Error("Invalid demo payer signature");
    const {feeBump,moves,unsupported}=decodeReceipt(receipt);
    const move=moves[0];
    const owner=rows.find(row=>row.address===move?.route);
    if(feeBump || transaction.source!==source || transaction.memo.type!=="none" ||
       (transaction.operations[0]?.source??source)!==source || moves.length!==1 || unsupported.length ||
       !move || move.method!=="Direct SAC" || move.source!==source || move.contract!==usdc ||
       move.destination!==recipient || !owner || move.muxedId!==owner.id || BigInt(move.units)<=0n || BigInt(move.units)>9223372036854775807n)
      throw Error("Unconfirmed transfer or destination");
    owner.received+=BigInt(move.units);
    return {hash:receipt.txHash,ledger:receipt.ledger,event:move.eventIndex,reported:report?.[i]??owner.id,actual:owner.id,units:move.units};
  });
  return {rows,transfers};
}
export async function verifyBell(data:BellCase){
  checkBell(data);
  function events(r:Receipt){
    const meta=xdr.TransactionMeta.fromXdr(r.resultMetaXdr,"base64");
    if(meta.type!=="v4")throw Error("Unsupported metadata");
    return meta.value.operations.map(op=>op.events.map(e=>e.toXdr("base64")));
  }
  const receipts=await Promise.all(data.receipts.map(async recorded=>{
    const current=await lookup(recorded.txHash);
    for(const field of ["ledger","resultXdr","envelopeXdr"] as const)
      if(current[field]!==recorded[field])throw Error("RPC evidence differs");
    // RPCs may normalize unrelated ledger changes. Compare all ordered event bytes.
    if(JSON.stringify(events(current))!==JSON.stringify(events(recorded)))throw Error("Event mismatch");
    return current;
  }));
  return checkBell({...data,receipts});
}

// Keep uint64 identifiers in decimal strings at all API boundaries.
export function orderAddress(contract:string,id:string){
  if(!StrKey.isValidContract(contract) || !/^(0|[1-9][0-9]{0,19})$/.test(id) || BigInt(id)>18446744073709551615n)
    throw Error("Invalid contract or invoice ID");
  const bytes=new Uint8Array(40);
  bytes.set(StrKey.decodeContract(contract));
  new DataView(bytes.buffer).setBigUint64(32,BigInt(id));
  return Address.muxedContract(bytes).toString();
}
export async function wooDestination(text:string,fingerprint:string){
  if(text.length>4096 || !/^[a-f0-9]{64}$/.test(fingerprint))throw Error("Check the WooCommerce checksum.");
  const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text)));
  if(Array.from(digest,x=>x.toString(16).padStart(2,"0")).join("")!==fingerprint)throw Error("Reference differs from WooCommerce.");
  const r=JSON.parse(text);
  if(r?.format!=="ssa-woo-bell/v1" || r.network!=="TESTNET" || r.asset!=="USDC" ||
     typeof r.contract!=="string" || typeof r.id!=="string" || r.id==="0" || typeof r.units!=="string" ||
     !/^[1-9][0-9]{0,18}$/.test(r.units) || BigInt(r.units)>9223372036854775807n)throw Error("Invalid Testnet invoice");
  return {order:"WC-"+r.id,address:orderAddress(r.contract,r.id),due:r.units};
}
