import {test,expect} from "vitest";
import {randomUUID} from "node:crypto";
import {connect} from "../src/index.ts";
import {demoReview} from "../src/guard24.ts";
test("100 competing confirmations, restart and stale token",async()=>{
  const session=randomUUID(),url=process.env.DATABASE_URL!;
  const db=connect(url);
  try{
    const first=await demoReview(db,session,"check");
    await demoReview(db,session,"cancel");
    expect((await demoReview(db,session,"confirm",first.ticket!.id)).verdict).toBe("BLOCKED");
    await demoReview(db,session,"reset");
    const tickets=await Promise.all(Array.from({length:100},()=>demoReview(db,session,"check")));
    const outcomes=await Promise.all(tickets.map(t=>demoReview(db,session,"confirm",t.ticket!.id)));
    expect(outcomes.filter(o=>o.verdict==="REVIEWED")).toHaveLength(1);
    expect(outcomes.filter(o=>o.verdict==="ALREADY_REVIEWED")).toHaveLength(99);
    await db.$disconnect();
    const restarted=connect(url);
    try{
      const token=tickets[outcomes.findIndex(o=>o.verdict==="REVIEWED")]!.ticket!.id;
      expect((await demoReview(restarted,session,"confirm",token)).verdict).toBe("REPLAY");
    }finally{await restarted.$disconnect();}
  }finally{await db.$disconnect();}
});
