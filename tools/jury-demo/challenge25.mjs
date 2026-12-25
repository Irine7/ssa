import {readFileSync,writeFileSync} from "node:fs";
import {createHash,randomBytes} from "node:crypto";
import {gunzipSync} from "node:zlib";
import {join} from "node:path";
import assert from "node:assert/strict";
import {guard,versioned} from "./replay25.mjs";
import {recorded24} from "./store24.mjs";
import {readTerms} from "../../packages/stellar/src/store24.ts";
import {sign25} from "../testnet-demo/src/sign25.ts";
import {inspect25} from "../../packages/stellar/src/registry25.ts";
import {canonicalJson,parseEvidenceJson} from "../../packages/contracts/src/canonical-json.ts";
const [mode,dir,lock]=process.argv.slice(2);
const save=(name,data)=>writeFileSync(join(dir,name+".json"),JSON.stringify(data,null,2)+"\n",{flag:"wx"});
const raw=name=>readFileSync(join(dir,name+".json"));
const load=name=>parseEvidenceJson(raw(name).toString(),15);
const sha=data=>createHash("sha256").update(data).digest("hex");
const runner=sha(["./challenge25.mjs","./replay25.mjs","./methods23.mjs","../../packages/domain/src/guard24.ts",
  "../../packages/domain/src/settlement24.ts","../../packages/stellar/src/registry25.ts","../../packages/stellar/src/store24.ts",
  "../../packages/contracts/src/canonical-json.ts","../../pnpm-lock.yaml","./protocol-25.md"]
  .map(p=>sha(readFileSync(new URL(p,import.meta.url)))).join(""));
const methods={versioned,authenticated:versioned,ssa:guard};
const stamp=()=>({runner,input:sha(raw("input")),answers:sha(raw("answers"))});
function unique(list){
  assert(Array.isArray(list)&&list.length>=30&&list.length<=1000);
  const seen=new Set();
  for(const x of list){
    assert(!("expected" in x)&&!x.type&&x.terms.length===2&&x.changes.length===2&&[1,2].includes(x.attempts));
    const key=sha(canonicalJson({terms:x.terms,events:x.events,report:x.report,complete:x.complete,changes:x.changes,attempts:x.attempts}));
    assert(!seen.has(key),"Duplicate case");seen.add(key);
  }
  return [...seen];
}
if(mode==="generate"){
  const seed=randomBytes(12).toString("hex");
  const {terms}=await recorded24(JSON.parse(gunzipSync(readFileSync("fixtures/recorded/jury-shop/store24.json.gz"))));
  const inputs=[],answers=[];
  for(let n=0;n<40;n++){
    const prefix=sha(seed+":"+n).slice(0,12);
    const rows=[terms[1],terms[21]].map((o,i)=>({...o,order_id:"WC-"+prefix+i,amount:String(n+1)}));
    const {proof,pin}=sign25(rows,"internal",100).finish(rows,200);
    const events=rows.flatMap((o,i)=>["DEPOSIT","SETTLED"].map(kind=>({id:o.invoice_id,payer:o.payer,
      units:String(10000000n*BigInt(n+1)),hash:prefix+kind,event:i,kind})));
    const x={terms:rows,proof,pin,events,report:structuredClone(events),complete:true,changes:[{},{}],attempts:1,now:300};
    const family=["clean","swap","expired","repeat","cancel","report","gap","compound","changed","newer"][n%10];
    const expected=["swap","expired","gap","compound","newer"].includes(family)?[0,0]:["cancel","changed","report"].includes(family)?[0,1]:[1,1];
    if(["swap","compound"].includes(family))[rows[0].order_id,rows[1].order_id]=[rows[1].order_id,rows[0].order_id];
    if(family==="expired")x.now=300200;
    if(family==="newer")pin.latest="0".repeat(64);
    if(family==="repeat")x.attempts=2;
    if(["cancel","compound"].includes(family))x.changes[0].status="cancelled";
    if(family==="changed")x.changes[0].revision=2;
    if(family==="report")x.report.shift();
    if(family==="gap")x.complete=false;
    const reasons={swap:"BINDING_MISMATCH",compound:"BINDING_MISMATCH",expired:"EXPIRED",newer:"HISTORICAL",gap:"INCOMPLETE",cancel:"ORDER_CHANGED",changed:"ORDER_CHANGED",report:"JOURNAL"};
    answers.push({family,expected,reasons:expected.map(v=>v?"REVIEW":reasons[family])});inputs.push(x);
  }
  save("input",inputs);save("answers",answers);save("origin",{source:"INTERNAL",seed});
}else if(mode==="commit"){
  const fingerprints=unique(load("input"));
  save("commit",{...stamp(),fingerprints});
  console.log(sha(raw("commit")));
}else if(mode==="predict"){
  const commit=load("commit");
  assert.equal(sha(raw("commit")),lock);
  assert.equal(commit.runner,runner);assert.equal(commit.input,sha(raw("input")));
  const list=load("input");
  assert.deepEqual(unique(list),commit.fingerprints);
  const predictions={};
  for(const [name,fn] of Object.entries(methods)){
    const kernel=[],pipeline=[],signature=[];
    const rows=list.map(x=>{
      const start=performance.now();
      const store=readTerms(JSON.stringify(x.terms));
      const c={...x,orders:store.rows.map(r=>({id:r.invoice_id,due:r.due,payer:r.payer}))};
      const sign=performance.now();
      const auth=name==="versioned"?null:inspect25(store,JSON.stringify(x.proof),x.pin,x.now);
      const mid=performance.now();
      const counts=fn(c);
      const end=performance.now();
      const decisions=counts.map((count,i)=>{
        const id=c.orders[i].id;
        const trace=c.events.filter(e=>e.id===id).map(e=>e.hash+"#"+e.event);
        const reason=auth&&!auth.current?auth.reason:!c.complete?"INCOMPLETE":count?"REVIEW":
          Object.keys(c.changes[i]).length?"ORDER_CHANGED":"JOURNAL";
        return {id,count:auth&&!auth.current?0:count,trace,reason};
      });
      kernel.push(mid<=end?(end-mid)*1000:0);signature.push((mid-sign)*1000);pipeline.push((performance.now()-start)*1000);
      return decisions;
    });
    function time(a){a.sort((x,y)=>x-y);return [0.5,0.95].map(p=>Math.round(a[Math.ceil(p*a.length)-1]));}
    predictions[name]={rows,kernelUs:time(kernel),pipelineUs:time(pipeline),signatureUs:time(signature)};
  }
  save("predictions",{runner,commit:lock,predictions,inputBytes:raw("input").length,networkCalls:0,maxRSSKiB:process.resourceUsage().maxRSS});
  console.log(sha(raw("predictions")));
}else if(mode==="score"){
  assert.equal(sha(raw("predictions")),lock);
  const p=load("predictions"),a=load("answers");
  assert.equal(p.commit,sha(raw("commit")));
  const {fingerprints,...frozen}=load("commit");
  assert.deepEqual(frozen,stamp());assert.equal(a.length,fingerprints.length);
  assert(new Set(a.map(r=>r.family)).size>=6);
  const stats={};
  for(const [name,run] of Object.entries(p.predictions)){
    const r=stats[name]={unsafe:0,holds:0,duplicates:0,wrongReasons:0,missingTrace:0,errors:[]};
    run.rows.forEach((pair,i)=>pair.forEach(({count,reason,trace},j)=>{
      const {expected,reasons}=a[i];assert([0,1].includes(expected[j])&&typeof reasons[j]==="string");
      if(count&&!expected[j])r.unsafe++;
      if(!count&&expected[j])r.holds++;
      if(count>1)r.duplicates+=count-1;
      if(reason!==reasons[j])r.wrongReasons++;
      if(count&&!trace.length)r.missingTrace++;
      if(count!==expected[j]||reason!==reasons[j])r.errors.push([i,j]);
    }));
  }
  save("scores",{stats,lock,cases:a.length});console.table(Object.entries(stats).map(([method,{errors,...row}])=>({method,...row})));
  assert.equal(stats.ssa.unsafe+stats.ssa.duplicates,0);
}else throw Error("generate | commit | predict | score, directory, lock");
