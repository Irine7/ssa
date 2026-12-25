import {practice,issue,decide} from "../../packages/domain/src/guard24.ts";
export const format="ssa-review-25/v1";
const expected=[true,true,false,false,false,false,false,false];
export function trials(arm){
  const first=arm==="a"?"manual":"SSA";
  return [first,first==="manual"?"SSA":"manual"].flatMap((method,round)=>
    (round?[6,3,7,0,4,1,2,5]:[1,4,0,6,2,7,5,3]).map((kind,i)=>{
      const order="WC-"+(round*20+i+101),due=(round?24:10)+kind;
      const moved=kind===5?"WC-999":order;
      const paid=kind===3?due-4:due;
      const exit=kind===2||kind===4?"refund":kind===3?"open":"shop";
      const report=kind===4?"shop":exit;
      const snapshot={...practice().snapshot,order,units:String(BigInt(due)*10000000n)};
      const ticket=issue(snapshot,0,"practice");
      snapshot.status=kind===6?"cancelled":"pending";
      snapshot.state=exit==="shop"?"SETTLED":"HOLD";
      snapshot.covered=kind!==3&&exit===report&&moved===order&&paid===due;
      const prior=kind===7?"previous":null;
      const advice=decide(snapshot,ticket,1000,prior)==="REVIEWED";
      return {method,kind,complete:kind!==3,order,due,paid,exit,moved,report,advice,prior,cancelled:kind===6,expected:expected[kind]};
    }));
}
function median(list){
  if(!list.length)return null;
  const a=list.toSorted((x,y)=>x-y);
  return (a[Math.floor((a.length-1)/2)]+a[Math.floor(a.length/2)])/2;
}
export function aggregate(files){
  const seen=new Set(),slots=new Set(),paired=[],relative=[],summary={woo:0,feedback:{},pairs:0,eligible:0,a:0,b:0,rejected:0,excluded:0,incomplete:0,skips:0};
  const groups={manual:[],SSA:[]};
  for(const d of files){
    if(d?.format!==format||!["a","b"].includes(d.arm)||typeof d.id!=="string"||!/^[a-f0-9-]{36}$/.test(d.id)||
      !Array.isArray(d.answers)||d.answers.length>16||d.answers.some(r=>!r||!["hold","review","skip"].includes(r.choice)||
      !Number.isSafeInteger(r.ms)||r.ms<1||r.ms>86400000)){summary.rejected++;continue;}
    if(seen.has(d.id)||d.role!=="external"||d.consent!==true||d.assisted!==false){summary.excluded++;continue;}
    if(!Number.isInteger(d.slot)||d.slot<1||d.slot>12||d.arm!==(d.slot%2?"a":"b")||
       !["woo","orders","payments"].includes(d.experience)||!["none","workflow","trust","training","other"].includes(d.feedback)){
      summary.rejected++;continue;
    }
    if(slots.has(d.slot)){summary.excluded++;continue;}
    slots.add(d.slot);seen.add(d.id);
    const skips=d.answers.filter(r=>r.choice==="skip").length;
    summary.skips+=skips;
    if(d.answers.length!==16||skips){summary.incomplete++;continue;}
    if(d.experience==="woo")summary.woo++;
    summary.feedback[d.feedback]=(summary.feedback[d.feedback]??0)+1;
    summary.eligible++;summary[d.arm]++;
    const results=trials(d.arm).map((t,i)=>{
      const a=d.answers[i],positive=a.choice==="review";
      const row={...t,ms:a.ms,correct:t.expected===positive,unsafe:positive&&!t.expected};
      groups[t.method].push(row);return row;
    });
    const deltas=[];let total=0,saved=0;
    for(const t of results.filter(r=>r.method==="manual"&&r.correct)){
      const match=results.find(r=>r.method==="SSA"&&r.kind===t.kind&&r.correct);
      if(match){deltas.push(t.ms-match.ms);total+=t.ms;saved+=t.ms-match.ms;summary.pairs++;}
    }
    if(total){paired.push(median(deltas));relative.push(100*saved/total);}
  }
  for(const [name,rows] of Object.entries(groups)){
    const errors=rows.filter(r=>!r.correct),unsafe=errors.filter(r=>r.unsafe).length;
    summary[name]={tasks:rows.length,correctMs:median(rows.filter(r=>r.correct).map(r=>r.ms)),unsafe,extraHolds:errors.length-unsafe,errors:errors.length};
  }
  const reduction=(a,b)=>a&&b!==null?Math.round((a-b)*1000/a)/10:null;
  return {...summary,preliminary:![8,12].includes(summary.eligible)||summary.a!==summary.b||paired.length!==summary.eligible,matchedReviewers:paired.length,
    medianPairedSavingMs:median(paired),timeReductionPct:median(relative),missingPairs:8*summary.eligible-summary.pairs,
    errorReductionPct:reduction(summary.manual.errors,summary.SSA.errors)};
}
