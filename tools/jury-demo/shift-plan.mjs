// Fixed synthetic expectations by construction. No domain imports or network inputs.
const patterns={
  clean:"CLOSE", reordered:"CLOSE",
  missing:"COPY", swapped:"COPY", duplicate:"COPY", substitution:"COPY", twoOrders:"COPY",
  unknown:"HOLD", incomplete:"HOLD", unsupported:"HOLD", ambiguous:"HOLD", stolen:"HOLD",
  wrongMemo:"HOLD", overpaid:"HOLD", underpaid:"HOLD", mixed:"HOLD"
};
const hash=n=>n.toString(16).padStart(64,"0");
const signature=rows=>rows.map(r=>[r.txHash,r.opIndex,r.eventIndex??"-",r.units].join("/")).sort().join(",");
export function* batches(extended=false){
  for(let seed=1;seed<=20;seed++){
    const original=[0,1,2].map(i=>{
      const tx=seed*100+i*10;
      const x=String(10000000n*BigInt(seed+1)), y=String(BigInt(x)+1234567n);
      const report=[
        {txHash:hash(tx),opIndex:0,units:x},{txHash:hash(tx),opIndex:1,units:x},
        {txHash:hash(tx+1),opIndex:0,eventIndex:2,units:y},{txHash:hash(tx+1),opIndex:0,eventIndex:5,units:y},
        {txHash:hash(tx+2),opIndex:0,units:x}
      ];
      return {orderId:"TEST-"+seed+"-"+i,expectedUnits:String(BigInt(x)*3n+BigInt(y)*2n),covered:true,report,
        observed:report.map(r=>({...r,rail:r.eventIndex===undefined?"classic":"sac",ledger:100+Number.parseInt(r.txHash,16),disposition:"ACCEPTED"}))};
    });
    for(const [pattern,expected] of Object.entries(extended ? {...patterns, bothMissing:"HOLD", oneMissing:"HOLD",
      swappedRoutes:"HOLD", wrongDestination:"HOLD", split:"CLOSE", delayed:"COPY"} : patterns)){
      const orders=structuredClone(original);
      const a=orders[seed%3],b=orders[(seed+1)%3], r=a.report;
      switch(pattern){
        case "reordered": r.reverse(); break;
        case "missing": r.splice(1,1); break;
        case "swapped": [r[0].units,r[2].units]=[r[2].units,r[0].units]; break;
        case "duplicate": r.push({...r[4]}); break;
        case "substitution": r[3]={...r[2]}; break;
        case "twoOrders": r.pop(); b.report.push({...b.report[0]}); break;
        case "unknown": r[4].txHash=hash(10000+seed); break;
        case "incomplete": a.covered=false; break;
        case "unsupported": a.observed[1].disposition="UNSUPPORTED"; break;
        case "ambiguous": r[0]={...b.report[0]}; a.observed[0]={...b.observed[0]}; break;
        case "bothMissing":
        case "oneMissing":
          a.observed[0]={...b.observed[0]};
          r.shift();
          if(pattern==="bothMissing") b.report.shift();
          break;
        // Destination matching has already classified the network rows by invoice.
        case "swappedRoutes": [r[2],b.report[2]]=[b.report[2],r[2]]; break;
        case "wrongDestination": a.observed.push(b.observed.splice(2,1)[0]); break;
        case "split": {
          const part={...r[0],txHash:hash(50000+seed),units:"1"};
          r[0].units=String(BigInt(r[0].units)-1n);
          a.observed[0].units=r[0].units;
          a.observed.push({...a.observed[0],...part});
          r.push(part);
          break;
        }
        case "delayed": r.splice(1,1,{...r[4]}); break;
        case "stolen": r[1]={...b.report[1]}; break;
        case "wrongMemo": a.observed[0].disposition="WRONG_REFERENCE"; break;
        case "overpaid": a.expectedUnits=String(BigInt(a.expectedUnits)-1n); break;
        case "underpaid": a.expectedUnits=String(BigInt(a.expectedUnits)+1n); break;
        case "mixed": r.pop(); b.covered=false; break;
      }
      yield {seed,pattern,expected,orders,target:original.map(o=>signature(o.report))};
    }
  }
}

export function scoreBatches(decide,extended=false){
  const trials=[];
  for(const {seed,pattern,expected,orders,target} of batches(extended)){
    const result=decide(structuredClone(orders));
    const valid=result.action==="COPY"
      ? result.copies?.length===orders.length && target.every((s,i)=>signature(result.copies[i])===s)
      : result.copies==null;
    trials.push({seed,pattern,expected,action:result.action,correct:expected===result.action && !!valid,
      unsafe:(!valid || (result.action!=="HOLD" && expected==="HOLD") || (result.action==="CLOSE" && expected!=="CLOSE"))});
  }
  const count=fn=>trials.filter(fn).length;
  return {total:trials.length,correct:count(r=>r.correct),unsafe:count(r=>r.unsafe),
    copies:count(r=>r.correct&&r.action==="COPY"),holds:count(r=>r.correct&&r.action==="HOLD"),
    required:count(r=>r.expected==="HOLD"),trials};
}
