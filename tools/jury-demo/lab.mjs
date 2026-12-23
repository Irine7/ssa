import {reconcileWindow,reviewStatement,merchantRegister,reconcileShift} from "./reconcile-window.mjs";
import {download,units} from "./report.mjs";
import {batchRows,header,readBatch} from "./batch.mjs";
import {compare,eventCases} from "./study.mjs?v=12";

const el=id=>document.getElementById(id);
const money=n=>n===null?"Unknown":units(n);
const node=(tag,text,style="")=>{ const n=document.createElement(tag); n.textContent=text; n.className=style; return n; };
const action=(title,fn)=>{const b=node("button",title,"secondary");b.onclick=fn;return b;};
const requested=new URLSearchParams(location.search).get("view");
const view=["challenge","study"].includes(requested)?requested:"shift";
for(const a of document.querySelectorAll(".lab-nav a")) {
  if(!a.href.includes("desk.html") && (new URL(a.href).searchParams.get("view") || "shift")===view) a.setAttribute("aria-current","page");
}
function table(id,rows) {
  el(id).replaceChildren(...rows.map(fields=>{
    const tr=document.createElement("tr");
    tr.append(...fields.map(v=>node("td",v)));
    return tr;
  }));
}
function study() {
  const {scores,details}=compare(reconcileWindow);
  table("scores",scores.map(s=>[s.name,s.correct,s.falseClear,s.falseAlarm,s.gapClear,s.unknown,s.ms.toFixed(2)]));
  table("patterns",details.slice(0,10).map(d=>Object.values(d).slice(1)));
  el("bars").replaceChildren(...scores.map(s=>{
    const row=node("div","");
    const bar=document.createElement("progress");
    bar.max=1000;bar.value=s.correct;bar.setAttribute("aria-label",s.name);
    row.append(node("strong",s.name),bar,node("span",s.correct+" / 1000"));
    return row;
  }));
  el("study-csv").onclick=()=>download("ssa-study.csv",Object.keys(details[0]).join(","),details.map(d=>Object.values(d)));
  const events=compare(reconcileWindow,eventCases());
  table("events",events.scores.map(s=>[s.name,s.correct,s.falseClear]));
  el("event-csv").onclick=()=>download("ssa-events.csv",Object.keys(events.details[0]).join(","),events.details.map(d=>Object.values(d)));
  el("run").onclick=study;
}
function shift(example) {
  let batch=example, original=batch.rows, rows=original, gap=false, copied=false;
  el("scope").textContent=example.transactions+" transactions checked across Testnet ledgers "+example.from+" to "+example.to+". Orders use the same merchant and different text memos.";
  el("sample").onclick=()=>download("store.csv",header,batchRows(example,example.rows));
  function render() {
    const audit=reconcileShift(rows.map((row,i)=>({...row,covered:row.covered && !(gap && i===0)})));
    el("claimed").textContent=money(audit.reportedUnits);
    el("unique").textContent=money(audit.uniqueUnits);
    el("overlap").textContent=money(audit.disputedUnits);
    const issues=audit.results.filter(r=>r.issues.length);
    el("decision").textContent=!audit.complete?"Keep open · incomplete history":audit.canClose?"Ready to close this range":"Keep open · "+issues.length+" orders need review";
    el("source").textContent=(batch===example?"Recorded Testnet · Practice reports":"Horizon Testnet · Classic CSV")+" · "+rows.length+" orders · Ledgers "+batch.from+" to "+batch.to+(copied?" · Corrected copy":"");
    el("conflict").textContent=!audit.complete?"A gap blocks confirmation and corrections. Restore history first.":audit.conflicts.length?
      audit.conflicts.map(c=>[...new Set([...c.claimedBy,...c.acceptedBy])].join(" and ")+" share a receipt conflict. "+(c.acceptedBy.length===1?"The reference points to "+c.acceptedBy[0]+".":"Review the source receipts.")).join(" "):
      audit.canClose?"Each order matches its receipts in this range. No store status was changed.":"Receipt ownership is clear. Review outstanding amounts separately.";
    const queue=el("queue");
    queue.replaceChildren();
    const shown=el("filter").checked?issues:audit.results;
    if(!shown.length) queue.append(node("p","No exceptions in this range."));
    for(const result of shown) {
      const row=rows.find(o=>o.orderId===result.orderId);
      const item=document.createElement("details");
      const summary=node("summary",result.orderId+" · "+money(result.expectedUnits)+" USDC");
      const verdict=result.issues.map(issue=>issue.toLowerCase().replaceAll("_"," ")).join(" · ") || "matches";
      summary.append(node("span",verdict,result.issues.length?"flag":"valid"));
      const received=result.result.outcome==="INCONCLUSIVE"?"unknown":money(result.result.observedUnits);
      item.append(summary,node("p","Reported "+money(result.result.reportedUnits)+" · Received "+received+" USDC"));
      for(const op of row.report){
        const link=node("a",money(op.units)+" USDC · "+op.txHash.slice(0,10)+"… #"+op.opIndex);
        link.href="https://stellar.expert/explorer/testnet/tx/"+op.txHash;link.target="_blank";link.rel="noopener noreferrer";
        item.append(link);
      }
      if(result.issues.length) item.append(node("p",result.issues.includes("SHARED_RECEIPT")?"Check both invoice references before allocating this receipt.":result.issues.includes("INCOMPLETE")?"Restore the missing history.":result.issues.includes("UNDERPAID")?"Review the outstanding balance before fulfillment.":result.issues.includes("OVERPAID")?"Review excess funds with the merchant.":"Check the original payment details."));
      queue.append(item);
    }
    const canCopy=audit.complete && original.every(order=>order.observed.every(o=>o.disposition==="ACCEPTED" || o.disposition==="WRONG_REFERENCE")
      && order.report.every(claim=>original.some(other=>other.observed.some(op=>op.disposition==="ACCEPTED" && op.txHash===claim.txHash && op.opIndex===claim.opIndex)))) &&
      audit.conflicts.every(c=>c.acceptedBy.length===1);
    const corrected=canCopy?original.map(order=>({...order,report:order.observed.filter(o=>o.disposition==="ACCEPTED")
      .map(({txHash,opIndex,units})=>({txHash,opIndex,units}))})):null;
    el("repair").disabled=!canCopy;
    el("repair").textContent=copied?"View original reports":"Recheck corrected copy";
    el("repair").onclick=()=>{copied=!copied;rows=copied?corrected:original;render();};
    el("export").disabled=!canCopy;
    el("export").onclick=()=>download("corrected-batch.csv",header,batchRows(batch,corrected));
    el("audit").onclick=()=>download("review.csv","order,expected,reported,received,issues",audit.results.map(r=>
      [r.orderId,money(r.expectedUnits),money(r.result.reportedUnits),r.result.outcome==="INCONCLUSIVE"?"unknown":money(r.result.observedUnits),r.issues.join("|")||"MATCH"]));
    el("outage").textContent=gap?"Restore history":"Simulate history gap";
  }
  function load(data) {batch=data;rows=original=batch.rows;gap=copied=false;el("filter").checked=false;render();}
  el("reset").onclick=()=>{el("loading").textContent="";load(example);};
  el("filter").onchange=render;
  el("outage").onclick=()=>{gap=!gap;render();};
  el("batch").onchange=async e=>{
    const file=e.target.files[0];if(!file)return;
    e.target.value=""; e.target.disabled=el("reset").disabled=true;
    el("loading").textContent="Reading Testnet history. Previous results remain above.";
    try {
      if(file.size>32768)throw Error("Maximum 32 KiB.");
      load(await readBatch(await file.text()));
      el("loading").textContent="Loaded "+rows.length+" orders. Review the results above.";
      el("decision").scrollIntoView();
    } catch(error){el("loading").textContent="Batch not loaded. Previous results unchanged. "+error.message;}
    finally {e.target.disabled=el("reset").disabled=false;}
  };
  render();
}

function challenge({rows}) {
  const [one,two,,,other]=rows;
  const check=(report,order=one,covered=true,observed=order.observed)=>reviewStatement(report,observed,covered,order.expectedUnits);
  const cases=[
    ["Repeat","Copy the receipt for SHOP-301.","100 USDC","100 + 100 USDC",
      ()=>check([...one.report,...one.report]).changes[0].action,"One operation appears twice. Remove the extra row."],
    ["Omission","Delete the receipt for SHOP-301.","100 USDC","Empty report",
      ()=>check([]).changes[0].action,"The network still has the receipt. Restore the missing row."],
    ["Issuer","Simulate another issuer on the observed USDC payment.","Circle USDC","Same code and amount, different issuer",
      ()=>check(one.report,one,true,one.observed.map(o=>o.disposition==="ACCEPTED"?{...o,disposition:"WRONG_ASSET"}:o)).changes[0].action,
      "The asset code alone cannot identify Circle USDC. Review the issuer before accepting the claim."],
    ["Order","Claim one receipt on two orders.","SHOP-301 only","SHOP-301 and SHOP-305",
      ()=>reconcileShift([one,other]).results[0].issues[0],"One receipt belongs to SHOP-301 by memo. Hold both claims for review."],
    ["Equal total","Replace operation #1 with a copy of #0 in SHOP-302.","#0 + #1 = 10 USDC","#0 + #0 = 10 USDC",
      ()=>check([two.report[0],two.report[0]],two).result.outcome,"The total still matches. Restore #1 and remove the second #0."],
    ["Gap","Simulate an unavailable ledger.","100 USDC with complete history","100 USDC with partial history",
      ()=>check(one.report,one,false).result.outcome,"Missing history can hide another payment. Wait for a complete scan."],
    ["Replay","Deliver the same notification again.","Snapshot v1","Snapshot v1 delivered twice",()=>{
      const store=merchantRegister(one.observed,true);
      store.recover();
      const event={version:1,receivedUnits:one.expectedUnits};
      store.notify(event);
      return store.notify(event);
    },"Version 1 was already processed. The register stays at 100 USDC."]
  ];
  const options=[
    {MATCH:"Accept 200",REMOVE_DUPLICATE:"Remove the duplicate",INCONCLUSIVE:"Wait for history"},
    {ADD_MISSING:"Restore the receipt",MATCH:"Accept zero",REVIEW:"Reject the asset"},
    {MATCH:"Count the payment",ADD_MISSING:"Add a receipt",REVIEW:"Flag the issuer"},
    {MATCH:"Count it twice",SHARED_RECEIPT:"Flag both orders",INCONCLUSIVE:"Wait for history"},
    {MISMATCH:"Flag both rows",MATCH:"Accept the total",REPLAY_IGNORED:"Ignore the change"},
    {MATCH:"Close the report",MISMATCH:"Delete the row",INCONCLUSIVE:"Keep open"},
    {MATCH:"Add another 100",REPLAY_IGNORED:"Ignore the replay",MISMATCH:"Remove the first 100"}
  ];
  const results=new Map();
  function show(i) {
    const [label,task,before,after,run,reason]=cases[i];
    const answer=results.get(i);
    const complete=results.size===cases.length;
    el("score").textContent=results.size+" of 7 answered · "+[...results.values()].filter(r=>r.correct).length+" correct";
    el("progress").value=results.size;
    el("choices").replaceChildren(...cases.map(([name],j)=>{
      const b=action((j+1)+" "+name,()=>show(j)); b.setAttribute("aria-pressed",String(i===j));return b;
    }));
    el("title").textContent="Case "+(i+1)+" · "+label;
    el("task").textContent=task;
    el("before").textContent=before;
    el("after").textContent=after;
    el("answers").replaceChildren(...Object.entries(options[i]).map(([code,text])=>{
      const b=action(text,()=>{
        const outcome=run();
        results.set(i,{choice:code,outcome,correct:code===outcome});
        show(i);
      });
      b.disabled=!!answer;
      b.setAttribute("aria-pressed",String(answer?.choice===code));
      return b;
    }));
    el("feedback").textContent=answer?(answer.correct?"Correct. ":"SSA would choose “"+options[i][answer.outcome]+"”. ")+reason+" ("+answer.outcome+")":"";
    el("next").hidden=!answer || complete;
    el("next").onclick=()=>show(cases.findIndex((_,j)=>!results.has(j)));
    el("save-score").hidden=!complete;
    el("save-score").onclick=()=>download("challenge.csv","case,choice,actual,correct",cases.map(([name],j)=>[name,...Object.values(results.get(j))]));
  }
  el("restart").onclick=()=>{results.clear();show(0);};
  show(0);
}
try {
  if(view==="study") study();
  else {
    const res=await fetch("./shift.json");
    if(!res.ok) throw Error("Example unavailable");
    const example=await res.json();
    if(view==="challenge") challenge(example);
    else shift(example);
  }
  el(view).hidden=false;
} catch {
  el("error").textContent="Unable to load this example. Reload the page or return to the order audit.";
}
