// Inputs are supplied by the store adapter. Only the demo can simulate mutations.
export type Snapshot={
  store:string;order:string;revision:number;units:string;asset:string;recipient:string;
  ledger:number;exit:string;state:string;status:string;covered:boolean;refund:boolean
};
export type Ticket={id:string;version:string;issued:number;expires:number};
export function revision(s:Snapshot){
  return JSON.stringify([s.store,s.order,s.revision,s.units,s.asset,s.recipient,s.ledger,s.exit,s.state,s.status,s.covered,s.refund]);
}
function eligible(s:Snapshot){
  return s.status==="pending"&&s.state==="SETTLED"&&s.covered===true&&s.refund===false&&s.ledger>0&&
    s.revision>0&&s.store&&s.order&&s.asset&&s.recipient&&/^[1-9]\d*$/.test(s.units)&&s.exit;
}
export function issue(s:Snapshot,now:number,id:string):Ticket|null{
  return eligible(s)&&id?{id,version:revision(s),issued:now,expires:now+60000}:null;
}
export function decide(s:Snapshot,t:Ticket|null,now:number,confirmed:string|null){
  if(confirmed)return confirmed===t?.id?"REPLAY":"ALREADY_REVIEWED";
  if(!eligible(s))return "BLOCKED";
  if(!t||!t.id||t.version!==revision(s)||now<t.issued||now>=t.expires||t.expires-t.issued!==60000)return "RECHECK";
  return "REVIEWED";
}
export const actions=["read","check","cancel","refund","amount","recipient","gap","reset","confirm"] as const;
export type Action=typeof actions[number];
export type Guard={snapshot:Snapshot,tickets:Ticket[],confirmed:string|null,log:string[]};
export function practice(rev=1):Guard{
  return {snapshot:{store:"sandbox",order:"WC-60",revision:rev,units:"100000000",asset:"TESTNET-USDC",
    recipient:"Shop A",ledger:1,exit:"practice-payout#0",state:"SETTLED",status:"pending",covered:true,refund:false},
    tickets:[],confirmed:null,log:[]};
}
export function transition(g:Guard,action:Action,now:number,id:string){
  let verdict:string="HOLD";
  const s=g.snapshot;
  let ticket:Ticket|null=null;
  if(action==="read")return {guard:g,verdict:"READ",ticket};
  if(action==="reset"){
    g=practice(s.revision+1);verdict="RESET";
  }else if(action==="check"){
    ticket=g.confirmed?null:issue(s,now,id);
    if(ticket)g.tickets=[...g.tickets.filter(t=>t.expires>now),ticket].slice(-128);
    verdict=ticket?"CHECKED":g.confirmed?"ALREADY_REVIEWED":"BLOCKED";
  }else if(action==="confirm"){
    const current=g.tickets.find(t=>t.id===id)??null;
    verdict=decide(s,current,now,g.confirmed);
    if(verdict==="REVIEWED")g.confirmed=id;
  }else{
    s.revision++;
    if(action==="cancel")s.status="cancelled";
    if(action==="refund")s.refund=true;
    if(action==="amount"){s.units="110000000";s.state="UNDERPAID";}
    if(action==="recipient"){s.recipient="Shop B";s.state="CONFLICT";}
    if(action==="gap")s.covered=false;
    verdict="CHANGED";
  }
  g.log=[...g.log,new Date(now).toISOString()+" "+action+" "+verdict].slice(-20);
  return {guard:g,verdict,ticket};
}
