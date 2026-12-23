import {decimal,parseClassic} from "./report.mjs";

// Restricted to the two-posting hledger journal produced by the published CSV rules.
export function readJournal(text,order,date){
  if(typeof text!=="string" || text.length>32768 || !text.trim())throw Error("Invalid journal");
  return text.trim().split(/\n\s*\n/).map(entry=>{
    const m=/^(\d{4}-\d\d-\d\d) (WC-\d+)_(\w{64})_(\d{1,2})\n +assets:stellar +USDC([\d.]+)\n +income:store +USDC-\5$/.exec(entry);
    if(!m || m[1]!==date || m[2]!==order || !/^[a-f0-9]{64}$/.test(m[3]) || !decimal(m[5]))throw Error("Unexpected journal entry");
    return {txHash:m[3],opIndex:Number(m[4]),units:decimal(m[5])};
  });
}
export function readCase(data,review){
  const {order,from,to,report}=parseClassic(data.operationCsv);
  const scope=data.scope;
  if(data.format!=="ssa-books/v1" || data.network!=="TESTNET" || data.source!=="WORDPRESS_DIRECT_HORIZON" ||
    order!=="WC-"+data.id || from!==scope.from || to!==scope.to || !/^[a-f0-9]{24}$/.test(scope.memo) ||
    !/^G[A-Z2-7]{55}$/.test(scope.account) || report.length!==3 || data.observed.length!==3 ||
    data.due!=="1000000000" || data.observed.some((o,i)=>o.txHash!==report[i].txHash ||
      o.opIndex!==report[i].opIndex || o.units!==report[i].units || o.disposition!=="ACCEPTED" ||
      o.rail!=="classic" || !Number.isSafeInteger(o.ledger) || o.ledger<from || o.ledger>to))throw Error("Inconsistent store record");
  const lines=data.operationCsv.trim().split("\n").slice(1).map(row=>{
    const [id,,,hash,index,value]=row.split(",");
    return data.date+","+id+"_"+hash+"_"+index+","+value+"\n";
  });
  if(data.version!=="hledger 1.32.3" || data.delayed.full!==lines.join("") || data.control.full!==data.delayed.full ||
     data.delayed.first!==lines[0]+lines[2] || data.control.first!==lines[0]+lines[1] ||
     data.snapshots.length!==3 || data.snapshots.some((s,i)=>s.from!==from || s.to<data.observed[i].ledger ||
        Object.keys(s.operations).length!==i+1 || report.slice(0,i+1).some(r=>decimal(s.operations[r.txHash+"#"+r.opIndex]??"")!==r.units)))throw Error("Statement or snapshot differs");
  const check=journal=>review(readJournal(journal,order,data.date),data.observed,true,data.due);
  const result=check(data.delayed.journal);
  if(check(data.control.journal).result.outcome!=="MATCH" || result.result.outcome!=="MISMATCH" ||
     result.result.reportedUnits!==data.due || result.orderDifference!=="200000000" ||
     result.changes.map(c=>c.action).join(",")!=="REMOVE_DUPLICATE,ADD_MISSING" ||
     review(result.copy,data.observed,true,data.due).result.outcome!=="MATCH")throw Error("Unexpected accounting result");
  return result;
}
