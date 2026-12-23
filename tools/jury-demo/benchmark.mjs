import {compareBatches} from "./multi.mjs";
import { repairs, challenge } from "./repairs.mjs";
import { reviewStatement,reconcileWindow,reviewBatch } from "../../packages/domain/src/reconcile-window.ts";
import { cases, compare, eventCases } from "./study.mjs";
const multi=compareBatches(reviewBatch);
const expanded=challenge(reviewStatement);
const result = compare(reconcileWindow);
const events=compare(reconcileWindow,eventCases());
if (process.argv.includes("--json")) console.log(JSON.stringify({multi,challenge:expanded,repairs:repairs(reviewStatement),...result,inputs:cases(),events:{...events,inputs:eventCases()}}));
else {console.table(multi.methods.map(({trials,...metrics})=>metrics));for(const run of expanded.runs){console.log(run.rail);console.table(run.scores);}console.table(result.scores);console.table(events.scores);console.table(repairs(reviewStatement).scores);}
