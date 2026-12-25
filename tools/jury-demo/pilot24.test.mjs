import {test,expect} from "vitest";
import {format,trials,aggregate} from "./pilot24.mjs";
test("balanced order, independent answer key and deduplicated local analysis",()=>{
  let slot=0;
  const session=arm=>({slot:++slot,experience:"woo",feedback:"none",id:crypto.randomUUID(),arm,format,role:"external",consent:true,assisted:false,
    answers:trials(arm).map(t=>({ms:t.method==="manual"?4000:2000,choice:t.expected?"review":"hold"}))});
  for(const arm of ["a","b"])expect(trials(arm).every(t=>t.advice===t.expected)).toBe(true);
  const a=session("a"),b=session("b");
  b.answers[1].choice="review";
  const result=aggregate([a,a,b,{...session("a"),role:"qa"},{...session("b"),assisted:true},{...session("a"),answers:[]},null]);
  expect(result).toMatchObject({a:1,b:1,eligible:2,excluded:3,rejected:1,incomplete:1,preliminary:true,SSA:{unsafe:1},medianPairedSavingMs:2000});
  expect(aggregate([]).timeReductionPct).toBeNull();
});
test("paired ratios use people, not pooled tasks or unmatched responses",()=>{
  const files=Array.from({length:8},(_,i)=>{
    const arm=i%2?"b":"a";
    return {id:crypto.randomUUID(),format,arm,slot:i+1,role:"external",consent:true,assisted:false,experience:"payments",feedback:"trust",
      answers:trials(arm).map(t=>({ms:t.method==="manual"?1000:i===7?30000:600,choice:t.expected?"review":"hold"}))};
  });
  expect(aggregate([...files,{...files[0],id:crypto.randomUUID()}])).toMatchObject({preliminary:false,eligible:8,excluded:1,pairs:64,timeReductionPct:40,errorReductionPct:null});
  files[0].answers[0].choice="hold";
  expect(aggregate(files)).toMatchObject({pairs:63,missingPairs:1,errorReductionPct:100});
});
