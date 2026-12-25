import {read26} from "./case26.mjs";
import {csv26,parse26,damage26,apply26,plan26} from "./recovery26.mjs";
import {units} from "./report.mjs";

const el=id=>document.getElementById(id+"26");
const set=(id,value)=>{el(id).textContent=value;};
const label=e=>e.order+" · "+units(e.units)+" USDC";
function row(root,left,mid,right,hash){
  const line=document.createElement("div");
  line.className="row26";
  for(const [tag,value] of [["strong",left],["span",mid],[hash?"a":"b",right]]){
    const part=document.createElement(tag);
    part.textContent=value;
    if(tag==="a"){
      part.href="https://stellar.expert/explorer/testnet/tx/"+hash;
      part.target="_blank";
      part.rel="noreferrer";
    }
    line.append(part);
  }
  el(root).append(line);
}
let bytes,run,input,plan,copy,step,unavailable=false;
function save(name,text){
  const a=document.createElement("a");
  a.download=name;
  a.href=URL.createObjectURL(new Blob([text],{type:name.endsWith(".csv")?"text/csv":"application/json"}));
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
}
function display(n){
  step=n;
  const {reference,checked,file}=run;
  const rows=copy?parse26(copy):input;
  const total=kind=>rows.filter(r=>r.kind===kind).reduce((s,r)=>s+BigInt(r.units),0n);
  const paid=total("DEPOSIT"),shop=total("SETTLED"),back=total("REFUNDED");
  for(const [id,value] of Object.entries({paid,shop,back,delta:paid-shop-back}))set(id,units(value));
  el("rows").replaceChildren();
  el("recovery").dataset.state=n===1?"bad":n>=2?"pass":"start";
  set("step","0"+(n+1)+" / 04");
  el("copy").hidden=!copy;
  el("proof").hidden=n<1;
  el("next").disabled=false;
  set("next",["Run the 60-second recovery","Repair & recheck","See WooCommerce results","Start again"][n]);
  if(n===0){
    set("heading","Store journal · "+rows.length+" entries");
    for(const entry of rows.filter(r=>r.kind==="SETTLED"&&["11","13"].includes(r.id)))
      row("rows",entry.order,"Batch event "+entry.event,units(entry.units)+" USDC");
    set("notice","100 orders · Compare the journal with the signed register and Stellar transfers.");
  }else if(n===1){
    const size=plan.changes.length;
    set("heading",plan.copy?size+" changes proposed":"Review required");
    if(!plan.copy){
      set("notice","HOLD · "+plan.reason+". This file cannot be repaired automatically. Check the original records.");
      set("next","Reset example");
    }else{
      for(const {action,before,after} of plan.changes){
        const e=after??before;
        const change=(before?label(before):"Missing")+" → "+(after?label(after):"Removed");
        row("rows",action,change,e.hash.slice(0,8)+" · "+e.event,e.hash);
      }
      set("notice",size?"Each link points to a source transaction. Only the copy will change.":"All entries match. Recheck a separate copy.");
    }
  }else if(n===2){
    set("heading","Repaired journal · "+rows.length+" entries");
    const count=state=>checked.rows.filter(r=>r.state===state).length;
    row("rows",count("SETTLED")+" settled","Paid to shop",units(shop)+" USDC");
    row("rows",count("REFUNDED")+count("PARTIAL_PAYMENT_REFUNDED")+" returned","Back to buyers",units(back)+" USDC");
    row("rows","Second pass","No further changes","0 mismatches");
    set("notice","Copy verified against "+reference.length+" events. The source is unchanged. Check the shop before fulfillment.");
  }else{
    const {race,cancellation,ordinary}=file.trace;
    set("heading","Recorded WooCommerce results");
    row("rows","WC-12 · approved",ordinary.saved.notes+" note · retry ignored",ordinary.state);
    row("rows","WC-"+ordinary.returnedId+" · refunded","No review recorded","HOLD");
    row("rows","WC-11 · canceled",cancellation.afterCancel.notes+" notes after cancellation","BLOCKED");
    row("rows","WC-13 · concurrent",race.after.records+" review after restart",race.outcomes.includes("REVIEWED")?"REVIEWED":"HOLD");
    set("notice","Two automated shop sessions. These historical decisions cannot authorize a new order. No goods shipped.");
  }
  if(unavailable)set("notice","Live check unavailable. Recorded exercise only. HOLD. "+el("notice").textContent);
}
function check(rows){
  el("live").disabled=false;
  input=rows;copy=null;plan=plan26(run.reference,rows,run.scope);display(1);
}
function invalid(message){
  copy=plan=null;
  step=-1;
  el("rows").replaceChildren();
  el("recovery").dataset.state="bad";
  for(const field of ["paid","shop","back","delta","step"])set(field,"-");
  set("heading","Invalid journal");
  set("error",message);
  set("notice","HOLD. Correct the CSV and check again.");
  el("proof").hidden=el("copy").hidden=true;
  el("live").disabled=true;
  set("next","Reset example");
}
function reset(){
  el("live").disabled=false;
  input=damage26(run.reference);plan=null;copy=null;el("csv").value=csv26(input);set("error","");display(0);
}
el("next").onclick=()=>{
  if(step===-1)reset();
  else if(!step)check(input);
  else if(step===3||!plan.copy)reset();
  else if(step===1){
    copy=apply26(run.reference,plan,run.scope);
    display(2);
  }else display(3);
};
el("copy").onclick=()=>save("SSA-repaired.csv",copy);
el("original").onclick=()=>{
  try{save("SSA-input.csv",csv26(parse26(el("csv").value)));}
  catch(e){set("error",e.message);}
};
el("proof").onclick=()=>save("SSA-review.json",JSON.stringify({
  source:run.live?"LIVE_TESTNET":"RECORDED_TESTNET",decision:"HOLD",networkCheckFailed:unavailable,
  shop:run.file.data.contract,commitment:run.checked.registry.commitment,trace:run.file.trace,
  original:input,changes:plan.changes,reason:plan.reason,recheckedCSV:copy
},null,2));
el("break").onclick=()=>{
  const edit=el("edit");edit.hidden=!edit.hidden;
  el("break").setAttribute("aria-expanded",String(!edit.hidden));
  if(!edit.hidden)edit.scrollIntoView({block:"nearest"});
};
el("load").onclick=()=>{el("csv").value=csv26(damage26(run.reference,el("fault").value));set("error","");};
el("inspect").onclick=()=>{
  try{
    check(parse26(el("csv").value));set("error","");el("break").click();
    el("heading").scrollIntoView({block:"start"});el("next").focus({preventScroll:true});
  }catch(e){invalid(e.message);}
};
el("upload").onchange=async()=>{
  const f=el("upload").files[0];
  if(!f)return;
  el("upload").value="";
  if(f.size>2000000){invalid("File exceeds 2 MB.");return;}
  try{el("csv").value=await f.text();el("inspect").click();}
  catch{invalid("Unable to read the selected file.");}
};
el("live").onclick=async()=>{
  const controls=[...el("recovery").querySelectorAll("button,input,textarea,select")];
  const previous=controls.map(c=>c.disabled);
  for(const c of controls)c.disabled=true;
  set("source","Checking Stellar Testnet");
  try{
    run=await read26(bytes,true,n=>set("source","Reading Testnet · "+n+" receipts"));
    unavailable=false;set("source","Live Testnet window matched");
  }catch{
    unavailable=true;run.live=false;set("source","Testnet unavailable · recorded only");
  }finally{display(step);controls.forEach((c,i)=>c.disabled=previous[i]);}
};
async function init(){
  const response=await fetch("./shop26.json.gz");
  if(!response.ok)throw Error();
  bytes=await response.arrayBuffer();
  run=await read26(bytes);
  const {file,checked,route}=run;
  const {payment,exit}=route;
  row("routeRows","SDF Test Anchor","1.8 Testnet USDC received","Deposit",file.deposit.receipt.txHash);
  row("routeRows","Signed register","Before first payment","Commitment",checked.anchor);
  row("routeRows","WC-13 · purchase","1 USDC paid · 0.8 left","Payment",payment.hash);
  row("routeRows","Shop received 1 USDC","Settled in a batch","Event "+exit.event,exit.hash);
  for(const r of checked.rows){
    const [hash,event]=r.close.split("#");
    row("list","WC-"+r.id+" · "+units(r.paid)+" paid",r.state,"Event "+event,hash);
  }
  set("source","Recorded Testnet · signed register");
  el("break").disabled=el("live").disabled=false;reset();
  if(location.hash==="#route26")el("route").open=true;
}
document.querySelector('a[href="#route26"]').onclick=()=>el("route").open=true;
init().catch(()=>{set("source","HOLD");set("notice","Evidence unavailable or invalid. Reload or run the offline verifier.");});
