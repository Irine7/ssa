import {merchantRegister,reconcileWindow,reviewStatement} from "./reconcile-window.mjs";
let observed, report, register, covered=true, ignored=0;
self.onmessage=({data:{command,seed}})=>{
  if(seed){
    observed=seed.observed;
    report=seed.report;
    ignored=seed.ignored;
    register=merchantRegister(observed,true);
    register.recover();
    register.notify({version:1,receivedUnits:register.status().observedUnits});
  }
  if(command==="drop")report=report.slice(0,1);
  if(command==="disconnect")covered=false;
  if(command==="corrupt")report=[report[0],report[0]];
  if(command==="repeat"){
    for(let i=0;i<100;i++){
      if(register.notify({version:1,receivedUnits:register.status().observedUnits})==="REPLAY_IGNORED")ignored++;
    }
  }
  if(command==="restore"){
    covered=true;
    report=reviewStatement(report,observed,true,"200000000").copy;
  }
  const audit=reconcileWindow(report,observed,covered);
  self.postMessage({audit,report,ignored,command});
};
