import {network,route} from "../../packages/stellar/src/inspector.ts";
import {reviewStatement} from "../../packages/domain/src/reconcile-window.ts";
import {classicPayments,parseClassic} from "./report.mjs";

async function timed(action,ms,message) {
  let timer;
  try {
    return await Promise.race([action,new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error(message+" You can paste a public Testnet G address instead.")),ms);
    })]);
  } finally {clearTimeout(timer);}
}
export async function connectWallet(api){
  const connected=await timed(api.isConnected(),6000,"No extension response. Check that the extension is enabled for this site.");
  if(!connected.isConnected || connected.error)throw Error("Freighter unavailable. Use a public Testnet G address instead.");
  const access=await timed(api.requestAccess(),90000,"Address request expired. Unlock the extension and retry.");
  if(access.error || !access.address)throw Error("Wallet access declined.");
  const settings=await timed(api.getNetwork(),8000,"Could not confirm the network. Select Stellar Testnet and reconnect.");
  if(settings.error || settings.networkPassphrase!==network)throw Error("Switch the wallet to Stellar Testnet and reconnect.");
  const account=route(access.address).base;
  if(account!==access.address || !account.startsWith("G"))throw Error("Use a classic Testnet G address.");
  return account;
}

export async function walletAudit({account,memo,from,to,csv,expected},transport=fetch){
  if(!/^G[A-Z2-7]{55}$/.test(account)||route(account).base!==account)throw Error("Use a valid public G address.");
  if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from<=0||to<from||to-from>=100)throw Error("Choose 1 to 100 ledgers.");
  if(!expected)throw Error("Enter the invoice total.");
  const data=csv.trim()?parseClassic(csv):null;
  if(data && (data.from!==from||data.to!==to))throw Error("CSV and selected ledger ranges differ.");
  const payments=await classicPayments({account,memo,from,to},transport);
  const review=reviewStatement(data?.report??[],payments,true,expected);
  return {network:"TESTNET",account,memo,from,to,expected,order:data?.order??null,payments,review};
}
