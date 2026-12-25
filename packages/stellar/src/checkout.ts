import {Account, Address, BASE_FEE, Contract, Networks, TransactionBuilder, nativeToScVal} from "@stellar/stellar-sdk";
import {orderAddress} from "./bell.ts";
import {usdc} from "./inspector.ts";
import {positiveUnits} from "../../domain/src/money.ts";

export type Invoice = {id:string; due:string; address:string};
export type Entry = {key:string; reported:string; destination:string; units:string; asset:string};
function amount(value:string){
  if(typeof value!=="string" || !/^[1-9][0-9]{0,18}$/.test(value))throw Error("Invalid invoice amount");
  return positiveUnits(BigInt(value));
}

// A clean decision is scoped to the supplied window. Never mutate the shop or authorize shipping.
export function assess(contract:string, orders:Invoice[], entries:Entry[], complete:boolean){
  if(!orders.length || new Set(orders.map(o=>o.id)).size!==orders.length)throw Error("Invalid order list");
  const rows=orders.map(o=>{
    if(typeof o.id!=="string" || orderAddress(contract,o.id)!==o.address)throw Error("Invalid W destination");
    return {...o,expected:amount(o.due),received:0n,issues:new Set<string>()};
  });
  const byID=new Map(rows.map(o=>[o.id,o])), byAddress=new Map(rows.map(o=>[o.address,o]));
  const seen=new Map<string,Entry>();
  for(const entry of entries){
    const from=byID.get(entry.reported), to=byAddress.get(entry.destination);
    if(!from || !entry.key)throw Error("Unknown report row");
    const previous=seen.get(entry.key);
    if(previous){
      for(const row of [from,to,byID.get(previous.reported),byAddress.get(previous.destination)])
        row?.issues.add("Duplicate claim");
      continue;
    }
    seen.set(entry.key,entry);
    if(entry.asset!==usdc || !to){
      const reason=to?"Wrong asset":"Unknown destination";
      from.issues.add(reason);
      to?.issues.add(reason);
      continue;
    }
    to.received+=amount(entry.units);
    if(to!==from){from.issues.add("Wrong order");to.issues.add("Wrong order");}
  }
  return rows.map(({issues,...row})=>{
    if(complete!==true)issues.add("Incomplete history");
    const balance=row.received-row.expected;
    if(balance!==0n)issues.add(balance>0n?"Overpayment":row.received?"Underpaid":"Unpaid");
    return {...row,balance,issues:[...issues],decision:issues.size?"HOLD":"MATCH"};
  });
}

export function transfer(source:string,address:string,units:string,asset=usdc){
  return new Contract(asset).call("transfer",Address.fromString(source).toScVal(),
    Address.fromString(address).toScVal(),nativeToScVal(amount(units),{type:"i128"}));
}

// Canonical intent only. Sequence 1 and zero timeout are placeholders. Never sign this template.
export function draft(source:string,address:string,units:string,asset=usdc){
  const tx=new TransactionBuilder(new Account(source,"0"),{fee:BASE_FEE,networkPassphrase:Networks.TESTNET})
    .addOperation(transfer(source,address,units,asset)).setTimeout(0).build();
  return {network:"TESTNET",xdr:tx.toXDR()};
}
export function preflight(source:string,contract:string,invoice:Invoice,paid:bigint,input:{network:string;xdr:string}){
  if(input.network!=="TESTNET")throw Error("Testnet intent required");
  if(orderAddress(contract,invoice.id)!==invoice.address || paid<0n)throw Error("Invalid order");
  const remaining=amount(invoice.due)-paid;
  if(remaining<=0n)throw Error("Order already covered");
  const expected=draft(source,invoice.address,String(remaining));
  // Byte equality rejects signatures, extra operations, auth, unrelated fees, sources and memos.
  if(expected.xdr!==input.xdr)throw Error("Unsigned transfer does not match the outstanding invoice");
  return expected;
}
