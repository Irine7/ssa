import {readReference,checkReference,register,onDispute,warning,readHold} from "./register.mjs";
import {statement,checkJournal,handoff,verifyHandoff} from "./books.mjs";
import { columns, units, decimal, download, classicPayments } from "./report.mjs";
import { reviewStatement, reconcileWindow } from "./reconcile-window.mjs";

const el = id => document.getElementById(id);
const form = el("live");
const info = el("progress");
const box = el("result");
const source = el("rows");
const names = { REMOVE_DUPLICATE:"Remove duplicate", ADD_MISSING:"Add missing payment",
  CORRECT_AMOUNT:"Correct amount", REVIEW:"Unverified row. Review manually" };
let reference=null;
const shared=document.documentElement.dataset.register==="postgres";
if(shared)el("storage").textContent="The local PostgreSQL register shares order details and receipt IDs across browsers on this service. The journal stays in this tab.";
function block(message){
  reset();
  info.textContent="Keep open. "+message+(reference?" Confirm only after checking this order against the store record.":" Load the correct WooCommerce reference and check again to resolve.");
  el("resolve").hidden=!reference;
}
onDispute(h=>{
  if(h.account===el("account").value && h.orders.includes(el("order").value.trim()))block(warning(h));
});


function bind(record){
  reference=record;
  el("manual").hidden=!record;
  el("binding").textContent=record?record.source+" · "+record.order+" · values checked against this record.":"Manual review. Order ownership is unconfirmed.";
  if(record){
    for(const field of ["account","memo","from","to","order"])el(field).value=record[field];
    el("due").value=units(record.due);
  }
}
el("manual").onclick=()=>{reset();bind(null);el("fingerprint").value="";};
el("fingerprint").oninput=()=>bind(null);
el("reference").onchange=async e=>{
  const file=e.target.files[0];
  if(!file)return;
  reset();bind(null);e.target.value="";
  const version=revision;
  try{
    if(file.size>4096)throw Error("Order reference exceeds 4 KiB.");
    const record=await readReference(await file.text(),el("fingerprint").value.trim());
    if(version!==revision)return;
    bind(record);source.value="";
    info.textContent="Reference loaded. Import the journal or CSV for this order.";
  }catch(error){if(version===revision)info.textContent=error.message;}
};
let revision = 0;
function reset() {
  revision++;
  el("resolve").hidden=true;
  box.hidden = true;
  el("handoff").hidden=true;
  info.textContent = "";
  el("submit").disabled = false;
}
form.oninput = reset;
el("columns").textContent = source.value = columns;
const read=()=>statement(source.value,el("order").value.trim(),el("from").value.trim(),el("to").value.trim());
for(const [id,path] of [["sample","books.json"],["second","books-second.json"],["conflict","books-second.json"]]){
  el(id).onclick=async()=>{
    reset();
    const version=revision;
    try{
      const data=await (await fetch("./"+path)).json();
      if(version!==revision)return;
      bind({...data.scope,order:"WC-"+data.id,due:data.due,source:"Recorded WooCommerce order"});
      if(id==="conflict"){
        const journal=data.control.journal;
        source.value=journal+"\n"+journal.trim().split(/\n\s*\n/)[0].replace("WC-38_","WC-99_");
        info.textContent="Practice file. WC-99 is a simulated order using a WC-38 receipt. Run the check to see why both must stay open.";
        return;
      }
      source.value=data.delayed.journal;
      try{await readHold(reference,()=>revision===version);}
      catch(error){if(version===revision)block(error.message);return;}
      if(version!==revision)return;
      present(data);
      info.textContent="Recorded store journal loaded. Check it against Horizon Testnet.";
    }catch{if(version===revision)info.textContent="Journal unavailable.";}
  };
}
el("fill").onclick = async () => {
  reset();
  const version = revision;
  try {
    const {paired} = await (await fetch("./evidence-summary.json")).json();
    if (revision !== version) return;
    bind(null);
    const {scope, observed} = paired;
    el("account").value = scope.terms.account;
    el("memo").value = scope.terms.memo;
    el("due").value = units(scope.terms.expectedUnits);
    el("order").value=scope.terms.orderId;
    el("from").value=scope.fromLedger.sequence;el("to").value=scope.toLedger.sequence;
    el("file").value = "";
    const line = [scope.terms.orderId, scope.fromLedger.sequence, scope.toLedger.sequence, observed[0].txHash, 0, units(observed[0].units)].join(",");
    source.value = [columns,line,line].join("\n");
    info.textContent = "Two lines loaded. Run the check to look up this account on Testnet.";
  } catch { info.textContent = "Example unavailable. Paste your own CSV."; }
};
el("file").onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;
  reset();
  source.value = "";
  const version = revision;
  event.target.value = "";
  if (file.size > 32768) { info.textContent = "File exceeds 32 KiB."; return; }
  try {
    const text = await file.text();
    if (revision === version) source.value = text;
  } catch { info.textContent = "Could not read the file."; }
};
function save({order,from,to}, rows, suffix) {
  download(order + "-" + suffix + ".csv", columns, rows.map(row => [order,from,to,row.txHash,row.opIndex,units(row.units)]));
}
el("save").onclick = () => {
  try {
    const data = read();
    save(data,data.report,"report");
  } catch (e) { info.textContent = e.message; }
};
form.onsubmit = async event => {
  event.preventDefault();
  const resolving=event.submitter===el("resolve");
  reset();
  const version = revision;
  try {
    const data = read();
    const expected = decimal(el("due").value);
    if (!expected) throw Error("Enter a positive amount with up to 7 decimal places.");
    const account = el("account").value;
    const terms={order:data.order,account,memo:el("memo").value,due:expected,from:data.from,to:data.to};
    checkReference(reference,terms);
    info.textContent = "Reading Stellar Testnet via Horizon…";
    el("submit").disabled = true;
    const observed = await classicPayments({...data, account, memo:el("memo").value});
    if (revision !== version) return;
    const coverage=checkJournal(data,observed);
    const {result, changes, orderDifference, copy} = reviewStatement(data.report, observed, true, expected);
    const active=()=>revision===version;
    const recheck=()=>register(terms,observed,data,active);
    if(resolving && !reference)throw Error("Load a store reference first.");
    const counts=resolving?await register(terms,observed,data,active,reference):await recheck();
    if(revision!==version)return;
    el("coverage").textContent=(reference?reference.source+" · ":"Unconfirmed order. Verify the store reference before acting. ")+coverage;
    el("registry").textContent=(shared?"PostgreSQL":"Local Testnet")+" register · "+counts.orders+(counts.orders===1?" order · ":" orders · ")+counts.receipts+(counts.receipts===1?" receipt. ":" receipts. ")+"Rechecking does not add money.";
    el("outcome").textContent=result.outcome!=="MATCH"?"Report needs review":reference?"Payment rows match the store window":"Rows match this range only. Keep the order open.";
    el("interval").textContent=data.unbound?"Order window unconfirmed. Keep open until the store interval is checked.":data.rangeChanged?"CSV range differs. Checked the full store interval instead.":reference?"Checked within the order record interval. Later receipts require another scan.":"Range supplied manually. Later receipts require another scan.";
    el("totals").textContent = data.order + " · Reported " + units(result.reportedUnits) + " USDC · Found " + units(result.observedUnits) + " USDC in scope.";
    el("balance").textContent = BigInt(orderDifference) > 0n ? "Review the excess of " + units(orderDifference) + " USDC."
      : orderDifference === "0" ? "Classic receipts match the order amount." : "Classic receipts fall short by " + units(-BigInt(orderDifference)) + " USDC.";
    el("findings").replaceChildren(...changes.map(change => {
      const row = document.createElement("li");
      row.textContent = (change.line ? "Line " + change.line + " · " : "") + names[change.action] + " · " +
        change.receipt.txHash.slice(0,10) + "… #" + change.receipt.opIndex + " · " +
        [change.before, change.after].filter(Boolean).map(units).join(" to ") + " USDC";
      return row;
    }));
    el("scope").textContent = coverage+" "+account + " · Ledgers " + data.from + " to " + data.to + " · Horizon Testnet · Classic only. Other payment methods are outside this result.";
    el("ops").replaceChildren(...observed.map(op => {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = "https://stellar.expert/explorer/testnet/tx/" + op.txHash;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = units(op.units) + " USDC · " + op.txHash.slice(0,10) + "… #" + op.opIndex;
      li.append(a);
      return li;
    }));
    el("impact").textContent=copy?"Proposed journal change "+units(result.differenceUnits)+" USDC · "+changes.length+" edits. Invoice and order status stay unchanged.":"Hold the report. No reliable copy available.";
    el("other-order").hidden=reference?.source!=="Recorded WooCommerce order"||data.order!=="WC-38";
    el("other-order").onclick=()=>{
      if(version!==revision)return;
      reset();bind(null);
      el("order").value="WC-99";
      source.value=[columns,...observed.map(o=>["WC-99",data.from,data.to,o.txHash,o.opIndex,units(o.units)].join(","))].join("\n");
      info.textContent="A second CSV claims the registered WC-38 receipts for WC-99. Run the check again.";
      el("submit").focus();
    };
    el("verified").textContent = "";
    el("copy").hidden = !copy || !changes.length;
    el("export").hidden = true;
    const guarded=async action=>{
      try{
        if(!active())return;
        await recheck();
        if(active())action();
      }catch(error){if(active())block(error.message);}
    };
    el("copy").onclick = () => guarded(()=>{
      if (revision !== version || !copy || reconcileWindow(copy,observed,true).outcome !== "MATCH") return;
      el("verified").textContent = "Copy matches the same Horizon receipts. The order has not changed.";
      el("copy").hidden = true;
      el("export").hidden = false;
      el("export").onclick = () => guarded(()=>save(data,copy,"corrected"));
    });
    info.textContent = "Checked against Horizon. Edit any field to start over.";
    box.hidden = false;
    el("outcome").focus();
  } catch (e) {
    if(revision===version && e.conflict)return block(e.message);
    if (revision === version) info.textContent = "Keep open. " + (e.constructor === Error ? e.message : "Could not read Horizon. Retry or use the recorded demo.");
  } finally { if (revision === version) el("submit").disabled = false; }
};

function present(record){
  const packet=handoff(record,reviewStatement);
  const {accounting,store}=packet;
  el("handoff-title").textContent=packet.order+" · "+units(packet.invoice)+" USDC due · "+units(accounting.corrected)+" received";
  const amount=action=>units(accounting.changes.find(c=>c.action===action).receipt.units);
  el("accounting").textContent="Accounting · "+units(accounting.reported)+" → "+units(accounting.corrected)+" USDC ("+units(accounting.adjustment)+"). Remove the repeated "+amount("REMOVE_DUPLICATE")+" and restore the missing "+amount("ADD_MISSING")+". Only the copy changes.";
  el("operations").textContent="Store manager · Review "+units(store.excess)+" USDC in excess. "+store.action;
  el("packet").onclick=async()=>{
    const version=revision;
    try{await readHold(reference,()=>revision===version);}
    catch(error){if(version===revision)block(error.message);return;}
    if(version!==revision)return;
    const a=document.createElement("a");
    a.href=URL.createObjectURL(new Blob([JSON.stringify(packet,null,2)],{type:"application/json"}));
    a.download=packet.order+"-review.json";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
  };
  el("verify-status").textContent="";
  el("verify-file").onchange=async e=>{
    const file=e.target.files[0],version=revision;
    if(!file)return;
    e.target.value="";
    try{
      if(file.size>32768)throw Error();
      verifyHandoff(await file.text(),record,reviewStatement);
      if(version===revision)el("verify-status").textContent="Matches the recorded "+packet.order+" review. No live query made.";
    }catch{if(version===revision)el("verify-status").textContent="Cannot confirm this file for "+packet.order+". Keep open.";}
  };
  el("replay").onclick=()=>{form.requestSubmit();el("progress").scrollIntoView({block:"center"});};
  el("handoff").hidden=false;
}
if(new URLSearchParams(location.search).get("order")==="38")el("second").click();
