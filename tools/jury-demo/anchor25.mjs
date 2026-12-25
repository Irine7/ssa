import {matchDeposit,asset25} from "../../packages/stellar/src/anchor25.ts";
export function controls25(){
  const account=asset25.split(":")[2],id="synthetic",hash="a".repeat(64);
  const t={id,kind:"deposit",to:account,amount_in:"2",amount_fee:"0.1",amount_out:"1.9",status:"completed",amount_out_asset:asset25,stellar_transaction_id:hash};
  const p={id:"1",transaction_hash:hash,transaction_successful:true,to:account,type:"payment",amount:"1.9000000",
    asset_code:"USDC",asset_issuer:account,memo:"",memo_type:"none"};
  return [["MATCH",{},[p]],["MISSING",{},[]],["PENDING",{status:"pending_user_transfer_start"},[]],
    ["REPEAT",{},[p,p]],["STATUS_LAG",{status:"pending_anchor"},[p]],["AMOUNT",{},[{...p,amount:"2"}]],
    ["REFERENCE",{},[{...p,transaction_hash:"b".repeat(64)}]],["AMBIGUOUS",{},[p,{...p,id:"2"}]],
    ["ACCOUNTING",{amount_fee:"0.01"},[p]],["ROUTE",{},[{...p,memo:"unexpected"}]],["ASSET",{amount_out_asset:"native"},[p]],
    ["ROUTE",{},[{...p,asset_issuer:"other"}]],["REPEAT",{},[p],["1"]]].map(([expected,change,list,seen])=>
    ({source:"SYNTHETIC",expected,actual:matchDeposit({...t,...change},list,{id,account},seen)}));
}
