import {inspect25} from "../../packages/stellar/src/registry25.ts";
import {readCase} from "./case25.mjs";
import {shopPin,archivePin} from "./pin25.mjs";
import {parseEvidenceJson} from "../../packages/contracts/src/canonical-json.ts";
import {readTerms,columns} from "../../packages/stellar/src/store24.ts";
import {journalHeader,journalLine,journalDifferences,recorded24,legacyStore,csvTerms,checkStore,compareInputs,seal,unseal,summarize} from "./store24.mjs";
import {download,units} from "./report.mjs";
const el=id=>document.getElementById(id);
let receipts,output,rows,origin,attached="";
const status=s=>el("status").textContent=s;
const field=el("terms24");
let inputVersion=0;
async function preview(){
  const version=++inputVersion;
  const file=el("signature25").files[0];
  if((!file&&!attached)||!field.value)return;
  try{
    if(file?.size>4096)throw Error("Signature file too large");
    const raw=file?await file.text():attached;
    const registry=readTerms(field.value);
    const auth=inspect25(registry,raw,shopPin);
    if(version===inputVersion)status("Registry "+auth.reason+" · "+(auth.binding?"Signed binding":"Unverified binding")+" · Payments unchecked. Hold all orders.");
  }catch(e){if(version===inputVersion)status("HOLD · "+e.message);}
}
function clear(){
  inputVersion++;
  output=null;el("results").replaceChildren();
  el("save24").disabled=el("events24").disabled=el("archive24").disabled=true;
  status("Changed input. Hold pending a fresh check.");
}
field.oninput=()=>{
  receipts=undefined;clear();el("replay24").disabled=true;el("template").disabled=false;preview();
};
async function run(action){
  clear();
  const controls=[...document.querySelectorAll("main button,textarea,input")];
  const before=controls.map(c=>c.disabled);
  for(const c of controls)c.disabled=true;
  status("Checking inputs…");
  try{await action();}
  catch(e){clear();status("HOLD · "+e.message);}
  finally{
    controls.forEach((c,i)=>c.disabled=before[i]);
    el("replay24").disabled=!receipts;el("template").disabled=!field.value;
    el("save24").disabled=el("events24").disabled=el("archive24").disabled=!output;
  }
}
async function inspect(live){
  const result=await checkStore(field.value,live?undefined:receipts,n=>status("Checking transaction "+n+"…"));
  if(live&&receipts)compareInputs(result.inputs,receipts);
  const {rows:book,unassigned}=summarize(result,true);
  const signature=el("signature25").files[0];
  if(signature?.size>4096)throw Error("Signature file too large");
  const proof=inspect25(result.store,signature?await signature.text():attached,shopPin);
  const file=el("journal24").files[0];
  if(file?.size>6000000)throw Error("Journal too large");
  const differences=file?journalDifferences(result.events,await file.text()):new Set();
  const ids=new Set(book.map(r=>r.id));
  const unknown=[...differences].some(id=>!ids.has(id));
  origin=live?"LIVE_TESTNET":"RECORDED_TESTNET";
  const table=document.createElement("table");
  const header=["Order","Paid","To shop","Returned","Balance","State","Registry","Journal","Review","Exit"];
  const head=table.createTHead().insertRow();
  for(const h of header)head.append(Object.assign(document.createElement("th"),{textContent:h}));
  rows=book.map((r,i)=>[result.store.rows[i].order_id,...[r.paid,r.settled,r.returned,r.balance].map(units),r.state,proof.reason,
    !file?"None":differences.has(r.id)?"Mismatch":"Match",
    live&&proof.current&&r.review&&!unknown&&!unassigned.length&&!differences.has(r.id)?"Review only":"Hold",r.close]);
  for(const e of unassigned)rows.push(["Unassigned",units(e.units),"","","","UNASSIGNED",proof.reason,"Check","Hold",e.hash+"#"+e.event]);
  const body=table.createTBody();
  for(const row of rows){
    const tr=body.insertRow();
    for(const value of row){
      const cell=tr.insertCell();
      if(/^[a-f0-9]{64}#\d+$/.test(value)){
        const [hash,event]=value.split("#");
        cell.append(Object.assign(document.createElement("a"),{href:"https://stellar.expert/explorer/testnet/tx/"+hash,
          textContent:hash.slice(0,8)+" · "+event,target:"_blank",rel:"noopener noreferrer"}));
      }else cell.textContent=value;
    }
  }
  el("results").append(table);
  status((live?"Live Testnet window":"Recorded · no independent coverage. Hold all orders")+" · "+book.length+" invoices · "+result.events.length+" events · "+unassigned.length+" unassigned · "+book.filter(r=>r.returned!=="0").length+" returns"+(file?" · "+differences.size+" journal differences"+(unknown?" · unknown invoice, hold all":""):""));
  status(el("status").textContent+" · Registry "+proof.reason+" · "+(proof.binding?"Signed binding":"Unverified binding")+(proof.current?"":" · Hold all orders"));
  output=result;receipts=result.inputs;
}
async function load(file,pin){
  receipts=undefined;field.value="";attached="";
  if(file.size>16000000)throw Error("File too large");
  const bytes=new Uint8Array(await file.arrayBuffer());
  if(pin){
    const sha=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
    if(sha!==pin)throw Error("Published archive checksum mismatch");
  }
  let raw;
  if(bytes[0]===31&&bytes[1]===139){
    const reader=file.stream().pipeThrough(new DecompressionStream("gzip")).getReader();
    const chunks=[];let size=0;
    for(;;){
      const {value,done}=await reader.read();if(done)break;
      size+=value.length;
      if(size>32000000){await reader.cancel();throw Error("Archive too large");}
      chunks.push(value);
    }
    raw=await new Blob(chunks).text();
  }else raw=new TextDecoder().decode(bytes);
  if(!raw.trimStart().startsWith("{")){
    readTerms(raw);field.value=raw;status("Terms loaded. Scan Testnet to discover movements.");await preview();return;
  }
  const d=parseEvidenceJson(raw,50);
  if(d?.captured&&d?.proof){
    await readCase(bytes);
    const archive=await recorded24(d.data);
    el("signature25").value="";
    attached=JSON.stringify(d.proof);
    field.value=csvTerms(d.terms);receipts=archive.receipts;
    await inspect(false);return;
  }
  const bundle=d.format?await unseal(d):d.first?await recorded24(d):await legacyStore(d);
  readTerms(JSON.stringify(bundle.terms));field.value=csvTerms(bundle.terms);receipts=bundle.receipts;
  await inspect(false);
}
for(const [id,path] of [["signed25","shop25.json.gz"],["example","merchant.json.gz"],["multi24","store24.json.gz"]]){
  el(id).onclick=()=>run(async()=>{const r=await fetch("./"+path);if(!r.ok)throw Error("Archive unavailable");await load(await r.blob(),id==="signed25"?archivePin:id==="multi24"?"b705523121dcf82045d45865f8e51122c69b483ef04b0cc656aab0a8cd7f2d27":"c43bf581f2a377da8e2a256e1b9670a3e3f1b387758c2de59b9c507212749135");});
}
el("upload24").onchange=e=>{const file=e.target.files[0];if(file)run(()=>load(file));e.target.value="";};
el("scan24").onclick=()=>run(()=>inspect(true));
el("replay24").onclick=()=>run(()=>inspect(false));
el("template").onclick=()=>{
  try{download("registry.csv",columns.join(","),readTerms(field.value).rows.map(o=>columns.map(k=>o[k])));}
  catch(e){status(e.message);}
};
el("save24").onclick=()=>download("review.csv","source,order,paid,settled,returned,balance,state,registry,journal,review,exit",rows.map(r=>[origin,...r]));
el("archive24").onclick=async()=>{
  const terms=output.store.rows.map(({due,...o})=>o);
  const archive=await seal(terms,output.inputs);
  const a=document.createElement("a");a.download="ssa-store.json";
  a.href=URL.createObjectURL(new Blob([JSON.stringify(archive)],{type:"application/json"}));a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),2000);
};

el("events24").onclick=()=>download("movements.csv",journalHeader,output.events.map(e=>journalLine(e).split(",")));
el("signature25").onchange=()=>{attached="";clear();preview();};
el("journal24").onchange=clear;
el("remove24").onclick=()=>{el("journal24").value="";clear();};
