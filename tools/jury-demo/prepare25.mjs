import {readFileSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {gunzipSync,gzipSync} from "node:zlib";
import {createHash} from "node:crypto";
import {recorded24,csvTerms} from "./store24.mjs";
import {sign25} from "../testnet-demo/src/sign25.ts";
import {inspectShop,checkTrace} from "./shop25.mjs";
import assert from "node:assert/strict";
const dir=process.argv[2],base="fixtures/recorded/jury-shop/";
const load=name=>JSON.parse(readFileSync(join(dir,name+".json")));
const captured=dir!=="--training";
let data,terms,proof,pin,trace=null;
if(captured){
  data=load("shop24");({terms,proof}=load("signed25"));pin=load("pin25");trace=load("trace-live");
  const checked=await inspectShop(data,{terms,proof},pin);
  checkTrace(checked,terms,trace);
  const {registry,anchor}=checked;
  assert.equal(trace.commitment,registry.commitment);assert.equal(trace.anchor,anchor);
  assert(trace.cancellation.afterCancel.records===0&&trace.race.after.records===1&&trace.race.after.notes===1);
}else{
  const bytes=readFileSync(base+"store24.json.gz");
  assert.equal(createHash("sha256").update(bytes).digest("hex"),"b705523121dcf82045d45865f8e51122c69b483ef04b0cc656aab0a8cd7f2d27");
  data=JSON.parse(gunzipSync(bytes));({terms}=await recorded24(data));
  ({proof,pin}=sign25(terms,"training-only").finish(terms));
}
const bytes=gzipSync(JSON.stringify({captured,terms,proof,trace,data}),{level:9});
const digest=createHash("sha256").update(bytes).digest("hex");
writeFileSync(base+"shop25.json.gz",bytes);
writeFileSync(base+"signature25.json",JSON.stringify(proof));
writeFileSync(base+"registry25.csv",csvTerms(terms));
writeFileSync("tools/jury-demo/pin25.mjs","// Public pins from the companion. Never trust a key in the upload.\nexport const shopPin="+JSON.stringify({...pin,latest:null})+";\nexport const archivePin="+JSON.stringify(digest)+";\n");
