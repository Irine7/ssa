import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import { checkBell } from "../../packages/stellar/src/bell.ts";
import bell from "../../fixtures/recorded/jury-shop/bell.json" with {type:"json"};
import { verifyShift } from "../testnet-demo/src/shift.ts";
import { cp, copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { stripTypeScriptTypes } from "node:module";
import { jurySummary, readJuryBundle, verifyJuryEvidence } from "../testnet-demo/src/jury-evidence.ts";
import { isDeepStrictEqual } from "node:util";

const [evidence, target] = process.argv.slice(2);
if (!evidence || !target || process.argv.length !== 4) {
  throw new Error("Usage: pnpm jury:stage <evidence directory> <empty output directory>");
}
const captured=JSON.parse(await readFile(join(evidence,"bell.json"),"utf8"));
if(!isDeepStrictEqual(captured,bell))throw Error("STALE_BELL_ARCHIVE");
checkBell(bell);
const bundle = await readJuryBundle(join(evidence, "ssa-full-orbit-evidence.json.gz"));
const verified = jurySummary(bundle, await verifyJuryEvidence(bundle));
const summary = JSON.parse(await readFile(join(evidence, "evidence-summary.json"), "utf8"));
if (!isDeepStrictEqual(verified, summary)) throw new Error("STALE_BROWSER_SUMMARY");
const store = JSON.parse(await readFile(join(evidence, "woocommerce.json"), "utf8"));
const payments = verified.late.observed.filter(row => row.disposition === "ACCEPTED")
  .map(({txHash, opIndex, units}) => ({txHash, opIndex, units}));
if (store.format !== "ssa-woocommerce/v1" || store.source !== "LOCAL_WOOCOMMERCE" ||
    store.mode !== "RECORDED_TESTNET" || store.reference !== verified.terms.orderId ||
    store.expectedUnits !== verified.terms.expectedUnits || store.reportedUnits !== verified.terms.expectedUnits ||
    store.receivedUnits !== "1200000000" || store.excessUnits !== "200000000" || store.finalUnits !== store.receivedUnits ||
    store.repeat !== "DUPLICATE_IGNORED" || store.delayed !== "RECORDED" ||
    !isDeepStrictEqual(store.before, verified.report) || !isDeepStrictEqual(store.after, payments)) {
  throw new Error("STALE_STORE_CAPTURE");
}
const automatic = JSON.parse(await readFile(join(evidence, "books.json"), "utf8"));
if(automatic.store.status!=="pending" || automatic.store.paid!==false || !automatic.store.note.includes("WC-"+automatic.id))throw Error("STALE_ORDER_NOTE");
if (automatic.source !== "WORDPRESS_DIRECT_HORIZON" || automatic.network !== "TESTNET" || automatic.id !== 36 ||
    !Array.isArray(automatic.snapshots) || automatic.snapshots.length !== 3 ||
    automatic.snapshots.some((item: {result:string; received:string; operations:Record<string,string>}, index:number) =>
      item.result !== ["PARTIAL","EXACT","OVERPAYMENT"][index] || item.received !== ["60.0000000","100.0000000","120.0000000"][index] ||
      Object.keys(item.operations).length !== index+1 || Object.keys(item.operations).some(key=>!/^[0-9a-f]{64}#0$/.test(key)))) {
  throw Error("STALE_PLUGIN_CAPTURE");
}
const second=JSON.parse(await readFile(join(evidence,"books-second.json"),"utf8"));
for(const record of [automatic,second]){
  if(!record.independentFeed || record.store.status!=="pending" || record.store.paid!==false ||
    !record.store.noteId || record.store.noteId!==record.store.repeatNoteId ||
    !record.store.note.includes("Missing "+record.observed[1].txHash) ||
    !record.store.note.includes("Duplicate "+record.observed[2].txHash))throw Error("INVALID_JOURNAL_NOTE");
}
if(second.id!==38 || second.due!=="600000000" || second.scope.account===automatic.scope.account)throw Error("INVALID_SECOND_ORDER");
const shift = JSON.parse(await readFile(join(evidence, "shift.json"), "utf8"));
if (!isDeepStrictEqual(shift, await verifyShift(join(evidence, "shift.json.gz")))) throw Error("STALE_SHIFT");
await mkdir(target, { recursive: true });
for(const name of ["shop26.json.gz","study26.json","events26.json","daily26.json","anchor25.json","shop25.json.gz","registry25.csv","signature25.json","store24.json.gz","study24.json","study24-large.json","study23.json","public23.json","circle.json","xlm.json"]){
  await copyFile(join(evidence,name),join(target,name));
}
await cp(new URL("../../apps/web/public/full-orbit/design/", import.meta.url), join(target, "design"), { recursive: true });
for (const name of ["pilot24.html","store.html","merchant.html","pilot-ru.html","case.html","multi.mjs","shift-plan.mjs","register.mjs","challenge-plan.mjs","repair-plan.mjs", "repairs.mjs", "audit.html", "books.mjs", "case.mjs", "evidence.html", "evidence.mjs", "chaos.mjs", "desk.html", "index.html", "style.css", "judge.mjs", "pilot.html", "pilot.mjs", "check.html", "check.mjs", "report.mjs", "lab.html", "lab.mjs", "batch.mjs", "study.mjs"]) {
  await copyFile(new URL(name, import.meta.url), join(target, name));
}
for (const name of ["merchant.json.gz","db.json","events.json","research.json","scale.json","woo-bell.json","bell.json","store-comparison.json","books.json", "books-second.json", "mainnet-v2.json", "woo-v2.json", "automatic.json", "woo-load.json", "mainnet-study.json", "automatic-v13.json", "shift.json", "shift.json.gz", "evidence-summary.json", "woocommerce.json", "ssa-full-orbit-evidence.json.gz"]) {
  await copyFile(join(evidence, name), join(target, name));
}

const source = await readFile(new URL("../../packages/domain/src/reconcile-window.ts", import.meta.url), "utf8");
await writeFile(join(target, "reconcile-window.mjs"), stripTypeScriptTypes(source));
execFileSync(process.execPath,[fileURLToPath(new URL("build.mjs",import.meta.url)),target],{stdio:"inherit"});
