import {test,expect} from "vitest";
import {practice,transition,issue,decide} from "./guard24.ts";
test("every term, new version and expiry invalidate prior review",()=>{
  const s=practice().snapshot;
  const t=issue(s,100,"id");
  expect(decide(s,t,60099,null)).toBe("REVIEWED");
  for(const time of [99,60100])expect(decide(s,t,time,null)).toBe("RECHECK");
  for(const key of Object.keys(s))expect(decide({...s,[key]:"changed"},t,101,null)).not.toBe("REVIEWED");
  for(const action of ["cancel","refund","amount","recipient","gap","reset"] as const){
    const g=practice();
    transition(g,"check",100,"id");
    const changed=transition(g,action,101,"").guard;
    expect(transition(changed,"confirm",102,"id").verdict).not.toBe("REVIEWED");
  }
});
