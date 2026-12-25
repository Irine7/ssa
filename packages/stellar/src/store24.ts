import {parseEvidenceJson} from "../../contracts/src/canonical-json.ts";
import {Address,Keypair,nativeToScVal,scValToNative,StrKey} from "@stellar/stellar-sdk";
import {orderAddress} from "./bell.ts";
import {circle,decodeReceipt,usdc,type Receipt} from "./inspector.ts";
import {LedgerAuditError,auditRpc,assertAuditNetwork,readAuditEnvelope,type AuditRpc} from "./ledger-audit.ts";

export const columns=["order_id","invoice_id","payer","destination","amount","asset","issuer","contract","merchant","revision","status","ledger_start","ledger_end"] as const;
export type Terms=Record<typeof columns[number],string>;
function check(value:unknown,label:string):asserts value{if(!value)throw Error(label);}
export function readTerms(text:string){
  check(text.length<=6_000_000,"File too large");
  const input:unknown=text.trimStart().startsWith("[")?parseEvidenceJson(text,3):csv(text);
  check(Array.isArray(input)&&input.length>0&&input.length<=10000,"Expected 1 to 10000 rows");
  const seen=new Set<string>(),orders=new Set<string>();
  const first=input[0] as Terms;
  const rows=input.map((o:Terms,i)=>{
    const bad="Invalid terms on row "+(i+1);
    check(o&&Object.keys(o).length===columns.length&&columns.every(k=>typeof o[k]==="string"),bad);
    check(/^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$/.test(o.order_id)&&/^[1-9]\d{0,18}$/.test(o.invoice_id)&&
      !seen.has(o.invoice_id)&&!orders.has(o.order_id),bad);
    seen.add(o.invoice_id);orders.add(o.order_id);
    check(o.asset==="USDC"&&o.issuer===circle.getIssuer()&&o.payer!==o.merchant&&
      StrKey.isValidEd25519PublicKey(o.payer)&&StrKey.isValidEd25519PublicKey(o.merchant)&&
      o.contract===first.contract&&o.merchant===first.merchant&&o.destination===orderAddress(o.contract,o.invoice_id),bad);
    check(/^[1-9]\d{0,9}$/.test(o.revision)&&["pending","on-hold","cancelled","refunded","processing","completed","failed"].includes(o.status),bad);
    check(o.ledger_start===first.ledger_start&&o.ledger_end===first.ledger_end&&[o.ledger_start,o.ledger_end].every(n=>/^[1-9]\d{0,8}$/.test(n))&&
      +o.ledger_end>=+o.ledger_start&&+o.ledger_end- +o.ledger_start<10000,bad);
    check(/^(0|[1-9]\d{0,11})(\.\d{1,7})?$/.test(o.amount),bad);
    const [whole,fraction=""]=o.amount.split(".");
    const due=BigInt(whole+fraction.padEnd(7,"0"));
    check(due>0n&&due<=9223372036854775807n,bad);
    return {...o,due:String(due)};
  });
  return {rows,first:+first.ledger_start,last:+first.ledger_end,contract:first.contract,merchant:first.merchant};
}
function csv(text:string){
  const [header,...lines]=text.replace(/\r?\n$/,"").split(/\r?\n/);
  check(header===columns.join(","),"Use the Testnet CSV template or JSON array");
  return lines.map(line=>{
    const v=line.split(",");
    check(v.length===columns.length,"Wrong column count");
    return Object.fromEntries(columns.map((k,i)=>[k,v[i]]));
  });
}
type Store=ReturnType<typeof readTerms>;
export async function discoverStore(store:Store,source:AuditRpc=auditRpc({requests:1500,networkBytes:64*1024*1024,milliseconds:300000,requestMilliseconds:20000,ledgers:10000,transactions:1200}),progress=(n:number)=>{void n;}){
  // Retry one interrupted read within the same request, byte and time budgets.
  const rpc:AuditRpc={...source,async call(method,params){
    try{return await source.call(method,params);}
    catch(error){
      if(!(error instanceof LedgerAuditError)||!["TIME_LIMIT","PROVIDER_UNAVAILABLE"].includes(error.code))throw error;
      source.ensureTime();
      await new Promise(resolve=>setTimeout(resolve,300));
      return source.call(method,params);
    }
  }};
  await assertAuditNetwork(rpc);
  async function healthy(){
    const h=await rpc.call("getHealth");
    check(h.status==="healthy"&&Number(h.oldestLedger)>0&&Number(h.oldestLedger)<=store.first&&Number(h.latestLedger)>=store.last,"History unavailable");
  }
  await healthy();
  const target=Address.fromString(store.contract).toScVal().toXdr("base64");
  const topic=nativeToScVal("transfer",{type:"symbol"}).toXdr("base64");
  const ids=new Set<string>(),hashes=new Map<string,{ledger:number,count:number}>();
  // Split saturated pages into disjoint windows. Never truncate a full single ledger.
  async function scan(start:number,end:number,topics:string[]){
    const page=await rpc.call("getEvents",{startLedger:start,endLedger:end+1,pagination:{limit:100},
      filters:[{type:"contract",contractIds:[usdc],topics:[topics]}]});
    check(Number(page.latestLedger)>=end && Array.isArray(page.events),"Missing event page");
    if(page.events.length>=100){
      check(start<end,"Single ledger overflow");
      const mid=Math.floor((start+end)/2);
      await scan(start,mid,topics);await scan(mid+1,end,topics);return;
    }
    for(const e of page.events){
      check(typeof e.id==="string"&&e.id&&!ids.has(e.id)&&e.contractId===usdc&&Number.isInteger(e.ledger)&&e.ledger>=start&&e.ledger<=end&&/^[a-f0-9]{64}$/.test(e.txHash),"Invalid or overlapping events");
      ids.add(e.id);
      const old=hashes.get(e.txHash);
      check(!old||old.ledger===e.ledger,"Conflicting ledger");
      hashes.set(e.txHash,{ledger:e.ledger,count:(old?.count??0)+1});
    }
  }
  for(const topics of [[topic,"*",target,"**"],[topic,target,"**"]])
    for(let i=store.first;i<=store.last;i+=500)await scan(i,Math.min(i+499,store.last),topics);
  check(hashes.size<=1200,"Narrow the window");
  const keys=[...hashes.keys()],receipts:Receipt[]=[];
  let next=0,finished=0,failed=false;
  async function worker(){
    try{
      while(!failed&&next<keys.length){
        const index=next++,hash=keys[index]!;
        const r=await rpc.call("getTransaction",{hash}) as unknown as Receipt;
        const expected=hashes.get(hash)!;
        check(r.txHash===hash&&r.ledger===expected.ledger&&decodeReceipt(r).moves.filter(m=>m.contract===usdc&&
          (m.source===store.contract||m.destination===store.contract)).length===expected.count,"Event coverage mismatch");
        receipts[index]=r;
        if(!failed)progress(++finished);
      }
    }catch(error){failed=true;throw error;}
  }
  await Promise.all(Array.from({length:Math.min(4,keys.length)},worker));
  await healthy();
  return receipts;
}

export type Movement={hash:string,event:number,id:string,kind:"DEPOSIT"|"SETTLED"|"REFUNDED"|"UNASSIGNED",units:string,part?:number};
export function movements(store:Store,receipts:Receipt[]){
  const seen=new Map<string,Receipt>(),out:Movement[]=[];
  const orders=new Map(store.rows.map(o=>[o.invoice_id,o]));
  for(const r of [...receipts].sort((a,b)=>a.ledger-b.ledger)){
    check(r.ledger>=store.first&&r.ledger<=store.last,"Outside window");
    const prior=seen.get(r.txHash);
    if(prior){
      check(prior.ledger===r.ledger&&prior.status===r.status&&prior.envelopeXdr===r.envelopeXdr&&prior.resultXdr===r.resultXdr&&prior.resultMetaXdr===r.resultMetaXdr,"Conflicting replay");
      continue;
    }
    seen.set(r.txHash,r);
    const {transaction:t,feeBump}=readAuditEnvelope(r.envelopeXdr);
    const {moves}=decodeReceipt(r);
    const op=t.operations[0];
    check(!feeBump&&t.operations.length===1&&op?.type==="invokeHostFunction"&&!op.source&&op.func.type==="hostFunctionTypeInvokeContract"&&
      t.signatures.length===1&&Keypair.fromPublicKey(t.source).verify(t.hash(),t.signatures[0]!.signature.toBytes()),"Unsupported envelope or signature");
    const f=op.func.value,method=f.functionName.toString(),target=Address.fromScAddress(f.contractAddress).toString();
    const args=f.args.map(a=>scValToNative(a));
    const direct=target===usdc&&method==="transfer";
    check(direct||target===store.contract,"Unexpected contract");
    const list=method==="settle_batch"?args[0]:[args[0]];
    check(Array.isArray(list)&&list.length===moves.length&&list.length>=1&&list.length<=5,"Wrong event count");
    moves.forEach((m,i)=>{
      check(m.contract===usdc&&m.opIndex===0&&m.eventIndex!==undefined&&BigInt(m.units)>0n,"Invalid USDC movement");
      const entry={hash:r.txHash,event:m.eventIndex,units:m.units};
      if(direct){
        check(m.destination===store.contract,"Unexpected transfer");
        out.push({...entry,id:"",kind:"UNASSIGNED"});return;
      }
      const id=method==="pay"?m.muxedId:String(list[i]);
      const o=id&&orders.get(id);
      check(id&&o,"Unknown invoice");
      if(method==="pay"){
        check(args.length===4&&m.source===o.payer&&m.destination===store.contract&&t.source===o.payer&&
          args[0]===o.payer&&args[1]===o.destination&&String(args[2])===m.units&&Number.isInteger(args[3]),"Invalid payer or route");
        out.push({...entry,id,kind:"DEPOSIT",part:Number(args[3])});
      }else{
        check(["refund","settle","settle_batch"].includes(method)&&args.length===1&&t.source===store.merchant&&
          m.source===store.contract&&m.destination===(method==="refund"?o.payer:store.merchant),"Invalid exit");
        out.push({...entry,id,kind:method==="refund"?"REFUNDED":"SETTLED"});
      }
    });
  }
  return out;
}
