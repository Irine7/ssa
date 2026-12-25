import type {PrismaClient} from "../generated/client.ts";
import {shiftIndex} from "../../domain/src/shift-index.ts";
import type {ShiftOrder} from "../../domain/src/reconcile-window.ts";
import type {Tx} from "./index.ts";

export async function shiftReview(tx:Tx,runId:string){
  const [row]=await tx.$queryRaw<{revision:string;applied:string;action:string;touched:number}[]>`
    SELECT h.revision::text,h.applied::text,h.touched,
      CASE WHEN r.coverage::text<>'READY' OR h.revision<>h.applied THEN 'HOLD' ELSE h.action END AS action
    FROM shift_heads h JOIN runs r ON r.id=h.run_id WHERE h.run_id=${runId}::uuid`;
  return row??{action:"HOLD",revision:null,applied:null,touched:0};
}

type Indexed={rev:bigint;step:number;index:ReturnType<typeof shiftIndex>};
export function shiftWorker(db:PrismaClient){
  const cache=new Map<string,Indexed>();
  return async function advance(runId?:string){
    let active:string|undefined;
    try{
      return await db.$transaction(async tx=>{
        const [h]=await tx.$queryRaw<{id:string;revision:bigint;applied:bigint}[]>`
          SELECT run_id::text id,revision,applied FROM shift_heads
          WHERE revision<>applied AND (${runId??null}::uuid IS NULL OR run_id=${runId??null}::uuid)
          ORDER BY pending_since LIMIT 1 FOR UPDATE SKIP LOCKED`;
        if(!h)return null;
        active=h.id;
        const prior=cache.get(h.id);
        const changes=prior && prior.rev===h.applied && h.revision-h.applied<=5000n
          ?await tx.$queryRaw<{revision:bigint;id:string}[]>`SELECT revision,intent_id::text id FROM shift_changes
             WHERE run_id=${h.id}::uuid AND revision>${h.applied} ORDER BY revision`:[];
        const delta=prior && changes.length && BigInt(changes.length)===h.revision-h.applied &&
          changes.every((c,i)=>c.revision===h.applied+BigInt(i+1));
        const ids=delta?[...new Set(changes.map(r=>r.id))]:null;
        const rows=await tx.$queryRaw<{id:string;expected:string;received:string;hash:string|null;pos:number;units:string;ledger:number;valid:boolean}[]>`
          SELECT i.id::text, i.expected_units::text expected,s.received_units::text received,
            o.tx_hash hash,o.op_index pos,o.units::text,t.ledger::integer ledger,
            (o.intent_id=i.id AND o.disposition='ACCEPTED') valid
          FROM payment_intents i JOIN intent_snapshots s ON (s.run_id,s.intent_id)=(i.run_id,i.id)
          LEFT JOIN allocations a ON (a.run_id,a.intent_id)=(i.run_id,i.id)
          LEFT JOIN observations o ON (o.run_id,o.id)=(a.run_id,a.observation_id)
          LEFT JOIN tx_checks t ON (t.run_id,t.hash)=(o.run_id,o.tx_hash)
          WHERE i.run_id=${h.id}::uuid AND (${ids}::uuid[] IS NULL OR i.id=ANY(${ids}::uuid[]))`;
        const orders=new Map<string,ShiftOrder & {remaining:bigint}>();
        for(const row of rows){
          const order:ShiftOrder & {remaining:bigint}=orders.get(row.id)??{orderId:row.id,expectedUnits:row.expected,
            remaining:BigInt(row.received),covered:true,report:[],observed:[]};
          orders.set(row.id,order);
          if(row.hash){
            const entry={txHash:row.hash,opIndex:row.pos,units:row.units};
            order.remaining-=BigInt(row.units);
            order.report.push(entry);
            order.observed.push({...entry,ledger:row.ledger,rail:"classic",disposition:row.valid?"ACCEPTED":"UNSUPPORTED"});
          }
        }
        const patch=[...orders.values()];
        for(const order of patch)order.covered=order.remaining===0n;
        if(!patch.length || (ids && patch.length!==ids.length))throw Error("INCOMPLETE_SHIFT");
        const state=delta?prior:{index:shiftIndex(patch),step:1,rev:h.revision};
        const action=delta?state.index.replace(patch,++state.step):state.index.action;
        state.rev=h.revision;
        cache.set(h.id,state);
        if(cache.size>8)cache.delete(cache.keys().next().value!);
        await tx.$executeRaw`UPDATE shift_heads SET applied=revision,action=${action},touched=${patch.length}
           WHERE run_id=${h.id}::uuid`;
        await tx.$executeRaw`DELETE FROM shift_changes WHERE run_id=${h.id}::uuid AND revision<=${h.revision}`;
        return {...await shiftReview(tx,h.id),rebuild:!delta};
      },{timeout:60000});
    }catch(error){if(active)cache.delete(active);throw error;}
  };
}
