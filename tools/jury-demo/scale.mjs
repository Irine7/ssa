import {shiftIndex} from "../../packages/domain/src/shift-index.ts";
import assert from "node:assert/strict";
import {writeFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {cpus} from "node:os";
import {batches} from "./shift-plan.mjs";
import {reviewBatch} from "../../packages/domain/src/reconcile-window.ts";
if(!process.argv[2] || !global.gc)throw Error("node --expose-gc tools/jury-demo/scale.mjs <new.json>");
for(const {orders} of batches(true)){
  assert.equal(shiftIndex(orders).action,reviewBatch(orders).action);
}
function make(i){
  const row={txHash:i.toString(16).padStart(64,"0"),opIndex:0,units:"10000000"};
  return {orderId:String(i),expectedUnits:row.units,covered:true,report:[row],observed:[{...row,ledger:100+i,rail:"classic",disposition:"ACCEPTED"}]};
}
// Independent single-event control. No SSA imports in ownership or action selection.
function control(list,kind){
  const entries=new Map(),counts=new Map();
  let errors=0,repairs=0,shared=0;
  function change(key,n){
    const was=counts.get(key)||0;
    shared+=Number(was+n>1)-Number(was>1);
    counts.set(key,was+n);
  }
  function apply(rows){
    for(const o of rows){
      const prior=entries.get(o.orderId);
      if(prior){
        errors-=prior.bad;repairs-=prior.copy;
        if(prior.key)change(prior.key,-1);
      }
      const a=o.observed[0], b=o.report[0];
      const key=kind==="events"||kind==="totals"?null:a.txHash+"/"+a.opIndex;
      if(key)change(key,1);
      const bad=Number(!o.covered || a.units!==o.expectedUnits ||
        (kind==="totals"?b?.units!==a.units:!!b && (a.txHash!==b.txHash||a.opIndex!==b.opIndex)));
      const copy=Number(!bad && b?.units!==a.units);
      errors+=bad; repairs+=copy;
      entries.set(o.orderId,{key,bad,copy});
    }
    return errors||shared?"HOLD":repairs?"COPY":"CLOSE";
  }
  return {action:apply(list),replace:apply};
}
function summary(raw){
  const sorted=[...raw].sort((a,b)=>a-b);
  return {median:sorted[Math.ceil(raw.length/2)-1],p95:sorted[Math.ceil(raw.length*.95)-1],raw};
}
const methods=["totals","events","full","cache","SSA"];
const result={source:"SYNTHETIC",node:process.version,cpu:cpus()[0].model,controlsChecked:440,rows:[]};
const container=process.env.SSA_HLEDGER_CONTAINER;
for(const size of [100,1000,10000,100000]){
  const list=Array.from({length:size},(_,i)=>make(i));
  const five=Array.from({length:5},(_,i)=>list[i*size/5]);
  const cases=[
    ["COPY",five.map(o=>({...o,report:[]}))],
    ["HOLD",five.map(o=>({...o,covered:false}))],
    ["HOLD",five.map(o=>({...list[Number(o.orderId)+1],orderId:o.orderId}))],
    ["CLOSE",five]
  ];
  const stats=Object.fromEntries(methods.map(m=>[m,{build:[],delta:[],heap:[],unsafe:0,correct:0}]));
  for(let trial=0;trial<7;trial++)for(let j=0;j<methods.length;j++){
    const name=methods[(trial+j)%methods.length],s=stats[name];
    const full=name==="full"||name==="events"||name==="totals";
    const snapshot=list.slice();
    global.gc();
    const before=process.memoryUsage().heapUsed, start=performance.now();
    const state=name==="SSA"?shiftIndex(list):control(list,name);
    s.build.push(performance.now()-start);
    s.heap.push(process.memoryUsage().heapUsed-before);
    assert.equal(state.action,"CLOSE");
    let rev=1;
    function apply(patch){
      if(!full)return state.replace(patch,++rev);
      for(const row of patch)snapshot[Number(row.orderId)]=row;
      return control(snapshot,name).action;
    }
    for(const [expected,patch] of cases){
      const t=performance.now(),action=apply(patch);
      s.delta.push(performance.now()-t);
      if(action===expected)s.correct++;
      else if(action==="CLOSE")s.unsafe++;
      if(!["events","totals"].includes(name))assert.equal(action,expected,name+" "+size+" "+expected);
      assert.equal(apply(five),"CLOSE");
    }
  }
  for(const name of methods){
    const s=stats[name];
    result.rows.push({size,name,correct:s.correct,unsafe:s.unsafe,changes:28,touched:["cache","SSA"].includes(name)?5:size,
      buildMs:summary(s.build),deltaMs:summary(s.delta),heapBytes:summary(s.heap)});
  }
  console.log(size,methods.map(m=>[m,summary(stats[m].delta).median,stats[m].correct]));
}
if(container){
  assert.match(container,/^ssa-accounting-[a-z0-9-]+$/);
  const run=(cmd,input="")=>execFileSync("docker",["exec","-i",container,"sh","-ec",cmd],{encoding:"utf8",input,timeout:240000});
  result.accounting={version:run("hledger --version").trim().split(",")[0],rows:[]};
  run("cat > /tmp/ledger.csv.rules","fields date, description, amount\naccount1 assets:shop\naccount2 income:sales\n");
  for(const size of [100,1000,10000,100000]){
    run("cat > /tmp/ledger.csv",Array.from({length:size},(_,i)=>"2026-12-25,order"+i+",1.00 USDC\n").join(""));
    const lines=run('for i in 1 2 3 4 5 6 7; do t=$(date +%s%N); hledger -f /tmp/ledger.csv balance assets:shop -N; echo TIME $((($(date +%s%N)-t))); done');
    const timings=Array.from(lines.matchAll(/TIME (\d+)/g),m=>Number(m[1])/1e6);
    assert.equal(timings.length,7);
    assert.equal(lines.split("assets:shop").length,8);
    result.accounting.rows.push({size,rebuildMs:summary(timings)});
    console.log("hledger",size,summary(timings).median);
  }
}
writeFileSync(process.argv[2],JSON.stringify(result,null,2)+"\n",{flag:"wx"});
