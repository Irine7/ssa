import {invoices,discover,record} from "./woo-bell.ts";
import {draft,preflight,transfer} from "../../../packages/stellar/src/checkout.ts";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {Address,Asset,BASE_FEE,Contract,Keypair,Networks,Operation,TransactionBuilder,nativeToScVal,rpc} from "@stellar/stellar-sdk";
import {orderAddress} from "../../../packages/stellar/src/bell.ts";
import {circle,usdc,lookup} from "../../../packages/stellar/src/inspector.ts";
import {writePublicFixture} from "./public-fixture.ts";
import type {Services} from "./mixed-audit-demo.ts";

// The recipient is a dedicated Testnet SAC instance, not a merchant wallet or a withdrawal contract.
export async function runBell({fund,loadAccount,submitOnce,confirmed,output}:Services,woo=false) {
  const payer=Keypair.random(), source=payer.publicKey();
  const server=new rpc.Server("https://soroban-testnet.stellar.org");
  const dir=new URL("bell/"+randomUUID()+"/",output);
  const asset=new Asset("SSADEMO",source);
  const recipient=asset.contractId(Networks.TESTNET);
  const orders=woo?await invoices(recipient):["Headphones","Keyboard"].map((item,i)=>{
    const id=String(1041+i);
    const address=orderAddress(recipient,id);
    return {id,item,address,due:"500000000"};
  });
  const terms={network:"TESTNET",source,recipient,orders};
  await writePublicFixture(new URL("orders.json",dir),terms);
  console.log("Bell capture",dir.pathname.split("/").at(-2));
  await fund(source);
  async function send(label:string,operation:ReturnType<typeof Operation.payment>,prepare=false){
    const raw=new TransactionBuilder(await loadAccount(source),{fee:BASE_FEE,networkPassphrase:Networks.TESTNET})
      .addOperation(operation).setTimeout(90).build();
    const tx=prepare?await server.prepareTransaction(raw):raw;
    tx.sign(payer);
    const hash=Buffer.from(tx.hash()).toString("hex");
    await writePublicFixture(new URL(label+".json",dir),{hash,network:"TESTNET"});
    console.log("Pending Testnet",label,hash);
    await submitOnce(tx);
    await confirmed(hash);
    return hash;
  }
  await send("trust",Operation.changeTrust({asset:circle}));
  await send("fund",Operation.pathPaymentStrictReceive({sendAsset:Asset.native(),sendMax:"70",destination:source,destAsset:circle,destAmount:woo?"15":"100"}));
  const deploy=await send("recipient",Operation.createStellarAssetContract({asset}),true);
  if(woo){
    const start=(await confirmed(deploy)).ledger;
    const submitted:string[]=[];
    const wrong:string[]=[];
    for(let i=0;i<30;i++){
      const target=orders[i%20]!;
      const units="5000000";
      const paid=i<20?0n:5000000n;
      const intent=draft(source,target.address,units);
      if(i<5){
        const other=orders[i+1]!;
        assert.throws(()=>preflight(source,recipient,target,paid,draft(source,other.address,String(BigInt(target.due)-paid))));
        wrong.push(target.id);
      }
      if(i>=20)preflight(source,recipient,target,paid,intent);
      submitted.push(await send("payment-"+i,transfer(source,target.address,units),true));
    }
    const end=(await confirmed(submitted.at(-1)!)).ledger;
    const receipts=await discover(recipient,start,end);
    assert.deepEqual(receipts.map(r=>r.txHash).sort(),[...submitted].sort());
    const partialEnd=receipts[9]!.ledger;
    const initial=record({...terms,receipts:receipts.filter(r=>r.ledger<=partialEnd)},start,partialEnd);
    const data={...terms,receipts};
    const final=record(data,start,end);
    for(let i=0;i<4;i++)assert.deepEqual(record(data,start,end),final);
    await writePublicFixture(new URL("woo-bell.json",dir),{...data,start,end,deploy,wrong,initial,final,repeatedEventChecks:4*receipts.length});
    console.log("WooCommerce verified",receipts.length,"Testnet payments",start,end,"120 replayed events, 5 blocked drafts",final.map(r=>r.result));
    return;
  }
  const receipts=[];
  for(const label of ["first","second"]){
    const op=new Contract(usdc).call("transfer",Address.fromString(source).toScVal(),
      Address.fromString(orders[0]!.address).toScVal(),nativeToScVal(500000000n,{type:"i128"}));
    const hash=await send(label,op,true);
    const {txHash,status,ledger,envelopeXdr,resultXdr,resultMetaXdr}=await lookup(hash);
    receipts.push({txHash,status,ledger,envelopeXdr,resultXdr,resultMetaXdr});
  }
  await writePublicFixture(new URL("bell.json",dir),{...terms,deploy,receipts});
  console.log("Two Testnet receipts confirmed",receipts.map(r=>r.ledger));
}
