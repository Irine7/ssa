import { reconcileWindow } from "../../packages/domain/src/reconcile-window.ts";
import { cases, compare } from "./study.mjs";
const result = compare(reconcileWindow);
if (process.argv.includes("--json")) console.log(JSON.stringify({...result,inputs:cases()}));
else console.table(result.scores);
