import {reviewStatement,receiptKey} from "../../packages/domain/src/reconcile-window.ts";

// Compare gross movement rows, then restore direction from decoded events.
// Neither the gross volume nor the proposed rows authorize invoice credit.
export function checkRoundTrip(info,duplicate){
  const [incoming,outgoing]=info.moves;
  if(info.unsupported.length || info.moves.length!==2 || incoming.destination!==info.focus ||
     outgoing.source!==info.focus || incoming.source!==outgoing.destination || incoming.source===info.focus ||
     incoming.txHash!==info.hash || outgoing.txHash!==info.hash || incoming.opIndex!==outgoing.opIndex ||
     incoming.contract!==outgoing.contract || incoming.units!==outgoing.units ||
     ![incoming,outgoing].every(m=>Number.isSafeInteger(m.eventIndex)&&m.eventIndex>=0) ||
     incoming.eventIndex===outgoing.eventIndex)throw Error("Expected two opposite contract transfers.");
  const observed=info.moves.map(({txHash,opIndex,eventIndex,units})=>({
    txHash,opIndex,eventIndex,units,rail:"sac",ledger:info.ledger,disposition:"ACCEPTED"
  }));
  const report=[observed[0],observed[duplicate?0:1]].map(({txHash,opIndex,eventIndex,units})=>({txHash,opIndex,eventIndex,units}));
  const signature=rows=>JSON.stringify(rows.map(r=>[r.txHash,r.opIndex,r.units]).sort());
  const byEvent=new Map(info.moves.map(m=>[receiptKey(m),m]));
  function net(rows){
    return String(rows.reduce((sum,row)=>{
      const move=byEvent.get(receiptKey(row));
      if(!move || move.units!==row.units)throw Error("Unknown movement");
      return sum+(move.destination===info.focus?1n:-1n)*BigInt(move.units);
    },0n));
  }
  const {result,changes,copy}=reviewStatement(report,observed,true,"0");
  if(!copy || reviewStatement(copy,observed,true,"0").result.outcome!=="MATCH" || net(copy)!=="0")
    throw Error("Movement copy could not be verified");
  return {source:"RECORDED_TESTNET",syntheticEdit:duplicate,report,operationMatch:signature(report)===signature(observed),
    outcome:result.outcome,changes,copy,reportedNet:net(report),verifiedNet:net(copy)};
}
