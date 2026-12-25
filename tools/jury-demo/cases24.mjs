import {cases,patterns} from "./cases23.mjs";
const extra=["returned installment","different payers","cancellation","new total","expired ticket","race","lost book","stale restore","missing page","old export","network interruption","restart"];
export const patterns24=[...patterns,...extra];
export function* cases24(seed,rounds=1){
  for(let round=0;round<rounds;round++){
    for(const c of cases(seed+"-"+round)){
      yield {...c,changes:[{},{}],attempts:1};
      if(c.type!=="clean")continue;
      for(const type of extra){
        const x=structuredClone(c);
        x.type=type;x.changes=[{},{}];x.attempts=1;
        const i=parseInt(x.orders[0].id[1],16)%2;
        const change=x.changes[i];
        if(["returned installment","cancellation","new total","expired ticket","stale restore","old export"].includes(type))x.expected[i]=false;
        if(["network interruption","missing page"].includes(type))x.expected.fill(false);
        if(type==="returned installment"){
          const deposit=x.events[i*2],exit=x.events[i*2+1];
          deposit.units=exit.units=String(BigInt(deposit.units)/2n);
          exit.kind="REFUNDED";exit.hash=deposit.hash+"-return";exit.event=0;
          x.report=structuredClone(x.events);
        }
        if(type==="different payers"){
          x.orders[1].due=x.orders[0].due;
          for(const row of [...x.report,...x.events])row.units=x.orders[0].due;
          x.events=[x.events[2],x.events[0],x.events[1],x.events[3]];
        }
        if(type==="cancellation")change.status="cancelled";
        if(type==="new total")change.units=String(BigInt(x.orders[i].due)+1n);
        if(type==="expired ticket")change.delay=61000;
        if(type==="race"||type==="restart")x.attempts=2;
        if(type==="lost book")x.events=JSON.parse(JSON.stringify([...x.events,...x.events]));
        if(type==="stale restore")change.revision=2;
        if(type==="missing page"){x.events.splice(1,1);x.complete=false;}
        if(type==="old export")x.report.splice(i*2,1);
        if(type==="network interruption")x.changes=[{covered:false},{covered:false}];
        yield x;
      }
    }
  }
}
