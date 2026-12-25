const el=id=>document.getElementById(id);
function link(url,label){
  const a=document.createElement("a");
  a.href=url;
  a.textContent=label;
  a.target="_blank";
  a.rel="noopener noreferrer";
  return a;
}
function fact(value,label,url){
  const card=url?link(url,""):document.createElement("div");
  const strong=document.createElement("strong");
  strong.textContent=value;
  card.append(strong,label);
  return card;
}
async function render(id,file,draw){
  try{
    const response=await fetch("./"+file);
    if(!response.ok)throw Error();
    el(id).replaceChildren(...draw(await response.json()));
  }catch{el(id).textContent="Record unavailable. Download the file or retry.";}
}
function explorer(hash,testnet){
  if(!/^[a-f0-9]{64}$/.test(hash))throw Error();
  return "https://stellar.expert/explorer/"+(testnet?"testnet":"public")+"/tx/"+hash;
}
render("receipts","books.json",data=>{
  if(data.id!==36 || data.network!=="TESTNET" || data.source!=="WORDPRESS_DIRECT_HORIZON")throw Error();
  return data.snapshots.map((s,i)=>fact(s.received.replace(/\.0+$/,"")+" USDC",["Partial","Paid in full","Overpaid"][i]+" · Ledger "+s.to,
    explorer(Object.keys(s.operations).at(-1).split("#")[0],true)));
});
render("observations","mainnet-v2.json",data=>{
  if(data.format!=="ssa-mainnet-study/v2")throw Error();
  const total=key=>data.windows.reduce((sum,w)=>sum+w[key],0).toLocaleString("en-US");
  const rows=data.windows.map(w=>{
    const row=document.createElement("tr");
    for(const n of [w.start,w.payments,w.circle.payments])row.insertCell().textContent=n;
    row.insertCell().append(w.sameRecipient?link(explorer(w.sameRecipient.hash,false),w.sameRecipient.amounts.join(" + ")):"0");
    return row;
  });
  el("windows").replaceChildren(...rows);
  const sum=k=>data.windows.reduce((v,w)=>v+w.circle[k],0).toLocaleString("en-US");
  el("subset").textContent=total("codeOnly")+" payments used the USDC code. "+total("otherIssuers")+" came from other issuers. Keeping one row per hash across recipients would omit "+sum("hashOnlyOmissions")+" Circle rows. One transaction paid the same recipient twice, with different amounts. The link opens both operations.";
  return [fact(total("payments"),"Direct payments"),fact(sum("payments"),"Circle USDC payments"),
    fact(sum("repeatedAmount"),"Same Circle amount and recipient within a transaction · extra rows")];
});
render("load","woo-v2.json",data=>{
  if(data.source!=="SYNTHETIC_HORIZON_IN_WORDPRESS")throw Error();
  const get=phase=>data.runs.find(r=>r.phase===phase);
  return [fact(get("separate").calls.pages.toLocaleString("en-US"),"Pages requested separately"),
    fact(get("batch").calls.pages,"Pages in one batch"),fact(get("gap").inconclusive+" / 20","Orders held during the gap")];
});

import {repairs} from "./repairs.mjs";
import {reviewStatement} from "./reconcile-window.mjs";
function compareRepairs(){
  const record=repairs(reviewStatement);
  el("repair-scores").replaceChildren(...record.scores.map(s=>{
    const row=document.createElement("tr");
    for(const n of [s.name,s.correct,s.falseMatch,s.repaired,s.manualRows])row.insertCell().textContent=n;
    return row;
  }));
  const counts=["wrongCopy","missedExcess","unstable"].map(k=>record.scores.reduce((n,r)=>n+r[k],0));
  el("repair-summary").textContent="Across the methods · "+counts[0]+" incorrect repairs · "+counts[1]+" missed overpayments · "+counts[2]+" unstable rechecks";
  el("download-repairs").onclick=()=>{
    const a=document.createElement("a");
    a.href=URL.createObjectURL(new Blob([JSON.stringify(record,null,2)],{type:"application/json"}));
    a.download="ssa-synthetic-repairs.json";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
  };
}
el("rerun").onclick=compareRepairs;
compareRepairs();

import {readCase} from "./books.mjs";
import {units} from "./report.mjs";
render("second-store","books-second.json",data=>{
  const result=readCase(data,reviewStatement);
  if(data.id!==38||data.store.noteId!==data.store.repeatNoteId||data.store.paid!==false)throw Error();
  return [fact(units(result.result.reportedUnits)+" USDC","Journal"),fact(units(result.result.observedUnits)+" USDC","Stellar"),
    fact(units(result.orderDifference)+" USDC","Excess under review")];
});

import {challenge} from "./repairs.mjs";
function runChallenge(){
  const record=challenge(reviewStatement);
  const rows=record.runs.flatMap(run=>run.scores.map(score=>{
    const row=document.createElement("tr");
    for(const n of [run.rail.toUpperCase(),score.name,score.correct,score.falseMatch,score.repaired,score.unresolved])
      row.insertCell().textContent=n;
    return row;
  }));
  el("challenge-scores").replaceChildren(...rows);
  const details=record.runs.flatMap(run=>run.details.filter(r=>r.name==="SSA"));
  const count=metric=>details.filter(d=>d[metric]).length;
  el("challenge-summary").textContent="SSA · "+count("solved")+" corrected reports · "+count("wrongCopy")+" incorrect repairs · "+
    count("manualViolation")+" copies issued on unknown rows or gaps · "+count("unstable")+" unstable rechecks. Seed "+record.seed+".";
  el("challenge-download").onclick=()=>{
    const a=document.createElement("a");
    a.href=URL.createObjectURL(new Blob([JSON.stringify(record,null,2)],{type:"application/json"}));
    a.download="ssa-challenge.json";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
  };
}
el("challenge-run").onclick=runChallenge;
runChallenge();

import {compareStore} from "./books.mjs";
async function compareImports(){
  el("review-runs").disabled=true;
  el("store-check").textContent="Replaying both imports…";
  el("store-runs").replaceChildren();
  el("store-edits").replaceChildren();
  try{
    const records=await (await fetch("./store-comparison.json")).json();
    if(records.length!==2||records[0].id!==36||records[1].id!==38)throw Error();
    const results=records.map(record=>compareStore(record,reviewStatement));
    for(const result of results){
      const row=document.createElement("tr");
      for(const field of [result.order,result.status,...[result.due,result.original,result.verified,result.corrected,result.excess].map(units)])
        row.insertCell().textContent=field;
      el("store-runs").append(row);
      for(const edit of result.edits){
        const li=document.createElement("li");
        li.append(result.order+" · Row "+edit.line+" · "+units(edit.before)+" to "+units(edit.after)+" USDC · ",
          link("https://stellar.expert/explorer/testnet/tx/"+edit.receipt.txHash,edit.receipt.txHash.slice(0,12)+"…"));
        el("store-edits").append(li);
      }
    }
    el("store-check").textContent="Both corrected copies match the recorded receipts. Four incorrect rows found across the two edited exports. No order was changed.";
  }catch{el("store-check").textContent="Could not confirm both archives. Keep open.";el("store-runs").replaceChildren();el("store-edits").replaceChildren();}
  finally{el("review-runs").disabled=false;}
}
el("review-runs").onclick=compareImports;
compareImports();

import {reviewBatch} from "./reconcile-window.mjs";
import {extendedComparison} from "./multi.mjs";
import {batches} from "./shift-plan.mjs";
function multi(){
  const comparison=extendedComparison(reviewBatch);
  el("multi-results").replaceChildren(...comparison.methods.map(method=>{
    const row=document.createElement("tr");
    for(const field of ["name","correct","copies","holds","unsafe"])row.insertCell().textContent=method[field];
    return row;
  }));
  const missing=comparison.methods[3].trials.filter(r=>["bothMissing","oneMissing"].includes(r.pattern)&&r.unsafe).length;
  el("multi-detail").textContent="Shared IDs in reports missed "+missing+" disputes when at least one report omitted the receipt. The independent full rebuild and SSA tied.";
  el("multi-download").onclick=()=>{
    const a=document.createElement("a");
    a.href=URL.createObjectURL(new Blob([JSON.stringify({...comparison,inputs:[...batches(true)]})],{type:"application/json"}));
    a.download="ssa-synthetic-batches.json";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
  };
}
el("multi-run").onclick=multi;
multi();

fetch("./scale.json").then(res=>res.json()).then(data=>{
  for(const sample of data.rows.filter(r=>r.size===100000 && ["full","cache","SSA"].includes(r.name))){
    const row=el("scale-table").insertRow();
    row.insertCell().textContent={full:"Independent rebuild",cache:"Single-event cache",SSA:"SSA index"}[sample.name];
    for(const n of [sample.deltaMs.median,sample.deltaMs.p95,sample.buildMs.median])
      row.insertCell().textContent=n.toFixed(3)+" ms";
  }
}).catch(()=>{el("scale-table").insertRow().insertCell().textContent="Timings unavailable";});

Promise.all(["db","research"].map(async n=>(await fetch("./"+n+".json")).json())).then(([db,research])=>{
  for(const row of db.rows.filter(r=>r.size===100000)){
    const tr=document.createElement("tr");
    for(const n of [row.count,row.writeMs.p50,row.deltaMs.p50,row.deltaMs.p95,row.coldMs.p50]){
      const cell=document.createElement("td");
      cell.textContent=n===row.count?String(n):n.toFixed(2);
      tr.append(cell);
    }
    el("storage").append(tr);
  }
  el("example-public").href="https://stellar.expert/explorer/public/tx/"+research.windows.find(w=>w.example).example;
}).catch(()=>{el("example-public").textContent="Download raw measurements to review offline.";});

function factRow(values){
  const tr=document.createElement("tr");
  for(const value of values)tr.insertCell().textContent=value;
  return tr;
}
render("results23","study23.json",({stats,scale})=>{
  const names=["Incoming total","Deposit hash","Deposit event","Full replay","Incremental","SSA"];
  const big=scale.at(-1);
  el("effort23").textContent="Separate shift simulation: "+big.count.toLocaleString("en-US")+" orders, one omitted refund every 20 orders. "+big.reviewCandidates.toLocaleString("en-US")+" orders flagged for review. No operator time was measured.";
  return Object.values(stats).map((r,i)=>factRow([names[i],r.correct,r.unsafe,r.unnecessary,r.medianUs.toFixed(2),r.p95Us.toFixed(2)]));
});
render("publicRows","public23.json",({windows})=>{
  const sum=fn=>windows.reduce((n,w)=>n+fn(w),0).toLocaleString("en-US");
  el("sample23").textContent=sum(w=>w.records)+" Horizon records across "+windows.length+" separate windows. Direct payments only below.";
  return [["circle","Circle USDC"],["xlm","XLM"],["other","Other"]].map(([key,title])=>
    factRow([title,...["direct","firstPage","hashExtras","repeated","muxed","routeLoss"].map(k=>sum(w=>w[key][k]))]));
});
for(const [key,name] of [["circle","Circle USDC"],["xlm","XLM"]]){
  render(key+"23",key+".json",r=>[name+" · Separate 100-ledger sample. "+r.events+" transfers, "+r.multiEventOperations+" operations with multiple transfers. Of "+r.accountTransactionPairs+" account and transaction pairs, "+r.twoWay+" moved funds both ways and "+r.offsetToZero+" netted to zero."]);
}
render("results24","study24.json",({stats})=>{
  const names=["Incoming total","Deposit hash","Deposit event","Full replay","Incremental","SSA 2.3","Versioned replay","SSA 2.4"];
  return Object.values(stats).map((r,i)=>factRow([names[i],r.correct,r.unsafe,r.holds,r.duplicates,r.p50us.toFixed(2),r.p95us.toFixed(2)]));
});
