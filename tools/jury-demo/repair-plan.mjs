// Fixed before scoring. No real transaction IDs, no training or production claims.
// Compare exact operations + amount, exact events + amount and SSA on identical
// already classified observations. Include multiplicity. Stop on coverage gaps.
// The two baselines can rebuild from accepted rows if all claims are known,
// but must abstain on ambiguous keys or unknown claims. Score the proposed
// copies against original full identities, never against the method's own keys.
// Count false matches, wrong copies, missed overpayments on complete histories,
// unresolved mismatched reports, rows left for review (entire unresolved files)
// and changes needed when replaying a proposed correction.
export function repairCases(){
  const cases=[];
  for(const [rail,labels] of [["classic",["a","b","c"]],["sac",["a","b","c"]]]){
    const original=labels.map((label,i)=>({
      txHash:"example-"+rail,opIndex:rail==="classic"?i:0,...(rail==="sac"?{eventIndex:i}:{}),
      units:["600000000","400000000","200000000"][i]
    }));
    const [a,b,c]=original;
    const unknown={...a,txHash:"example-unknown"};
    for(const [scenario,report] of [
      ["clean",original],["reordered",[c,b,a]],["missing",[a,b]],["duplicate",[a,b,c,c]],
      ["delayed",[a,c,c]],["same total",[a,a]],["swapped amounts",[{...a,units:b.units},{...b,units:a.units},c]],
      ["wrong identity", [a,{...b,...(rail==="sac"?{eventIndex:0}:{opIndex:0})},c]],
      ["unknown",[a,b,unknown]],["history gap",[a,b]]
    ]){
      for(const due of ["1000000000","1200000000","1500000000"]){
        const covered=scenario!=="history gap";
        const observed=(covered?original:original.slice(0,2)).map((r,i)=>({...r,rail,ledger:100+i,disposition:"ACCEPTED"}));
        cases.push({rail,scenario,due,report,observed,covered,original,
          expected:!covered?"INCONCLUSIVE":["clean","reordered"].includes(scenario)?"MATCH":"MISMATCH",
          overpaid:covered&&due==="1000000000",manual:!covered||scenario==="unknown"});
      }
    }
  }
  return cases;
}
