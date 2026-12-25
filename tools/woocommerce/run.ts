import {wooDestination} from "../../packages/stellar/src/bell.ts";
import {route} from "../../packages/stellar/src/inspector.ts";
import bell from "../../fixtures/recorded/jury-shop/bell.json" with {type:"json"};
import {loadFixture,checkLoad,type LoadResult} from "./load.ts";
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
  const ref=shop<{text:string;digest:string}>("bell",{id,contract:bell.recipient});
  const invoice=await wooDestination(ref.text,ref.digest);
  assert.deepEqual(route(invoice.address),{base:bell.recipient,id:String(id)});
  assert.equal(invoice.due,expectedUnits);
  console.log("WooCommerce Protocol 30 reference and access checks passed");
  const mock = JSON.parse(await readFile("tools/woocommerce/horizon-test.json","utf8"));
  const test = shop("test-plugin",{id,mock});
  assert.deepEqual(test,{results:["RECEIPT_MATCH","OVERPAYMENT","REJECTED","INCONCLUSIVE"],csvLines:5,ui:true});
  const hash="a".repeat(64);
  mock.hash=mock.tx.hash=mock.ops._embedded.records[0].transaction_hash=hash;
  const pages=shop("pagination",{id:shop("create").id,mock});
  assert.deepEqual(pages,[["EXACT","100.0000000",2],["INCONCLUSIVE","",1],["INCONCLUSIVE","",2],["EXACT","100.0000000",2]]);
  console.log("31st transaction, missing page, repeated cursor and recovery passed");
  const fixture=loadFixture(mock);
  const stats=checkLoad(fixture,shop<LoadResult>("load",{id,fixture}));
  await writeFile(join(output,"woo-load.json"),JSON.stringify(stats,null,2)+"\n");
  console.log("Compared operation maps and totals",stats.runs.map(r=>[r.phase,r.matched,r.calls.pages,r.inconclusive]));
  console.log("Plugin ZIP, access, history, UI and CSV passed on replayed HTTP data");
}
if(mode==="--auto" || mode==="--direct"){
  const direct=mode==="--direct";
  const {testShop}=await import("../testnet-demo/src/probe.ts");
  for(const second of direct&&process.env.SSA_HLEDGER_CONTAINER?[false,true]:[false]){
    const id=shop("create",{second}).id;
    const due=String(parseAmount(shop("read",{id}).total));
    const root="https://horizon-testnet.stellar.org/";
    const responses:Record<string,unknown>={};
    async function get(path:string){
      const res=await fetch(root+path,{redirect:"error",signal:AbortSignal.timeout(12000)});
      if(!res.ok)throw Error("HORIZON_UNAVAILABLE");
      const data=await res.json();
      responses[root+path]=data;
      return data;
    }
    let from=0,recipient="",memo="";
    const snapshots:unknown[]=[];
    const beforeScans:{status:string;paid:boolean;total:string}[]=[];
    const observed:string[]=[];
    const verify=()=>{
      const result=shop<{referenceJson:string;status:string;csv:string;operationCsv:string;summary:{result:string;received:string;to:number}}>("auto",{id,responses:direct?undefined:responses});
      assert.equal(result.status,"pending");
      assert(result.csv.includes(result.summary.result));
      return result;
    };
    await testShop(async account=>{
      recipient=account;
      if(!direct){await get("");await get("accounts/"+account);}
      const setup=shop<{memo:string;from:number;link:boolean;cron:boolean}>("enroll",{id,account,responses:direct?undefined:responses});
      assert(setup.link && setup.cron);
      from=setup.from;memo=setup.memo;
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
      const {status,paid,total}=shop("read",{id});
      assert.equal(status,"pending");
      assert.equal(paid,false);
      beforeScans.push({status,paid,total});
      const snapshot=verify();
      observed.push(snapshot.summary.result);
      snapshots.push(snapshot.summary);
      console.log("Automatic order",id,snapshot.summary.result,snapshot.summary.received);
    },second);
    assert.deepEqual(observed,["PARTIAL","EXACT","OVERPAYMENT"]);
    const last=verify();
    assert.equal(last.summary.received,"120.0000000");
    assert.deepEqual(JSON.parse(last.referenceJson),{format:"ssa-order/v1",network:"TESTNET",asset:"USDC",
      order:"WC-"+id,due:shop("read",{id}).total,account:recipient,memo,from,to:last.summary.to});
    await writeFile(join(output,"WC-"+id+"-reference.json"),last.referenceJson);
    if(direct && process.env.SSA_HLEDGER_CONTAINER){
      const pre=join(output,"case-input.json"), file=join(output,second?"books-second.json":"books.json");
      const operationCsv=last.operationCsv.trim().split("\n").filter((line,i)=>!i||line.startsWith("WC-"+id+",")).join("\n")+"\n";
      await writeFile(pre,JSON.stringify({format:"ssa-books/v1",network:"TESTNET",source:"WORDPRESS_DIRECT_HORIZON",id,
        scope:{account:recipient,memo,from,to:last.summary.to},due,operationCsv,snapshots,beforeScans,independentFeed:true}));
      execFileSync(process.execPath,["tools/woocommerce/books.mjs","capture",pre,file],{stdio:"inherit",timeout:120000});
      const capture=JSON.parse(await readFile(file,"utf8"));
      const review={id,text:capture.delayed.journal};
      const journal:string=capture.control.journal;
      const first=journal.trim().split(/\n\s*\n/)[0]!;
      const foreign=journal.replaceAll("WC-"+id+"_", "WC-OTHER_");
      for(const [text,reason] of [
        [journal+"\n"+foreign,"Shared receipt"],
        [journal.replace("assets:stellar","expenses:travel"),"posting accounts"],
        [journal.replace(capture.date,"2025-01-01"),"posting date"],
        [review.text+"\n"+foreign.trim().split(/\n\s*\n/)[1],"Shared receipt"]
      ] as const){
        const blocked=shop("journal",{id,text});
        assert.equal(blocked.decision,"BLOCKED");
        assert(blocked.note?.includes(reason));
      }
      const wrong=first.replaceAll(/\d+\.0000000/g,"17.0000000");
      const minimal=shop("journal",{id,text:wrong+"\n\n"+journal});
      assert(minimal.note?.includes("Duplicate ") && !minimal.note.includes("Correct "));
      console.log("Blocked cross-order claims, wrong date and accounts. Kept the exact posting.");
      const rebuilt=shop("journal",{id,text:capture.rebuild.clean.journal});
      const swapped=shop("journal",{id,text:capture.rebuild.corrupted.journal});
      assert(rebuilt.note?.includes("Rows match"));
      assert.equal(swapped.note?.match(/Correct /g)?.length,2);
      capture.rebuild.notes={clean:rebuilt.note,corrupted:swapped.note};
      const recorded=shop<Order & {noteId:number}>("journal",review);
      assert.equal(recorded.decision,"FLAGGED");
      const again=shop<Order & {noteId:number}>("journal",review);
      assert.equal(again.decision,"ALREADY_FLAGGED");
      assert.equal(recorded.noteId,again.noteId);
      const note=recorded.note;
      assert(note?.includes("WC-"+id+" ") && note.includes("Duplicate "+capture.observed[2].txHash)
        && note.includes("Missing "+capture.observed[1].txHash) && note.includes("Review excess "+formatAmount(1200000000n-BigInt(due))));
      const final=shop("read",{id});
      assert.equal(final.status,"pending");
      assert.equal(final.paid,false);
      await writeFile(file,JSON.stringify({...capture,store:{version:final.version,note,status:final.status,paid:final.paid,
        noteId:recorded.noteId,repeatNoteId:again.noteId}},null,2)+"\n");
      console.log("Verified private note on WC-"+id,recorded.noteId,again.decision);
    }
    if(second)continue;
    if(!direct){delete responses[root];assert.equal(verify().summary.result,"INCONCLUSIVE");}
    await writeFile(join(output,"automatic.json"),JSON.stringify({network:"TESTNET",source:direct?"WORDPRESS_DIRECT_HORIZON":"HORIZON_RESPONSES_REPLAYED_IN_WORDPRESS",recipient,id,snapshots},null,2)+"\n");
  }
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
