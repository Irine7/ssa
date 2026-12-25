import {Address,Contract,Networks,nativeToScVal} from "@stellar/stellar-sdk";
import {parseAmount,positiveUnits} from "../../domain/src/money.ts";
import {usdc,circle} from "./inspector.ts";
import {orderAddress} from "./bell.ts";
import {readAuditEnvelope} from "./ledger-audit.ts";
import {transfer} from "./checkout.ts";

export type Policy={
  source:string; id:string; recipient:string; due:string; paid:string;
  instalment:string; sequence:string; now:number; maxFee:string;
  rail:"CLASSIC"|"DIRECT"|"MERCHANT"; memo?:string; part?:number;
};
export function merchantCall(p:Pick<Policy,"source"|"recipient"|"id"|"instalment"|"part">){
  return new Contract(p.recipient).call("pay",Address.fromString(p.source).toScVal(),
    Address.fromString(orderAddress(p.recipient,p.id)).toScVal(),
    nativeToScVal(BigInt(p.instalment),{type:"i128"}),nativeToScVal(p.part??0,{type:"u32"}));
}
type Verdict="BLOCKED"|"INCONCLUSIVE"|"UNSUPPORTED"|"REVIEW"|"READY";
const result=(status:Verdict,reason:string)=>({status,reason});
const block=(why:string)=>result("BLOCKED",why);

// The caller supplies independent invoice terms and the current Testnet account sequence.
// REVIEW is never sufficient to sign. RPC simulation must concern this exact envelope.
export function inspectPayment(p:Policy,envelope:string,network:string,simulatedHash?:string){
  try{
    if(network!==Networks.TESTNET)return block("Wrong network");
    if(envelope.length>131072)return block("Oversized envelope");
    const {transaction:t,feeBump,hash}=readAuditEnvelope(envelope);
    if(feeBump || t.operations.length!==1)return result("UNSUPPORTED","Require one unwrapped operation");
    const op=t.operations[0]!;
    if(t.signatures.length || t.source!==p.source || (op.source??t.source)!==p.source)return block("Source or signatures");
    if(!/^\d+$/.test(p.sequence) || !Number.isSafeInteger(p.now) || p.now<=0 || !/^\d+$/.test(p.maxFee))
      return result("INCONCLUSIVE","Account or clock unavailable");
    if(BigInt(t.sequence)!==BigInt(p.sequence)+1n)return block("Stale sequence");
    if(BigInt(t.fee)<100n || BigInt(t.fee)>BigInt(p.maxFee))return block("Fee outside limits");
    if(!t.timeBounds || BigInt(t.timeBounds.minTime)>p.now || BigInt(t.timeBounds.maxTime)<=p.now ||
      BigInt(t.timeBounds.maxTime)>p.now+600)return block("Invalid payment window");
    if(t.ledgerBounds || t.extraSigners?.length || t.minAccountSequence || t.minAccountSequenceAge || t.minAccountSequenceLedgerGap)
      return result("UNSUPPORTED","Extra preconditions");
    const amount=positiveUnits(BigInt(p.instalment)), due=positiveUnits(BigInt(p.due)), paid=BigInt(p.paid);
    if(paid<0n || paid+amount>due)return block("Exceeds balance");
    if(p.rail==="CLASSIC"){
      if(op.type!=="payment")return result("UNSUPPORTED","Expected Classic payment");
      if(!p.memo || t.memo.type!=="text" || !(t.memo.value instanceof Uint8Array) || new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(t.memo.value)!==p.memo ||
        !op.asset.equals(circle) || op.destination!==p.recipient || parseAmount(op.amount)!==amount)
        return block("Check asset, memo, amount or recipient");
      return result("REVIEW","Classic terms match. Verify balance and trustlines separately.");
    }
    if(t.memo.type!=="none" || op.type!=="invokeHostFunction" || op.func.type!=="hostFunctionTypeInvokeContract")
      return result("UNSUPPORTED","Require a direct contract call without memo");
    const expected=p.rail==="DIRECT"?transfer(p.source,orderAddress(p.recipient,p.id),p.instalment):merchantCall(p);
    const wanted=expected.body.value;
    if(!wanted || !("hostFunction" in wanted) || op.func.toXdr("base64")!==wanted.hostFunction.toXdr("base64"))
      return block("Wrong contract, destination, amount or payment part");
    const auth=op.auth??[];
    if(auth.length>1 || auth.some(a=>a.credentials.type!=="sorobanCredentialsSourceAccount"))return block("Unexpected authorization");
    if(auth[0]){
      const root=auth[0].rootInvocation;
      if(root.function.type!=="sorobanAuthorizedFunctionTypeContractFn" ||
         root.function.value.toXdr("base64")!==op.func.value.toXdr("base64"))return block("Different authorization root");
      if(root.subInvocations.length!==(p.rail==="MERCHANT"?1:0))return block("Unexpected nested calls");
      for(const child of root.subInvocations){
        const expectedTransfer=transfer(p.source,orderAddress(p.recipient,p.id),p.instalment,usdc).body.value;
        if(!expectedTransfer || !("hostFunction" in expectedTransfer) || expectedTransfer.hostFunction.type!=="hostFunctionTypeInvokeContract" ||
          child.subInvocations.length || child.function.type!=="sorobanAuthorizedFunctionTypeContractFn" ||
          child.function.value.toXdr("base64")!==expectedTransfer.hostFunction.value.toXdr("base64"))return block("Unauthorized transfer");
      }
    }
    return simulatedHash===hash && auth.length===1?result("READY","Testnet simulation and terms match"):
      result("REVIEW","Terms match. Fresh Testnet simulation required.");
  }catch{return block("Invalid XDR or invoice");}
}
