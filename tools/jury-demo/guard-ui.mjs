import {practice,transition} from "../../packages/domain/src/guard24.ts";
import {units} from "./report.mjs";
const el=id=>document.getElementById(id);
const remote=document.documentElement.dataset.guard==="postgres";
const prefix="ssa-practice24",endpoint="/api/v1/demo/guard24";
const log=el("guard-log"),feedback=el("guard-status");
const controls=el("guard").querySelectorAll("button");
let token="",session,channel,busy=false;
const describe={
  RESET:"Practice reset. Check the order again.",
  CHECKED:"Ready for manual review for 60 seconds. Try canceling the order before confirming.",
  BLOCKED:"Blocked. Payment or order conditions no longer match. Do not ship.",
  CHANGED:"Order changed. Try the previous approval to see what happens.",
  REVIEWED:"Review recorded once. No shipping action was sent.",
  REPLAY:"Repeat ignored. The review was already recorded.",
  ALREADY_REVIEWED:"Already reviewed. No second confirmation.",
  RECHECK:"Recheck required. The previous approval is stale or expired.",
  READ:"Check this order, then change it here or in a second tab."
};
async function request(action,id=""){
  if(remote){
    const headers=await navigator.locks.request(prefix+"-csrf",async()=>{
      const sessionResponse=await fetch(endpoint,{cache:"no-store"});
      if(!sessionResponse.ok)throw Error();
      return fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json","X-SSA-CSRF":sessionResponse.headers.get("X-SSA-CSRF")},
        body:JSON.stringify({session,action,token:id})});
    });
    if(!headers.ok)throw Error();
    return headers.json();
  }
  return navigator.locks.request(session,()=>{
    const key=prefix+session;
    const g=JSON.parse(localStorage.getItem(key)??"null")??practice();
    const {guard,verdict,ticket}=transition(g,action,Date.now(),action==="check"?crypto.randomUUID():id);
    localStorage.setItem(key,JSON.stringify(guard));
    return {...guard,verdict,ticket};
  });
}
function display(result,message){
  const s=result.snapshot;
  el("guard-order").textContent="WC-60 · "+units(s.units)+" USDC · "+s.recipient+" · v"+s.revision;
  el("guard-state").textContent=!s.covered?"Missing history":s.refund?"Store refund":s.status==="cancelled"?"Canceled":s.state!=="SETTLED"?"Terms changed":result.confirmed?"Reviewed":"Paid to shop";
  feedback.textContent=message??describe[result.verdict];
  feedback.dataset.blocked=String(["BLOCKED","RECHECK","CHANGED"].includes(result.verdict));
  log.replaceChildren(...result.log.toReversed().map(t=>Object.assign(document.createElement("li"),{textContent:t})));
}
async function run(action){
  if(busy)return;
  busy=true;
  controls.forEach(b=>b.disabled=true);
  try{
    if(!navigator.locks)throw Error();
    if(!session){
      session=await navigator.locks.request(prefix,()=>{
        const key=prefix+(remote?"pg":"local");
        const id=localStorage.getItem(key)??crypto.randomUUID();
        localStorage.setItem(key,id);return id;
      });
      channel=new BroadcastChannel(session);
      channel.onmessage=()=>run("read");
    }
    if(action==="race"){
      await request("reset");token="";
      const pair=await Promise.all([request("check"),request("check")]);
      const outcomes=await Promise.all(pair.map(p=>request("confirm",p.ticket.id)));
      const count=outcomes.filter(r=>r.verdict==="REVIEWED").length;
      display(await request("read"),count===1?"Two operators · 1 review recorded · 1 duplicate prevented. No shipment.":"Unexpected race outcome. Hold and review the log.");
    }else{
      const result=await request(action,token);
      if(action==="check"||action==="reset")token=result.ticket?.id??"";
      display(result,action==="read"&&token?"Another tab updated the order. Revalidate the previous approval.":undefined);
    }
    if(action!=="read")channel.postMessage("refresh");
  }catch{token="";feedback.textContent="Hold. Review storage unavailable. Retry with a secure connection and browser storage.";}
  finally{
    controls.forEach(b=>b.disabled=false);el("try-approval").disabled=!token;busy=false;
  }
}
let tour;
function stop(){
  clearInterval(tour);tour=null;el("guide24").textContent="Play 24s";
}
for(const button of controls)button.onclick=()=>{
  const playing=!!tour;
  stop();
  if(button.dataset.action!=="tour")return run(button.dataset.action);
  if(playing)return;
  run("reset");
  let s=0;
  tour=setInterval(()=>{
    s++;
    if(s>=24)return stop();
    el("guide24").textContent="Stop · "+(24-s)+"s";
    const next={3:"check",8:"cancel",12:"confirm",18:"race"}[s];
    if(next)run(next);
  },1000);
};
el("guard-source").textContent=remote?"Synthetic · PostgreSQL":"Synthetic · shared browser storage";
run("read");
