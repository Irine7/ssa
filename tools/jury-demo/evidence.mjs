const el=id=>document.getElementById(id);
function link(url,label){
  const a=document.createElement("a");
  a.href=url;
  a.textContent=label;
  a.target="_blank";
  a.rel="noopener noreferrer";
  return a;
}
function fact(value,label,url){
  const card=url?link(url,""):document.createElement("div");
  const strong=document.createElement("strong");
  strong.textContent=value;
  card.append(strong,label);
  return card;
}
async function render(id,file,draw){
  try{
    const response=await fetch("./"+file);
    if(!response.ok)throw Error();
    el(id).replaceChildren(...draw(await response.json()));
  }catch{el(id).textContent="Record unavailable. Download the file or retry.";}
}
function explorer(hash,testnet){
  if(!/^[a-f0-9]{64}$/.test(hash))throw Error();
  return "https://stellar.expert/explorer/"+(testnet?"testnet":"public")+"/tx/"+hash;
}
render("receipts","books.json",data=>{
  if(data.id!==36 || data.network!=="TESTNET" || data.source!=="WORDPRESS_DIRECT_HORIZON")throw Error();
  return data.snapshots.map((s,i)=>fact(s.received.replace(/\.0+$/,"")+" USDC",["Partial","Paid in full","Overpaid"][i]+" · Ledger "+s.to,
    explorer(Object.keys(s.operations).at(-1).split("#")[0],true)));
});
render("observations","mainnet-v2.json",data=>{
  if(data.format!=="ssa-mainnet-study/v2")throw Error();
  const total=key=>data.windows.reduce((sum,w)=>sum+w[key],0).toLocaleString("en-US");
  const rows=data.windows.map(w=>{
    const row=document.createElement("tr");
    for(const n of [w.start,w.payments,w.circle.payments])row.insertCell().textContent=n;
    row.insertCell().append(w.sameRecipient?link(explorer(w.sameRecipient.hash,false),w.sameRecipient.amounts.join(" + ")):"0");
    return row;
  });
  el("windows").replaceChildren(...rows);
  const sum=k=>data.windows.reduce((v,w)=>v+w.circle[k],0).toLocaleString("en-US");
  el("subset").textContent=total("codeOnly")+" payments used the USDC code. "+total("otherIssuers")+" came from other issuers. Keeping one row per hash across recipients would omit "+sum("hashOnlyOmissions")+" Circle rows. One transaction paid the same recipient twice, with different amounts. The link opens both operations.";
  return [fact(total("payments"),"Direct payments"),fact(sum("payments"),"Circle USDC payments"),
    fact(sum("repeatedAmount"),"Same Circle amount and recipient within a transaction · extra rows")];
});
render("load","woo-v2.json",data=>{
  if(data.source!=="SYNTHETIC_HORIZON_IN_WORDPRESS")throw Error();
  const get=phase=>data.runs.find(r=>r.phase===phase);
  return [fact(get("separate").calls.pages.toLocaleString("en-US"),"Pages requested separately"),
    fact(get("batch").calls.pages,"Pages in one batch"),fact(get("gap").inconclusive+" / 20","Orders held during the gap")];
});
