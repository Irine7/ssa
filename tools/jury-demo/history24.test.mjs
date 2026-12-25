import {test,expect} from "vitest";
import {network} from "../../packages/stellar/src/inspector.ts";
import {coverage,historical} from "../../packages/stellar/src/history24.mjs";
test("expiry differs from unhealthy, wrong network and future ledgers",async()=>{
  const rpc={call:async()=>({passphrase:network,status:"healthy",oldestLedger:2,latestLedger:8})};
  expect(await coverage(2,8,rpc)).toBe(true);
  expect(await coverage(1,8,rpc)).toBe(false);
  await expect(coverage(1,9,rpc)).rejects.toThrow();
  await expect(coverage(1,8,{call:async()=>({passphrase:"other"})})).rejects.toThrow();
});
test("no silent fallback on conflict",async()=>{
  const d={journal:{refund:{txHash:"1"}}};
  await expect(historical(d,undefined,async()=>Response.json({hash:"other"}))).rejects.toThrow("conflict");
  expect((await historical(d,undefined,async()=>new Response(null,{status:404}))).mode).toBe("OFFLINE");
});
import {gunzipSync} from "node:zlib";
import {readFileSync} from "node:fs";
import {circle} from "../../packages/stellar/src/inspector.ts";
test("Horizon evidence is partial even with a matching refund",async()=>{
  const d=JSON.parse(gunzipSync(readFileSync("fixtures/recorded/jury-shop/merchant.json.gz")));
  const r=d.journal.refund;
  const e={amount:"1.0000000",asset_issuer:circle.getIssuer(),asset_code:"USDC"};
  const records=[{...e,type:"contract_debited",contract:d.contract},{...e,type:"account_credited",account:d.source}];
  const get=async path=>Response.json(path.endsWith("effects")?{_embedded:{records}}:
    {hash:r.txHash,successful:true,ledger:r.ledger,result_xdr:r.resultXdr,envelope_xdr:r.envelopeXdr});
  const archive={journal:{refund:r}};
  expect(await historical(archive,undefined,get)).toEqual({mode:"HISTORICAL",checked:1});
  records[1].amount="0.9000000";
  await expect(historical(archive,undefined,get)).rejects.toThrow("Refund conflict");
});
