import {execFileSync} from "node:child_process";
import {readFile,writeFile} from "node:fs/promises";
import assert from "node:assert/strict";
import {classicPayments,parseClassic} from "../jury-demo/report.mjs";
import {readCase,readJournal} from "../jury-demo/books.mjs";
import {reviewStatement} from "../../packages/domain/src/reconcile-window.ts";

const [mode,file,out]=process.argv.slice(2);
const input=JSON.parse(await readFile(file,"utf8"));
const data=Array.isArray(input)?input[Number(out)]:input;
const {order,report}=parseClassic(data.operationCsv);
assert.equal(report.length,3);
const container=process.env.SSA_HLEDGER_CONTAINER;
assert(/^ssa-accounting-[a-z0-9-]+$/.test(container));
function run(args,input=""){
  return execFileSync("docker",["exec","-i",container,...args],{input,encoding:"utf8",timeout:30000});
}
const version=run(["hledger","--version"]).trim().split(",")[0];
assert.equal(version,"hledger 1.32.3");
if(mode==="capture"){
  data.observed=await classicPayments(data.scope);
  const dates=await Promise.all(report.map(async row=>{
    const r=await fetch("https://horizon-testnet.stellar.org/transactions/"+row.txHash,{redirect:"error",signal:AbortSignal.timeout(15000)});
    assert(r.ok);
    const tx=await r.json();
    assert(tx.successful && tx.hash===row.txHash && tx.memo===data.scope.memo);
    return tx.created_at.slice(0,10);
  }));
  assert.equal(new Set(dates).size,1);
  data.date=dates[0];
}else assert.equal(mode,"replay");
const rules="fields date,description,amount\naccount1 assets:stellar\naccount2 income:store\ncurrency USDC\n";
// For new runs, independently fetch the accounting feed from Horizon, without taking amounts from the plugin.
const csv=data.independentFeed?data.observed.map(o=>data.date+","+order+"_"+o.txHash+"_"+o.opIndex+","+(BigInt(o.units)/10000000n)+"."+String(BigInt(o.units)%10000000n).padStart(7,"0")+"\n"):data.operationCsv.trim().split("\n").slice(1).map(line=>{
  const [id,,,hash,index,value]=line.split(",");
  return data.date+","+id+"_"+hash+"_"+index+","+value+"\n";
});
function experiment(first,full=csv.join("")){
  const dir=run(["mktemp","-d"]).trim();
  const write=(name,body)=>run(["sh","-ec",'cat > "$1"',"write",dir+"/"+name],body);
  write("feed.csv.rules",rules);
  write("journal","");
  const outputs=[];
  for(const body of [first,full,full]){
    write("feed.csv",body);
    run(["sh","-ec",'cd "$1" && hledger -f journal import feed.csv',"import",dir]);
    outputs.push(run(["cat",dir+"/journal"]));
  }
  assert.equal(outputs[1],outputs[2]);
  return {first,full,firstJournal:outputs[0],journal:outputs[1],repeatUnchanged:true};
}
const captured={...data,version,rules,control:experiment(csv[0]+csv[1]),delayed:experiment(csv[0]+csv[2])};
const checked=readCase(captured,reviewStatement);
if(mode==="capture"||data.rebuild){
  const swapped=csv.map((line,i)=>{
    const fields=line.split(",");
    fields[2]=csv[i===0?1:i===1?0:i].split(",")[2];
    return fields.join(",");
  }).join("");
  const clean=experiment(csv.join(""));
  const corrupted=experiment(swapped,swapped);
  assert.equal(clean.journal,captured.control.journal);
  const review=reviewStatement(readJournal(corrupted.journal,order,data.date),data.observed,true,data.due);
  assert.equal(review.result.differenceUnits,"0");
  assert.deepEqual(review.changes.map(c=>c.action),["CORRECT_AMOUNT","CORRECT_AMOUNT"]);
  assert.equal(reviewStatement(review.copy,data.observed,true,data.due).result.outcome,"MATCH");
  captured.rebuild={clean,corrupted,...(data.rebuild?.notes?{notes:data.rebuild.notes}:{})};
  console.log("Clean rebuild matched. Swapped CSV survived full import with equal total. SSA found both incorrect rows.");
}
if(mode==="replay")assert.deepEqual(captured,data);
else await writeFile(out,JSON.stringify(captured,null,2)+"\n");
console.log(version,order,checked.result.outcome,checked.result.reportedUnits,checked.result.observedUnits);
