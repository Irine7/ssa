import {readCase} from "./case25.mjs";
const el=id=>document.getElementById(id);
const text=(id,value)=>el(id).textContent=value;
const link=hash=>"https://stellar.expert/explorer/testnet/tx/"+hash.split("#")[0];
let step=0,record,bytes;
function draw(){
  const capture=record.trace;
  const conflict=step===1;
  text("source25",capture?"WooCommerce capture · Testnet commitment before payment":"Recorded Testnet 2.4 · training signature added later");
  text("route25",conflict?"WC-11 → invoice 13":"WC-11 → invoice 11");
  text("binding25",conflict?"HOLD · "+record.mismatch.reason:"Signature verified · historical");
  text("decision25",["Both invoices settled for 1 USDC. Can the shop tell them apart?",
    "Both payments still match. The signed mapping fails for the entire file. Hold every order.",
    "Original mapping restored. The file is historical. Try a cancellation after a simulated check.",
    "HOLD · "+record.stale+". The order changed after the check. No review was written."][step]);
  if(capture){
    el("proof25").hidden=false;
    text("cancel25",capture.cancellation.cancelled+" · "+capture.cancellation.afterCancel.notes+" review notes");
    text("count25",capture.race.after.records+" review · "+capture.race.after.notes+" note");
    el("anchor25").hidden=false;
    el("anchor25").href=link(capture.anchor);
    if(step===3)text("decision25","BLOCKED · The recorded shop also rejected the stale WC-11 ticket after cancellation. Zero review notes.");
  }
  el("case25").dataset.step=step;
  text("next25",["Swap order IDs","Restore signed copy","Simulate cancellation","Start again"][step]);
  text("stage25","0"+(step+1)+" / 04");
  el("tx25").href=link(conflict?record.otherExit:record.exit);
  const [hash,event]=(conflict?record.otherExit:record.exit).split("#");
  text("exit25",hash.slice(0,12)+" · event "+event);
  if(capture)text("race25",capture.race.outcomes.join(" / ")+". Retry after restart · "+capture.race.retry+". After edit · "+capture.race.afterEdit+".");
  else el("proof25").hidden=true;
  el("next25").disabled=el("save25").disabled=el("live25").disabled=false;
}
async function start(){
  const r=await fetch("./shop25.json.gz");
  if(!r.ok)throw Error("Archive unavailable");
  bytes=await r.arrayBuffer();
  record=await readCase(bytes);draw();
}
el("next25").onclick=()=>{step=(step+1)%4;draw();};
el("live25").onclick=async()=>{
  el("next25").disabled=el("live25").disabled=el("save25").disabled=true;
  text("network25","Checking Testnet…");
  try{
    record=await readCase(bytes,true);text("network25","Live Testnet window matched");
  }catch{
    record.live=false;text("network25","HOLD · live check failed. Recorded only.");
  }finally{el("next25").disabled=el("live25").disabled=el("save25").disabled=false;}
};
el("save25").onclick=()=>{
  const a=document.createElement("a");
  a.download="WC-11-review.json";
  a.href=URL.createObjectURL(new Blob([JSON.stringify({step,displayed:el("decision25").textContent,transaction:el("tx25").href,
    network:el("network25").textContent,exercise:record},null,2)],{type:"application/json"}));
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
};
start().catch(()=>text("decision25","HOLD · unable to verify the recorded example. Reload or use the offline verifier."));
