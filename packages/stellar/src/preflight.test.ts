import {expect,test} from "vitest";
import {Account,Address,Asset,Keypair,Memo,Networks,Operation,TransactionBuilder} from "@stellar/stellar-sdk";
import {merchantCall,inspectPayment,type Policy} from "./preflight.ts";
import {circle} from "./inspector.ts";
import {orderAddress} from "./bell.ts";
import {transfer} from "./checkout.ts";

const source=Keypair.random().publicKey(), recipient=Address.contract(new Uint8Array(32).fill(5)).toString();
const p:Policy={source,recipient,id:"345",due:"60000000",paid:"10000000",instalment:"50000000",
  rail:"MERCHANT",part:1,sequence:"9876",maxFee:"500000",now:1700000000};
function envelope(ops:ReturnType<typeof Operation.payment>[],fee="123",memo?:string){
  const b=new TransactionBuilder(new Account(source,p.sequence),{networkPassphrase:Networks.TESTNET,
    timebounds:{minTime:0,maxTime:p.now+170},fee});
  for(const op of ops)b.addOperation(op);
  if(memo)b.addMemo(Memo.text(memo));
  return b.build().toXDR();
}
const inspect=(text:string,policy=p)=>inspectPayment(policy,text,Networks.TESTNET).status;
test("independently built Classic and Direct SAC intents support variable fees and sequence",()=>{
  const to=Keypair.random().publicKey(),memo="WC-345";
  const terms={...p,recipient:to,memo,rail:"CLASSIC" as const};
  const classic=(asset:Asset)=>Operation.payment({asset,destination:to,amount:"5"});
  expect(inspect(envelope([classic(circle)],"789",memo),terms)).toBe("REVIEW");
  expect(inspect(envelope([classic(circle)],"789","WC-7"),terms)).toBe("BLOCKED");
  expect(inspect(envelope([classic(Asset.native())],"789",memo),terms)).toBe("BLOCKED");
  const direct=transfer(source,orderAddress(recipient,p.id),p.instalment);
  expect(inspect(envelope([direct]),{...p,rail:"DIRECT"})).toBe("REVIEW");
  expect(inspect(envelope([direct,direct]),p)).toBe("UNSUPPORTED");
});
test("reject 60 altered instructions, expiration, repeated part and source mismatch",()=>{
  const raw=envelope([merchantCall(p)]);
  expect(inspect(raw)).toBe("REVIEW");
  for(let i=1;i<=20;i++){
    for(const diff of [{id:String(i)},{part:i+1},{instalment:String(i)}])
      expect(inspect(envelope([merchantCall({...p,...diff})]))).toBe("BLOCKED");
  }
  for(const diff of [{source:Keypair.random().publicKey()},{now:p.now+180},{maxFee:"100"},{paid:p.due},{sequence:"19"}])
    expect(inspect(raw,{...p,...diff})).toBe("BLOCKED");
  expect(inspectPayment(p,raw,Networks.PUBLIC).status).toBe("BLOCKED");
  expect(inspectPayment({...p,sequence:""},raw,Networks.TESTNET).status).toBe("INCONCLUSIVE");
});
