import {expect,test} from "vitest";
import {Keypair} from "@stellar/stellar-sdk";
import {readFileSync} from "node:fs";
import {gunzipSync} from "node:zlib";
import {sign25} from "../../../tools/testnet-demo/src/sign25.ts";
import {circle} from "./inspector.ts";
import {readTerms} from "./store24.ts";
import {inspect25} from "./registry25.ts";
const d=JSON.parse(gunzipSync(readFileSync("fixtures/recorded/jury-shop/store24.json.gz")).toString());
const rows=Array.from({length:4},(_,i)=>({order_id:d.orders[i].item,invoice_id:d.orders[i].id,
  amount:"1.00",destination:d.orders[i].address,payer:d.orders[i].payer,asset:"USDC",issuer:circle.getIssuer()!,
  merchant:d.merchant,contract:d.contract,status:"pending",revision:"1",ledger_start:String(d.first),ledger_end:String(d.last)}));
const signer=sign25(rows,"fixture",100);
const {proof,pin}=signer.finish(rows,200),raw=JSON.stringify(proof);
const parse=(r=rows)=>readTerms(JSON.stringify(r));
test("pin, time, order and journal boundary",()=>{
  expect(inspect25(parse([...rows].reverse()),raw,pin,200)).toMatchObject({current:true,commitment:signer.commitment});
  for(const now of [199,300200])expect(inspect25(parse(),raw,pin,now).current).toBe(false);
  for(const trust of [null,{...pin,latest:null},{...pin,key:Keypair.random().publicKey()},{...pin,shop:"elsewhere"},signer.finish(rows,205).pin])
    expect(inspect25(parse(),raw,trust,210).current).toBe(false);
  for(const file of ["",raw.replace("{",'{"issued":100,'),JSON.stringify({...proof,binding:""}),JSON.stringify({...proof,checked:201})])
    expect(inspect25(parse(),file,pin,210).current).toBe(false);
  expect(inspect25(parse(rows.map(r=>({...r,ledger_end:String(d.last+1)}))),raw,pin,201).reason).toBe("SNAPSHOT_MISMATCH");
});
test("whole file fails closed on swaps, omissions, mixing or changed fields",()=>{
  for(const [a,b] of [[0,1],[1,3]] as const){
    const changed=structuredClone(rows);
    [changed[a]!.order_id,changed[b]!.order_id]=[changed[b]!.order_id,changed[a]!.order_id];
    expect(inspect25(parse(changed),raw,pin,201).binding).toBe(false);
  }
  expect(inspect25(parse(rows.slice(1)),raw,pin,201).current).toBe(false);
  for(const patch of [{amount:"2"},{revision:"2"},{status:"cancelled"},{payer:Keypair.random().publicKey()}]){
    const changed=[{...rows[0]!,...patch},...rows.slice(1)];
    expect(inspect25(parse(changed),raw,pin,201).current).toBe(false);
  }
  for(const patch of [{destination:rows[1]!.destination},{issuer:rows[1]!.payer}])
    expect(()=>parse([{...rows[0]!,...patch},...rows.slice(1)])).toThrow();
  expect(inspect25(parse(),raw,pin,202).current).toBe(true);
});
