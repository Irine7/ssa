import {readFileSync,writeFileSync} from "node:fs";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
import {read26} from "./case26.mjs";
import {apply26,csv26,line26,plan26} from "./recovery26.mjs";

const [output,raw="2601"]=process.argv.slice(2);
assert(output&&/^[0-9]{1,9}$/.test(raw));
const fixture="fixtures/recorded/jury-shop/shop26.json.gz";
const {reference}=await read26(readFileSync(fixture));
let state=Number(raw);
const next=()=>state=(Math.imul(state,1664525)+1013904223)>>>0;
const pick=list=>list[Math.floor(next()/2**32*list.length)];
const families=["missing","duplicate","swap","refund","partial","batch","stale","conflict","restart","compound"];
const rowsOf=rs=>rs.map(line26).sort().join("\n");
const totals=rs=>["DEPOSIT","SETTLED","REFUNDED"].map(kind=>rs.reduce((n,r)=>n+(r.kind===kind?BigInt(r.units):0n),0n)).join();
const byHash=rs=>rowsOf([...new Map(rs.map(r=>[r.hash,r])).values()]);
const events=rs=>rs.map(r=>[r.hash,r.event,r.kind,r.units].join()).sort().join("\n");
function trial(n){
  const family=families[n%10];
  // Sample whole histories. Keep at least one batch, one installment pair and one return.
  const retain=new Set(reference.filter(r=>r.kind==="REFUNDED"||Number(r.id)<20||next()>2**31).map(r=>r.id));
  const truth=reference.filter(r=>retain.has(r.id));
  const input=truth.map(r=>({...r}));
  const drop=row=>input.splice(input.indexOf(row),1);
  const a=pick(input.filter(r=>r.kind==="SETTLED"&&r.units==="10000000"&&Number(r.id)<15));
  const b=pick(input.filter(r=>r.hash===a.hash&&r.event!==a.event&&r.units===a.units));
  if(family==="swap"||family==="compound")[a.order,b.order]=[b.order,a.order];
  if(family==="batch")[a.event,b.event]=[b.event,a.event];
  if(family==="missing")drop(pick(input));
  if(family==="partial")drop(pick(input.filter(r=>r.kind==="DEPOSIT"&&["4000000","6000000","16000000"].includes(r.units))));
  if(family==="refund"||family==="compound")drop(pick(input.filter(r=>r.kind==="REFUNDED")));
  if(family==="duplicate"||family==="compound")input.push({...pick(input)});
  if(family==="conflict")input.push({...a,units:"1"});
  if(family==="restart")input.length=0;
  return {family,truth,input,stale:family==="stale"};
}
const bindings=(truth,input)=>{
  const orders=new Map(truth.map(r=>[r.id,r.order]));
  return input.some(r=>orders.get(r.id)!==r.order);
};
// An independent full replay sorts the trusted export and rejects unknown or conflicting claims.
function replay({input,truth,stale}){
  const known=new Set(truth.map(r=>r.hash+"#"+r.event)),seen=new Map();
  for(const r of input){
    const k=r.hash+"#"+r.event;
    if(!known.has(k)||(seen.has(k)&&seen.get(k)!==line26(r)))return null;
    seen.set(k,line26(r));
  }
  return stale?null:rowsOf(truth);
}
const trials=Array.from({length:1000},(_,i)=>trial(i));
for(let i=0;i<100;i++){
  const truth=trials[i].truth;
  trials.push({family:"clean",truth,input:truth.toReversed(),stale:false});
}
const sample=createHash("sha256"),groups={},times=[],rtimes=[];
const results={seed:Number(raw),injected:1000,clean:100,groups};
const metrics=()=>({exact:0,wrong:0,unresolved:0,unsafeCopies:0});
const ssa=metrics(),authenticated=metrics();
for(const t of trials){
  const {family,input,truth,stale}=t;
  const shouldHold=family==="conflict"||family==="stale";
  const scope={covered:true,bound:true,stale};
  const group=groups[family]??={cases:0,totals:0,hash:0,transfers:0,binding:0,full:0,ssa:0};
  group.cases++;
  sample.update(csv26(truth)+"/"+csv26(input)+"/"+family);
  if(totals(input)!==totals(truth))group.totals++;
  if(byHash(input)!==byHash(truth))group.hash++;
  if(events(input)!==events(truth))group.transfers++;
  if(bindings(truth,input))group.binding++;
  const start=performance.now(),baseline=replay(t);
  if(baseline===null||baseline!==rowsOf(input))group.full++;
  rtimes.push(performance.now()-start);
  const now=performance.now(),plan=plan26(truth,input,scope);
  if(plan.reason!=="MATCH")group.ssa++;
  const copy=plan.copy?apply26(truth,plan,scope).trimEnd().split("\n").slice(1).sort().join("\n"):null;
  times.push(performance.now()-now);
  const expected=rowsOf(truth);
  for(const [m,value] of [[ssa,copy],[authenticated,baseline]]){
    if(value===null)m.unresolved++;
    else if(shouldHold)m.unsafeCopies++;
    else if(value!==expected)m.wrong++;
    else m.exact++;
  }
}
function latency(list){
  list.sort((a,b)=>a-b);
  return [0.5,0.95].map(q=>Math.round(list[Math.ceil(q*list.length)-1]*1000));
}
Object.assign(results,{sample:sample.digest("hex"),ssa,authenticated,ssaUs:latency(times),replayUs:latency(rtimes)});
writeFileSync(output,JSON.stringify(results,null,2)+"\n",{flag:"wx"});
console.table(groups);console.log(ssa,authenticated);
assert.deepEqual(ssa,{exact:900,wrong:0,unresolved:200,unsafeCopies:0});
assert.deepEqual(ssa,authenticated);
assert.equal(groups.clean.ssa,0);
