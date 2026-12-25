import {verifyWindow} from "../../packages/stellar/src/history24.mjs";
import {movementRecords,recover,compareArchive} from "../../packages/stellar/src/recover.mjs";
import {reportFor,review} from "./settlement.mjs";
import {download} from "./report.mjs";

const el=id=>document.getElementById(id);
const status=text=>el("recovery-status").textContent=text;
const cards=[...el("pair").children];
const controls=["expired24","guide23","settlement","damage","erase","rebuild","confirm-rpc","export-book"];
let book=[],report=[],history=[],data,complete=false,live=false,failed=false;
function busy(locked){
  for(const id of controls)el(id).disabled=locked;
  for(const b of el("faults").children)b.disabled=locked;
}
function link(hash,index,label){
  const a=document.createElement("a");
  a.href="https://stellar.expert/explorer/testnet/tx/"+hash;
  a.textContent=label+" · event "+index+" ↗";a.target="_blank";a.rel="noopener noreferrer";
  a.title=hash;return a;
}
function render(message){
  const result=review(book,report,complete && !failed);
  cards.forEach((card,i)=>{
    const row=result.find(r=>r.id===String(58+i));
    const label=card.querySelector("div");
    card.replaceChildren(card.querySelector("header"),label);
    label.textContent=row?.decision??"Hold for recovery";
    card.dataset.tone=row?.decision==="Eligible for review"?"review":row?.decision==="Do not ship"?"stop":"hold";
    if(!row || !complete || failed)return;
    const p=document.createElement("p");
    p.textContent=(row.release==="REFUNDED"?"1 USDC returned to buyer":"1 USDC settled to shop")+
      (row.matched?" · Report matches":" · Report mismatch");
    card.append(p,link(row.payments[0].hash,row.payments[0].event,"Deposit"),
      link(row.close,row.event,row.release==="REFUNDED"?"Refund":"Payout"));
  });
  el("proof-mode").textContent=live?"Testnet RPC matched":"Recorded run";
  el("export-book").hidden=!complete || !book.length || failed;
  status(failed?"Live verification unavailable or different. Hold all orders. Retry or reload for a separate offline review.":message);
}
function setLost(lost){
  for(const id of ["settlement","damage","erase"])el(id).hidden=lost;
  el("faults").hidden=true;el("damage").setAttribute("aria-expanded","false");
  el("rebuild").hidden=!lost;
}
function repair(){
  complete=true;report=reportFor(book);
}
function fault(name){
  repair();
  const refund=report.find(r=>r.kind==="REFUNDED");
  if(name==="hide")report=report.filter(r=>r!==refund);
  if(name==="move")refund.id="58";
  if(name==="copy")report.push({...report.find(r=>r.id==="58" && r.kind==="DEPOSIT")});
  if(name==="gap"){
    const cutoff=data.journal.refund.ledger;
    const early=new Set(history.filter(r=>r.ledger<cutoff).map(r=>r.txHash));
    report=report.filter(r=>early.has(r.hash));complete=false;
  }
  render({
    hide:"The copy omits the refund. WC-59 is still blocked by the signed return.",
    move:"The copy assigns the refund to WC-58. Both rows disagree with the settlement record.",
    copy:"The copy counts one deposit twice. The signed history still contains one payment for WC-58.",
    gap:"The import stopped before the refund. Hold every order until the full window is available.",
    clean:"Reimported all 125 entries. The report matches. WC-59 stays blocked."
  }[name]);
}
el("settlement").onclick=()=>render(!complete?"Incomplete import. Reimport the corrected copy.":"Checked against 96 signed transactions. WC-59 was refunded. Only WC-58 can proceed to manual review if the report matches.");
el("damage").onclick=()=>{
  const show=el("faults").hidden;
  el("faults").hidden=!show;el("damage").setAttribute("aria-expanded",String(show));
  if(show)fault("hide");
};
for(const button of el("faults").children)button.onclick=()=>fault(button.dataset.fault);
el("erase").onclick=()=>{
  book=[];report=[];complete=false;live=false;setLost(true);
  render("Demo copy cleared. 0 of 50 rows remain. Invoice references and signed evidence are retained. Recover offline or query Stellar.");
};
el("rebuild").onclick=async()=>{
  busy(true);
  try{
    const rows=recover(data,[...history,...history].reverse());
    await compareArchive(data,rows);
    book=rows;repair();setLost(false);
    render("50 of 50 restored from recorded Testnet evidence. 75 deposits, 49 settlements, 1 refund. Duplicate deliveries ignored.");
  }catch{render("Recovery failed. Hold all orders.");}finally{busy(false);}
};
let conflict=false;
el("expired24").onclick=el("confirm-rpc").onclick=async event=>{
  const simulate=event.currentTarget.id==="expired24";
  el("history-export").hidden=true;
  if(conflict && simulate)return status("Conflict. Retry live verification. All decisions blocked.");
  const importWasComplete=complete;
  busy(true);complete=false;live=false;failed=false;
  render("Checking incoming and outgoing transfers on Stellar Testnet…");
  try{
    const result=await verifyWindow(data,n=>status("Testnet · "+n+" of 96 transactions checked…"),simulate);
    if(result.mode!=="LIVE"){
      if(conflict)throw Error("Previous unresolved conflict");
      failed=true;complete=importWasComplete;render();
      el("history-export").hidden=false;
      el("history-export").onclick=()=>download("ssa-history.csv","mode,practice,matched_transactions,complete,decision",[[result.mode,simulate,result.checked,false,"HOLD"]]);
      el("proof-mode").textContent=result.mode==="HISTORICAL"?"Historical · Horizon":"Offline only";
      status((simulate?"Practice expiry. ":"")+(result.mode==="HISTORICAL"?"96 envelopes and results plus refund effects matched Horizon. ":"Horizon unavailable after "+result.checked+" matches. Signed archive only. ")+
        "No proof of complete coverage. Hold all orders. Reload for separate recorded replay.");
      return;
    }
    conflict=false;
    const lost=!book.length;
    book=result.rows;live=true;
    if(lost){repair();setLost(false);}
    else complete=importWasComplete;
    render("Testnet matched 96 transactions and 125 events. "+(complete?"Review the order decisions above.":"Report window still incomplete."));
  }catch(error){
    const unavailable=["PROVIDER_UNAVAILABLE","RATE_LIMITED","TIME_LIMIT","HISTORY_UNAVAILABLE"].includes(error.code);
    conflict=conflict||!unavailable;complete=importWasComplete;failed=true;render();
    if(conflict)status("Conflict or invalid proof. Hold all orders. Retry live verification.");
    else status("Live verification unavailable. Hold all orders. Try the historical check or reload for offline review.");
  }finally{busy(false);}
};
el("export-book").onclick=()=>download("ssa-recovered.csv","source,order,received_units,exit,exit_hash,event,report_match,review",
  review(book,report,complete).map(r=>[live?"LIVE_TESTNET":"RECORDED_TESTNET","WC-"+r.id,r.due,r.release,r.close,r.event,r.matched,r.decision]));
let timer;
function stopGuide(){
  clearInterval(timer);timer=null;
  el("guide23").textContent="Play 60s";
}
el("recovery").addEventListener("click",event=>{
  if(event.isTrusted && event.target!==el("guide23"))stopGuide();
},true);
el("guide23").onclick=()=>{
  if(timer)return stopGuide();
  if(failed || !book.length){status("Restore or reload the recorded example to start the walkthrough.");return;}
  live=false;repair();setLost(false);
  cards.forEach(card=>{
    const label=card.querySelector("div");
    card.replaceChildren(card.querySelector("header"),label);
    label.textContent="Payment received";delete card.dataset.tone;
  });
  el("proof-mode").textContent="Recorded run";el("export-book").hidden=true;
  status("Two deposits look identical. Follow the outgoing transfers before deciding which order to review.");
  const steps=[()=>el("settlement").click(),()=>el("damage").click(),()=>fault("move"),
    ()=>fault("gap"),()=>el("erase").click(),()=>el("rebuild").click()];
  let seconds=0;
  el("guide23").textContent="Stop · 60s";
  timer=setInterval(()=>{
    seconds++;
    if(seconds===60)return stopGuide();
    el("guide23").textContent="Stop · "+(60-seconds)+"s";
    if([7,16,24,32,40,48].includes(seconds))steps.shift()();
  },1000);
};
async function load(){
  const response=await fetch("./merchant.json.gz");
  if(!response.ok)throw Error();
  const raw=await response.arrayBuffer();
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",raw)),b=>b.toString(16).padStart(2,"0")).join("");
  if(digest!=="c43bf581f2a377da8e2a256e1b9670a3e3f1b387758c2de59b9c507212749135")throw Error();
  data=await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("gzip"))).json();
  history=movementRecords(data);
  book=recover(data,history);
  await compareArchive(data,book);
  repair();busy(false);
  status("96 signatures checked locally. Follow the money from each deposit to its final destination.");
  if(new URLSearchParams(location.search).get("play")==="1")el("guide23").click();
}
load().catch(()=>{busy(true);status("Could not verify the archive. Hold both orders and reload.");});
