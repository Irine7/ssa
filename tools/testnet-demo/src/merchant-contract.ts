import {createHash,randomBytes} from "node:crypto";
import {readFile,mkdir} from "node:fs/promises";
import assert from "node:assert/strict";
import {Address,Asset,Contract,Keypair,Networks,Operation,TransactionBuilder,nativeToScVal,rpc,xdr} from "@stellar/stellar-sdk";
import {inspectPayment,merchantCall,type Policy} from "../../../packages/stellar/src/preflight.ts";
import {circle,usdc,decodeReceipt,type Receipt} from "../../../packages/stellar/src/inspector.ts";
import {shop,invoices} from "./woo-bell.ts";
import {writePublicFixture} from "./public-fixture.ts";
import type {Services} from "./mixed-audit-demo.ts";

const address=(s:string)=>Address.fromString(s).toScVal();
const id=(s:string)=>nativeToScVal(BigInt(s),{type:"u64"});
const ids=(rows:{id:string}[])=>xdr.ScVal.scvVec(rows.map(o=>id(o.id)));
const wait=(n:number)=>new Promise(resolve=>setTimeout(resolve,n));
async function retry<T>(read:()=>Promise<T>){
  for(let n=0;;n++)try{return await read();}catch(e){if(n>=3)throw e;await wait(1200*(n+1));}
}
export async function runMerchant({fund,submitOnce,confirmed,output}:Services){
  const wasm=await readFile(process.env.SSA_MERCHANT_WASM!);
  await mkdir(output);
  const wasmHash=createHash("sha256").update(wasm).digest();
  const server=new rpc.Server("https://soroban-testnet.stellar.org");
  const owner=Keypair.random(),buyer=Keypair.random(),merchant=owner.publicKey(),source=buyer.publicKey();
  const network=Networks.TESTNET;
  await fund(merchant);
  await fund(source);
  const journal:Record<string,Receipt>={};
  const guard:{id:string;hash:string;fee:string;part:number;simulation:number}[]=[];
  async function send(label:string,user:Keypair,op:ReturnType<typeof Operation.payment>,invoice?:Omit<Policy,"sequence"|"now"|"maxFee">){
    const account=await retry(()=>server.getAccount(user.publicKey()));
    const sequence=account.sequenceNumber();
    const raw=new TransactionBuilder(account,{fee:"1000",networkPassphrase:network}).addOperation(op).setTimeout(300).build();
    const soroban=raw.operations[0]?.type==="invokeHostFunction";
    const tx=soroban?await retry(()=>server.prepareTransaction(raw)):raw;
    const hash=Buffer.from(tx.hash()).toString("hex");
    if(invoice){
      const policy={...invoice,sequence,now:Math.floor(Date.now()/1000),maxFee:"5000000"};
      const sim=await retry(()=>server.simulateTransaction(tx));
      if(!rpc.Api.isSimulationSuccess(sim))throw Error("SIMULATION_FAILED");
      const check=inspectPayment(policy,tx.toXDR(),network,hash);
      console.log(label,check.status,check.reason);
      if(check.status!=="READY")throw Error("PREFLIGHT_FAILED");
      guard.push({id:invoice.id,hash,fee:tx.fee,part:invoice.part!,simulation:sim.latestLedger});
    }
    tx.sign(user);
    await writePublicFixture(new URL(label+"-pending.json",output),{label,hash});
    console.log("Testnet",label,hash);
    await submitOnce(tx);
    await retry(()=>confirmed(hash));
    const r=await retry(async()=>{
      const reply=await fetch("https://soroban-testnet.stellar.org",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({jsonrpc:"2.0",id:1,method:"getTransaction",params:{hash}}),signal:AbortSignal.timeout(12000)});
      const {result}=await reply.json() as {result:Receipt};
      assert(result.status==="SUCCESS" && result.txHash===hash && result.envelopeXdr===tx.toXDR());
      return result;
    });
    const {txHash,status,ledger,envelopeXdr,resultXdr,resultMetaXdr}=r;
    const receipt={txHash,status,ledger,envelopeXdr,resultXdr,resultMetaXdr};
    journal[label]=receipt;
    await writePublicFixture(new URL(label+".json",output),receipt);
    return receipt;
  }
  await send("upload",owner,Operation.uploadContractWasm({wasm}));
  const deploy=await send("deploy",owner,Operation.createCustomContract({address:Address.fromString(merchant),
    wasmHash,salt:randomBytes(32),constructorArgs:[address(merchant),address(usdc)]}));
  const result=await retry(async()=>{
    const r=await server.getTransaction(deploy.txHash);
    if(r.status!=="SUCCESS" || !r.returnValue)throw Error("CONTRACT_ID");
    return Address.fromScVal(r.returnValue).toString();
  });
  const contract=new Contract(result);
  console.log("Merchant contract",result);
  const orders=await invoices(result,50);
  await writePublicFixture(new URL("orders.json",output),{merchant,source,result,orders});
  await send("merchant-trust",owner,Operation.changeTrust({asset:circle}));
  await send("buyer-trust",buyer,Operation.changeTrust({asset:circle}));
  await send("fund",buyer,Operation.pathPaymentStrictReceive({sendAsset:Asset.native(),sendMax:"70",destination:source,destAsset:circle,destAmount:"50"}));
  for(let i=0;i<50;i+=10)await send("register-"+i,owner,contract.call("register_invoice",ids(orders.slice(i,i+10)),
    address(source),nativeToScVal(10000000n,{type:"i128"})));
  const windows=orders.map(o=>({...o,network:"TESTNET",start:deploy.ledger,end:deploy.ledger,events:{} as Record<string,string>,
    release:"",closeHash:""}));
  const blocked:string[]=[];
  for(let i=0;i<75;i++){
    const k=i%50,o=orders[k]!,part=i>=50?1:0;
    const terms={source,id:o.id,recipient:result,due:o.due,paid:part?"5000000":"0",instalment:k<25?"5000000":o.due,part,rail:"MERCHANT" as const};
    if(i<20){
      const other=orders[k+1]!;
      const wrong=new TransactionBuilder(await retry(()=>server.getAccount(source)),{fee:"1000",networkPassphrase:network})
        .addOperation(merchantCall({...terms,id:other.id})).setTimeout(90).build();
      const check=inspectPayment({...terms,sequence:String(BigInt(wrong.sequence)-1n),now:Math.floor(Date.now()/1000),maxFee:"5000000"},wrong.toXDR(),network);
      assert.equal(check.reason,"Wrong contract, destination, amount or payment part");
      blocked.push(o.id);
    }
    const r=await send("pay-"+i,buyer,merchantCall(terms),terms);
    const moves=decodeReceipt(r).moves;
    const m=moves[0]!;
    if(moves.length!==1 || m.source!==source || m.destination!==result || m.contract!==usdc ||
      m.units!==terms.instalment || m.muxedId!==o.id)throw Error("EVENT_MISMATCH");
    windows[k]!.events[r.txHash+"#0#"+m.eventIndex]=m.units;
    windows[k]!.end=r.ledger;
  }
  await writePublicFixture(new URL("guards.json",output),{guard,blocked});
  const refund=await send("refund",owner,contract.call("refund",id(orders[49]!.id)));
  windows[49]!.release="REFUNDED";windows[49]!.closeHash=refund.txHash;
  for(let i=0;i<49;i+=5){
    const rows=windows.slice(i,Math.min(i+5,49));
    const settled=await send("settle-"+i,owner,contract.call("settle_batch",ids(rows)));
    for(const row of rows){row.release="SETTLED";row.closeHash=settled.txHash;}
  }
  const last=journal["settle-45"]!.ledger;
  for(const w of windows)w.end=last;
  type State={status:string;paid:boolean;result:string;release:string};
  const importWindow=()=>shop<State[]>("store-windows",result,{windows});
  const states=importWindow();
  assert(states.length===50 && states.every((s,i)=>s.status==="pending" && !s.paid && s.result==="EXACT" && s.release===windows[i]!.release));
  for(let i=0;i<10;i++)assert.deepEqual(importWindow(),states);
  await writePublicFixture(new URL("merchant.json",output),{network:"TESTNET",merchant,source,contract:result,asset:usdc,
    wasmHash:wasmHash.toString("hex"),orders,guard,blocked,journal,states,replays:10});
  console.log("PASS 50 invoices, 75 guarded payments, 49 settled, 1 returned, 750 replayed events");
}
