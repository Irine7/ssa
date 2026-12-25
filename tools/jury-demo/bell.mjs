import {checkBell,verifyBell} from "../../packages/stellar/src/bell.ts";
import data from "../../fixtures/recorded/jury-shop/bell.json" with {type:"json"};
import {units,download} from "./report.mjs";

const el=id=>document.getElementById(id);
el("ship").onclick=()=>{
  try{
    const {rows,transfers}=checkBell(data);
    if(rows[0].received!==1000000000n || rows[1].received!==0n)throw Error();
    document.body.classList.add("checked");
    el("question").textContent="Only one order was paid.";
    el("answer").textContent="Both transfers went to #1041. Keep both orders on hold and review the extra 50 USDC.";
    document.querySelectorAll(".verdict").forEach((box,i)=>{
      box.querySelector("strong").textContent=units(rows[i].received)+" USDC";
      box.querySelector("span").textContent=i===0?"Review excess":"Do not ship";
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
