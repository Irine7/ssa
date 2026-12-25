import {randomUUID} from "node:crypto";
import type {PrismaClient} from "../generated/client.ts";
import {practice,transition,type Guard,type Action} from "../../domain/src/guard24.ts";
import {transactionOptions} from "./index.ts";
export function demoReview(db:PrismaClient,session:string,action:Action,token=""){
  return db.$transaction(async tx=>{
    await tx.$executeRaw`INSERT INTO demo_review_guards (id,state) VALUES (${session}::uuid,${JSON.stringify(practice())}::jsonb) ON CONFLICT DO NOTHING`;
    const [row]=await tx.$queryRaw<{state:Guard}[]>`SELECT state FROM demo_review_guards WHERE id=${session}::uuid FOR UPDATE`;
    if(!row)throw Error("Review state unavailable");
    const {guard,verdict,ticket}=transition(row.state,action,Date.now(),action==="check"?randomUUID():token);
    if(action!=="read")await tx.$executeRaw`UPDATE demo_review_guards SET state=${JSON.stringify(guard)}::jsonb WHERE id=${session}::uuid`;
    return {snapshot:guard.snapshot,confirmed:!!guard.confirmed,log:guard.log,verdict,ticket};
  },transactionOptions);
}
