import { execFileSync } from "node:child_process";
import { readFile, mkdir, readdir, writeFile } from "node:fs/promises";
import { resolve, join, dirname } from "node:path";
import assert from "node:assert/strict";
import { parseAmount, formatAmount } from "../../packages/domain/src/money.ts";
import { reviewStatement, reconcileWindow, type StatementEntry } from "../../packages/domain/src/reconcile-window.ts";
import { readJuryBundle, verifyJuryEvidence, jurySummary } from "../testnet-demo/src/jury-evidence.ts";

type Order = {
  id: number; reference: string; version: string; product: string; status: string;
  total: string; paid: boolean; rows: StatementEntry[]; note: string | null; decision: string;
};
const [output, mode] = process.argv.slice(2);
if (!output || (mode && !["--online","--fresh","--auto","--direct"].includes(mode)) || !/^ssa-woo-[a-f0-9]{12}$/.test(process.env.COMPOSE_PROJECT_NAME ?? "")) {
  throw Error("Run via pnpm woo:demo <output-directory> [--online, --fresh, --auto or --direct]");
}
let bundle = await readJuryBundle("fixtures/recorded/jury-shop/ssa-full-orbit-evidence.json.gz");
const {terms} = jurySummary(bundle, await verifyJuryEvidence(bundle));
await mkdir(dirname(output), {recursive:true});
await mkdir(output);
const reference = terms.orderId;
function shop<T = Order>(action: string, fields: Record<string, unknown> = {}) {
  const raw = execFileSync("docker", ["compose","exec","-T","shop","php","-d","memory_limit=512M","/opt/ssa/bridge.php"], {
    encoding:"utf8", timeout:90000, input: JSON.stringify({ action, reference, ...fields })
  });
  const result = raw.split("\n").find(line => line.startsWith("SSA_RESULT "));
  if (!result) throw new Error("Missing WooCommerce response");
  return JSON.parse(result.slice(11)) as T;
}
assert.equal(shop<{installed:boolean}>("install").installed, true);
assert.equal(shop<{active:boolean}>("activate").active, true);
assert.equal(shop<{active:boolean}>("plugin").active,true);
const {id} = shop<{id:number}>("create");
assert(Number.isSafeInteger(id) && id > 0);
const beforePayment = shop("read", {id});
const expectedUnits = String(parseAmount(beforePayment.total));
assert.equal(expectedUnits, terms.expectedUnits);
assert.equal(beforePayment.reference, reference);
assert.deepEqual(beforePayment.rows, []);
if (process.env.SSA_WOO_PLUGIN_TEST === "1") {
  const mock = JSON.parse(await readFile("tools/woocommerce/horizon-test.json","utf8"));
  const test = shop("test-plugin",{id,mock});
  assert.deepEqual(test,{results:["RECEIPT_MATCH","OVERPAYMENT","REJECTED","INCONCLUSIVE"],csvLines:5,ui:true});
  const hash="a".repeat(64);
  mock.hash=mock.tx.hash=mock.ops._embedded.records[0].transaction_hash=hash;
  const pages=shop("pagination",{id:shop("create").id,mock});
  assert.deepEqual(pages,[["EXACT","100.0000000",2],["INCONCLUSIVE","",1],["INCONCLUSIVE","",2],["EXACT","100.0000000",2]]);
  console.log("31st transaction, missing page, repeated cursor and recovery passed");
  const amounts=[[],["60"],["100"],["60","40"],["60","40","20"]];
  const plans=Array.from({length:20},(_,i)=>amounts[i%5]!.map(v=>formatAmount(parseAmount(v))));
  type Sample={phase:string;calls:{roots:number;pages:number;operations:number};ms:number;results:unknown[][]};
  const load=shop<{woocommerce:string;php:string;runs:Sample[]}>("load",{id,mock,plans});
  assert.deepEqual(load.runs.map(r=>r.phase),["separate","batch","repeat","gap","recovery"]);
  const runs=load.runs.map(({results,...run})=>{
    const gap=run.phase==="gap";
    const expected=plans.map((values,i)=>{
      const observed=values.map((v,j)=>({txHash:"load-"+i+"-"+j,opIndex:0,ledger:199,
        units:String(parseAmount(v)),rail:"classic" as const,disposition:"ACCEPTED" as const}));
      const {result,orderDifference}=reviewStatement([],observed,!gap,expectedUnits);
      if(orderDifference===null)return ["INCONCLUSIVE","","pending",0];
      const total=BigInt(result.observedUnits);
      const status=!total?"WAITING":BigInt(orderDifference)<0n?"PARTIAL":orderDifference==="0"?"EXACT":"OVERPAYMENT";
      return [status,formatAmount(total),"pending",values.length];
    });
    assert.deepEqual(results,expected);
    if(!gap){
      const count=run.phase==="separate"?20:1;
      assert.deepEqual(run.calls,{roots:count,pages:101*count,operations:plans.flat().length});
    }
    return {...run,orders:results.length,matched:results.length,inconclusive:gap?results.length:0};
  });
  const stats={format:"ssa-woo-load/v1",source:"SYNTHETIC_HORIZON_IN_WORDPRESS",woocommerce:load.woocommerce,
    php:load.php,transactions:3000,accountCount:1,plans,runs};
  await writeFile(join(output,"woo-load.json"),JSON.stringify(stats,null,2)+"\n");
  console.log("Shared account load and TypeScript comparison passed",JSON.stringify(runs));
  console.log("Plugin ZIP, access, history, UI and CSV passed on replayed HTTP data");
}
if(mode==="--auto" || mode==="--direct"){
  const direct=mode==="--direct";
  const {testShop}=await import("../testnet-demo/src/probe.ts");
  const id=shop("create").id;
  const root="https://horizon-testnet.stellar.org/";
  const responses:Record<string,unknown>={};
  async function get(path:string){
    const res=await fetch(root+path,{redirect:"error",signal:AbortSignal.timeout(12000)});
    if(!res.ok)throw Error("HORIZON_UNAVAILABLE");
    const data=await res.json();
    responses[root+path]=data;
    return data;
  }
  let from=0,recipient="";
  const snapshots:unknown[]=[];
  const observed:string[]=[];
  const verify=()=>{
    const result=shop<{status:string;csv:string;summary:{result:string;received:string}}>("auto",{id,responses:direct?undefined:responses});
    assert.equal(result.status,"pending");
    assert(result.csv.includes(result.summary.result));
    return result;
  };
  await testShop(async account=>{
    recipient=account;
    if(!direct){await get("");await get("accounts/"+account);}
    const setup=shop<{memo:string;from:number;link:boolean;cron:boolean}>("enroll",{id,account,responses:direct?undefined:responses});
    assert(setup.link && setup.cron);
    from=setup.from;
    return setup.memo;
  },async hash=>{
    const path="accounts/"+recipient+"/transactions?order=asc&cursor="+(BigInt(from)<<32n)+"&limit=30";
    for(let i=0;i<15;i++){
      const latest=await get("");
      const txs=await get(path);
      if(txs._embedded.records.some((r:{hash:string;ledger:number})=>r.hash===hash && r.ledger<=latest.history_latest_ledger))break;
      await new Promise(resolve=>setTimeout(resolve,1500));
    }
    if(!direct)await get("transactions/"+hash+"/operations?order=asc&limit=100");
    const snapshot=verify();
    observed.push(snapshot.summary.result);
    snapshots.push(snapshot.summary);
    console.log("Automatic order",id,snapshot.summary.result,snapshot.summary.received);
  });
  assert.deepEqual(observed,["PARTIAL","EXACT","OVERPAYMENT"]);
  assert.equal(verify().summary.received,"120.0000000");
  if(!direct){delete responses[root];assert.equal(verify().summary.result,"INCONCLUSIVE");}
  await writeFile(join(output,"automatic.json"),JSON.stringify({network:"TESTNET",source:direct?"WORDPRESS_DIRECT_HORIZON":"HORIZON_RESPONSES_REPLAYED_IN_WORDPRESS",recipient,id,snapshots},null,2)+"\n");
}
const createdAt = new Date().toISOString();
if (mode === "--fresh") {
  const temp = resolve(output, "probe");
  const pairFile = join(temp,"pair.json");
  await mkdir(temp);
  await writeFile(pairFile, JSON.stringify({terms:bundle.paired.request.terms,
    pair:{txHash:bundle.paired.hash,ledger:bundle.paired.request.fromLedger.sequence}}), {flag:"wx"});
  execFileSync(process.execPath, ["tools/testnet-demo/src/probe.ts","--mixed-audit"], {
    stdio:"inherit", env:{...process.env, SSA_CAPTURE_DIR:temp}, timeout:240000
  });
  const [memo] = await readdir(join(temp,"mixed-audit"));
  assert(memo && /^[0-9a-f]{24}$/.test(memo));
  execFileSync(process.execPath, ["tools/testnet-demo/src/jury-evidence.ts","--record",
    join(temp,"mixed-audit",memo,"run.json"), pairFile, output], {stdio:"inherit",timeout:120000});
  bundle = await readJuryBundle(join(output,"ssa-full-orbit-evidence.json.gz"));
  assert(Date.parse(bundle.late.request.fromLedger.closedAt) >= Date.parse(createdAt));
}
const {report,late} = jurySummary(bundle,await verifyJuryEvidence(bundle));
assert.equal(late.scope.terms.orderId,reference);
assert.equal(late.scope.terms.expectedUnits,expectedUnits);
// Deliver the first two receipts only. The store has not received the third one.
for (const receipt of report) assert.equal(shop("receipt",{id,receipt}).decision, "RECORDED");
const initial = shop("read",{id});
assert.deepEqual(initial.rows, report);
const verified = mode ? jurySummary(bundle, await verifyJuryEvidence(bundle,true)).late : late;
assert.deepEqual(verified.observed, late.observed);
const {result, copy, orderDifference} = reviewStatement(initial.rows, verified.observed, true, expectedUnits);
assert(copy && orderDifference === "200000000" && result.missing.length === 1);
assert.equal(result.reportedUnits, expectedUnits);
assert.equal(reconcileWindow(copy,verified.observed,true).outcome, "MATCH");
const missed = result.missing[0]!;
const receipt = {txHash:missed.txHash, opIndex:missed.opIndex, units:missed.units};
const note = `SSA Testnet · ${reference} · Review excess of ${formatAmount(BigInt(orderDifference))} USDC. Missing receipt ${receipt.txHash} #${receipt.opIndex}. No refund or fulfillment.`;
const review = {id, before:initial.rows, total:initial.total, note};
assert.equal(shop("review",review).decision,"FLAGGED");
assert.equal(shop("review",review).decision,"ALREADY_FLAGGED");
assert.equal(shop("read",{id}).note,note);
const delayed = shop("receipt",{id,receipt}).decision;
const repeat = shop("receipt",{id,receipt}).decision;
assert.equal(delayed,"RECORDED");
assert.equal(repeat,"DUPLICATE_IGNORED");
const final = shop("read",{id});
assert.deepEqual(final.rows,copy);
assert.equal(final.total,initial.total);
assert.equal(final.status,beforePayment.status);
assert.equal(final.paid,false);
assert.equal(final.note,note);
const checked = reconcileWindow(final.rows,verified.observed,true);
assert.equal(checked.outcome,"MATCH");
const capture = {format:"ssa-woocommerce/v1", source:"LOCAL_WOOCOMMERCE", mode:"RECORDED_TESTNET",
  checkedOnline:!!mode, fresh:mode === "--fresh", createdAt, capturedAt:new Date().toISOString(), id, version:final.version, product:final.product,
  reference, expectedUnits, before:initial.rows, reportedUnits:result.reportedUnits, receivedUnits:result.observedUnits,
  excessUnits:orderDifference, delayed, repeat, finalUnits:checked.reportedUnits, after:final.rows, status:final.status, note:final.note};
await writeFile(join(output,"woocommerce.json"), JSON.stringify(capture,null,2)+"\n", {flag:"wx"});
console.log("WooCommerce", capture.version, "order", id, "review and replay passed", output);
