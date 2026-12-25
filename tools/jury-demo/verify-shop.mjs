import {decodeOrders,wooDestination} from "../../packages/stellar/src/bell.ts";
import {discover} from "../testnet-demo/src/woo-bell.ts";
import {formatAmount} from "../../packages/domain/src/money.ts";
import {readFile} from "node:fs/promises";
import assert from "node:assert/strict";
const path=process.argv.slice(2).find(a=>a!=="--online")??"fixtures/recorded/jury-shop/woo-bell.json";
const data=JSON.parse(await readFile(path,"utf8"));
const online=process.argv.includes("--online");
const proof=decodeOrders(data);
if(online){
  const receipts=await discover(data.recipient,data.start,data.end);
  assert.deepEqual(decodeOrders({...data,receipts}).transfers,proof.transfers);
}
assert.equal(proof.rows.length,data.final.length);
for(const [i,row] of proof.rows.entries()){
  const text=JSON.stringify({format:"ssa-woo-bell/v1",network:"TESTNET",asset:"USDC",contract:data.recipient,id:row.id,units:row.due}).replace("/",String.raw`\/`); // wp_json_encode escapes the format separator.
  assert.equal((await wooDestination(text,row.fingerprint)).address,row.address);
  const state=data.final[i];
  assert.equal(String(state.id),row.id);
  assert.equal(state.received,formatAmount(row.received));
  assert.equal(state.result,row.received===BigInt(row.due)?"EXACT":row.received>BigInt(row.due)?"OVERPAYMENT":row.received?"PARTIAL":"UNPAID");
  assert.equal(state.status,"pending");
  assert.equal(state.paid,false);
}
console.log(online?"LIVE_TESTNET":"RECORDED_TESTNET",proof.rows.length,"orders",proof.transfers.length,"verified transfers");
