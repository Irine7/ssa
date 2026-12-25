import {trials,aggregate,format} from "./pilot24.mjs";
const el=id=>document.getElementById(id);
const ru=new URLSearchParams(location.search).get("lang")==="ru";
document.documentElement.lang=ru?"ru":"en";
const t=(a,b)=>ru?b:a;
const put=(id,en,rus)=>el(id).textContent=t(en,rus);
put("title","Can the order proceed?","Можно передать заказ на проверку?");
put("description","Review eight pairs of synthetic orders in two rounds, one with SSA hints. No transfers or sign-in. Work alone, once. A random ID, answers and times stay here until you choose to share your downloaded file.","Два раунда по восемь учебных заказов. В одном будут подсказки SSA. Пройдите один раз без помощи. Случайный номер, ответы и время останутся на устройстве, пока вы сами не передадите файл.");
put("rule","Choose Review only if the full amount reached the shop for this exact order, the report matches, history is complete, the order is pending and nobody reviewed it yet. Otherwise choose Hold.","Передайте на проверку, только если магазин получил всю сумму именно за этот заказ, отчет совпадает, история полная, заказ ожидает обработки и проверку еще никто не подтвердил. Иначе задержите заказ.");
put("permission","I am an independent reviewer and consent to anonymous reporting.","Я независимый участник и согласен на анонимную обработку результатов.");
put("begin24","Start independent review","Начать исследование");
put("qa24","Practice only","Тренировка");
put("review","Review","На проверку");put("hold","Hold","Задержать");put("skip","Skip","Пропустить");
put("thanks","Download your responses. Share only if you wish. No data has been sent.","Скачайте результаты. Передайте их по желанию. Данные не отправлялись.");
put("helped","I received help","Мне помогали");put("save","Save responses","Скачать ответы");
put("analyze","Organizer · analyze local files","Организатор · анализ файлов");
put("privacy","Select anonymous responses. Excludes duplicates, practice, assistance and incomplete sessions. Self-reported files cannot verify identity.","Выберите анонимные ответы. Исключаются повторы, тренировки, помощь и неполные сессии. Файлы не подтверждают личность.");
put("assigned","Session number assigned by organizer (1 to 12)","Номер от организатора (от 1 до 12)");
put("background","Work experience","Опыт работы");
put("orders","Orders","Заказы");put("payments","Payments","Платежи");
put("barrier","Optional. What would hinder adoption?","По желанию. Что помешало бы внедрению?");
put("workflow","Fit with workflow","Рабочий процесс");put("trust","Trust","Доверие");
put("training","Training","Обучение");put("other","Other","Другое");
let tasks;
const session={format,id:crypto.randomUUID(),answers:[]};
let start;
function save(name,data){
  const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
  a.download=name+".json";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
}
function show(){
  const n=session.answers.length,r=tasks[n];
  if(!r){el("task").hidden=true;el("done").hidden=false;return;}
  const label=k=>({shop:t("paid to shop","выплата магазину"),refund:t("returned to buyer","возврат покупателю"),open:t("no payout","выплаты нет")})[k];
  el("number").textContent=(n+1)+" / 16 · "+(r.method==="SSA"?"SSA":t("manual","вручную"));
  el("terms").textContent=[r.order,r.due+" USDC",r.cancelled?t("canceled","отменен"):t("pending","ожидает"),r.prior?t("reviewed","уже проверен"):t("no prior review","без проверки")].join(" · ");
  el("ledger").textContent=t("Ledger","Сеть")+" · "+r.moved+" · "+r.paid+" USDC · "+label(r.exit);
  if(r.kind===1||r.kind===5){
    el("ledger").textContent+=" / "+(r.kind===1?"WC-999":r.order)+" · "+r.paid+" USDC · "+label("refund");
  }
  el("ledger").textContent+=r.complete?t(" · complete history"," · полная история"):t(" · missing page"," · пропущена страница");
  el("report").textContent=t("Store report","Отчет магазина")+" · "+r.order+" · "+r.paid+" USDC · "+label(r.report);
  el("advice").textContent=r.method==="SSA"?"SSA · "+el(r.advice?"review":"hold").textContent:"";
  start=performance.now();
}
for(const k of ["slot","experience","consent"])el(k).oninput=()=>el("begin24").disabled=
  !el("consent").checked||!el("experience").value||!el("slot").value||!el("slot").validity.valid;
for(const id of ["begin24","qa24"])el(id).onclick=()=>{
  session.slot=id==="qa24"?0:Number(el("slot").value);
  session.experience=el("experience").value;
  session.arm=session.slot%2?"a":"b";
  tasks=trials(session.arm);
  session.role=id==="qa24"?"qa":"external";session.consent=el("consent").checked;
  el("intro").hidden=el("organizer").hidden=true;el("task").hidden=false;show();
};
for(const choice of ["review","hold","skip"])el(choice).onclick=()=>{
  const ms=Math.round(performance.now()-start);if(ms<150)return;
  session.answers.push({choice,ms});show();
};
el("save").onclick=()=>save("review-"+session.id,{...session,feedback:el("feedback").value,assisted:el("help").checked});
el("files").onchange=async e=>{
  const files=Array.from(e.target.files);
  el("summary").hidden=true;
  if(files.length>100)return put("stats","Select up to 100 files","Выберите до 100 файлов");
  const result=aggregate(await Promise.all(files.map(async f=>{try{return f.size<=16384?JSON.parse(await f.text()):null;}catch{return null;}})));
  el("stats").textContent=JSON.stringify(result,null,2);
  el("summary").hidden=!result.eligible;el("summary").onclick=()=>save("ssa25-summary",result);
};
