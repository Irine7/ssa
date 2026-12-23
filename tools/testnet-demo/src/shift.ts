import { readFile, writeFile } from "node:fs/promises";
import { gzipSync, gunzipSync } from "node:zlib";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { reconcileShift } from "../../../packages/domain/src/reconcile-window.ts";
import { scan, type Run, type Capture } from "./shift-verifier.ts";

export async function verifyShift(file:string,online=false) {
  const {run,rpc}:Capture = JSON.parse(gunzipSync(await readFile(file),{maxOutputLength:64*1024*1024}).toString());
  const {summary} = await scan(run,rpc);
  if (online && !isDeepStrictEqual(summary,(await scan(run)).summary)) throw Error("SHIFT_NETWORK_MISMATCH");
  return summary;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [action,file,target] = process.argv.slice(2);
  if (action==="--record" && file && target) {
    const run:Run = JSON.parse(await readFile(file,"utf8"));
    const {rpc,summary} = await scan(run);
    const archive = target+"/shift.json.gz";
    await writeFile(archive,gzipSync(JSON.stringify({run,rpc})),{flag:"wx"});
    if (!isDeepStrictEqual(summary,await verifyShift(archive))) throw Error("BAD_REPLAY");
    await writeFile(target+"/shift.json",JSON.stringify(summary,null,2)+"\n",{flag:"wx"});
  } else if (action==="--verify" && file && (!target || target==="--online")) {
    const summary = await verifyShift(file,!!target);
    console.log(JSON.stringify({online:!!target,transactions:summary.transactions,...reconcileShift(summary.rows)},null,2));
  } else throw Error("Use --record <run.json> <directory> or --verify <shift.json.gz> [--online]");
}
