import {decimal,parseClassic} from "./report.mjs";

// No executable directives. Validate every entry before selecting the requested order.
export function readJournal(text,order,date){
  return journalData(text,order,date).report;
}

export function checkClaims({order,claims},observed){
  if(!claims)return;
  for(const {txHash,opIndex} of observed){
    const key=txHash+"#"+opIndex;
    const owner=claims.get(key);
    if(owner && owner!==order)throw Error("Shared receipt "+key+" in "+owner+" and "+order+". Keep both orders open and resolve ownership.");
  }
}

function journalData(text,order,date){
  if(typeof text!=="string" || new TextEncoder().encode(text).length>32768 || !text.trim())throw Error("Invalid journal");
  const rows=[], claims=new Map(), postings=[];
  const lines=text.replace(/\r\n/g,"\n").split("\n").filter(l=>l.trim()&&!/^\s*[;#]/.test(l));
  const posting=/^[ \t]+([a-zA-Z0-9_:.-]+)[ \t]+(?:USDC[ \t]*(-?[\d.]+)|(-?[\d.]+)[ \t]*USDC)[ \t]*$/;
  for(let i=0;i<lines.length;i+=3){
    const header=/^(\d{4}-\d\d-\d\d)[ \t]+([a-zA-Z0-9][a-zA-Z0-9_-]{0,59})_([a-f0-9]{64})_(0|[1-9]\d?)[ \t]*$/.exec(lines[i]);
    const a=posting.exec(lines[i+1]??""),b=posting.exec(lines[i+2]??"");
    const amount=a&&decimal(a[2]??a[3]),counter=b&&(b[2]??b[3]);
    if(!header||!a||!b||!amount||a[1]===b[1]||!counter.startsWith("-")||decimal(counter.slice(1))!==amount||
       !Number.isFinite(Date.parse(header[1]))||new Date(header[1]).toISOString().slice(0,10)!==header[1]||
       (date&&(header[1]!==date||header[2]!==order||a[1]!=="assets:stellar"||b[1]!=="income:store")))
      throw Error("Unsupported or unbalanced journal entry "+(i/3+1)+". Check the journal format.");
    const key=header[3]+"#"+header[4];
    checkClaims({order:header[2],claims},[{txHash:header[3],opIndex:header[4]}]);
    claims.set(key,header[2]);
    if(header[2]===order){
      if(a[1]!=="assets:stellar"||b[1]!=="income:store")
        throw Error("Entry "+(i/3+1)+" requires assets:stellar and income:store. Check the posting accounts.");
      postings.push({key,date:header[1],entry:i/3+1});
      rows.push({txHash:header[3],opIndex:Number(header[4]),units:amount});
    }
  }
  if(!rows.length||rows.length>30)throw Error("Select an order with 1 to 30 journal entries.");
  return {report:rows,claims,postings};
}

export function checkJournal(data,observed){
  checkClaims(data,observed);
  if(!data.postings)return "CSV covers payment IDs and amounts only. No posting dates or accounts supplied.";
  const dates=new Map(observed.map(row=>[row.txHash+"#"+row.opIndex,row.postedUTC]));
  for(const {key,date,entry} of data.postings){
    const expected=dates.get(key);
    if(!expected)throw Error("Entry "+entry+" has no verified payment date. Check the reference and ledger range. Keep open.");
    if(date!==expected)throw Error("Entry "+entry+" uses "+date+". Expected "+expected+" UTC from Stellar. Review the posting date before correcting amounts.");
  }
  return "Journal entries for "+data.order+" use assets:stellar and income:store. Posting dates match the payments in UTC. Other orders checked for shared receipts only.";
}

// The store sets the review interval. CSV dates can never narrow an explicit interval.
export function statement(text,order,start,end){
  const csv=text.startsWith("order,");
  const data=csv?parseClassic(text):null;
  if(csv&&!order&&!start&&!end)return {...data,unbound:true};
  if(!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,59}$/.test(order)||![start,end].every(x=>/^[1-9]\d{0,8}$/.test(x))||
    +end<+start||+end-+start>=100)throw Error("Enter the store order ID and 1 to 100 ledgers from the store scan.");
  if(csv&&data.order!==order)throw Error("The report belongs to another order.");
  return {order,from:+start,to:+end,...(csv?{report:data.report}:journalData(text,order)),
    rangeChanged:csv&&(data.from!==+start||data.to!==+end)};
}

export function readCase(data,review){
  const {order,from,to,report}=parseClassic(data.operationCsv);
  const scope=data.scope;
  if(data.format!=="ssa-books/v1" || data.network!=="TESTNET" || data.source!=="WORDPRESS_DIRECT_HORIZON" ||
    order!=="WC-"+data.id || from!==scope.from || to!==scope.to || !/^[a-f0-9]{24}$/.test(scope.memo) ||
    !/^G[A-Z2-7]{55}$/.test(scope.account) || report.length!==3 || data.observed.length!==3 ||
    !(/^[1-9]\d{0,18}$/.test(data.due)) || data.observed.some((o,i)=>o.txHash!==report[i].txHash ||
      o.opIndex!==report[i].opIndex || o.units!==report[i].units || o.disposition!=="ACCEPTED" ||
      o.rail!=="classic" || !Number.isSafeInteger(o.ledger) || o.ledger<from || o.ledger>to))throw Error("Inconsistent store record");
  const lines=data.operationCsv.trim().split("\n").slice(1).map(row=>{
    const [id,,,hash,index,value]=row.split(",");
    return data.date+","+id+"_"+hash+"_"+index+","+value+"\n";
  });
  if(data.version!=="hledger 1.32.3" || data.delayed.full!==lines.join("") || data.control.full!==data.delayed.full ||
     data.delayed.first!==lines[0]+lines[2] || data.control.first!==lines[0]+lines[1] ||
     data.snapshots.length!==3 || data.snapshots.some((s,i)=>s.from!==from || s.to<data.observed[i].ledger ||
        Object.keys(s.operations).length!==i+1 || report.slice(0,i+1).some(r=>decimal(s.operations[r.txHash+"#"+r.opIndex]??"")!==r.units)))throw Error("Statement or snapshot differs");
  const check=journal=>review(readJournal(journal,order,data.date),data.observed,true,data.due);
  const result=check(data.delayed.journal);
  if(check(data.control.journal).result.outcome!=="MATCH" || result.result.outcome!=="MISMATCH" ||
     result.orderDifference!==String(BigInt(result.result.observedUnits)-BigInt(data.due)) ||
     result.changes.map(c=>c.action).join(",")!=="REMOVE_DUPLICATE,ADD_MISSING" ||
     review(result.copy,data.observed,true,data.due).result.outcome!=="MATCH")throw Error("Unexpected accounting result");
  return result;
}

// Compare WooCommerce's order state, two isolated imports and Stellar evidence.
export function compareStore(record,review){
  const delayed=readCase(record,review);
  const {beforeScans,rebuild,observed,date,due,store,id}=record;
  if(beforeScans?.length!==3 || beforeScans.some(s=>s.paid!==false||s.status!=="pending"||decimal(s.total)!==due) ||
     store.paid!==false || store.status!=="pending" || store.noteId!==store.repeatNoteId ||
     rebuild.clean.full!==record.control.full || rebuild.clean.journal!==record.control.journal ||
     !rebuild.clean.repeatUnchanged || !rebuild.corrupted.repeatUnchanged ||
     !rebuild.notes.clean.includes("Rows match") || rebuild.notes.corrupted.match(/Correct /g)?.length!==2)
    throw Error("The recorded baseline cannot be confirmed.");
  const order="WC-"+id;
  const swapped=review(readJournal(rebuild.corrupted.journal,order,date),observed,true,due);
  if(swapped.result.differenceUnits!=="0" || swapped.changes.length!==2 ||
     swapped.changes.some(c=>c.action!=="CORRECT_AMOUNT") ||
     review(swapped.copy,observed,true,due).result.outcome!=="MATCH")throw Error("Cannot verify the edited feed.");
  return {order,due,original:delayed.result.reportedUnits,verified:delayed.result.observedUnits,
    corrected:swapped.result.reportedUnits,edits:swapped.changes,excess:delayed.orderDifference,status:store.status};
}

// A portable, reproducible review of one of the recorded store cases only.
export function handoff(data,review){
  const check=readCase(data,review);
  const {result,copy,changes,orderDifference}=check;
  if(![36,38].includes(data.id)||data.store?.status!=="pending"||data.store.paid!==false||
     BigInt(orderDifference)<=0n||!copy)throw Error("Keep open. Review unavailable.");
  return {format:"ssa-review/v1",source:"RECORDED_TESTNET",order:"WC-"+data.id,
    scope:data.scope,scale:7,asset:"USDC",invoice:data.due,
    accounting:{reported:result.reportedUnits,corrected:result.observedUnits,adjustment:result.differenceUnits,
      action:"Review the changes and post only the checked copy after approval.",changes,copy},
    store:{status:"pending",excess:orderDifference,
      action:"Keep pending. Confirm the excess with the payer before shipping. No automatic refund."},
    receipts:data.observed.map(({txHash,opIndex,units,ledger})=>({txHash,opIndex,units,ledger}))};
}
export function verifyHandoff(text,record,review){
  const current=handoff(record,review);
  if(JSON.stringify(JSON.parse(text))!==JSON.stringify(current))throw Error("File differs from the recorded review.");
  return current;
}
