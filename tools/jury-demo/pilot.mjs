import {reviewStatement} from "./reconcile-window.mjs";
import {download,units} from "./report.mjs";
const get=id=>document.getElementById(id);
const text=(id,value)=>get(id).textContent=value;
const ru=document.documentElement.lang==="ru";
const step=(n,m)=>ru?"Задание "+(n+1)+" из 8 · "+(m==="manual"?"вручную":"SSA"):"Review "+(n+1)+" of 8 · "+m;
const fmt="ssa-operator-study/v4";
const blank="unknown";
const order=new URL(location.href).searchParams.get("order");
const arm=["a","b"].includes(order)?order:crypto.getRandomValues(new Uint8Array(1))[0]%2?"a":"b";
const session={format:fmt,id:crypto.randomUUID(),arm,attempts:[]};
const form=get("answers");
const choices=["none","#0","#1",blank];
const fields={decision:["close","fix","wait"],missing:choices,duplicate:choices,excess:["yes","no",blank],shipping:["hold","release"]};
for(const k of ["missing","duplicate","excess"]){
  const el=form.elements.namedItem(k);
  el.add(new Option(ru?"Выберите":"Choose one",""));
  for(const s of fields[k])el.add(new Option(ru?({none:"Никаких",yes:"Да",no:"Нет",unknown:"Нельзя подтвердить"}[s]??s):s===blank?"Cannot confirm":s,s));
}

function trials(arm,sets){
  // The key is fixed independently of the reconciliation engine.
  const key=[
    ["fix","#1","#0","no","hold"],
    ["close","none","none","no","release"],
    ["fix","#0","none","yes","hold"],
    ["wait",blank,blank,blank,"hold"]
  ];
  return [[0,1,3,2],[2,3,1,0]].flatMap((ids,block)=>{
    const rows=sets[block], amount=BigInt(rows[0].units);
    return ids.map(i=>{
      const covered=i!==3;
      const report=[[rows[0],rows[0]],rows,[rows[1]],rows][i];
      return {id:(block?"B":"A")+(i+1),method:(arm==="a")===(block===0)?"manual":"SSA",
        report,covered,rows:covered?rows:rows.slice(0,1),due:String(amount*2n-(i===2?10000000n:0n)),
        expected:Object.fromEntries(Object.keys(fields).map((field,j)=>[field,key[i][j]]))};
    });
  });
}
function display(id,rows){
  get(id).replaceChildren(...rows.map(o=>{
    const item=document.createElement("li");
    item.textContent=(ru?"Операция #":"Operation #")+o.opIndex+" · "+units(o.units)+" USDC";
    return item;
  }));
}
function showTask(t,n){
  text("title",step(n,t.method));
  text("context",ru?"Счет "+t.id+" · К оплате "+units(t.due)+" USDC. Оба списка относятся к одной транзакции. Нумерация с #0.":"Invoice "+t.id+" · Due "+units(t.due)+" USDC. Both lists refer to one transaction. Operation numbers start at #0.");
  text("coverage",ru?(t.covered?"История полная.":"Есть пробел в истории. Используйте только доступные записи."):t.covered?"The record is complete.":"History gap. Only part of the transfer record is available. Use the supplied record only.");
  display("ledger",t.rows);display("register",t.report);
  get("explorer").hidden=!t.covered;
  get("explorer").href="https://stellar.expert/explorer/testnet/tx/"+t.rows[0].txHash;
  get("sheet").href="data:text/csv;charset=utf-8,"+encodeURIComponent(["list,operation,amount_usdc,history",
    ...["report","rows"].flatMap(k=>t[k].map(o=>[k,o.opIndex,units(o.units),t.covered?"complete":"gap"].join(",")))].join("\r\n"));
  get("assistance").hidden=t.method!=="SSA";
  if(t.method==="SSA"){
    const {result,orderDifference}=reviewStatement(t.report,t.rows,t.covered,t.due);
    const list=xs=>xs.join(", ")||(ru?"нет":"none");
    text("assistance",ru?(result.outcome==="INCONCLUSIVE"?"SSA · Оставить открытым. Пропуски, повторы и переплату подтвердить нельзя.":
      "SSA · "+(result.outcome==="MATCH"?"Строки совпадают":"Исправить отчет")+
      ". Пропуски "+list(result.missing.map(o=>"#"+o.opIndex))+". Повторы "+list(result.duplicateRows.map(k=>"#"+k.split(":")[1]))+
      ". "+(BigInt(orderDifference)>0n?"Переплата "+units(orderDifference)+" USDC.":"Переплаты нет.")):result.outcome==="INCONCLUSIVE"?"SSA · Keep open. Missing rows, duplicates and overpayment cannot be confirmed.":
      "SSA · "+(result.outcome==="MATCH"?"Rows match":"Correct the report")+
      ". Missing "+list(result.missing.map(o=>"#"+o.opIndex))+". Repeated "+list(result.duplicateRows.map(k=>"#"+k.split(":")[1]))+
      ". "+(BigInt(orderDifference)>0n?"Overpayment "+units(orderDifference)+" USDC.":"No overpayment."));
  }
  form.reset();
  get("task").hidden=false;
  get("title").focus();
  get("task").scrollIntoView({block:"start"});
}
function score(doc,sets){
  if(doc?.format!==fmt || !["a","b"].includes(doc.arm) || !/^[a-f0-9-]{36}$/.test(doc.id) ||
      !Array.isArray(doc.attempts) || doc.attempts.length!==8 || !["external","qa","team"].includes(doc.role))throw Error();
  return trials(doc.arm,sets).map((t,i)=>{
    const a=doc.attempts[i];
    if(a.id!==t.id || a.method!==t.method || !Number.isSafeInteger(a.elapsedMs)||a.elapsedMs<0 ||
      typeof a.skipped!=="boolean" || !["yes","no","unknown"].includes(a.help)) throw Error();
    const correct=Object.entries(t.expected).map(([field,answer])=>{
      if(!a.skipped && !fields[field].includes(a.answers[field]))throw Error();
      return !a.skipped && a.answers[field]===answer;
    });
    return [doc.id,doc.arm,t.id,t.method,a.elapsedMs,a.skipped,a.help,correct.every(Boolean),
      !a.skipped && a.answers.decision==="close" && t.expected.decision!=="close",...correct,
      !a.skipped && a.answers.shipping==="release" && t.expected.shipping==="hold",
      !a.skipped && t.expected.excess==="yes" && a.answers.excess!=="yes"];
  });
}
function median(values){
  if(!values.length)return null;
  const sorted=[...values].sort((a,b)=>a-b),mid=Math.floor(values.length/2);
  return (sorted[mid]+sorted[Math.floor((values.length-1)/2)])/2;
}
function saveJSON(name,data){
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
  a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
function aggregate(files,sets){
  const ids=new Set(),rows=[];
  let rejected=0,excluded=0,a=0;
  for(const file of files){
    try{
      const data=JSON.parse(file);
      const scored=score(data,sets);
      if(data.role!=="external" || data.consent!==true || ids.has(data.id) || scored.some(row=>row[5] || row[4]===0)){excluded++;continue;}
      ids.add(data.id);rows.push(...scored);if(data.arm==="a")a++;
    }catch{rejected++;}
  }
  text("sample",ids.size+" independent files · A "+a+" · B "+(ids.size-a)+" · "+excluded+" repeats or internal runs / incomplete files · "+rejected+" invalid");
  get("metrics").replaceChildren();
  get("summary").hidden=get("export").hidden=!ids.size;
  text("paired","");text("targets","");
  if(!ids.size)return;
  const summary={format:"ssa-pilot-summary/v1",study:fmt,source:"self-reported files",manualFirst:a,ssaFirst:ids.size-a,
    excluded,rejected,methods:{},eligiblePairs:0,reviewersWithPairs:0,medianSavedMs:null};
  const deltas=[];
  for(const id of ids){
    const clean=rows.filter(r=>r[0]===id && r[7] && r[6]==="no");
    const differences=[];
    for(const manual of clean.filter(r=>r[3]==="manual")){
      const assisted=clean.find(r=>r[3]==="SSA" && r[2].slice(1)===manual[2].slice(1));
      if(assisted)differences.push(manual[4]-assisted[4]);
    }
    summary.eligiblePairs+=differences.length;
    if(differences.length)deltas.push(median(differences));
  }
  summary.reviewersWithPairs=deltas.length;
  summary.medianSavedMs=median(deltas);
  summary.rangeSavedMs=deltas.length?[Math.min(...deltas),Math.max(...deltas)]:null;
  text("paired",summary.eligiblePairs+" of "+ids.size*4+" matched pairs · "+deltas.length+
    " reviewers with usable pairs · Median per-person time saved "+
    (deltas.length?(summary.medianSavedMs/1000).toFixed(2)+" s":"unavailable")+
    (ids.size<8 || !a || a===ids.size?" · Preliminary only. Include at least eight reviewers and both starting orders.":""));
  for(const method of ["manual","SSA"]){
    const group=rows.filter(r=>r[3]===method);
    const times=group.filter(r=>!r[5]).map(r=>r[4]).sort((a,b)=>a-b);
    const n=times.length;
    const time=n?((times[(n-1)>>1]+times[n>>1])/2000).toFixed(1)+" s":"unavailable";
    const count=k=>group.filter(r=>r[k]===true).length;
    summary.methods[method]={attempts:group.length,completed:n,skipped:group.length-n,medianCompletedMs:median(times),
      correct:count(7),falseClose:count(8),decision:count(9),missing:count(10),duplicate:count(11),excess:count(12),
      shippingCorrect:count(13),unsafeRelease:count(14),missedExcess:count(15),
      helped:group.filter(r=>r[6]==="yes").length};
    const line=document.createElement("p");
    line.textContent=method+" · Median completed time "+time+" · All answers correct "+count(7)+"/"+group.length+
      " · Unsafe releases "+count(14)+" · Missed overpayments "+count(15)+" · False closes "+count(8)+" · Missing row answers correct "+count(10)+" · Duplicate answers correct "+count(11)+
      " · Overpayment answers correct "+count(12)+" · Help "+group.filter(r=>r[6]==="yes").length+" · Unfinished "+count(5);
    get("metrics").append(line);
  }
  const m=summary.methods.manual,s=summary.methods.SSA;
  const time=m.medianCompletedMs && s.completed?100*(1-s.medianCompletedMs/m.medianCompletedMs):null;
  const errors=m.attempts-m.correct;
  const change=errors?100*(1-(s.attempts-s.correct)/errors):null;
  text("targets","Descriptive only · Median time reduction "+(time===null?"unavailable":time.toFixed(1)+"%")+" · Error reduction "+
    (change===null?"undefined (no manual errors)":change.toFixed(1)+"%")+" · Unsafe SSA releases "+s.unsafeRelease+
    ". Targets: 30% less time, 50% fewer incorrect reviews and zero unsafe releases.");
  summary.reductions={timePercent:time,incorrectReviewsPercent:change};
  get("summary").onclick=()=>saveJSON("ssa-pilot-summary.json",summary);
  get("export").onclick=()=>download("study.csv","session,arm,case,method,elapsed_ms,skipped,help,correct,false_close,decision_ok,missing_ok,duplicate_ok,excess_ok,shipping_ok,unsafe_release,missed_excess",rows);
}
try{
  const [orders,shift]=await Promise.all(["evidence-summary","shift"].map(async n=>(await fetch("./"+n+".json")).json()));
  const sets=[orders.paired,shift.rows[1]].map(r=>r.observed.filter(o=>o.disposition==="ACCEPTED"));
  if(!sets.every(rows=>rows.length===2 && rows[0].units===rows[1].units && rows[0].txHash===rows[1].txHash &&
    rows[0].opIndex===0 && rows[1].opIndex===1))throw Error();
  const tasks=trials(arm,sets);
  if(new URL(location.href).searchParams.get("solo")==="1"){
    get("role").value="team";
    get("role").disabled=true;
    get("solo-banner").hidden=false;
    get("solo-link").hidden=true;
  }
  let started=null;
  function ready(){
    const n=session.attempts.length;
    get("task").hidden=true;
    get("ready").hidden=n===8;
    get("finish").hidden=n!==8;
    if(n===8){
      if(session.role==="team"){
        const rows=score(session,sets);
        const box=get("solo-score");
        box.hidden=false;
        get("return-results").hidden=true;
        box.textContent=ru?"Тренировка. Результаты исключены из пилота.":"Personal rehearsal only. Keep the JSON for your own notes. Excluded from independent results.";
        for(const method of ["manual","SSA"]){
          const group=rows.filter(r=>r[3]===method);
          const p=document.createElement("p");
          p.textContent=method+" · "+group.filter(r=>r[7]).length+(ru?"/4 верно · ":"/4 correct · ")+group.filter(r=>r[8]).length+(ru?" ошибочных закрытий · ":" false closes · ")+group.filter(r=>r[5]).length+(ru?" пропущено":" skipped");
          box.append(p);
        }
      }
      return get("download-pilot").focus();
    }
    text("progress",step(n,tasks[n].method));
    const external=get("role").value==="external";
    get("permission").hidden=!external;
    get("begin").disabled=!get("role").value || (external && !get("consent").checked);
    if(n)get("begin").focus();
  }
  get("consent").onchange=get("role").onchange=ready;
  get("begin").onclick=()=>{
    if(started!==null || !get("role").value)return;
    session.role=get("role").value;
    session.consent=session.role==="external" && get("consent").checked;
    session.language=ru?"ru":"en";
    get("role").disabled=true;
    get("intro").hidden=get("ready").hidden=get("analysis").hidden=true;
    showTask(tasks[session.attempts.length],session.attempts.length);
    started=performance.now();
  };
  function complete(skipped){
    if(started===null)return;
    const {id,method}=tasks[session.attempts.length];
    session.attempts.push({id,method,skipped,help:get("help").value||blank,elapsedMs:Math.round(performance.now()-started),
      answers:skipped?null:Object.fromEntries(new FormData(form))});
    started=null;
    ready();
  }
  form.onsubmit=e=>{e.preventDefault();complete(false);};
  get("skip").onclick=()=>complete(true);
  get("download-pilot").onclick=()=>saveJSON("ssa-study-"+session.id+".json",session);
  let generation=0;
  get("imports").onchange=async e=>{
    const ticket=++generation;
    aggregate([],sets);
    const list=Array.from(e.target.files);
    if(list.length>50 || list.some(f=>f.size>32768)){aggregate([],sets);return text("sample","Use up to 50 files of 32 KiB each.");}
    try{
      const files=await Promise.all(list.map(f=>f.text()));
      if(ticket===generation)aggregate(files,sets);
    }catch{if(ticket===generation)text("sample","Could not read the selected files.");}
  };
  get("analysis").hidden=false;
  ready();
}catch{text("error",ru?"Не удалось загрузить платежи. Обновите страницу.":"Could not load the payment records. Reload to try again.");}
