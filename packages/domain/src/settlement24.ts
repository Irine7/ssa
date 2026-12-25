type Terms={invoice_id:string,due:string,status:string};
type Entry={id:string,hash:string,event:number,units:string,kind:"DEPOSIT"|"REFUNDED"|"SETTLED"|"UNASSIGNED",part?:number};
export function settle24(terms:Terms[],entries:Entry[],covered:boolean){
  const byId=new Map(terms.map(o=>[o.invoice_id,{paid:0n,returned:0n,settled:0n,parts:0,close:"",conflict:false}]));
  if(byId.size!==terms.length)throw Error("Duplicate invoice");
  const seen=new Map<string,string>(),unassigned:Entry[]=[];
  for(const e of entries){
    const key=e.hash+"#"+e.event,detail=JSON.stringify([e.id,e.units,e.kind,e.part]);
    if(seen.has(key)){
      if(seen.get(key)!==detail)throw Error("Conflicting movement");
      continue;
    }
    seen.set(key,detail);
    const row=byId.get(e.id),amount=BigInt(e.units);
    if(amount<=0n)throw Error("Nonpositive amount");
    if(!row||e.kind==="UNASSIGNED"){unassigned.push(e);continue;}
    if(row.close)row.conflict=true;
    if(e.kind==="DEPOSIT"){
      if(e.part!==row.parts++)row.conflict=true;
      row.paid+=amount;
    }else{
      row.close=key;
      if(amount!==row.paid)row.conflict=true;
      if(e.kind==="REFUNDED")row.returned+=amount;
      else row.settled+=amount;
    }
  }
  const rows=terms.map(o=>{
    const r=byId.get(o.invoice_id)!,due=BigInt(o.due);
    const state=!covered?"INCOMPLETE":r.conflict?"CONFLICT":r.paid>due?"OVERPAID":
      r.returned?r.paid===due?"REFUNDED":"PARTIAL_PAYMENT_REFUNDED":
      r.settled?r.settled===due?"SETTLED":"CONFLICT":r.paid===due?"FUNDED":r.paid?"PARTIAL":"UNPAID";
    return {id:o.invoice_id,state,paid:String(r.paid),returned:String(r.returned),settled:String(r.settled),
      balance:String(r.paid-r.returned-r.settled),close:r.close,
      review:state==="SETTLED"&&o.status==="pending"&&!unassigned.length};
  });
  return {rows,unassigned};
}
