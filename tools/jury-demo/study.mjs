// Fixed synthetic study. IDs are labels, never blockchain evidence.
export const families = ["Exact", "Split", "Two operations", "Omission", "Repeat", "Same total", "Other issuer", "Other memo", "Wrong index", "History gap"];

export function cases() {
  let seed = 1042;
  const random = () => (seed = (Math.imul(seed,1664525) + 1013904223) >>> 0);
  return Array.from({length:1000}, (_,i) => {
    const k = i%10;
    const value = BigInt(random()%1000000+1)*10000n;
    const a = {txHash:"sample-"+i+"a", opIndex:0, units:String(value), memo:"shop", issuer:"target"};
    const b = {...a,txHash:"sample-"+i+"b",units:String(value+BigInt(random()%9999+1))};
    const network = [a];
    if (k===1 || k===3) network.push(b);
    if (k===2 || k===5) network.push({...a,opIndex:1});
    if (k===6) a.issuer = "other";
    if (k===7) a.memo = "other";
    const report = network.map(({txHash,opIndex,units}) => ({txHash,opIndex,units}));
    if (k===3) report.pop();
    if (k===4) report.push({...report[0]});
    if (k===5) report[1] = {...report[0]};
    if (k===8) report[0].opIndex = 1;
    return {family:families[k],network,report,covered:k!==9,expected:k<3?"PASS":k===9?"UNKNOWN":"FLAG"};
  });
}
const sum = rows => rows.reduce((v,r)=>v+BigInt(r.units),0n);
const decide = ok => ok ? "PASS" : "FLAG";
export function compare(reconcileWindow) {
  const inputs = cases();
  const methods = {
    Amount: ({network,report})=> decide(sum(network)===sum(report)),
    Hash: ({network,report})=> {
      const actual = new Set(network.map(op=>op.txHash));
      const claimed = new Set(report.map(op=>op.txHash));
      return decide(actual.size===claimed.size && [...actual].every(id=>claimed.has(id)));
    },
    Memo: ({network,report})=> decide(sum(network.filter(op=>op.memo==="shop"))===sum(report)),
    SSA: ({network,report,covered})=>{
      const observed = network.map(op=>({...op,rail:"classic",ledger:1,disposition:op.memo!=="shop"?"WRONG_REFERENCE":
        op.issuer!=="target"?"WRONG_ASSET":"ACCEPTED"}));
      const {outcome} = reconcileWindow(report,observed,covered);
      return outcome==="INCONCLUSIVE"?"UNKNOWN":decide(outcome==="MATCH");
    }
  };
  const details = inputs.map(({family,expected},i)=>({id:i+1,family,expected}));
  const scores = Object.entries(methods).map(([name,run])=>{
    const start = performance.now();
    const answers = inputs.map(run);
    const ms = performance.now()-start;
    answers.forEach((value,i)=>{details[i][name]=value;});
    const count = (truth,answer) => answers.filter((v,i)=>v===answer && inputs[i].expected===truth).length;
    return {name,correct:answers.filter((v,i)=>inputs[i].expected===v).length,
      falseClear:count("FLAG","PASS"), falseAlarm:count("PASS","FLAG"),
      gapClear:count("UNKNOWN","PASS"),unknown:answers.filter(v=>v==="UNKNOWN").length,ms};
  });
  return {scores,details};
}
