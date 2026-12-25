import {Address,Keypair,Networks,hash,xdr,scValToNative} from "@stellar/stellar-sdk";
import {decodeReceipt,usdc} from "./inspector.ts";
import {readAuditEnvelope,hex} from "./ledger-audit.ts";
import {wooDestination} from "./bell.ts";
import {merchantCall} from "./preflight.ts";

function check(ok,label){if(!ok)throw Error("Invalid merchant proof: "+label);}
const pinned="4d390e876f87381cd3b31086dde1ae31ea51920aea214027aa26e2682f3b81cf";
export async function verifyMerchant(d){
  const {contract,source,merchant,orders,journal:j}=d;
  check(d.network==="TESTNET" && d.asset===usdc && d.wasmHash===pinned && merchant!==source,"scope");
  check(orders.length===50 && new Set(orders.map(o=>o.id)).size===50 && d.states.length===50,"orders");
  const seen=new Set(),rows=[];
  function read(name,user=merchant){
    const r=j[name], {transaction:t,hash:h,feeBump}=readAuditEnvelope(r.envelopeXdr);
    check(!seen.has(h) && !feeBump && h===r.txHash && t.source===user && t.operations.length===1 && !t.operations[0].source &&
      t.signatures.length===1 && Keypair.fromPublicKey(user).verify(t.hash(),t.signatures[0].signature.toBytes()),name);
    seen.add(h);
    const {moves}=decodeReceipt(r);
    return {f:t.operations[0].func,moves,fee:t.fee};
  }
  deployment(read,contract,merchant);
  read("merchant-trust");read("buyer-trust",source);read("fund",source);
  function call(label,method,ids){
    const {f,moves}=read(label);
    check(f.type==="hostFunctionTypeInvokeContract" && Address.fromScAddress(f.value.contractAddress).toString()===contract &&
      f.value.functionName.toString()===method && String(scValToNative(f.value.args[0]))===ids.map(o=>o.id).join(),label);
    if(method==="register_invoice")check(scValToNative(f.value.args[1])===source && scValToNative(f.value.args[2])===10000000n,label);
    return moves;
  }
  for(let i=0;i<50;i+=10)call("register-"+i,"register_invoice",orders.slice(i,i+10));
  for(const [i,o] of orders.entries()){
    const text=JSON.stringify({format:"ssa-woo-bell/v1",network:"TESTNET",asset:"USDC",contract,id:o.id,units:o.due}).replace("/",String.raw`\/`);
    check(o.due==="10000000" && (await wooDestination(text,o.fingerprint)).address===o.address,o.id);
    const row={...o,payments:[]};
    for(const n of i<25?[i,i+50]:[i]){
      const label="pay-"+n,r=j[label],g=d.guard[n],{f,moves,fee}=read(label,source);
      const instalment=i<25?"5000000":o.due,part=n>=50?1:0;
      const expected=merchantCall({source,recipient:contract,id:o.id,instalment,part});
      check(f.toXdr("base64")===expected.body.value.hostFunction.toXdr("base64") && g.id===o.id && g.hash===r.txHash &&
        g.part===part && g.fee===fee && g.simulation>0 && g.simulation<r.ledger,label);
      const m=moves[0];
      check(moves.length===1 && m.destination===contract && m.muxedId===o.id && m.units===instalment &&
        m.contract===usdc && m.source===source,label);
      row.payments.push({hash:r.txHash,units:m.units,event:m.eventIndex});
    }
    const s=d.states[i];
    check(String(s.id)===o.id && s.status==="pending" && !s.paid && s.received==="1.0000000" &&
      s.result==="EXACT" && s.release===(i===49?"REFUNDED":"SETTLED"),"store "+o.id);
    rows.push({...row,release:s.release,close:j[i===49?"refund":"settle-"+(i-i%5)].txHash});
  }
  for(let i=0;i<50;i+=5){
    const group=orders.slice(i,Math.min(i+5,49));
    const moves=call("settle-"+i,"settle_batch",group);
    check(moves.every(m=>m.contract===usdc && m.source===contract && m.destination===merchant) &&
      moves.reduce((n,m)=>n+BigInt(m.units),0n)===BigInt(group.length)*10000000n,"settle "+i);
  }
  const refund=call("refund","refund",[orders[49]]);
  check(refund.length===1 && refund[0].contract===usdc && refund[0].source===contract &&
    refund[0].destination===source && refund[0].units==="10000000","refund");
  check(seen.size===Object.keys(j).length && d.guard.length===75 && d.replays===10 &&
    d.blocked.join()===orders.slice(0,20).map(o=>o.id).join(),"totals");
  return rows;
}

// RPC nodes measure their own duration and can enumerate changed keys in different orders.
export function stableMetadata(encoded){
  const meta=xdr.TransactionMeta.fromXdr(encoded,"base64");
  check(meta.type==="v4","metadata version");
  const diagnosticEvents=meta.value.diagnosticEvents.filter(({event})=>{
    const topics=event.body.value.topics;
    return !(topics.length===2 && topics.every(t=>t.type==="scvSymbol") &&
      scValToNative(topics[0])==="core_metrics" && scValToNative(topics[1])==="invoke_time_nsecs");
  });
  // Keep each previous state with its mutation. Never reorder transfers, operations or diagnostics.
  const operations=meta.value.operations.map(op=>{
    const groups=[];
    for(let i=0;i<op.changes.length;i++){
      const c=op.changes[i],group=[c];
      if(c.type==="ledgerEntryState"){
        const mutation=op.changes[++i];
        check(mutation && ["ledgerEntryUpdated","ledgerEntryRemoved"].includes(mutation.type),"state pair");
        group.push(mutation);
      }
      groups.push(group);
    }
    const key=g=>g.map(c=>c.toXdr("base64")).join(".");
    groups.sort((a,b)=>key(a)<key(b)?-1:key(a)>key(b)?1:0);
    return new xdr.OperationMetaV2({...op,changes:groups.flat()});
  });
  return new xdr.TransactionMetaV4({...meta.value,operations,diagnosticEvents}).toXdr("base64");
}

function deployment(read,contract,merchant){
  const upload=read("upload").f;
  check(upload.type==="hostFunctionTypeUploadContractWasm" && hex(hash(upload.value))===pinned,"wasm");
  const deploy=read("deploy").f;
  check(deploy.type==="hostFunctionTypeCreateContractV2","deploy");
  const v=deploy.value;
  const p=xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({
    networkId:hash(new TextEncoder().encode(Networks.TESTNET)),contractIdPreimage:v.contractIdPreimage}));
  check(Address.contract(hash(p.toXdr())).toString()===contract && hex(v.executable.value.toBytes())===pinned &&
    v.constructorArgs.map(a=>Address.fromScVal(a).toString()).join()===merchant+","+usdc,"constructor");
}

export function verifyCommitment(receipt,merchant,commitment){
  const {transaction:t,hash:h,feeBump}=readAuditEnvelope(receipt.envelopeXdr);
  decodeReceipt(receipt);
  const op=t.operations[0];
  check(!feeBump&&h===receipt.txHash&&t.source===merchant&&t.signatures.length===1&&
    Keypair.fromPublicKey(merchant).verify(t.hash(),t.signatures[0].signature.toBytes())&&
    t.operations.length===1&&!op.source&&op.type==="changeTrust"&&op.line.contractId(Networks.TESTNET)===usdc&&
    t.memo.type==="hash"&&hex(t.memo.value)===commitment,"order commitment");
  return h;
}
export function verifyRegistration(d){
  check(d.network==="TESTNET" && d.asset===usdc && d.wasmHash===pinned,"network and code");
  const registry=new Map(d.orders.map(o=>[o.id,o]));
  check(registry.size===d.orders.length && d.first===d.journal.deploy.ledger,"registry");
  function read(name){
    const r=d.journal[name],{transaction:t,feeBump}=readAuditEnvelope(r.envelopeXdr);
    decodeReceipt(r);
    check(!feeBump && t.source===d.merchant && t.operations.length===1 && !t.operations[0].source &&
      t.signatures.length===1 && Keypair.fromPublicKey(t.source).verify(t.hash(),t.signatures[0].signature.toBytes()),name);
    return {f:t.operations[0].func};
  }
  deployment(read,d.contract,d.merchant);
  for(const name of Object.keys(d.journal).filter(k=>k.startsWith("register-"))){
    const {f}=read(name);
    check(f.type==="hostFunctionTypeInvokeContract" && Address.fromScAddress(f.value.contractAddress).toString()===d.contract &&
      f.value.functionName.toString()==="register_invoice" && f.value.args.length===3,name);
    const [ids,payer,due]=f.value.args.map(a=>scValToNative(a));
    for(const id of ids){
      const o=registry.get(String(id));
      check(o&&o.payer===payer&&o.due===String(due),"signed invoice terms");
      registry.delete(String(id));
    }
  }
  check(!registry.size,"missing registration");
}
