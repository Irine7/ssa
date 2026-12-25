// The book is derived from receipts. Report changes never alter that book.
export function reportFor(rows) {
  return rows.flatMap(row=>[...row.payments.map(p=>({id:row.id,hash:p.hash,event:p.event,kind:"DEPOSIT",units:p.units})),
    {id:row.id,hash:row.close,event:row.event,kind:row.release,units:row.due}]);
}
export function review(rows,report,complete) {
  const claimed=new Map();
  for(const entry of report){
    const group=claimed.get(entry.id)??[];
    group.push(entry);
    claimed.set(entry.id,group);
  }
  const known=new Set(rows.map(r=>r.id));
  const covered=complete && [...claimed.keys()].every(id=>known.has(id));
  const key=r=>JSON.stringify([r.hash,r.event,r.kind,r.units]);
  return rows.map(row=>{
    const expected=reportFor([row]).map(key).sort();
    const actual=(claimed.get(row.id)??[]).map(key).sort();
    const matched=expected.length===actual.length && expected.every((k,i)=>k===actual[i]);
    const decision=!covered?"Incomplete history":row.release==="REFUNDED"?"Do not ship":
      !matched?"Check report":row.release==="SETTLED"?"Eligible for review":"Hold";
    return {...row,matched,decision};
  });
}
