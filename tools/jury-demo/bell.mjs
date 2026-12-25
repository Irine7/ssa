import "./recovery26-ui.mjs";
import "./case25-ui.mjs";
import "./guard-ui.mjs";
import "./recovery-ui.mjs";
import {decodeOrders,orderAddress,checkBell,verifyBell} from "../../packages/stellar/src/bell.ts";
import data from "../../fixtures/recorded/jury-shop/bell.json" with {type:"json"};
import {assess,draft,preflight} from "../../packages/stellar/src/checkout.ts";
import {usdc} from "../../packages/stellar/src/inspector.ts";
import {units,download,decimal} from "./report.mjs";

const el=id=>document.getElementById(id);
el("ship").onclick=()=>{
  try{
    const {rows,transfers}=checkBell(data);
    const decisions=assess(data.recipient,rows,transfers.map(t=>({key:t.hash+"#"+t.event,reported:t.reported,
      destination:rows.find(o=>o.id===t.actual).address,units:t.units,asset:usdc})),false);
    const funded=decisions.filter(r=>r.received>=r.expected);
    const excess=decisions.reduce((sum,r)=>sum+(r.balance>0n?r.balance:0n),0n);
    document.body.classList.add("checked");
    el("question").textContent=funded.length===1?"Only one order was paid.":funded.length+" orders covered in this pair.";
    el("answer").textContent="Destinations: "+transfers.map(t=>"#"+t.actual).join(", ")+". Keep both orders on hold. Excess: "+units(excess)+" USDC.";
    document.querySelectorAll(".verdict").forEach((box,i)=>{
      box.querySelector("strong").textContent=units(rows[i].received)+" USDC";
      box.querySelector("span").textContent=decisions[i].balance>0n?"Review excess":"Do not ship";
    });
    for(const t of transfers){
      const p=document.createElement("p"),a=document.createElement("a");
      a.href="https://stellar.expert/explorer/testnet/tx/"+t.hash;
      a.target="_blank";a.rel="noopener noreferrer";a.textContent="Ledger "+t.ledger;
      p.append(a," · "+units(t.units)+" USDC · Store #"+t.reported+" → Stellar #"+t.actual);
      el("payments").append(p);
    }
    for(const row of rows){
      const p=document.createElement("p");
      p.textContent="#"+row.id+" · "+row.address;
      el("addresses").append(p);
    }
    el("download").onclick=()=>download("ssa-held-orders.csv","tx_hash,event_index,reported_order,verified_order,amount_usdc,status",
      transfers.map(t=>[t.hash,t.event,t.reported,t.actual,units(t.units),"HOLD"]));
    el("ship").hidden=true;
    for(const id of ["review","verify","restart"])el(id).hidden=false;
    el("review").focus({preventScroll:true});
  }catch{el("answer").textContent="Incomplete evidence. Keep both orders on hold.";}
};
el("review").onclick=()=>{
  const panel=el("corrections");
  panel.hidden=!panel.hidden;
  el("review").setAttribute("aria-expanded",String(!panel.hidden));
  if(!panel.hidden)panel.scrollIntoView({block:"nearest"});
};
el("verify").onclick=async()=>{
  el("verify").disabled=true;
  el("online").textContent="Checking both transfers with Stellar Testnet RPC…";
  try{
    await verifyBell(data);
    el("online").textContent="Testnet confirmed both transactions and their transfer events for #1041.";
  }catch{
    el("online").textContent="Live confirmation unavailable or different. Showing recorded evidence only. Keep both orders on hold.";
  }finally{el("verify").disabled=false;}
};
el("restart").onclick=()=>location.reload();

let cart=[],next,mode,covered;
const address=id=>orderAddress(data.recipient,id);
const item=(id,name="Accessory")=>({id,name,due:"50",paid:"50",to:id,key:id,asset:"USDC",settled:false});
function reset(){
  const pattern=el("scenario").value;
  next=1043; covered=pattern!=="gap";
  cart=data.orders.map(o=>item(o.id,o.item));
  const [a,b]=cart;
  if(pattern==="route")b.to=a.id;
  if(pattern==="swap")[a.to,b.to]=[b.to,a.to];
  if(pattern==="partial")a.paid="40";
  if(pattern==="extra")a.paid="70";
  if(pattern==="duplicate")b.key=a.key;
  if(pattern==="asset")b.asset="Other";
  if(pattern==="combine"){a.paid="100";b.paid="0";}
  if(pattern==="paid")a.settled=true;
  render();
}
function invalidate(){
  el("outcome").replaceChildren();
  el("prepare").hidden=true;
  el("intent-status").textContent="";
  el("xdr").value="";
}
function change(){
  el("scenario").value="custom";
  invalidate();
}
function render(){
  invalidate();
  el("lines").replaceChildren();
  const options=cart.map(r=>[r.id,"#"+r.id+" "+r.name]);
  el("which").replaceChildren(...options.map(([id,text])=>new Option(text,id)));
  el("switch").disabled=cart.length<2;
  for(const row of cart){
    const line=document.createElement("div");
    line.className="line";
    for(const [field,title,choices] of [
      ["due","#"+row.id+" "+row.name+" · due"],["paid","Transfer"],["to","W destination",options],
      ["asset","Asset",[["USDC","USDC"],["Other","Other issuer"]]],["key","Receipt ID"]]){
      const label=document.createElement("label");
      label.textContent=title;
      const control=document.createElement(choices?"select":"input");
      if(choices)for(const [id,text] of choices)control.add(new Option(text,id));
      else {control.inputMode="decimal";control.maxLength=20;}
      control.value=row[field];
      control.oninput=()=>{row[field]=control.value;change();};
      label.append(control);
      line.append(label);
    }
    const remove=document.createElement("button");
    remove.className="secondary";
    remove.textContent="Remove #"+row.id;
    remove.disabled=cart.length===1;
    remove.onclick=()=>{
      cart=cart.filter(r=>r!==row);
      for(const r of cart)if(r.to===row.id)r.to=r.id;
      change();render();
    };
    line.append(remove);
    el("lines").append(line);
  }
  const note=document.createElement("p");
  note.className="scope";
  note.textContent=(!covered?"History gap. ":"")+cart.filter(r=>r.settled).map(r=>"#"+r.id+" already paid. ").join("")+
    "Each line represents a store order and its proposed or reported transfer. Set transfer to 0 for no payment.";
  el("lines").append(note);
}
function invoice(r){
  const due=decimal(r.due);
  if(!due || !r.key.trim() || (r.paid!=="0" && !decimal(r.paid)))throw Error("Check #"+r.id+". Enter a positive price, a receipt ID and up to seven decimals.");
  return {id:r.id,due,address:address(r.id)};
}
function template(r){
  if(!decimal(r.paid))throw Error("Missing transfer");
  return draft(data.source,address(r.to),decimal(r.paid),r.asset==="USDC"?usdc:data.recipient);
}
function inspect(){
  invalidate();
  const box=el("outcome");
  try{
    const orders=cart.map(invoice);
    const entries=cart.flatMap((r,i)=>{
      const rows=[];
      if(r.settled)rows.push({reported:r.id,key:"prior:"+r.id,destination:address(r.id),units:orders[i].due,asset:usdc});
      if(r.paid!=="0")rows.push({reported:r.id,key:"current:"+r.key.trim(),destination:address(r.to),units:decimal(r.paid),asset:r.asset==="USDC"?usdc:"other"});
      return rows;
    });
    const results=assess(data.recipient,orders,entries,covered);
    let blocked=0;
    for(const [i,result] of results.entries()){
      const r=cart[i], reasons=[...result.issues];
      if(mode==="pay"){
        try{preflight(data.source,data.recipient,orders[i],r.settled?result.expected:0n,template(r));}
        catch{reasons.push(r.settled?"Order already covered":"Draft differs from invoice");}
      }
      const p=document.createElement("p");
      const verdict=reasons.length?(mode==="pay"?"BLOCK":"HOLD"):"MATCH";
      if(reasons.length){p.className="hold";blocked++;}
      p.textContent=verdict+" · #"+r.id+" "+r.name+" · "+units(result.received)+" / "+units(result.expected)+" USDC"+
        (r.to===r.id?"":" · Sent to #"+r.to)+(reasons.length?" · "+reasons.join(", "):"");
      box.append(p);
    }
    const summary=document.createElement("strong");
    summary.textContent=(blocked?(mode==="pay"?"Payment blocked":"Keep disputed orders on hold"):"All orders match")+" · Synthetic only";
    box.prepend(summary);
    el("prepare").hidden=!blocked || !covered || cart.some(r=>r.settled) || new Set(cart.map(r=>r.key.trim())).size!==cart.length;
    el("prepare").textContent=mode==="pay"?"Prepare corrected payment":"Download corrected report";
    if(mode!=="pay")el("prepare").hidden=el("prepare").hidden || cart.some(r=>r.asset!=="USDC" || r.paid==="0");
    showIntent();
  }catch(error){box.textContent=error.message;}
}
function showIntent(){
  el("intent-status").textContent="";
  try{el("xdr").value=JSON.stringify(template(cart[el("which").selectedIndex]),null,2);}
  catch{el("xdr").value="";}
}
el("which").onchange=showIntent;
el("intent").ontoggle=()=>{if(el("intent").open)showIntent();};
el("xdr").oninput=()=>el("intent-status").textContent="";
el("validate").onclick=()=>{
  const r=cart[el("which").selectedIndex];
  try{
    const order=invoice(r);
    preflight(data.source,data.recipient,order,r.settled?BigInt(order.due):0n,JSON.parse(el("xdr").value));
    el("intent-status").textContent="Template matches #"+r.id+" only. Check the entire cart before paying.";
  }catch{el("intent-status").textContent="Blocked. Check the Testnet label, outstanding amount and unsigned XDR.";}
};
el("prepare").onclick=()=>{
  if(mode==="pay"){
    for(const r of cart){r.to=r.id;r.paid=r.due;r.asset="USDC";}
    change();render();inspect();
    el("outcome").append("Corrected drafts rechecked. No funds sent.");
  }else{
    // Reassign only the report. Never change a receipt to cure a real shortfall.
    const copy=cart.map(r=>({...r,reported:r.to}));
    download("synthetic-review.csv","receipt,original_order,corrected_order,usdc",
      copy.map(r=>[encodeURIComponent("id-"+r.key),r.id,r.reported,r.paid]));
    const reviewed=assess(data.recipient,cart.map(invoice),copy.map(r=>({key:r.key.trim(),reported:r.to,
      destination:address(r.to),units:decimal(r.paid),asset:usdc})),covered);
    const held=reviewed.filter(r=>r.decision==="HOLD");
    el("outcome").append("Copy rechecked. "+held.length+" balances still on hold. No transfers changed.");
  }
};
el("scenario").onchange=reset;
el("add-order").onclick=()=>{cart.push(item(String(next++)));change();render();};
el("switch").onclick=()=>{const [a,b]=cart;[a.to,b.to]=[b.to,a.to];change();render();};
el("inspect").onclick=()=>{inspect();el("outcome").focus();};
function openShop(kind){
  mode=kind;
  el("shop").hidden=false;
  el("shop-title").textContent=kind==="pay"?"Check before paying":"Review your sales report";
  el("inspect").textContent=kind==="pay"?"Check payment drafts":"Check report";
  if(!cart.length)reset();
  inspect();
  el("shop-title").focus({preventScroll:true});
  el("shop").scrollIntoView();
}
el("pay").onclick=()=>openShop("pay");
el("edit").onclick=()=>openShop("ship");
el("leave").onclick=()=>{el("shop").hidden=true;el("question").scrollIntoView();};

if(location.hash==="#store-proof")el("store-proof").open=true;
el("read-store").onclick=async()=>{
  el("read-store").disabled=true;
  el("store-rows").replaceChildren();
  el("store-result").textContent="Checking recorded Testnet transfers…";
  try{
    const archive=await (await fetch("./woo-bell.json")).json();
    const {rows,transfers}=decodeOrders(archive);
    if(rows.length!==archive.final.length || !transfers.length)throw Error();
    const list=document.createElement("ol");
    let exact=0;
    for(const [i,row] of rows.entries()){
      const record=archive.final[i], diff=row.received-BigInt(row.due);
      const result=diff===0n?"EXACT":diff>0n?"OVERPAYMENT":row.received?"PARTIAL":"UNPAID";
      if(String(record.id)!==row.id || record.result!==result || record.paid!==false ||
        record.status!=="pending" || decimal(record.received)!==String(row.received))throw Error();
      if(!diff)exact++;
      const line=document.createElement("li");
      line.textContent="WC-"+row.id+" · "+units(row.received)+" / "+units(row.due)+" USDC · "+result+" · Pending ";
      for(const t of transfers.filter(t=>t.actual===row.id)){
        const link=document.createElement("a");
        link.href="https://stellar.expert/explorer/testnet/tx/"+t.hash;
        link.textContent=" Ledger "+t.ledger;
        line.append(link);
      }
      list.append(line);
    }
    el("store-result").textContent=transfers.length+" signed deposits checked · "+exact+" exact · "+rows.length+" pending · Recorded Testnet";
    el("store-rows").append(list);
  }catch{el("store-result").textContent="Could not verify the archive. Keep every order on hold.";}
  finally{el("read-store").disabled=false;}
};

if(location.hash==="#try-payment")el("pay").click();
