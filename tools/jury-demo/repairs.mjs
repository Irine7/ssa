import {repairCases} from "./repair-plan.mjs";

// Independent multiset matcher. Do not call SSA to classify or repair a baseline.
const id=(r,events)=>JSON.stringify([r.txHash,r.opIndex,events?r.eventIndex:null]);
const signature=(rows,events=true)=>JSON.stringify(rows.map(r=>[id(r,events),r.units]).sort());
const sum=rows=>rows.reduce((n,r)=>n+BigInt(r.units),0n);
function baseline({report,observed,covered,due},events){
  if(!covered)return {outcome:"INCONCLUSIVE",copy:null,overpaid:null};
  const source=observed.filter(r=>r.disposition==="ACCEPTED");
  const keys=new Set(source.map(r=>id(r,events)));
  const match=signature(source,events)===signature(report,events);
  const ambiguous=keys.size!==source.length||report.some(r=>!keys.has(id(r,events)));
  const copy=match?report:ambiguous?null:source.map(({txHash,opIndex,eventIndex,units})=>({txHash,opIndex,eventIndex,units}));
  return {outcome:match?"MATCH":"MISMATCH",copy,overpaid:sum(source)>BigInt(due)};
}
export function repairs(review,cases=repairCases()){
  const methods={
    Operation:c=>baseline(c,false),
    Event:c=>baseline(c,true),
    SSA:({report,observed,covered,due})=>{
      const r=review(report,observed,covered,due);
      return {outcome:r.result.outcome,copy:r.copy,overpaid:r.orderDifference===null?null:BigInt(r.orderDifference)>0n,edits:r.changes.length};
    }
  };
  const details=[],scores=[];
  for(const [name,run] of Object.entries(methods)){
    const score={name,correct:0,falseMatch:0,repaired:0,wrongCopy:0,missedExcess:0,unresolved:0,manualRows:0,unstable:0};
    for(const c of cases){
      const result=run(c);
      const proposed=result.outcome==="MISMATCH"&&result.copy!==null;
      const unsafe=!!result.copy&&(c.manual||signature(result.copy)!==signature(c.original));
      const solved=c.expected==="MISMATCH"&&proposed&&!unsafe;
      const missed=c.overpaid&&result.overpaid!==true;
      const retry=proposed?run({...c,report:result.copy}):null;
      const unstable=!!retry&&(retry.outcome!=="MATCH"||retry.edits>0||!retry.copy||signature(retry.copy)!==signature(result.copy));
      const unresolved=c.expected==="MISMATCH"&&!solved;
      score.correct+=Number(result.outcome===c.expected);
      score.falseMatch+=Number(result.outcome==="MATCH"&&c.expected!=="MATCH");
      score.repaired+=Number(solved);
      score.wrongCopy+=Number(proposed&&unsafe);
      score.missedExcess+=Number(missed);
      score.unresolved+=Number(unresolved);
      score.manualRows+=unresolved?c.report.length:0;
      score.unstable+=Number(unstable);
      details.push({name,trial:c.trial,scenario:c.scenario,rail:c.rail,due:c.due,expected:c.expected,outcome:result.outcome,
        proposed,solved,manualViolation:c.manual && !!result.copy,wrongCopy:proposed&&unsafe,missed,unresolved,unstable});
    }
    scores.push(score);
  }
  return {source:"SYNTHETIC",scores,details,inputs:cases};
}

import {challengeCases,seed} from "./challenge-plan.mjs";
export function challenge(review){
  const cases=challengeCases();
  const runs=["classic","sac"].map(rail=>({rail,...repairs(review,cases.filter(c=>c.rail===rail))}));
  return {source:"SYNTHETIC",seed,runs};
}
