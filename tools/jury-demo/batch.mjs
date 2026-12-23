import {decimal,units,classicPayments} from "./report.mjs";

export const header = "order,expected_usdc,account,memo,first_ledger,last_ledger,transaction_hash,operation_index,amount_usdc";
export function batchRows(batch,orders) {
  return orders.flatMap(order=>{
    const term = batch.terms.find(t=>t.orderId===order.orderId);
    const start = [term.orderId,units(term.expectedUnits),term.account,term.memo,batch.from,batch.to];
    return order.report.length ? order.report.map(op=>[...start,op.txHash,op.opIndex,units(op.units)]) : [[...start,"","",""]];
  });
}
export async function readBatch(text,load=classicPayments) {
  const [first,...lines] = text.replace(/\r?\n$/,"").split(/\r?\n/);
  if(first!==header || lines.length<1 || lines.length>30 || text.length>32768) throw Error("Use the sample header with 1 to 30 rows.");
  const groups = new Map(), memos = new Set();
  const [, , merchant, , start,end] = lines[0].split(",");
  if (![start,end].every(n=>/^[1-9]\d{0,8}$/.test(n)) || +end<+start || +end-+start>=100 ||
      !/^G[A-Z2-7]{55}$/.test(merchant)) throw Error("Use one merchant account and 1 to 100 ledgers.");
  for(const [i,line] of lines.entries()) {
    const cells=line.split(",");
    const [orderId,due,account,memo,from,to,txHash,index,value]=cells;
    const expectedUnits=decimal(due);
    const error = "Invalid or conflicting values on line " + (i+2);
    if(cells.length!==9 || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$/.test(orderId) ||
       !expectedUnits || !/^[a-zA-Z0-9_]{1,28}$/.test(memo) || account!==merchant || from!==start || to!==end) throw Error(error);
    if(!groups.has(orderId)) {
      if(memos.has(memo) || groups.size>=10) throw Error("Use unique memos for up to 10 orders.");
      groups.set(orderId,{orderId,account,expectedUnits,memo,report:[]});
      memos.add(memo);
    }
    const group=groups.get(orderId);
    if(group.memo!==memo || group.expectedUnits!==expectedUnits || group.empty) throw Error(error);
    if(!txHash && !index && !value && !group.report.length) { group.empty=true; continue; }
    const amount=decimal(value);
    if(!/^[a-f0-9]{64}$/.test(txHash) || !/^(0|[1-9]\d?)$/.test(index) || !amount) throw Error(error);
    group.report.push({txHash,opIndex:+index,units:amount});
  }
  const terms=[],rows=[];
  for(const {orderId,expectedUnits,account,memo,report} of groups.values()) {
    terms.push({orderId,expectedUnits,account,memo});
    const observed=await load({account,memo,from:+start,to:+end});
    rows.push({orderId,expectedUnits,observed,report,covered:true});
  }
  if (rows.reduce((n,row)=>n+Math.max(1,row.observed.length),0)>30) {
    throw Error("A corrected batch would exceed 30 rows. Narrow the ledger range.");
  }
  return {terms,rows,from:+start,to:+end};
}
