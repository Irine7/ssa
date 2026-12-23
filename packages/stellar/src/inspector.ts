import { Address, Asset, Networks, xdr } from "@stellar/stellar-sdk";
import { hex, assertAuditNetwork, auditRpc, readAuditEnvelope, type LedgerAuditTransaction } from "./ledger-audit.ts";
import { directSacTransfer, ledgerTransfers, muxedDestination } from "./sac-transfers.ts";

export const network = Networks.TESTNET;
const xlm = Asset.native().contractId(network);
export const circle = new Asset("USDC","GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
export const usdc = circle.contractId(network);
export const label = (id:string) => id===xlm ? "XLM" : id===usdc ? "USDC" : id;
export const limits = { ledgers:60, transactions:3000, requests:40, milliseconds:30000, networkBytes:33554432 };
export type Receipt = {txHash:string; ledger:number; status:string; resultXdr:string; resultMetaXdr:string; envelopeXdr:string};
export type Move = {
  txHash:string; opIndex:number; eventIndex?:number; source:string; destination:string;
  contract:string; units:string; muxedId:string|null; route:string; method:string;
};
export function route(address:string) {
  const value = Address.fromString(address);
  const {base,id} = muxedDestination(value);
  if (!/^[GC]/.test(base) || value.toString()!==address) throw Error("Invalid recipient");
  return {base,id};
}
function signedAmount(text:string) {
  if(!/^[0-9]+(\.[0-9]{1,7})?$/.test(text)) throw Error("Invalid amount");
  const [whole,fraction=""]=text.split(".");
  return BigInt(whole!+fraction.padEnd(7,"0"));
}
export function decodeReceipt(r:Receipt) {
  if (!/^[a-f0-9]{64}$/.test(r.txHash) || !Number.isSafeInteger(r.ledger) || r.ledger<1) throw Error("Invalid receipt");
  const {hash,feeBump,transaction}=readAuditEnvelope(r.envelopeXdr);
  if(hash!==r.txHash) throw Error("Envelope hash mismatch");
  const result=xdr.TransactionResult.fromXdr(r.resultXdr,"base64");
  if(r.status!=="SUCCESS" || result.result.type!==(feeBump?"txFeeBumpInnerSuccess":"txSuccess")) throw Error("Transaction did not succeed");
  const outer=result.result;
  if(outer.type!=="txSuccess" && outer.type!=="txFeeBumpInnerSuccess") throw Error("Unsupported result");
  if(outer.type==="txFeeBumpInnerSuccess" && outer.value.transactionHash.toString()!==hex(transaction.hash())) throw Error("Fee bump inner hash mismatch");
  const inner=outer.type==="txFeeBumpInnerSuccess"?outer.value.result.result:outer;
  if(inner.type!=="txSuccess" || inner.value.length!==transaction.operations.length) throw Error("Missing operation results");
  const tx:LedgerAuditTransaction={...r,feeBump,status:"SUCCESS",metaXdr:r.resultMetaXdr,applicationOrder:1,createdAt:0};
  const memo = transaction.memo.type==="text" && transaction.memo.value!==null
    ? (typeof transaction.memo.value==="string" ? transaction.memo.value : new TextDecoder().decode(transaction.memo.value)) : null;
  const moves:Move[]=[];
  const unsupported:string[]=[];
  for(const [opIndex,op] of transaction.operations.entries()){
    const res=inner.value[opIndex];
    if(!res || res.type!=="opInner" || res.value.type!==op.type) throw Error("Invalid operation result");
    if(op.type==="invokeHostFunction") {
      const events=ledgerTransfers(tx).filter(e=>e.opIndex===opIndex);
      const direct=events.some(e=>e.contract===xlm || e.contract===usdc)?directSacTransfer(tx):null;
      if(!events.length) unsupported.push("No supported transfer events");
      for(const e of events) {
        if(e.units<=0n) throw Error("Invalid transfer event");
        const matched=direct?.eventIndex===e.eventIndex && direct.opIndex===opIndex;
        moves.push({...e,txHash:hash,route:matched?direct.address:e.destination,units:String(e.units),method:matched?"Direct SAC":"Soroban event"});
      }
    } else if(op.type==="payment") {
      const {base,id}=route(op.destination);
      moves.push({txHash:hash,source:route(op.source??transaction.source).base,destination:base,route:op.destination,
        muxedId:id,opIndex,units:String(signedAmount(op.amount)),contract:op.asset.contractId(network),method:"Classic"});
    } else if(op.type==="pathPaymentStrictReceive" || op.type==="pathPaymentStrictSend") {
      const out=res.value.value;
      if(out.type!=="pathPaymentStrictReceiveSuccess" && out.type!=="pathPaymentStrictSendSuccess") throw Error("Path not settled");
      const {amount,asset,destination}=out.value.last;
      const {base,id}=route(op.destination);
      if(amount<=0n || base!==Address.account(destination.value.toBytes()).toString() ||
        !op.destAsset.equals(Asset.fromOperation(asset)) ||
        (op.type==="pathPaymentStrictSend"?amount<signedAmount(op.destMin):amount!==signedAmount(op.destAmount))) throw Error("Path result mismatch");
      moves.push({txHash:hash,opIndex,source:route(op.source??transaction.source).base,destination:base,route:op.destination,
        muxedId:id,units:String(amount),contract:op.destAsset.contractId(network),method:op.type});
    } else unsupported.push(op.type);
  }
  return {hash,ledger:r.ledger,feeBump,feeCharged:String(result.feeCharged),memo,moves,unsupported};
}
export function explain(r:Receipt,account?:string) {
  const info=decodeReceipt(r);
  const focus=account || info.moves[0]?.destination;
  if(!focus) throw Error("No recognized transfers. Review transaction manually.");
  const {base,id}=route(focus);
  const totals=new Map<string,{incoming:bigint; outgoing:bigint}>();
  for (const m of info.moves) {
    if(m.source!==base && m.destination!==base) continue;
    const t=totals.get(m.contract)??{incoming:0n,outgoing:0n};
    if(m.source===base) t.outgoing+=BigInt(m.units);
    if(m.destination===base) t.incoming+=BigInt(m.units);
    totals.set(m.contract,t);
  }
  const balances=[...totals].map(([contract,{incoming,outgoing}])=>({
    contract,asset:label(contract),incoming:String(incoming),outgoing:String(outgoing),net:String(incoming-outgoing),
    returned:incoming>0n && incoming===outgoing
  }));
  return {...info,focus:base,id,balances};
}
export async function lookup(txHash:string) {
  if(!/^[a-f0-9]{64}$/.test(txHash)) throw Error("Enter the 64 lowercase hex characters of a Testnet hash.");
  const rpc=auditRpc(limits);
  await assertAuditNetwork(rpc);
  const r=await rpc.call("getTransaction",{hash:txHash});
  if(r.status==="NOT_FOUND") throw Error("Outside RPC history or unknown Testnet hash. Use a recorded example.");
  if(r.txHash!==txHash) throw Error("Transaction response mismatch");
  const value={...r,txHash} as Receipt;
  decodeReceipt(value);
  return value;
}

// An invoice comparison is scoped to one receipt. A deposit at a contract never proves onward payment.
export function checkRoute(receipt:Receipt,address:string,memo:string,asset:"USDC"|"XLM",expected:string) {
  const {base,id}=route(address);
  const info=decodeReceipt(receipt);
  const token=asset==="USDC"?usdc:xlm;
  if(!/^[1-9]\d{0,18}$/.test(expected) || BigInt(expected)>9223372036854775807n) throw Error("Invalid expected amount");
  if(id===null && !memo) throw Error("Supply an invoice memo or a muxed address.");
  const matched=info.moves.filter(m=>m.destination===base && m.muxedId===id && m.contract===token &&
    (!memo || memo===info.memo) && m.source!==base);
  const amount=matched.reduce((n,m)=>n+BigInt(m.units),0n);
  const review=info.unsupported.length || matched.some(m=>m.method==="Soroban event") ||
    info.moves.some(m=>m.source===base && m.contract===token);
  const result=review?"REVIEW":amount===0n?"NO_MATCH":base.startsWith("C")?"CONTRACT_DEPOSIT_ONLY":
    amount===BigInt(expected)?"RECEIPT_MATCH":amount<BigInt(expected)?"SHORT":"EXCESS";
  return {result,units:String(amount),matched};
}

// A public Testnet sample bears the USDC code but has a different issuer.
export const sampleIssuer = "GBEXJW3GL7YP2IOYO6SLTLZAB262NMYAKOHYLMNUZIRYD2YYFYYGESJN";
export const sampleContract = new Asset("USDC",sampleIssuer).contractId(network);
