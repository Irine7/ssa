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

import {sampleContract,sampleIssuer,usdc} from "../../packages/stellar/src/inspector.ts";

// Compare only this pair of incoming movements, never the invoice balance.
export function checkTwins(info,duplicate){
  const pair=[7,9].map(index=>info.moves.find(m=>m.opIndex===0 && m.eventIndex===index));
  const [a,b]=pair;
  if(info.unsupported.length || !a || !b || a.source===a.destination ||
     pair.some(m=>m.txHash!==info.hash || m.contract!==sampleContract || m.contract===usdc ||
       m.units!=="100000" || m.source!==a.source || m.destination!==a.destination || m.muxedId!==null))
    throw Error("The recorded transfer pair is missing or different.");
  const report=[a,duplicate?a:b];
  const signature=rows=>JSON.stringify(rows.map(m=>[m.txHash,m.opIndex,m.contract,m.source,m.destination,m.units]).sort());
  const observed=pair.map(m=>({...m,rail:"sac",ledger:info.ledger,disposition:"ACCEPTED"}));
  const {result,changes,copy}=reviewStatement(report,observed,true,"0");
  if(!copy || reviewStatement(copy,observed,true,"0").result.outcome!=="MATCH")throw Error("Event identity recheck failed");
  return {source:"EXTERNAL_TESTNET_OBSERVATION",syntheticEdit:duplicate,issuer:sampleIssuer,merchantCredit:false,
    directionAndAmountMatch:signature(report)===signature(pair),report,changes,copy,outcome:result.outcome,
    pairUnits:result.reportedUnits,rechecked:"MATCH"};
}
