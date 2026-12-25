import {wooDestination} from "../../packages/stellar/src/bell.ts";
import bell from "../../fixtures/recorded/jury-shop/bell.json" with {type:"json"};
import twins from "../../fixtures/recorded/jury-shop/equal-events.json" with {type:"json"};
import {checkTwins,checkRoundTrip} from "./event-check.mjs";
import {explain,lookup,label,checkRoute} from "../../packages/stellar/src/inspector.ts";
import {proof,verifyProof} from "../testnet-demo/src/browser-proof.ts";
import {decimal,units} from "./report.mjs";
import round from "../../fixtures/recorded/jury-shop/roundtrip.json" with {type:"json"};
import routes from "../../fixtures/recorded/jury-shop/routes.json" with {type:"json"};

const el=id=>document.getElementById(id);
const value=id=>el(id).value.trim();
const put=(id,t)=>{el(id).textContent=t;};
const short=s=>s.length>16?s.slice(0,6)+"…"+s.slice(-5):s;
const json=o=>JSON.stringify(o,null,2);
const node=(tag,t)=>{const n=document.createElement(tag); n.textContent=t;return n;};
const view=new URL(location.href).searchParams.get("view")||"inspect";
for(const a of document.querySelectorAll(".tabs a")) {
  if((new URL(a.href).searchParams.get("view")||"inspect")===view)a.setAttribute("aria-current","page");
}
function save(name,object){
  const link=document.createElement("a");
  link.download=name;
  link.href=URL.createObjectURL(new Blob([json(object)],{type:"application/json"}));
  link.click();setTimeout(()=>URL.revokeObjectURL(link.href),3000);
}
function display(receipt,focus,mode){
  const info=explain(receipt,focus);
  const pkg=proof(receipt,info.focus);
  el("hash").value=info.hash;
  el("focus").value=info.focus;
  put("source",mode+" · Ledger "+info.ledger+" · "+info.focus);
  const zero=info.balances.length===1 && info.balances[0].returned;
  const deposit=info.moves.some(m=>m.route.startsWith("W") && m.destination===info.focus);
  put("decision",info.unsupported.length?"Manual review required":zero?"Transfers net to zero":deposit?"Contract deposit only":"Review transfers against the invoice");
  put("reason", info.unsupported.length?"Incomplete transfer model. Check manually. Unsupported: "+info.unsupported.join(", "):
    zero?"Equal amounts moved in and out. Do not count the incoming amount alone as payment.":
    deposit?"A deposit reached the contract. Verify the onward payment before crediting a merchant.":
    "Verify the asset and invoice reference before accepting a payment. Contract events alone cannot confirm a sale.");
  el("balances").replaceChildren(...info.balances.map(b=>{
    const dl=node("dl","");dl.className="amounts";
    for(const [name,n] of [["Received",b.incoming],["Sent",b.outgoing],["Net transfer",b.net]]){
      const box=node("div","");const asset=node("span",short(b.asset));asset.title=b.asset;
      box.append(node("dt",name),node("dd",b.asset.length>12?n+" raw":units(n)),asset);dl.append(box);
    }
    return dl;
  }));
  el("moves").replaceChildren(...info.moves.map(m=>{
    const tr=node("tr","");
    for(const s of [m.opIndex+" / "+(m.eventIndex??"–"),m.method,m.source,m.route,
      label(m.contract).length>12?m.units+" raw":units(m.units),label(m.contract)]){
      const td=node("td",s.length===56||s.length===69?short(s):s);td.title=s;tr.append(td);
    }
    return tr;
  }));
  put("fees",(info.feeBump?"Fee bump · sponsor paid ":"Network fee · ")+units(info.feeCharged)+" XLM. Excluded from transfer totals.");
  put("raw",json(info));put("comparison","");
  const first=info.moves.find(m=>m.destination===info.focus);
  el("address").value=first?.route??info.focus;
  el("memo").value=info.memo??"";
  el("asset").value=first && label(first.contract)==="XLM"?"XLM":"USDC";
  el("due").value="";
  let ticket=0;
  const clearReference=()=>{ticket++;put("comparison","");put("woo-status","");};
  clearReference();
  el("invoice").oninput=el("woo-digest").oninput=clearReference;
  el("woo-order").onchange=async e=>{
    clearReference();
    const file=e.target.files[0],job=ticket;
    e.target.value="";
    if(!file)return;
    const current=()=>job===ticket && el("invoice").oninput===clearReference;
    try{
      if(file.size>4096)throw Error("Order reference exceeds 4 KiB.");
      const record=await wooDestination(await file.text(),value("woo-digest"));
      if(!current())return;
      el("address").value=record.address;
      el("due").value=units(record.due);
      el("asset").value="USDC";
      el("memo").value="";
      put("woo-status",record.order+" · W address derived from the store record.");
      el("invoice").requestSubmit();
    }catch{if(current())put("woo-status","Cannot confirm this reference. Check the order and checksum.");}
  };
  el("invoice").onsubmit=e=>{
    e.preventDefault();
    try{
      const result=checkRoute(receipt,value("address"),el("memo").value,value("asset"),decimal(value("due")));
      put("comparison",result.result+" · "+units(result.units)+" "+value("asset")+" in matching incoming transfers. Single transaction only.");
    }catch(error){put("comparison",error.message);}
  };
  el("explorer").href="https://stellar.expert/explorer/testnet/tx/"+info.hash;
  el("save").onclick=()=>save("ssa-receipt.json",pkg);
  el("transfer").onclick=()=>{
    sessionStorage.setItem("ssa-proof",json(pkg));
    location.href="./desk.html?view=proof&receipt=1";
  };
  el("pair").hidden=receipt!==twins;
  if(receipt===twins){
    put("decision","Different issuer. Keep out of store receipts.");
    put("reason","The table shows all movements. The check below isolates two transfers into the same contract.");
    put("pair-status","Recorded data. Online verification is optional.");
    function showPair(duplicate){
      const audit=checkTwins(info,duplicate);
      put("pair-verdict",audit.report.map(m=>"#"+m.eventIndex).join(" + ")+" · "+units(audit.pairUnits)+" total. Direction, endpoints and amount "+
        (audit.directionAndAmountMatch?"match":"differ")+". Event IDs · "+audit.outcome+".");
      put("pair-action",audit.changes.length?"Remove the second #7 and restore #9. Rechecked copy matches both events. The amount is unchanged.":"Each event appears once.");
      put("pair-issuer","USDC issuer "+audit.issuer+" differs from Circle Testnet. No invoice credit.");
      el("pair-download").onclick=()=>save("ssa-equal-events.json",{receipt,...audit});
    }
    el("pair-network").onclick=async()=>{
      el("pair-network").disabled=true;
      put("pair-status","Reading the transaction from Testnet…");
      try{
        await verifyProof(new TextEncoder().encode(json(pkg)),true);
        put("pair-status","Testnet confirmed the envelope, result and ordered events.");
      }catch{put("pair-status","Online check unavailable or mismatched. Only the recorded example is shown.");}
      finally{el("pair-network").disabled=false;}
    };
    el("repeat-pair").onclick=()=>showPair(true);
    el("undo-pair").onclick=()=>showPair(false);
    showPair(false);
  }
  el("events").hidden=receipt!==round;
  if(receipt===round){
    function compare(duplicate){
      const audit=checkRoundTrip(info,duplicate);
      const ids=audit.report.map(r=>"#"+r.eventIndex).join(" and ");
      put("event-result","Report events "+ids+" · Apparent net "+units(audit.reportedNet)+" XLM. Operation and amount "+
        (audit.operationMatch?"match":"differ")+". Event check · "+audit.outcome+".");
      put("event-fix",(audit.changes.length?"Remove the repeated event #"+audit.changes[0].receipt.eventIndex+
        " and restore outgoing event #"+audit.changes[1].receipt.eventIndex+". ":"Both events appear once. ")+
        "Rechecked net "+units(audit.verifiedNet)+" XLM. No payment retained.");
      el("event-download").onclick=()=>save("ssa-movements.json",{receipt,focus:info.focus,...audit});
    }
    el("substitute").onclick=()=>compare(true);
    el("restore-events").onclick=()=>compare(false);
    compare(false);
  }
  el("explanation").hidden=false;
}
function inspect(){
  let revision=0;
  function reset(){revision++;put("notice","");el("explanation").hidden=true;}
  for(const [id,r] of [["bell-transfer",bell.receipts[1]],["round",round],["paths",routes.fee],["deposit",routes.deposit]]) {
    el(id).onclick=()=>{reset();display(r,null,"Recorded Testnet");};
  }
  el("lookup").oninput=reset;
  el("hash").oninput=()=>{el("focus").value="";};
  el("lookup").onsubmit=async e=>{
    e.preventDefault();reset();const current=revision;
    put("notice","Checking Testnet…");
    try{const r=await lookup(value("hash"));if(current===revision){display(r,value("focus"),"Live Testnet");put("notice","");}}
    catch(error){if(current===revision)put("notice","No confirmation. "+error.message);}
  };
  el("twins").onclick=()=>{
    reset();
    display(twins,explain(twins).moves.find(m=>m.eventIndex===7).destination,"Recorded external Testnet");
    el("pair").scrollIntoView();
  };
  el(location.hash==="#pair"?"twins":location.hash==="#bell"?"bell-transfer":"round").click();
  if(location.hash==="#events")el("events").scrollIntoView();
}
function verify(){
  let raw,version=0;
  function load(name,bytes){
    version++;raw=bytes;put("picked",name);put("verified","");put("proof-data","");put("proof-result","");
    el("alter").disabled=!raw||raw[0]===31;
    el("online").disabled=el("offline").disabled=!raw;
  }
  const bytes=text=>new TextEncoder().encode(text);
  el("proof-round").onclick=()=>load("Original receipt",bytes(json(proof(round,explain(round).focus))));
  el("proof-round").click();
  if(new URL(location.href).searchParams.has("receipt")){
    const saved=sessionStorage.getItem("ssa-proof");sessionStorage.removeItem("ssa-proof");
    if(saved)load("From transaction inspector",bytes(saved));
  }
  for(const [id,name] of [["proof-orders","ssa-full-orbit-evidence.json.gz"],["proof-shift","shift.json.gz"]]){
    el(id).onclick=async()=>{
      load("Loading archive…",null);
      const n=version;
      try{const r=await fetch("./"+name);if(!r.ok)throw Error();const b=await r.arrayBuffer();if(n===version)load(name,new Uint8Array(b));}
      catch{if(n===version)load("Archive unavailable",null);}
    };
  }
  el("file").onchange=async e=>{
    const file=e.target.files[0];e.target.value="";
    if(!file || file.size>8388608)return load("Choose a file up to 8 MiB.",null);
    load("Loading file…",null);const n=version;
    const b=await file.arrayBuffer();if(n===version)load(file.name,new Uint8Array(b));
  };
  el("alter").onclick=()=>{
    try{const doc=JSON.parse(new TextDecoder().decode(raw));const balance=doc.calculation.balances[0];balance.net=balance.net==="10000000000"?"0":"10000000000";
      load("Changed net transfer in this tab",bytes(json(doc)));}
    catch{load("Select a single transaction receipt.",null);}
  };
  for(const online of [true,false])el(online?"online":"offline").onclick=async()=>{
    const n=++version;
    put("verified","Verifying…");put("proof-result","");put("proof-data","");
    try{
      const result=await verifyProof(raw,online);
      if(version!==n)return;
      put("verified",online?"Testnet comparison matched":"Offline replay matched");
      put("proof-result",result.type+" · "+result.result);put("proof-data",json(result.details));
    }catch(error){if(version===n){put("verified","Not verified");put("proof-result",error.message.slice(0,180));}}
  };
}
async function chaos(){
  const buttons=[...el("faults").querySelectorAll("button")];
  const lock=busy=>buttons.forEach(b=>b.disabled=busy||(!worker && b.id!=="restore"));
  let worker=null;
  lock(true);
  const {paired}=await (await fetch("./evidence-summary.json")).json();
  const observed=paired.observed.filter(o=>o.disposition==="ACCEPTED");
  let register={observed,report:observed,ignored:0};
  const journal=[];
  const log=(message,details)=>{
    journal.push({step:journal.length+1,message,details});
    el("worker-events").prepend(node("li",message));
  };
  function stop(){
    worker?.terminate();worker=null;lock(false);
    put("state","Worker stopped · keep open");put("recovery","Restore to start a new worker and replay the recorded history.");
  }
  function send(command){
    if(command==="kill"){stop();log("Terminated the browser worker.",register.report);return;}
    const start=!worker;
    if(start){
      worker=new Worker("./chaos.mjs",{type:"module"});
      worker.onerror=()=>{stop();put("notice","Worker unavailable. Reload the page.");};
      worker.onmessage=({data})=>{
        const {audit,report,ignored,command}=data;
        register={observed,report,ignored};
        put("known",units(audit.observedUnits));put("credited",units(audit.reportedUnits));put("ignored",ignored);
        put("state",audit.outcome==="MATCH"?"Register matches":"Keep open · "+audit.outcome);
        put("recovery",audit.outcome==="INCONCLUSIVE"?"RPC disconnected. Amounts are the last known values.":
          audit.outcome==="MATCH"?"Both operations counted once.":"Missing "+audit.missing.length+" · repeated "+audit.duplicateRows.length+". Restore to rebuild the report.");
        log(command+" · "+audit.outcome+" · "+units(audit.reportedUnits)+" USDC · "+ignored+" ignored",audit);
        lock(false);
      };
    }
    lock(true);worker.postMessage({command,seed:start?register:null});
  }
  for(const button of buttons)button.onclick=()=>send(button.id);
  el("trial").onclick=()=>save("chaos-run.json",{mode:"RECORDED_TESTNET_LOCAL_SIMULATION",journal});
  send("start");
}
import {compareHistory,registerHistory} from "./history.mjs";
import {readBatch} from "./batch.mjs";
import sample from "../../fixtures/recorded/jury-shop/evidence-summary.json" with {type:"json"};
function monitor(){
  const {terms,early,late,report}=sample;
  const first={from:early.scope.fromLedger.sequence,to:early.scope.toLedger.sequence,terms:[terms],
    rows:[{...terms,covered:true,report,observed:early.observed}]};
  const foreign={...terms,orderId:"SALE-1043",memo:"practice1043"};
  const extra=late.observed.filter(o=>o.ledger>first.to && o.disposition==="ACCEPTED");
  const second={from:first.to+1,to:late.scope.toLedger.sequence,terms:[terms,foreign],
    rows:[{...terms,covered:true,report:extra,observed:extra},{...foreign,covered:true,report:[report[0]],observed:[]}]};
  let saved=false,current,exercise=[];
  function render(state){
    current=state;
    const {entries,summary}=state;
    const periods=entries.filter(e=>e.batch).length;
    put("count",(saved?"Local journal":"Practice only")+" · "+periods+" reports · "+summary.receipts+" unique receipts");
    el("history-rows").replaceChildren(...summary.orders.map(o=>{
      const row=node("tr","");const diff=BigInt(o.paid)-BigInt(o.expected);
      for(const field of [o.id,units(o.expected),units(o.paid),diff>0n?"Excess "+units(diff):diff<0n?"Short "+units(-diff):"Exact",o.through])row.append(node("td",field));
      return row;
    }));
    el("alerts").replaceChildren(...summary.alerts.map(s=>node("li",s)));
    el("order-choice").replaceChildren(...summary.orders.map(o=>{
      const opt=node("option",o.id+" · "+short(o.account));opt.value=o.account+"/"+o.id;return opt;
    }));
    el("notes").replaceChildren(...entries.filter(e=>e.reason).map(e=>node("li",e.at+" · "+e.target+" · "+e.decision+" · "+e.reason)));
    el("note").value="";
  }
  function practice(n){
    saved=false;put("notice","");
    const batches=[first,second].slice(0,n);
    render({entries:[...batches.map(batch=>({batch})),...exercise],summary:compareHistory(batches)});
  }
  el("period1").onclick=()=>practice(1);el("period2").onclick=()=>practice(2);
  async function local(event){
    const state=await registerHistory(event);saved=true;render(state);
  }
  for(const [id,type,run] of [
    ["saved","onclick",()=>local()],
    ["history-file","onchange",async e=>{
      const f=e.target.files[0];e.target.value="";
      if(!f || f.size>32768)throw Error("Select up to 32 KiB");
      await local({batch:await readBatch(await f.text())});
    }],
    ["record-note","onsubmit",async()=>{
      const note={target:value("order-choice"),decision:value("decision-choice"),reason:value("note")};
      if(!note.target||!note.reason)throw Error("Select an order and explain the decision.");
      if(saved)await local(note);
      else{exercise.push({...note,at:new Date().toISOString()});practice(current.entries.filter(e=>e.batch).length);}
    }]
  ])el(id)[type]=async e=>{
    e.preventDefault();put("notice","Checking journal…");
    const fields=[...document.querySelectorAll("#monitor :is(button,input,select)")];
    fields.forEach(b=>b.disabled=true);
    try{await run(e);put("notice","");}catch(error){put("notice","Journal unchanged. "+error.message);}
    finally{fields.forEach(b=>b.disabled=false);}
  };
  el("history-export").onclick=()=>save("history.json",{mode:saved?"HORIZON_TESTNET":"PRACTICE",...current});
  practice(1);
}
import {connectWallet,walletAudit} from "./wallet.mjs";
import {columns,download} from "./report.mjs";
import {network} from "../../packages/stellar/src/inspector.ts";
function wallet(){
  let csv="",rev=0,timer,watching=false;
  const {scope,observed}=sample.paired;
  const firstOp=observed[0];
  const line=[scope.terms.orderId,scope.fromLedger.sequence,scope.toLedger.sequence,firstOp.txHash,0,units(firstOp.units)];
  put("schema",columns);
  el("wallet-template").onclick=()=>download("practice.csv",columns,[line,line]);
  function stop(){
    rev++;clearTimeout(timer);watching=false;put("watch","Watch recent payments");
    put("wallet-status","");el("wallet-report").hidden=true;
  }
  function clear(){csv="";put("wallet-file","");el("wallet-csv").value="";}
  el("wallet-form").oninput=stop;
  el("wallet-account").oninput=()=>put("connection","");
  el("wallet-csv").onchange=async e=>{
    const f=e.target.files[0];clear();stop();const n=rev;
    if(!f || f.size>32768){put("wallet-status","Choose a CSV up to 32 KiB.");return;}
    const text=await f.text();
    if(n===rev){csv=text;put("wallet-file",f.name);}
  };
  el("wallet-sample").onclick=()=>{
    stop();clear();put("connection","Historical example. Check this range to see the repeated payment. Watch uses the current network instead.");el("wallet-account").value=scope.terms.account;el("wallet-memo").value=scope.terms.memo;
    el("wallet-amount").value=units(scope.terms.expectedUnits);el("first").value=line[1];el("last").value=line[2];
    csv=[columns,line.join(","),line.join(",")].join("\n");put("wallet-file","Practice CSV with a repeated operation");
  };
  el("connect").onclick=async()=>{
    stop();
    el("connect").disabled=true;
    const n=rev;
    try{
      put("connection","Waiting for wallet permission…");
      const api=await import("@stellar/freighter-api");
      const address=await connectWallet(api.default?.requestAccess?api.default:api);
      if(n===rev){
        if(value("wallet-account")!==address){
          clear();
          for(const id of ["wallet-memo","wallet-amount","first","last"])el(id).value="";
        }
        el("wallet-account").value=address;
        put("connection","Testnet address selected. Public address only. Check the invoice memo and amount.");
      }
    }catch(error){if(n===rev)put("connection",error.message);}
    finally{el("connect").disabled=false;if(el("connection").textContent==="Waiting for wallet permission…")put("connection","Selection cancelled.");}
  };
  async function latest(){
    const res=await fetch("https://horizon-testnet.stellar.org/",{cache:"no-store",credentials:"omit",redirect:"error",signal:AbortSignal.timeout(10000)});
    const root=await res.json();
    if(root.network_passphrase!==network || !Number.isSafeInteger(root.history_latest_ledger))throw Error("Horizon unavailable");
    return root.history_latest_ledger;
  }
  el("recent").onclick=async()=>{
    stop();clear();const n=rev;
    try{const last=await latest();if(n===rev){el("first").value=last-19;el("last").value=last;}}
    catch(error){if(n===rev)put("wallet-status",error.message);}
  };
  async function run(n,start=false){
    put("wallet-status","Reading Horizon Testnet…");
    try{
      if(watching){
        const end=await latest();if(n!==rev)return;
        if(start)el("first").value=Math.max(1,end-19);
        if(end-Number(value("first"))>=100){
          stop();put("wallet-status","Watch limit reached. The last range is still selected. Check it or start a new watch.");return;
        }
        if(!start && end<Number(value("last")))throw Error("Horizon moved behind the last checked ledger.");
        el("last").value=end;
      }
      const data=await walletAudit({account:value("wallet-account"),memo:el("wallet-memo").value,from:+value("first"),to:+value("last"),csv,expected:decimal(value("wallet-amount"))});
      if(n!==rev)return;
      const {result,orderDifference}=data.review;
      put("wallet-outcome",units(result.observedUnits)+" USDC received");
      put("wallet-details",(data.order?data.order+" · CSV "+result.outcome+" · "+result.missing.length+" missing · "+result.duplicateRows.length+" repeated":"No report supplied")+
        " · Difference from invoice "+units(orderDifference)+" USDC");
      el("wallet-ops").replaceChildren(...data.payments.map(o=>{
        const li=node("li",units(o.units)+" USDC · Ledger "+o.ledger+" · ");
        const a=node("a",short(o.txHash)+" #"+o.opIndex);a.href="https://stellar.expert/explorer/testnet/tx/"+o.txHash;a.target="_blank";a.rel="noreferrer";li.append(a);return li;
      }));
      el("wallet-report").hidden=false;
      el("wallet-save").onclick=()=>save("wallet-review.json",data);
      put("wallet-status",(watching?"Watching · ":"Checked · ")+data.from+" to "+data.to);
      if(watching)timer=setTimeout(()=>run(n),15000);
    }catch(error){if(n===rev){stop();put("wallet-status","No confirmation. "+error.message);}}
  }
  el("wallet-form").onsubmit=e=>{e.preventDefault();stop();run(rev);};
  el("watch").onclick=()=>{
    if(watching){stop();put("wallet-status","Monitoring stopped.");return;}
    if(!["wallet-account","wallet-memo","wallet-amount"].every(id=>el(id).reportValidity()))return;
    stop();clear();watching=true;put("watch","Stop watching");run(rev,true);
  };
  window.addEventListener("pagehide",stop);
}
export {verifyProof};
if(el("inspect")){
const tools={inspect,proof:verify,chaos,monitor,wallet};
put("notice","");
const active=Object.hasOwn(tools,view)?view:"inspect";
el(active).hidden=false;
Promise.resolve().then(tools[active]).catch(e=>put("notice",e.message));
}
