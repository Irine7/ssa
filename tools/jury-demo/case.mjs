import {readCase,readJournal} from "./books.mjs";
import {reviewStatement,reconcileWindow,receiptKey} from "./reconcile-window.mjs";
import {classicPayments,columns,units,download,decimal} from "./report.mjs";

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
  const recorded=readCase(data,reviewStatement);
  if(data.id!==36||data.due!=="1000000000"||recorded.result.reportedUnits!==data.due||
    recorded.orderDifference!=="200000000"||data.observed.map(o=>units(o.units)).join()!=="60,40,20")throw Error("Wrong tour");
  const {observed,scope,store}=data;
  const order="WC-"+data.id;
  const periods=el("periods");
  let position=0;
  function scan(i){
    const snapshot=data.snapshots[i];
    const visible=observed.filter(row=>row.ledger>=scope.from&&row.ledger<=snapshot.to);
    const register=Object.entries(snapshot.operations).map(([key,value])=>{
      const [txHash,index]=key.split("#");
      return {txHash,opIndex:Number(index),units:decimal(value)};
    });
    const review=reviewStatement(register,visible,true,data.due);
    const delta=BigInt(review.orderDifference);
    if(review.result.outcome!=="MATCH"||snapshot.from!==scope.from||snapshot.to>scope.to||visible.length!==i+1||
      decimal(snapshot.received)!==review.result.observedUnits||
      snapshot.result!==(delta<0n?"PARTIAL":delta===0n?"EXACT":"OVERPAYMENT"))throw Error("Invalid snapshot");
    position=i;
    [...periods.children].forEach((b,n)=>b.setAttribute("aria-pressed",String(n===i)));
    tell("period-result",amount(review.result.observedUnits)+" received · "+(delta<0n?amount(-delta)+" short":delta===0n?"Invoice amount reached":"Review "+amount(delta)+" excess"));
    tell("period-scope","Recorded Testnet · Ledgers "+scope.from+" to "+snapshot.to+" · "+visible.map(o=>units(o.units)).join(" + ")+" USDC");
    tell("period-reason",i<data.snapshots.length-1?"Earlier snapshot. Keep pending until the end of the order window at "+scope.to+".":"The earlier exact match is outdated. The final scan through ledger "+scope.to+" confirmed the excess. Keep pending.");
    tell("advance",i===data.snapshots.length-1?"Replay from the start":"Check the next payment");
  }
  data.snapshots.forEach((s,i)=>{
    const b=document.createElement("button");
    b.className="secondary";b.textContent="Ledger "+s.to;
    b.onclick=()=>scan(i);periods.append(b);scan(i);
  });
  scan(0);
  el("advance").onclick=()=>scan((position+1)%data.snapshots.length);
  tell("coverage","Order window · Ledgers "+scope.from+" to "+scope.to+" · Set by WooCommerce, independent of the report.");
  let delayed=true,custom=false,report,audit,verification="recorded";
  function edit(rows){
    el("rows").replaceChildren();
    for(const row of rows){
      const line=document.createElement("div"),select=document.createElement("select"),input=document.createElement("input"),remove=document.createElement("button");
      const index=el("rows").childElementCount+1;
      for(const o of observed)select.add(new Option(o.txHash.slice(0,9)+"… #"+o.opIndex,receiptKey(o)));
      select.value=receiptKey(row);select.setAttribute("aria-label","Receipt "+index);
      input.value=units(row.units);input.inputMode="decimal";input.maxLength=20;input.setAttribute("aria-label","USDC "+index);
      remove.textContent="Remove";remove.className="secondary";remove.disabled=rows.length===1;
      remove.onclick=()=>{line.remove();dirty();if(el("rows").childElementCount===1)el("rows").querySelector("button").disabled=true;};
      line.append(select,input,remove);el("rows").append(line);
    }
    dirty();
  }
  function dirty(){
    el("fixed").hidden=el("findings").hidden=true;
    el("add").disabled=el("rows").childElementCount>=30;
    tell("feedback","Choose a receipt and enter its reported amount in USDC. Then check your changes.");
  }
  function edited(){
    return Array.from(el("rows").children,line=>{
      const o=observed.find(o=>receiptKey(o)===line.querySelector("select").value);
      const value=decimal(line.querySelector("input").value.trim());
      return value&&o?{txHash:o.txHash,opIndex:o.opIndex,units:value}:null;
    });
  }
  el("rows").oninput=dirty;
  el("editor").addEventListener("toggle",()=>{
    if(el("editor").open){edit(report);tell("feedback","");}
  });
  el("reset").onclick=()=>edit(observed);
  el("swap").onclick=()=>edit(observed.map((o,i)=>({...o,txHash:observed[[1,0,2][i]].txHash})));
  el("duplicate").onclick=()=>edit([observed[0],observed[0]]);
  el("add").onclick=()=>{
    const rows=edited();
    if(rows.includes(null))return invalid();
    if(rows.length<30)edit([...rows,observed[0]]);
  };
  function invalid(){tell("feedback","Enter positive USDC amounts with up to seven decimals.");}
  el("evaluate").onclick=()=>{
    const rows=edited();
    if(rows.includes(null))return invalid();
    custom=true;report=rows;
    tell("feedback","Checked your local copy. The original journal is unchanged.");
    summarize();auditRows();
  };
  function display(){
    custom=false;el("editor").open=false;el("audit").disabled=false;
    const sample=delayed?data.delayed:data.control;
    for(const id of ["first","full","journal"])tell(id,sample[id]);
    report=readJournal(sample.journal,order,data.date);
    tell("feedback","");
    summarize();
  }
  function summarize(){
    tell("source",custom?"These are your edited rows. Expand the original journal to compare.":"One row was delayed in the test. The on-time control uses the same final file.");
    audit=reviewStatement(report,observed,true,data.due);
    tell("headline",(custom?"Your report shows ":"The books show ")+amount(audit.result.reportedUnits)+".");
    const list=report.length>5?report.length+" entries":report.map(r=>units(r.units)).join(" + ");
    el("sums").replaceChildren(fact(list,custom?"Edited report":delayed?"Journal rows":"On-time rows"),fact(amount(audit.result.reportedUnits),custom?"Local copy":"hledger total"));
    tell("original",custom?"Download edited report":"Download journal rows as CSV");
    tell("control",delayed?"Try an on-time import":"Try the delayed row");
    el("findings").hidden=el("fixed").hidden=true;
    el("repair").disabled=verification==="checking" || verification==="failed";
    tell("repair",audit.changes.length?"Recheck a corrected copy":"Check the order decision");
  }
  el("control").onclick=()=>{delayed=!delayed;display();};
  el("audit").onclick=()=>el("editor").open?el("evaluate").click():auditRows();
  function auditRows(){
    el("lines").replaceChildren();
    for(const o of observed){
      const tr=document.createElement("tr"),link=document.createElement("a");
      link.textContent=o.txHash.slice(0,8)+"… #"+o.opIndex;
      link.href="https://stellar.expert/explorer/testnet/tx/"+o.txHash;
      link.target="_blank";link.rel="noopener noreferrer";
      tr.insertCell().append(link);
      const n=report.filter(r=>receiptKey(r)===receiptKey(o)).length;
      const changes=audit.changes.filter(c=>receiptKey(c.receipt)===receiptKey(o));
      const actions=changes.map(c=>c.action==="CORRECT_AMOUNT"?"Correct "+units(c.before)+" to "+units(c.after):c.action==="ADD_MISSING"?"Add missing row":"Remove repeat");
      for(const field of [amount(o.units),n+"×",actions.join(", ")||"Keep"])tr.insertCell().textContent=field;
      el("lines").append(tr);
    }
    tell("decision",amount(audit.result.observedUnits)+" arrived · "+(audit.changes.length?audit.changes.length+(audit.changes.length===1?" edit needed":" edits needed"):"Journal matches"));
    tell("why",custom?"SSA matched your rows by transaction hash and operation number. The invoice still needs a separate check.":delayed?"The 40 USDC row appeared between the first two rows on the second import. The importer skipped those positions and posted the last 20 USDC again.":"The updated file appended 20 USDC at the end. The importer kept all three payments exactly once.");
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
    tell("impact","Accounting · "+amount(audit.result.reportedUnits)+" → "+amount(audit.result.observedUnits)+" · Change "+amount(audit.result.differenceUnits)+". Store manager · Confirm the excess with the payer.");
    tell("order-status","Checked copy · "+amount(audit.result.observedUnits)+" · All three payments match. Review the excess before shipping.");
    el("store-note").hidden=custom||!delayed;
    tell("store-note","Private order note saved in the sandbox · "+store.note);
    show("fixed");focus("outcome");
  };
  const save=(rows,name)=>download(order+"-"+name+".csv",columns,rows.map(o=>[order,scope.from,scope.to,o.txHash,o.opIndex,units(o.units)]));
  el("save").onclick=()=>save(audit.copy,"checked");
  el("original").onclick=()=>save(report,"journal");
  display();
  el("loading").hidden=true;
  show("book");
  const walk=el("walk");
  const startTour=()=>{
    el("timeline").open=false;
    delayed=true;display();
    const steps=[
      ["Would you ship this order?",amount(data.due)+" due","WooCommerce is waiting. The journal shows "+amount(audit.result.reportedUnits)+". The invoice looks paid."],
      ["Check each receipt",observed.map(r=>units(r.units)).join(" + ")+" USDC","The three payments on Stellar total "+amount(audit.result.observedUnits)+". Compare their IDs with the journal."],
      ["A row arrived late",report.map(r=>units(r.units)).join(" + ")+" USDC","The second import skipped the inserted 40 and recorded the last 20 again."],
      ["Recheck a copy",amount(audit.result.observedUnits),"Remove the repeated receipt and restore the missing one. SSA checks the copy against the same payments."],
      ["Keep the order pending",amount(audit.orderDifference)+" overpaid","The books now match Stellar. Review the extra payment before shipping. No funds move."]
    ];
    let i=0,timer;
    const draw=()=>{
      const [title,figure,note]=steps[i];
      walk.querySelector("progress").value=i+1;
      tell("tour-caption","WC-36 · Recorded Testnet · "+(i+1)+" of 5");
      tell("tour-title",title);tell("tour-figure",figure);tell("tour-note",note);
      tell("tour-next",i===4?"See the result":"Next");
    };
    const next=()=>{
      if(++i<steps.length)return draw();
      clearInterval(timer);walk.close();auditRows();el("repair").click();
    };
    const resume=()=>{timer=setInterval(next,5000);tell("tour-pause","Pause");};
    const pause=()=>{clearInterval(timer);timer=null;tell("tour-pause","Resume");};
    el("tour-pause").onclick=()=>timer?pause():resume();
    el("tour-next").onclick=()=>{pause();next();};
    el("tour-close").onclick=()=>walk.close();
    walk.onclose=pause;
    draw();walk.showModal();resume();
  };
  el("play").onclick=startTour;
  if(new URLSearchParams(location.search).get("tour")==="1")startTour();
}catch{tell("loading","Could not verify the store record. Keep the order open and reload.");}
