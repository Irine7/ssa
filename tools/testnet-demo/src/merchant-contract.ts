import {sign25} from "./sign25.ts";
import type {Terms} from "../../../packages/stellar/src/store24.ts";
import {createHash,randomBytes} from "node:crypto";
import {readFile,mkdir} from "node:fs/promises";
import assert from "node:assert/strict";
import {Address,Asset,Contract,Keypair,Memo,Networks,Operation,TransactionBuilder,nativeToScVal,rpc,xdr} from "@stellar/stellar-sdk";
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
  for(let n=0;;n++)try{return await read();}catch(e){if(n>=(process.env.SSA_SHOP24==="1"?12:3))throw e;await wait(Math.min(6000,1200*(n+1)));}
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
  const linked=process.env.SSA_SHOP26==="1";
  if(linked){
    assert(process.env.SSA_SHOP25==="1"&&process.env.SSA_SHOP24==="1"&&process.env.SSA_COMPACT!=="1");
    assert.equal(wasmHash.toString("hex"),"4d390e876f87381cd3b31086dde1ae31ea51920aea214027aa26e2682f3b81cf");
    const adapter="./anchor25.mjs";
    const {runAnchor}=await import(adapter);
    await runAnchor("--deposit",new URL("anchor26.json",output),buyer);
  }
  const journal:Record<string,Receipt>={};
  const guard:{id:string;hash:string;fee:string;part:number;simulation:number}[]=[];
  let signed:ReturnType<typeof sign25>|undefined;
  async function send(label:string,user:Keypair,op:ReturnType<typeof Operation.payment>,invoice?:Omit<Policy,"sequence"|"now"|"maxFee">){
    if(process.env.SSA_SHOP24==="1")console.log("Preparing",label);
    const account=await retry(()=>server.getAccount(user.publicKey()));
    const sequence=account.sequenceNumber();
    const builder=new TransactionBuilder(account,{fee:"1000",networkPassphrase:network}).addOperation(op);
    if(signed&&label==="merchant-trust")builder.addMemo(Memo.hash(Buffer.from(signed.commitment,"hex")));
    const raw=builder.setTimeout(300).build();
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
  if(process.env.SSA_SHOP24==="1"){
    const buyers=[buyer,...Array.from({length:4},()=>Keypair.random())];
    const size=process.env.SSA_COMPACT==="1"?2:20;
    const count=size*buyers.length;
    const orders=(await invoices(result,count,true)).map((o,i)=>({...o,payer:buyers[Math.floor(i/size)]!.publicKey()}));
    assert(orders.every((o,i)=>o.due===((size===2?i<8:i%20<10)?"10000000":"20000000")));
    await writePublicFixture(new URL("orders.json",output),{merchant,contract:result,orders});
    if(process.env.SSA_SHOP25==="1"){
      const terms=orders.map(o=>({order_id:o.item,invoice_id:o.id,payer:o.payer,destination:o.address,
        amount:(BigInt(o.due)/10000000n).toString(),asset:"USDC",issuer:circle.getIssuer()!,contract:result,
        merchant,revision:"1",status:"pending",ledger_start:String(deploy.ledger),ledger_end:String(deploy.ledger)}));
      signed=sign25(terms,"woo-"+result);
      await writePublicFixture(new URL("commitment.json",output),{commitment:signed.commitment});
    }
    for(const user of buyers.slice(1))await fund(user.publicKey());
    await send("merchant-trust",owner,Operation.changeTrust({asset:circle}));
    const windows=orders.map(o=>({...o,merchant,network:"TESTNET",start:deploy.ledger,end:deploy.ledger,events:{} as Record<string,string>,
      release:"",closeHash:""}));
    for(let i=0;i<count;i+=Math.min(10,size)){
      const o=orders[i]!;
      await send("register-"+i,owner,contract.call("register_invoice",ids(orders.slice(i,i+Math.min(10,size))),
        address(o.payer),nativeToScVal(BigInt(o.due),{type:"i128"})));
    }
    await Promise.all(buyers.map(async(user,n)=>{
      const payer=user.publicKey();
      if(linked&&n===0){
        const balance=async()=>{
          const response=await fetch("https://horizon-testnet.stellar.org/accounts/"+payer,{signal:AbortSignal.timeout(12000)});
          const {balances}=await response.json() as {balances:{asset_code:string,asset_issuer:string,balance:string}[]};
          return balances.find(b=>b.asset_code==="USDC"&&b.asset_issuer===circle.getIssuer())?.balance;
        };
        const before=await retry(async()=>{const v=await balance();assert.equal(v,"1.8000000");return v;});
        const o=orders[3]!;
        const terms={source:payer,id:o.id,recipient:result,due:o.due,paid:"0",instalment:o.due,part:0,rail:"MERCHANT" as const};
        const pay=await send("pay-3-0",user,merchantCall(terms),terms);
        const m=decodeReceipt(pay).moves[0]!;
        assert(m.source===payer&&m.destination===result&&m.units===o.due&&m.muxedId===o.id&&m.contract===usdc);
        windows[3]!.events[pay.txHash+"#0#"+m.eventIndex]=m.units;
        const after=await retry(async()=>{const v=await balance();assert.equal(v,"0.8000000");return v;});
        await writePublicFixture(new URL("link26.json",output),{before,after,payer,hash:pay.txHash,invoice:o.id});
      }else await send("trust-"+n,user,Operation.changeTrust({asset:circle}));
      await send("fund-"+n,user,Operation.pathPaymentStrictReceive({sendAsset:Asset.native(),sendMax:"70",
        destination:payer,destAsset:circle,destAmount:size===2?(n===4?"3.5":"1.5"):linked&&n===0?"27.7":"29.5"}));
      for(let j=0;j<size;j++){
        const i=n*size+j,o=orders[i]!;
        if(linked&&i===3)continue;
        const parts=j===0?["5000000"]:j===1?["4000000",String(BigInt(o.due)-4000000n)]:[o.due];
        let paid=0n;
        for(const [part,instalment] of parts.entries()){
          const terms={source:payer,id:o.id,recipient:result,due:o.due,paid:String(paid),instalment,part,rail:"MERCHANT" as const};
          const r=await send("pay-"+i+"-"+part,user,merchantCall(terms),terms);
          const m=decodeReceipt(r).moves[0]!;
          assert(m.source===payer&&m.destination===result&&m.units===instalment&&m.muxedId===o.id&&m.contract===usdc);
          windows[i]!.events[r.txHash+"#0#"+m.eventIndex]=m.units;
          paid+=BigInt(instalment);
        }
      }
    }));
    for(const [i,w] of windows.entries())if(i%size===0||i===count-1){
      const r=await send("refund-"+i,owner,contract.call("refund",id(w.id)));
      w.release="REFUNDED";w.closeHash=r.txHash;
    }
    const ready=windows.filter(w=>!w.release);
    for(let i=0;i<ready.length;i+=5){
      const batch=ready.slice(i,i+5);
      const r=await send("settle-"+i,owner,contract.call("settle_batch",ids(batch)));
      for(const w of batch){w.release="SETTLED";w.closeHash=r.txHash;}
    }
    const last=Math.max(...Object.values(journal).map(r=>r.ledger));
    for(const w of windows)w.end=last;
    await writePublicFixture(new URL("windows.json",output),windows);
    const read=()=>shop<{result:string;release:string;status:string;paid:boolean}[]>("store-windows",result,{windows});
    const states=read();
    assert(states.length===count&&states.every((s,i)=>s.status==="pending"&&!s.paid&&s.release===windows[i]!.release&&s.result===(i%size?"EXACT":"PARTIAL")));
    assert.deepEqual(read(),states);
    await writePublicFixture(new URL("shop24.json",output),{network:"TESTNET",contract:result,merchant,asset:usdc,
      wasmHash:wasmHash.toString("hex"),orders,journal,states,first:deploy.ledger,last});
    if(signed){
      const terms=shop<Terms[]>("registry24",result,{ids:orders.map(o=>o.id)});
      const {proof,pin}=signed.finish(terms);
      await writePublicFixture(new URL("signed25.json",output),{terms,proof});
      await writePublicFixture(new URL("pin25.json",output),pin);
    }
    console.log("PASS",count,"invoices, 5 payers, 5 partial deposits returned, 1 full return and",ready.length,"settlements");
    return;
  }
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
