import {Address,Keypair,nativeToScVal,scValToNative} from "@stellar/stellar-sdk";
import {auditRpc,assertAuditNetwork,readAuditEnvelope} from "./ledger-audit.ts";
import {decodeReceipt,usdc} from "./inspector.ts";
import {stableMetadata,verifyMerchant} from "./merchant.mjs";

export const scope={contract:"CBXCMOFENWDMNGTPJALPHQG332SQ7WKAB5IVK6F3AO62GSDP2TW656TH",first:6437909,last:6438003};
function check(ok,why){if(!ok)throw Error(why);}
export function movementRecords(data){
  return Object.values(data.journal).filter(r=>decodeReceipt(r).moves.some(m=>
    m.contract===usdc && (m.source===scope.contract || m.destination===scope.contract)));
}

// Specific to the deployed batch contract. No journal labels, report, guard or order status as inputs.
export function recover({contract,merchant,source,orders},receipts){
  check(contract===scope.contract && merchant!==source && orders.length===50,"Wrong shop");
  const book=new Map(orders.map(({id,due,address})=>[id,{id,due,address,payments:[]}]));
  check(book.size===orders.length,"Duplicate invoice");
  const seen=new Map();
  for(const r of [...receipts].sort((a,b)=>a.ledger-b.ledger)){
    check(r.ledger>=scope.first && r.ledger<=scope.last,"Outside shop window");
    if(seen.has(r.txHash)){
      const prev=seen.get(r.txHash);
      check(["status","ledger","envelopeXdr","resultXdr","resultMetaXdr"].every(k=>prev[k]===r[k]),"Conflicting duplicate");
      continue;
    }
    seen.set(r.txHash,r);
    const {transaction:t,feeBump}=readAuditEnvelope(r.envelopeXdr);
    const {moves}=decodeReceipt(r);
    const op=t.operations[0],fn=op.func;
    check(!feeBump && t.operations.length===1 && !op.source && fn?.type==="hostFunctionTypeInvokeContract" &&
      Address.fromScAddress(fn.value.contractAddress).toString()===contract,"Unassigned transfer outside merchant entry point");
    const method=fn.value.functionName.toString(),args=fn.value.args.map(a=>scValToNative(a));
    const signer=method==="pay"?source:merchant;
    check(t.source===signer && t.signatures.length===1 &&
      Keypair.fromPublicKey(signer).verify(t.hash(),t.signatures[0].signature.toBytes()),"Wrong signer");
    if(method==="pay"){
      const m=moves[0],row=book.get(m?.muxedId);
      check(row && !row.close && moves.length===1 && m.contract===usdc && m.source===source &&
        m.destination===contract && args.length===4 && args[0]===source && args[1]===row.address &&
        String(args[2])===m.units && args[3]===row.payments.length,"Invalid payment or part");
      row.payments.push({hash:r.txHash,event:m.eventIndex,units:m.units});
    }else{
      const refund=method==="refund";
      check(args.length===1 && (refund || method==="settle_batch"),"Unknown exit");
      const ids=refund?[args[0]]:args[0];
      check(Array.isArray(ids) && ids.length>0 && ids.length<=5 && moves.length===ids.length,"Missing batch events");
      for(const [index,id] of ids.entries()){
        const row=book.get(String(id)),m=moves[index];
        check(row && !row.close && m.contract===usdc && m.source===contract &&
          m.destination===(refund?source:merchant) && m.units===row.due &&
          row.payments.reduce((n,p)=>n+BigInt(p.units),0n)===BigInt(row.due),"Invalid settlement or refund");
        Object.assign(row,{close:r.txHash,event:m.eventIndex,release:refund?"REFUNDED":"SETTLED"});
      }
    }
  }
  check([...book.values()].every(row=>row.close) && seen.size===86,"Incomplete shop history");
  return [...book.values()];
}

export async function compareArchive(data,rows){
  const expected=await verifyMerchant(data);
  check(rows.length===expected.length && rows.every((r,i)=>{
    const e=expected[i];
    return e.id===r.id && e.close===r.close && e.release===r.release && e.due===r.due &&
      e.payments.length===r.payments.length && e.payments.every((p,j)=>
        p.hash===r.payments[j].hash && p.units===r.payments[j].units && p.event===r.payments[j].event);
  }),"Rebuilt book differs from signed archive");
}

// Discover exits and deposits independently. A batch produces multiple events for a single hash.
export async function online(data,progress=()=>{}){
  const rpc=auditRpc({requests:110,networkBytes:32*1024*1024,milliseconds:150000});
  await assertAuditNetwork(rpc);
  const target=Address.fromString(scope.contract).toScVal().toXdr("base64");
  const topic=nativeToScVal("transfer",{type:"symbol"}).toXdr("base64");
  const hashes=new Set(),ids=new Set();
  for(const pattern of [[topic,"*",target,"**"],[topic,target,"**"]]){
    const result=await rpc.call("getEvents",{startLedger:scope.first,endLedger:scope.last+1,
      filters:[{type:"contract",contractIds:[usdc],topics:[pattern]}],pagination:{limit:500}});
    check(result.latestLedger>=scope.last && result.events.length<500,"Incomplete event page");
    for(const e of result.events){
      check(e.id && !ids.has(e.id) && e.contractId===usdc && e.ledger>=scope.first && e.ledger<=scope.last &&
        /^[a-f0-9]{64}$/.test(e.txHash),"Invalid RPC event");
      ids.add(e.id);hashes.add(e.txHash);
    }
  }
  check(ids.size===125 && hashes.size===86,"Incomplete or unexpected shop movements");
  const live=new Map();
  async function fetchAll(keys){
    for(let i=0;i<keys.length;i+=4){
      await Promise.all(keys.slice(i,i+4).map(async hash=>{
        const r=await rpc.call("getTransaction",{hash});
        check(r.txHash===hash && r.status==="SUCCESS","Missing Testnet receipt");
        live.set(hash,r);
      }));
      progress(live.size);
    }
  }
  await fetchAll([...hashes]);
  const rows=recover(data,live.values());
  await compareArchive(data,rows);
  const saved=Object.values(data.journal);
  await fetchAll(saved.map(r=>r.txHash).filter(h=>!live.has(h)));
  for(const r of saved){
    const l=live.get(r.txHash);
    check(["status","ledger","envelopeXdr","resultXdr"].every(k=>l[k]===r[k]) &&
      stableMetadata(l.resultMetaXdr)===stableMetadata(r.resultMetaXdr),"RPC mismatch "+r.txHash);
  }
  return {rows,usage:rpc.usage()};
}
