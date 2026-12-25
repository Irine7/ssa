import {circle} from "./inspector.ts";
import {StrKey} from "@stellar/stellar-sdk";

export const asset25="stellar:USDC:"+circle.getIssuer();
type Transfer={id:string,status:string,kind:string,to:string,stellar_transaction_id:string,amount_in:string,
  amount_out:string,amount_fee:string,amount_out_asset:string,amount_in_asset?:string,amount_fee_asset?:string,
  deposit_memo?:string,deposit_memo_type?:string};
type Payment={id:string,transaction_hash:string,transaction_successful:boolean,type:string,to:string,
  asset_code:string,asset_issuer:string,amount:string,memo:string,memo_type:string};
function units(amount:string){
  if(typeof amount!=="string"||! /^(0|[1-9]\d{0,11})(\.\d{1,7})?$/.test(amount))return -1n;
  const [whole,fraction=""]=amount.split(".");
  return BigInt(whole+fraction.padEnd(7,"0"));
}
// Restricted equal-asset deposit profile. Never use a provider match to release a shop order.
export function matchDeposit(t:Transfer,payments:Payment[],request:{id:string,account:string},previous:string[]=[]){
  if(!t||!request.id||!StrKey.isValidEd25519PublicKey(request.account)||t.id!==request.id||
    t.kind!=="deposit"||t.to!==request.account)return "ROUTE";
  if(t.status!=="completed")return payments.length?"STATUS_LAG":"PENDING";
  if(!/^[a-f0-9]{64}$/.test(t.stellar_transaction_id))return "REFERENCE";
  if(t.amount_out_asset!==asset25||[t.amount_fee_asset,t.amount_in_asset].some(s=>s!==undefined&&s!==asset25))return "ASSET";
  const amount=units(t.amount_out),fee=units(t.amount_fee);
  if(amount<=0n||fee<0n||amount+fee!==units(t.amount_in))return "ACCOUNTING";
  if(!payments.length)return "MISSING";
  if(payments.length!==1)return new Set(payments.map(p=>p.id)).size===1?"REPEAT":"AMBIGUOUS";
  const p=payments[0]!;
  if(!/^[1-9]\d*$/.test(p.id)||p.transaction_hash!==t.stellar_transaction_id)return "REFERENCE";
  if(previous.includes(p.id))return "REPEAT";
  if(p.type!=="payment"||p.transaction_successful!==true||p.to!==request.account||
    p.asset_code!=="USDC"||p.asset_issuer!==circle.getIssuer()||
    (t.deposit_memo??"")!==p.memo||(t.deposit_memo_type??"none")!==p.memo_type)return "ROUTE";
  return units(p.amount)===amount?"MATCH":"AMOUNT";
}

import {Keypair} from "@stellar/stellar-sdk";
import {decodeReceipt,usdc,type Receipt} from "./inspector.ts";
import {readAuditEnvelope} from "./ledger-audit.ts";
type Quote={source:string,input:string,fee:string,output:string};
type Observation={network:string,provider:string,request:{id:string,account:string},
  before:Partial<Transfer>&{observed:string},report:Partial<Transfer>&{observed:string},
  payments:Partial<Payment>[],receipt:Receipt,quote?:Quote};

// Narrow SDF test profile. The reference UI states both sides of the quote and its USD fee.
// Do not infer either the fee or a general FX rate from the on-chain amount.
export function checkSdf25(o:Observation){
  try{
    const {network,provider,request,before,report:t,payments,receipt,quote}=o;
    if(network!=="TESTNET"||provider!=="testanchor.stellar.org"||!request.id||
       !StrKey.isValidEd25519PublicKey(request.account)||before.id!==request.id||before.kind!=="deposit"||
       before.to!==request.account||!["incomplete","pending_user_transfer_start"].includes(before.status??"")||
       !(Date.parse(before.observed)<Date.parse(t.observed))||t.id!==request.id||t.kind!=="deposit"||t.to!==request.account)return "ROUTE";
    if(t.status!=="completed")return payments.length?"STATUS_LAG":"PENDING";
    if(t.amount_in_asset!=="iso4217:USD"||t.amount_out_asset!==asset25)return "ASSET";
    if(!quote||quote.source!=="SDF_REFERENCE_UI"||quote.input!=="2 USD"||quote.fee!=="0.2 USD"||
       quote.output!=="1.8 USDC"||units(t.amount_in??"")!==20000000n||units(t.amount_out??"")!==18000000n||
       (t.amount_fee!==undefined&&units(t.amount_fee)!==2000000n)||
       (t.amount_fee_asset!==undefined&&t.amount_fee_asset!==t.amount_in_asset))return "ACCOUNTING";
    if(!payments.length||!receipt)return "MISSING";
    if(payments.length!==1)return new Set(payments.map(p=>p.id)).size===1?"REPEAT":"AMBIGUOUS";
    const p=payments[0]!;
    if(!/^[1-9]\d*$/.test(p.id??"")||p.transaction_hash!==t.stellar_transaction_id||receipt.txHash!==p.transaction_hash)return "REFERENCE";
    const {transaction:tx,feeBump}=readAuditEnvelope(receipt.envelopeXdr);
    if(feeBump||tx.operations.length!==1||tx.signatures.length!==1||(tx.operations[0]?.source??tx.source)!==tx.source||
       !Keypair.fromPublicKey(tx.source).verify(tx.hash(),tx.signatures[0]!.signature.toBytes())||
       tx.memo.type!=="none"||p.memo!==""||p.memo_type!=="none"||t.deposit_memo||t.deposit_memo_type||
       p.type!=="invoke_host_function"||p.transaction_successful!==true)return "ROUTE";
    const {moves,unsupported}=decodeReceipt(receipt),m=moves[0];
    if(unsupported.length||moves.length!==1||!m||m.method!=="Direct SAC"||m.contract!==usdc||
       m.source!==tx.source||m.destination!==request.account||m.muxedId!==null||m.opIndex!==0||m.eventIndex!==0)return "ROUTE";
    return m.units==="18000000"?"MATCH":"AMOUNT";
  }catch{return "INVALID";}
}
