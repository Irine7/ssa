import {historical} from "../../packages/stellar/src/history24.mjs";
import {gunzipSync} from "node:zlib";
import {createHash} from "node:crypto";
import {readFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {Worker} from "node:worker_threads";
import {DatabaseSync} from "node:sqlite";
import assert from "node:assert/strict";
import {compareArchive,movementRecords,online,recover} from "../../packages/stellar/src/recover.mjs";
import {reportFor,review} from "./settlement.mjs";

const raw=readFileSync(process.argv[2]);
assert.equal(createHash("sha256").update(raw).digest("hex"),"c43bf581f2a377da8e2a256e1b9670a3e3f1b387758c2de59b9c507212749135","Use the published merchant.json.gz");
const data=JSON.parse(gunzipSync(raw));
const records=movementRecords(data);
const rows=recover(data,records);
await compareArchive(data,rows);
const report=reportFor(rows);
assert.deepEqual(review(rows,report,true).slice(-2).map(r=>[r.id,r.decision]),[["58","Eligible for review"],["59","Do not ship"]]);
const damaged=report.filter(e=>e.kind!=="REFUNDED");
const differences=review(rows,damaged,true).filter(r=>!r.matched);
assert.deepEqual(differences.map(r=>r.id),["59"]);
assert.equal(review(rows,report,true).filter(r=>!r.matched).length,0);
console.log("Practice report: 124 lines, one missing exit. 1/50 mismatched, 0 after repair. WC-59 remains blocked.");
console.log("Recorded Testnet: verified contract, 96 signed envelopes, 75 deposits, 49 settlements, 1 refund.");
const times=[];
for(let i=0;i<10;i++){
  const start=performance.now();
  const db=new DatabaseSync(":memory:");
  db.exec("CREATE TABLE book(id TEXT PRIMARY KEY, entry TEXT NOT NULL)");
  const set=db.prepare("INSERT INTO book VALUES(?,?) ON CONFLICT(id) DO NOTHING");
  for(let n=0;n<2;n++){
    const rebuilt=recover(data,n?[...records,...records].reverse():records);
    for(const row of rebuilt)assert.equal(set.run(row.id,JSON.stringify(row)).changes,n?0:1);
    assert.deepEqual(db.prepare("SELECT entry FROM book ORDER BY CAST(id AS INTEGER)").all().map(r=>JSON.parse(r.entry)),rows);
  }
  db.close();times.push(performance.now()-start);
}
console.log("10 fresh SQLite books, 50/50 rows each, 0 duplicate inserts. Recovery plus repeat (ms)",times.map(Math.round));
// Exercise the import boundary in a disposable database, separate from the simulated study.
const dir=mkdtempSync(join(tmpdir(),"ssa-book-"));
const file=join(dir,"book.db");
const db=new DatabaseSync(file);
try{
  db.exec("CREATE TABLE movements(hash TEXT, event INTEGER, entry TEXT NOT NULL, PRIMARY KEY(hash,event))");
  const gate=new SharedArrayBuffer(4);
  const tasks=[report,report.toReversed()].map(entries=>new Promise((resolve,reject)=>{
    const worker=new Worker(`
      const {workerData:{file,entries,gate},parentPort}=require("node:worker_threads");
      const db=new (require("node:sqlite").DatabaseSync)(file,{timeout:5000});
      const insert=db.prepare("INSERT INTO movements VALUES(?,?,?) ON CONFLICT(hash,event) DO NOTHING");
      const signal=new Int32Array(gate);
      Atomics.add(signal,0,1);Atomics.notify(signal,0);
      if(Atomics.wait(signal,0,1,10000)==="timed-out")throw Error("Worker not ready");
      let n=0;
      db.exec("BEGIN IMMEDIATE");
      for(const row of entries)n+=insert.run(row.hash,row.event,JSON.stringify(row)).changes;
      db.exec("COMMIT");db.close();parentPort.postMessage(n);
    `,{eval:true,workerData:{file,entries,gate}});
    worker.once("error",reject);
    worker.once("message",resolve);
  }));
  const counts=await Promise.all(tasks);
  assert.equal(counts[0]+counts[1],125);
  const saved=db.prepare("SELECT entry FROM movements").all().map(row=>JSON.parse(row.entry));
  assert.equal(saved.length,125);
  assert(review(rows,saved,true).every(r=>r.matched));
  console.log("Two concurrent SQLite importers: 250 deliveries, 125 unique entries, all invoices matched.");
}finally{
  db.close();rmSync(dir,{recursive:true,force:true});
}
if(process.argv.includes("--historical")){
  const result=await historical(data);
  console.log(result,"Historical checks cannot establish event completeness. HOLD.");
  if(result.mode!=="HISTORICAL")process.exitCode=2;
}else if(process.argv.includes("--online")){
  const live=await online(data);
  assert.deepEqual(live.rows,rows);
  console.log("Testnet RPC matched all 96 transactions. Discovered 125 events, 86 movement transactions.",live.usage);
}else console.log("Offline consistency only. Use --online for ledger confirmation while RPC history lasts.");
