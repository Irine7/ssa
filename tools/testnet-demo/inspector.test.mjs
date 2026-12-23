import {test,expect,vi} from "vitest";
import {readFileSync} from "node:fs";
import {explain,decodeReceipt} from "../../packages/stellar/src/inspector.ts";
import {reconcileWindow,reviewStatement} from "../../packages/domain/src/reconcile-window.ts";
const receipt=JSON.parse(readFileSync("fixtures/recorded/jury-shop/roundtrip.json"));
test("one Soroban invocation, two opposite XLM transfers, zero retained",()=>{
  const details=explain(receipt);
  expect(details.balances[0]).toMatchObject({asset:"XLM",net:"0",incoming:"6100000000",outgoing:"6100000000",returned:true});
  expect(details.moves.map(m=>m.eventIndex)).toEqual([2,3]);
  expect(()=>decodeReceipt({...receipt,txHash:"1".repeat(64)})).toThrow(/hash/);
  expect(()=>decodeReceipt({...receipt,status:"FAILED"})).toThrow(/succeed/);
});
test("two distinct same-amount events survive reconciliation and correction",()=>{
  const events=[0,1].map(eventIndex=>({eventIndex,opIndex:0,txHash:"a".repeat(64),units:"50000000",rail:"sac",ledger:1,disposition:"ACCEPTED"}));
  const review=reviewStatement([events[0],events[0]],events,true,"100000000");
  expect(review.result).toMatchObject({outcome:"MISMATCH",observedUnits:"100000000",differenceUnits:"0"});
  expect(review.copy.map(r=>r.eventIndex)).toEqual([0,1]);
  expect(reconcileWindow(review.copy,events,true).outcome).toBe("MATCH");
});
import {proof,verifyProof} from "./src/browser-proof.ts";
test("receipt verification re-derives movements and detects changed totals",async()=>{
  const doc=proof(receipt,explain(receipt).focus);
  const bytes=()=>new TextEncoder().encode(JSON.stringify(doc));
  expect((await verifyProof(bytes())).details.balances[0].net).toBe("0");
  doc.calculation.balances[0].net="10000000000";
  await expect(verifyProof(bytes())).rejects.toThrow("Changed");
});
test.each(["shift","ssa-full-orbit-evidence"])("browser proof reads the original %s RPC archive",async name=>{
  const bytes=readFileSync("fixtures/recorded/jury-shop/"+name+".json.gz");
  const checked=await verifyProof(bytes);
  expect(checked.result).toContain(name==="shift"?"121 USDC":"120 USDC");
},20000);
import {checkRoute} from "../../packages/stellar/src/inspector.ts";
const {fee,deposit}=JSON.parse(readFileSync("fixtures/recorded/jury-shop/routes.json"));
test("fee sponsor is separate from delivered M payment and two exact path results",()=>{
  const tx=decodeReceipt(fee);
  expect(tx.feeBump).toBe(true);
  expect(tx.moves.map(m=>m.units)).toEqual(["20000000","10000000","30000000"]);
  expect(checkRoute(fee,tx.moves[0].route,"","XLM","20000000").result).toBe("RECEIPT_MATCH");
  expect(checkRoute(fee,tx.moves[1].route,"shop1042","XLM","40000000").result).toBe("RECEIPT_MATCH");
  expect(checkRoute(fee,tx.moves[0].route,"wrong","XLM","20000000").result).toBe("NO_MATCH");
});
test("Protocol 30 receipt proves a deposit only",()=>{
  const m=decodeReceipt(deposit).moves[0];
  expect(m.route).toMatch(/^W/);
  expect(checkRoute(deposit,m.route,"","XLM","10000000").result).toBe("CONTRACT_DEPOSIT_ONLY");
  expect(checkRoute(deposit,m.route,"","USDC","10000000").result).toBe("NO_MATCH");
});
import {connectWallet,walletAudit} from "../jury-demo/wallet.mjs";
const account=explain(receipt).focus;
test("wallet requests only a public account, rejects Mainnet and denied access",async()=>{
  const mock={isConnected:async()=>({isConnected:true}),requestAccess:async()=>({address:account}),
    getNetwork:async()=>({networkPassphrase:"Test SDF Network ; September 2015"})};
  expect(await connectWallet(mock)).toBe(account);
  await expect(connectWallet({...mock,getNetwork:async()=>({networkPassphrase:"Public Global Stellar Network ; September 2015"})})).rejects.toThrow("Testnet");
  await expect(connectWallet({...mock,requestAccess:async()=>({error:true})})).rejects.toThrow("declined");
  await expect(walletAudit({account,memo:"test",from:1,to:101,expected:"1",csv:""})).rejects.toThrow("100 ledgers");
});
test("wallet distinguishes timeouts before accepting a Testnet address",async()=>{
  vi.useFakeTimers();
  try{
    const api={isConnected:async()=>({isConnected:true}),requestAccess:async()=>({address:account}),
      getNetwork:async()=>({networkPassphrase:"Test SDF Network ; September 2015"})};
    for(const [method,message] of [["isConnected","extension response"],["requestAccess","request expired"],["getNetwork","confirm the network"]]){
      const failed=expect(connectWallet({...api,[method]:()=>new Promise(()=>{})})).rejects.toThrow(message);
      await vi.advanceTimersByTimeAsync(90001);
      await failed;
    }
  }finally{vi.useRealTimers();}
});
import {xdr} from "@stellar/stellar-sdk";
import {receiptEvidence} from "./src/browser-proof.ts";
test("ordered XDR events are part of the network comparison even with unchanged totals",()=>{
  const doc=proof(receipt,explain(receipt).focus);
  const meta=xdr.TransactionMeta.fromXdr(receipt.resultMetaXdr,"base64");
  meta.value.operations[0].events.reverse();
  const changed=structuredClone(doc);
  changed.source.resultMetaXdr=meta.toXdr("base64");
  expect(receiptEvidence(changed)).not.toEqual(receiptEvidence(doc));
});
