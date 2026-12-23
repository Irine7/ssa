export const seed=949920311;
// Fixed prior to scoring. Synthetic, author-designed inputs, no merchant data.
// Two rails x 20 new ledgers x 12 transformations. Generate originals first.
// Expected outcomes follow transformations, independent of all three algorithms.
// Unknown claims require manual review. Gaps must block both decisions and copies.
// Use the original scoring rules in repairs.mjs including full event identity,
// overpayment detection, correctness on recheck and no credit for abstentions.
export function challengeCases(){
  let state=seed;
  function next(limit){
    state=(Math.imul(1664525,state)+1013904223)>>>0;
    return Math.floor(state/4294967296*limit);
  }
  const cases=[];
  for(const rail of ["classic","sac"])for(let trial=1;trial<=20;trial++){
    const ledger=1+next(100000);
    const equal=String(1+next(2000000000));
    const original=Array.from({length:3+next(7)},(_,i)=>({
      txHash:"synthetic-"+rail+"-"+trial,opIndex:rail==="classic"?i:0,
      ...(rail==="sac"?{eventIndex:i*2+1}:{}),units:i<2?equal:String(1+next(2000000000))
    }));
    const total=original.reduce((n,r)=>n+BigInt(r.units),0n);
    const due=String(total+BigInt(trial%3-1));
    const [a,b,...rest]=original;
    const wrong={...a,units:String(BigInt(a.units)+1n)};
    const unknown={...a,txHash:"synthetic-unseen-"+trial};
    const observed=original.map(r=>({...r,rail,ledger,disposition:"ACCEPTED"}));
    function add(scenario,report,expected="MISMATCH",manual=false){
      const covered=expected!=="INCONCLUSIVE";
      cases.push({trial,rail,scenario,due,report,original,covered,expected,manual,overpaid:covered&&total>BigInt(due),
        observed:covered?observed:observed.slice(1)});
    }
    add("exact",original,"MATCH");
    add("reverse",original.slice().reverse(),"MATCH");
    add("same volume substitution",[a,a,...rest]);
    add("bad row first",[wrong,...original]);
    add("bad row last",[...original,wrong]);
    add("two missing",rest);
    add("off by one unit",[wrong,b,...rest]);
    add("many repeats",[a,b,b,...rest,a,a]);
    add("missing plus wrong duplicate",[wrong,...rest,a]);
    add("unrecognized transfer",[unknown,b,...rest],"MISMATCH",true);
    add("incomplete exact",original,"INCONCLUSIVE",true);
    add("incomplete with duplicate",[a,a,...rest],"INCONCLUSIVE",true);
  }
  return cases;
}
