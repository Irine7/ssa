import { repairs, challenge } from "./repairs.mjs";
import { reviewStatement,reconcileWindow } from "../../packages/domain/src/reconcile-window.ts";
import { cases, compare, eventCases } from "./study.mjs";
const expanded=challenge(reviewStatement);
const result = compare(reconcileWindow);
const events=compare(reconcileWindow,eventCases());
if (process.argv.includes("--json")) console.log(JSON.stringify({challenge:expanded,repairs:repairs(reviewStatement),...result,inputs:cases(),events:{...events,inputs:eventCases()}}));
else {for(const run of expanded.runs){console.log(run.rail);console.table(run.scores);}console.table(result.scores);console.table(events.scores);console.table(repairs(reviewStatement).scores);}
