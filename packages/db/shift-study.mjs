import {connect} from "./src/index.ts";
import {shiftWorker} from "./src/shift.ts";
import {shiftIndex} from "../domain/src/shift-index.ts";
import {writeFile} from "node:fs/promises";
import assert from "node:assert/strict";
const url=new URL(process.env.DATABASE_URL);
assert(url.hostname==="127.0.0.1" && url.pathname==="/ssa_test" && /^ssa-test-/.test(process.env.COMPOSE_PROJECT_NAME));
const db=connect(url.href);
const output=process.argv[2];
assert(output);
const results={source:"SYNTHETIC",postgres:16,rows:[]};
function stats(samples){
  const copy=samples.slice().sort((a,b)=>a-b);
  return {p50:copy[2],p95:copy[4],samples};
}
async function seed(n){
  const now=new Date("2026-12-25T00:00:00Z");
  const {id}=await db.run.create({data:{mode:"SYNTHETIC",coverage:"READY",merchantG:"M",issuerG:"A",assetCode:"SSAUSD",startedAt:now,asOf:now}});
  await db.$executeRaw`INSERT INTO payment_intents (id,run_id,external_id,memo,expected_units,created_at,due_at)
    SELECT lpad(to_hex(k),32,'0')::uuid,${id}::uuid,k::text,lpad(to_hex(k),24,'0'),10,now()-interval '1 day',now()+interval '1 day' FROM generate_series(1,${n}::int) k`;
  await db.$executeRaw`INSERT INTO tx_checks (run_id,hash,status,provenance,ledger,application_order,closed_at,observed_at,provider,digest)
    SELECT run_id,lpad(memo,64,'0'),'SUCCESS','SYNTHETIC',1,0,now(),now(),'SYNTHETIC',memo FROM payment_intents WHERE run_id=${id}::uuid`;
  await db.$executeRaw`INSERT INTO observations (run_id,tx_hash,op_index,from_g,to_g,asset_code,issuer_g,units,memo_type,memo,disposition,intent_id)
    SELECT run_id,lpad(memo,64,'0'),slot,'P','M','SSAUSD','A',5,'text',memo,'ACCEPTED',id FROM payment_intents CROSS JOIN generate_series(0,1) slot WHERE run_id=${id}::uuid`;
  await db.$executeRaw`INSERT INTO allocations SELECT run_id,id,intent_id,now() FROM observations WHERE run_id=${id}::uuid`;
  for(let i=1;i<=n;i+=1000)await db.$executeRaw`INSERT INTO intent_snapshots(run_id,intent_id,received_units,state,computed_at,rules_version)
    SELECT ${id}::uuid,lpad(to_hex(k),32,'0')::uuid,10,'EXACT',now(),'v1' FROM generate_series(${i}::int,${i+999}::int) k`;
  return id;
}
function make(i){
  const report=[0,1].map(opIndex=>({opIndex,txHash:i.toString(16).padStart(64,"0"),units:"5"}));
  return {orderId:String(i),expectedUnits:"10",covered:true,report,observed:report.map(o=>({...o,ledger:1,rail:"classic",disposition:"ACCEPTED"}))};
}
try{
  for(const size of [1000,10000,100000]){
    const id=await seed(size);
    await db.$executeRaw`ANALYZE payment_intents, tx_checks, observations, allocations, intent_snapshots, shift_changes`;
    console.log("Seeded",size);
    const worker=shiftWorker(db);
    const t=performance.now();
    assert.equal((await worker(id)).action,"CLOSE");
    const buildMs=performance.now()-t;
    const records=Array.from({length:size},(_,i)=>make(i+1));
    const index=shiftIndex(records);
    let revision=1;
    const bad=new Set();
    function cache(rows){
      for(const row of rows){
        if(!row.covered || row.observed.reduce((sum,r)=>sum+BigInt(r.units),0n)!==BigInt(row.expectedUnits))bad.add(row.orderId);
        else bad.delete(row.orderId);
      }
      return bad.size?"HOLD":"CLOSE";
    }
    cache(records);
    for(const count of [1,5,100,1000]){
      const delta=[],cold=[],memory=[],specialized=[],writes=[];
      const update=(units)=>db.$executeRaw`UPDATE intent_snapshots SET received_units=${units},version=version+1
        WHERE run_id=${id}::uuid AND intent_id<=lpad(to_hex(${count}::int),32,'0')::uuid`;
      for(let i=0;i<5;i++){
        const mismatch=i%2===0, action=mismatch?"HOLD":"CLOSE";
        const patch=records.slice(0,count).map(o=>({...o,covered:!mismatch}));
        let t=performance.now();
        assert.equal(await update(mismatch?9:10),count);
        writes.push(performance.now()-t);
        t=performance.now();
        const current=await worker(id);
        delta.push(performance.now()-t);
        assert.equal(current.action,action);
        assert.equal(current.touched,count);
        assert.equal(current.rebuild,false);
        t=performance.now();assert.equal(index.replace(patch,++revision),action);memory.push(performance.now()-t);
        t=performance.now();assert.equal(cache(patch),action);specialized.push(performance.now()-t);
        await update(mismatch?9:10);
        t=performance.now();assert.equal((await shiftWorker(db)(id)).action,action);cold.push(performance.now()-t);
        await update(10);
        assert.equal((await worker(id)).action,"CLOSE"); // reset after another worker advanced
        index.replace(records.slice(0,count),++revision);cache(records.slice(0,count));
      }
      results.rows.push({size,count,buildMs,deltaMs:stats(delta),coldMs:stats(cold),memoryMs:stats(memory),
        specializedMs:stats(specialized),writeMs:stats(writes),rssBytes:process.memoryUsage().rss});
      console.log(size,count,stats(delta).p50,stats(cold).p50);
    }
  }
  await writeFile(output,JSON.stringify(results,null,2)+"\n",{flag:"wx"});
}finally{await db.$disconnect()}
