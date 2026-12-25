import {test,expect} from "vitest";
import {format,trials,aggregate} from "./pilot24.mjs";
test("balanced order, independent answer key and deduplicated local analysis",()=>{
  const session=arm=>({id:crypto.randomUUID(),arm,format,role:"external",consent:true,assisted:false,
    answers:trials(arm).map(t=>({ms:t.method==="manual"?4000:2000,choice:t.expected?"review":"hold"}))});
  for(const arm of ["a","b"])expect(trials(arm).every(t=>t.advice===t.expected)).toBe(true);
  const a=session("a"),b=session("b");
  b.answers[1].choice="review";
  const result=aggregate([a,a,b,{...session("a"),role:"qa"},{...session("b"),assisted:true},{...session("a"),answers:[]},null]);
  expect(result).toMatchObject({a:1,b:1,eligible:2,excluded:3,rejected:1,incomplete:1,preliminary:true,SSA:{unsafe:1},medianPairedSavingMs:2000});
  expect(aggregate([]).timeReductionPct).toBeNull();
});
