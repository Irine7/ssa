import { repairs } from "./repairs.mjs";
import { reviewStatement,reconcileWindow } from "../../packages/domain/src/reconcile-window.ts";
import { cases, compare, eventCases } from "./study.mjs";
const result = compare(reconcileWindow);
const events=compare(reconcileWindow,eventCases());
if (process.argv.includes("--json")) console.log(JSON.stringify({repairs:repairs(reviewStatement),...result,inputs:cases(),events:{...events,inputs:eventCases()}}));
else {console.table(result.scores);console.table(events.scores);console.table(repairs(reviewStatement).scores);}
