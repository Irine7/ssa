import {readCase,readJournal} from "./books.mjs";
import {reviewStatement,reconcileWindow,receiptKey} from "./reconcile-window.mjs";
import {classicPayments,columns,units,download} from "./report.mjs";

const el=id=>document.getElementById(id);
const show=id=>{el(id).hidden=false;};
const tell=(id,s)=>{el(id).textContent=s;};
const focus=id=>{el(id).focus({preventScroll:true});el(id).scrollIntoView({block:"start"});};
const amount=n=>units(n)+" USDC";
function fact(value,label){
  const block=document.createElement("div"),title=document.createElement("strong");
  title.textContent=value;
  block.append(title,label);
  return block;
}
try{
  const res=await fetch("./books.json");
  if(!res.ok)throw Error();
  const data=await res.json();
  readCase(data,reviewStatement);
  const {observed,scope,store}=data;
  const order="WC-"+data.id;
  let delayed=true,report,audit,verification="recorded";
  function display(){
    const sample=delayed?data.delayed:data.control;
    for(const id of ["first","full","journal"])tell(id,sample[id]);
    report=readJournal(sample.journal,order,data.date);
    audit=reviewStatement(report,observed,true,data.due);
    tell("headline","The books show "+amount(audit.result.reportedUnits)+".");
    const list=report.map(r=>units(r.units)).join(" + ");
    el("sums").replaceChildren(fact(list,delayed?"Journal after late row":"On-time control"),fact(amount(audit.result.reportedUnits),"Recorded in hledger"));
    tell("control",delayed?"Try an on-time import":"Try the delayed row");
    el("findings").hidden=el("fixed").hidden=true;
    el("repair").disabled=verification==="checking" || verification==="failed";
    tell("repair",delayed?"Recheck a corrected copy":"Check the order decision");
  }
  el("control").onclick=()=>{delayed=!delayed;display();};
  el("audit").onclick=()=>{
    el("lines").replaceChildren();
    for(const o of observed){
      const tr=document.createElement("tr"),link=document.createElement("a");
      link.textContent=o.txHash.slice(0,8)+"… #"+o.opIndex;
      link.href="https://stellar.expert/explorer/testnet/tx/"+o.txHash;
      link.target="_blank";link.rel="noopener noreferrer";
      tr.insertCell().append(link);
      const n=report.filter(r=>receiptKey(r)===receiptKey(o)).length;
      for(const field of [amount(o.units),n+"×",n===0?"Add missing row":n===2?"Remove repeat":"Keep"])tr.insertCell().textContent=field;
      el("lines").append(tr);
    }
    tell("decision",amount(audit.result.observedUnits)+" arrived · "+(delayed?"Two edits needed":"Journal matches"));
    tell("why",delayed?"The 40 USDC row appeared between the first two rows on the second import. The importer skipped those positions and posted the last 20 USDC again.":"The updated file appended 20 USDC at the end. The importer kept all three payments exactly once.");
    show("findings");focus("decision");
  };
  el("online").onclick=async()=>{
    verification="checking";
    el("online").disabled=el("repair").disabled=true;
    el("fixed").hidden=true;
    tell("online-status","Reading Horizon Testnet…");
    try{
      const fresh=await classicPayments(scope);
      if(fresh.length!==observed.length || fresh.some((o,i)=>receiptKey(o)!==receiptKey(observed[i]) ||
        o.units!==observed[i].units || o.ledger!==observed[i].ledger))throw Error();
      verification="verified";
      tell("online-status","Testnet matched all three payments · Ledgers "+scope.from+" to "+scope.to);
    }catch{
      verification="failed";
      tell("online-status","Live check unavailable or different. Keep the order open. Retry to recheck the copy.");
    }
    el("online").disabled=false;
    el("repair").disabled=verification!=="verified";
  };
  el("repair").onclick=()=>{
    if(!audit.copy || reconcileWindow(audit.copy,observed,true).outcome!=="MATCH")return;
    tell("outcome","Keep pending · "+amount(audit.orderDifference)+" overpaid");
    tell("order-status","Checked copy · "+amount(audit.result.observedUnits)+" · All three payments match. Review the excess before shipping.");
    el("store-note").hidden=!delayed;
    tell("store-note","Private order note saved in the sandbox · "+store.note);
    show("fixed");focus("outcome");
  };
  const save=(rows,name)=>download(order+"-"+name+".csv",columns,rows.map(o=>[order,scope.from,scope.to,o.txHash,o.opIndex,units(o.units)]));
  el("save").onclick=()=>save(audit.copy,"checked");
  el("original").onclick=()=>save(report,"journal");
  display();
  el("loading").hidden=true;
  show("book");
}catch{tell("loading","Could not verify the store record. Keep the order open and reload.");}
