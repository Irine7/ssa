// Oracle records the shop's intended disposition before delivery faults are injected.
import {createHash} from "node:crypto";
export const patterns=["clean","refund","late refund","equal bills","split","gap","retry","stale report","rebuild","swapped exits","direct transfer","two workers"];
export function* cases(seed){
  for(let i=0;i<100;i++)for(const type of patterns){
    const entropy=createHash("sha256").update(seed+":"+i+":"+type).digest();
    const prefix=entropy.subarray(0,8).toString("hex");
    const orders=[],events=[],expected=[];
    const which=entropy[2]%2;
    for(let n=0;n<2;n++){
      const target=n===which,id=prefix+"-"+n,payer="payer-"+n;
      const due=String(10000000n*BigInt(1+entropy[type==="equal bills"?0:n]%80));
      orders.push({id,due,payer});
      const refund=target && ["refund","late refund","swapped exits"].includes(type);
      expected.push(!refund);
      const split=target && type==="split";
      const part=BigInt(due)/2n;
      if(split)events.push({id,hash:id+"-a",event:0,kind:"DEPOSIT",units:String(part),payer});
      events.push({id,hash:id+"-b",event:0,kind:"DEPOSIT",units:split?String(BigInt(due)-part):due,payer});
      events.push({id,hash:refund?id+"-refund":prefix+"-batch",event:refund?0:n,kind:refund?"REFUNDED":"SETTLED",units:due,payer});
    }
    const report=structuredClone(events);
    const complete=type!=="gap";
    if(!complete){events.pop();expected.fill(false);}
    if(type==="direct transfer"){
      events.push({id:"unassigned",hash:prefix+"-direct",event:0,kind:"DIRECT",units:"10000000",payer:"unknown"});
      expected.fill(false);
    }
    if(type==="swapped exits"){
      [report[1].id,report[3].id]=[report[3].id,report[1].id];expected.fill(false);
    }
    if(type==="stale report"){report.splice(which*2+1,1);expected[which]=false;}
    if(type==="late refund")report.splice(which*2+1,1);
    if(type==="two workers")events.push(...events.toReversed());
    if(type==="retry")events.push(events[which*2]);
    if(type==="rebuild")events.reverse();
    yield {type,orders,events,report,complete,expected};
  }
}
