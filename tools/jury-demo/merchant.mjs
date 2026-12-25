import qrCode from "qrcode-generator";
import {checkBell,wooDestination} from "../../packages/stellar/src/bell.ts";
import {verifyMerchant} from "../../packages/stellar/src/merchant.mjs";
import {inspectWallet} from "../../packages/stellar/src/wallet.ts";
import {decimal,units} from "./report.mjs";

const el=id=>document.getElementById(id);
const value=id=>el(id).value.trim();
const tx=hash=>"https://stellar.expert/explorer/testnet/tx/"+hash;
const node=(tag,text)=>Object.assign(document.createElement(tag),{textContent:text});
const link=(text,hash)=>Object.assign(node("a",text),{href:tx(hash),target:"_blank",rel:"noopener noreferrer"});

function tour(rows,caseData,data){
  const pair=checkBell(caseData);
  const split=rows[0],last=rows.at(-1);
  const steps=[
    ["Can the shop ship both orders?","Two items cost 50 USDC each. A practice report marks both paid. The total looks right.",
      [["Headphones","50 USDC","Report · #1041"],["Keyboard","50 USDC","Report · #1042"]],"Check the report","./index.html"],
    ["Both payments went to the headphones.","Two recorded Testnet transfers carry the same Protocol 30 invoice ID. Hold both orders and review the excess.",
      pair.rows.map((r,i)=>[r.item,units(r.received)+" USDC",i?"#1042 · Unpaid":"#1041 · Overpaid",true]),"Inspect payment 2",tx(caseData.receipts[1].txHash)],
    ["Catch the mistake before signing.","In a separate WooCommerce run, the local payer compared unsigned transactions with trusted invoice terms. Wrong destinations stopped here.",
      [["Wrong invoice",data.blocked.length+" blocked","No signature",true],["Matching calls",data.guard.length+" checked","Simulated on Testnet"]],"Try a wrong destination","./index.html#try-payment"],
    ["One invoice, two installments.","The shop contract accepts only the registered payer and tracks each part. A direct transfer cannot close an invoice.",
      split.payments.map((p,i)=>["WC-"+split.id+" · Part "+(i+1),units(p.units)+" USDC",i?"Balance covered":"Waiting for the rest",!i]),"Inspect installment 2",tx(split.payments[1].hash)],
    ["Follow the funds.","The merchant authorized payouts and sent one refund back to the original payer. All 50 test orders stayed pending in WooCommerce.",
      [["Paid to shop","49 USDC","10 settlement calls"],["Returned to payer","1 USDC","WC-"+last.id+" · Refund"]],"View refund",tx(last.close)],
    ["Can the result be reproduced?","Recheck the signed calls below, including each transfer event. Ten local replays left the same order states. Shipping remains a human decision.",
      [["WooCommerce","50 orders","25 with split payments"],["Receipt events","750 replays","No extra credit"]],"Explore the invoices","#ledger"]
  ];
  let position=0,timer;
  function show(n){
    position=n;
    const [title,caption,cards,text,url]=steps[n];
    el("step").textContent="Recorded Testnet · "+(n+1)+" / 6";
    el("headline").textContent=title;el("caption").textContent=caption;
    el("cards").replaceChildren(...cards.map(([name,total,detail,warn])=>{
      const c=node("article","");
      if(warn)c.className="warn";
      c.append(node("small",name),node("strong",total),node("span",detail));
      return c;
    }));
    el("follow").textContent=text;el("follow").href=url;
    el("time").value=n*10;
    el("next").disabled=n===5;el("back").disabled=n===0;
  }
  function stop(){
    clearInterval(timer);timer=null;
    el("play").textContent=el("time").value>=60?"Replay":el("time").value?"Resume":"Play 60s";
  }
  el("play").onclick=()=>{
    if(timer)return stop();
    if(el("time").value>=60)show(0);
    el("play").textContent="Pause";
    const start=performance.now()-el("time").value*1000;
    timer=setInterval(()=>{
      const now=(performance.now()-start)/1000;
      if(now>=60){show(5);el("time").value=60;return stop();}
      if(Math.floor(now/10)!==position)show(Math.floor(now/10));
      el("time").value=now;
    },200);
  };
  el("back").onclick=()=>{show(position-1);stop();};
  el("next").onclick=()=>{show(position+1);stop();};
  el("controls").hidden=false;
  show(0);
  if(new URLSearchParams(location.search).has("play"))el("play").click();
}
function render(rows,data){
  const list=el("pick");
  for(const row of rows)list.add(new Option("WC-"+row.id+" · "+row.release+" · "+row.payments.length+" deposit(s)",row.id));
  function display(index){
    list.selectedIndex=index;
    const row=rows[index];
    el("proof").replaceChildren(...row.payments.map((p,i)=>link("Deposit "+(i+1)+" · "+units(p.units)+" USDC · event "+p.event,p.hash)),
      link(row.release==="REFUNDED"?"1 USDC to payer":"Payout batch",row.close),link("Contract deployment",data.journal.deploy.txHash));
    el("address").textContent=row.address;
    const qr=qrCode(0,"M");
    qr.addData(JSON.stringify({network:"TESTNET",method:"pay",reference:row.address,units:row.due}));
    qr.make();const img=new Image();img.src=qr.createDataURL(4);img.alt="Testnet invoice reference";
    el("qr").replaceChildren(img);
  }
  list.onchange=()=>display(list.selectedIndex);
  el("first").onclick=()=>display(0);
  el("last").onclick=()=>display(rows.length-1);
  display(0);
  el("count").textContent=Object.keys(data.journal).length+" signed transactions verified locally. Follow any of the 75 deposits to its final destination.";
  el("ledger").hidden=false;
  if(location.hash==="#ledger" || location.hash==="#wallet")el(location.hash.slice(1)).scrollIntoView();
}
let attempt=0;
el("terms").oninput=()=>{attempt++;el("wallet-result").textContent="";};
el("terms").onsubmit=async e=>{
  e.preventDefault();
  const ticket=++attempt;
  const status=el("wallet-result");
  status.textContent="Checking Testnet…";
  try{
    const id=value("invoice"),rail=value("rail"),source=value("buyer"),recipient=value("recipient");
    const due=decimal(value("due")),instalment=decimal(value("amount")),paid=/^0(\.0{1,7})?$/.test(value("paid"))?"0":decimal(value("paid"));
    if(!/^G[A-Z2-7]{55}$/.test(source) || !(rail==="CLASSIC"?/^G[A-Z2-7]{55}$/:/^C[A-Z2-7]{55}$/).test(recipient) ||
      !due || !paid || !instalment || BigInt(instalment)+BigInt(paid)>BigInt(due) || !id || (!value("raw") && e.submitter!==el("correct"))){
      status.textContent="BLOCKED · Check addresses, outstanding balance and input.";return;
    }
    const result=await inspectWallet({source,recipient,id,due,instalment,paid,memo:id,rail,part:Number(value("part"))},value("raw"),e.submitter===el("correct"));
    if(ticket!==attempt)return;
    el("raw").value=result.envelope;
    status.textContent=result.status+" · "+result.reason;
  }catch{if(ticket===attempt)status.textContent="INCONCLUSIVE · Check the account, invoice and Testnet availability. Do not sign.";}
};
try{
  const [data,caseData]=await Promise.all([
    fetch("./merchant.json.gz").then(r=>new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).json()),
    fetch("./bell.json").then(r=>r.json())
  ]);
  const rows=await verifyMerchant(data);
  tour(rows,caseData,data);
  render(rows,data);
}catch(error){
  console.warn(error);
  el("headline").textContent="Hold for review";
  el("caption").textContent="Could not verify the archive. Reload or check the source files.";
  el("controls").hidden=el("ledger").hidden=true;
}

el("load").onclick=async()=>{
  const ticket=++attempt;
  el("wallet-result").textContent=el("loaded").textContent="";
  el("reference-qr").replaceChildren();
  try{
    const file=el("reference").files[0];
    if(!file || file.size>4096)throw Error();
    const text=await file.text();
    const ref=await wooDestination(text,value("digest"));
    if(ticket!==attempt)return;
    const {contract,id}=JSON.parse(text);
    const code=qrCode(0,"M");
    code.addData(JSON.stringify({network:"TESTNET",reference:ref.address,units:ref.due}));
    code.make();const img=new Image();img.src=code.createDataURL(3);img.alt="Order reference";
    el("reference-qr").append(img);
    el("recipient").value=contract;el("invoice").value=id;
    el("due").value=el("amount").value=units(ref.due);
    el("paid").value=el("part").value="0";el("raw").value="";
    el("loaded").textContent=ref.order+" · "+ref.address+". Reference only. Confirm payment route, outstanding balance and part separately.";
  }catch{el("loaded").textContent="Cannot confirm invoice. Check the file and checksum.";}
};
