import {scoreBatches} from "./shift-plan.mjs";
export function compareBatches(reviewBatch){
  function separately(orders){
    const checks=orders.map(order=>reviewBatch([order]));
    if(checks.some(r=>r.action==="HOLD"))return {action:"HOLD"};
    if(checks.every(r=>r.action==="CLOSE"))return {action:"CLOSE"};
    return {action:"COPY",copies:checks.map((r,i)=>r.copies?.[0]??orders[i].report)};
  }
  return {source:"SYNTHETIC",methods:[
    {name:"Check each order alone",...scoreBatches(separately)},
    {name:"Check all orders together",...scoreBatches(reviewBatch)}
  ]};
}
