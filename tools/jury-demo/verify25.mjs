import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import {controls25} from "./anchor25.mjs";
import {readCase} from "./case25.mjs";
const result=await readCase(readFileSync(process.argv[2]),process.argv.includes("--online"));
const controls=controls25();
assert(controls.every(c=>c.expected===c.actual));
console.log(result.source,result.live?"LIVE TESTNET":"OFFLINE",result.reference.reason,result.mismatch.reason,result.stale,result.decision);
console.log("WC-11 exit",result.exit,"SEP-24 local controls",controls.length);
import {createHash} from "node:crypto";
import {join,dirname} from "node:path";
import {checkSdf25} from "../../packages/stellar/src/anchor25.ts";
import {lookup} from "../../packages/stellar/src/inspector.ts";
import {compareInputs} from "./store24.mjs";
const bytes=readFileSync(join(dirname(process.argv[2]),"anchor25.json"));
assert.equal(createHash("sha256").update(bytes).digest("hex"),"7e0e8b27f964118bc259c4ad7075a0b523f71a693d73e4f78cb487f4c5be3ab1");
const observation=JSON.parse(bytes);
assert.equal(checkSdf25(observation),"MATCH");
if(process.argv.includes("--online")){
  const fresh=await lookup(observation.receipt.txHash);
  compareInputs([fresh],[observation.receipt]);
  assert.equal(checkSdf25({...observation,receipt:fresh}),"MATCH");
}
console.log("Separate SDF deposit",observation.before.status,"to",observation.report.status,
  "· 1.8 USDC MATCH · provider snapshot /",result.live?"live RPC":"recorded RPC");
