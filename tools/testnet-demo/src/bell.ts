import {randomUUID} from "node:crypto";
import {Address,Asset,BASE_FEE,Contract,Keypair,Networks,Operation,TransactionBuilder,nativeToScVal,rpc} from "@stellar/stellar-sdk";
import {orderAddress} from "../../../packages/stellar/src/bell.ts";
import {circle,usdc,lookup} from "../../../packages/stellar/src/inspector.ts";
import {writePublicFixture} from "./public-fixture.ts";
import type {Services} from "./mixed-audit-demo.ts";

// The recipient is a dedicated Testnet SAC instance, not a merchant wallet or a withdrawal contract.
export async function runBell({fund,loadAccount,submitOnce,confirmed,output}:Services) {
  const payer=Keypair.random(), source=payer.publicKey();
  const server=new rpc.Server("https://soroban-testnet.stellar.org");
  const dir=new URL("bell/"+randomUUID()+"/",output);
  const asset=new Asset("SSADEMO",source);
  const recipient=asset.contractId(Networks.TESTNET);
  const orders=["Headphones","Keyboard"].map((item,i)=>{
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
  await send("fund",Operation.pathPaymentStrictReceive({sendAsset:Asset.native(),sendMax:"70",destination:source,destAsset:circle,destAmount:"100"}));
  const deploy=await send("recipient",Operation.createStellarAssetContract({asset}),true);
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
