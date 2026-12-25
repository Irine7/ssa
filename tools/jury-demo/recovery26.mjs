// The reference must come from the verified shop, never from the uploaded journal.
export const header26="order_id,invoice_id,transaction_hash,event,kind,units";
export const line26=r=>[r.order,r.id,r.hash,r.event,r.kind,r.units].join(",");
export const csv26=rows=>[header26,...rows.map(line26)].join("\n")+"\n";
const key=r=>r.hash+"#"+r.event;
export function parse26(text){
  if(typeof text!=="string"||text.length>2_000_000)throw Error("Expected a journal up to 2 MB");
  const [header,...lines]=text.replace(/\r?\n$/,"").split(/\r?\n/);
  if(header!==header26||lines.length>10000)throw Error("Use the SSA 2.6 CSV header and at most 10,000 rows");
  return lines.map((line,i)=>{
    if(!/^[A-Za-z0-9][A-Za-z0-9_-]{0,59},[1-9]\d{0,18},[a-f0-9]{64},(0|[1-9]\d{0,7}),(DEPOSIT|SETTLED|REFUNDED),[1-9]\d{0,18}$/.test(line))
      throw Error("Invalid movement on line "+(i+2));
    const [order,id,hash,event,kind,units]=line.split(",");
    return {order,id,hash,event:Number(event),kind,units};
  });
}
export function reference26(terms,events){
  const orders=new Map(terms.map(t=>[t.invoice_id,t.order_id]));
  return events.map(({id,hash,event,kind,units})=>{
    if(!orders.has(id)||kind==="UNASSIGNED")throw Error("Unassigned movement");
    return {order:orders.get(id),id,hash,event,kind,units};
  });
}

// Compare exact event identities. Never select an invoice by amount or CSV order.
export function plan26(reference,input,{covered,bound,stale=false}){
  const blocked=reason=>({reason,changes:[],copy:null});
  if(!covered)return blocked("INCOMPLETE");
  if(!bound)return blocked("UNTRUSTED");
  if(stale)return blocked("STALE");
  const expected=new Map(reference.map(r=>[key(r),r]));
  if(!reference.length||reference.length!==expected.size)throw Error("Invalid reference");
  const seen=new Map(),changes=[];
  for(const row of input){
    const id=key(row),target=expected.get(id);
    if(!target)return blocked("UNKNOWN_EVENT");
    if(seen.has(id)){
      if(line26(seen.get(id))!==line26(row))return blocked("CONFLICT");
      changes.push({action:"Remove repeat",before:row,after:null});
      continue;
    }
    seen.set(id,row);
    if(line26(row)!==line26(target)){
      const action=row.order!==target.order?"Restore order":row.id!==target.id?"Restore invoice":"Restore event";
      changes.push({action,before:row,after:target});
    }
  }
  for(const row of reference){
    if(!seen.has(key(row)))changes.push({action:row.kind==="REFUNDED"?"Restore return":"Add missing",before:null,after:row});
  }
  const copy=reference.map(r=>({...r}));
  return {reason:changes.length?"REPAIR":"MATCH",changes,copy};
}
export function apply26(reference,plan,scope){
  if(!plan.copy)throw Error("Hold for review");
  const text=csv26(plan.copy),rows=parse26(text);
  if(plan26(reference,rows,scope).reason!=="MATCH")throw Error("Copy failed verification");
  return text;
}
export function damage26(rows,mode="equal"){
  const copy=rows.map(r=>({...r}));
  const settled=copy.filter(r=>r.kind==="SETTLED");
  const a=settled.find(r=>r.id==="11"),b=settled.find(r=>r.id==="13");
  if(mode==="erase")return [];
  if(mode==="swap"||mode==="equal")[a.order,b.order]=[b.order,a.order];
  if(mode==="equal"||mode==="refund"){
    const returns=copy.filter(r=>r.kind==="REFUNDED"&&r.units==="5000000");
    copy.splice(copy.indexOf(returns[0]),1);
    if(mode==="equal")copy.push({...returns[1]});
  }
  if(mode==="duplicate")copy.push({...a});
  if(mode==="conflict")copy.push({...a,units:"1"});
  return copy;
}
