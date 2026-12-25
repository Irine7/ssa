import {Memo,Networks,Operation,TransactionBuilder,rpc} from "@stellar/stellar-sdk";
import {formatAmount} from "../../domain/src/money.ts";
import {orderAddress} from "./bell.ts";
import {circle} from "./inspector.ts";
import {transfer} from "./checkout.ts";
import {inspectPayment,merchantCall,type Policy} from "./preflight.ts";
import {readAuditEnvelope} from "./ledger-audit.ts";

// No signing, submitting, arbitrary network endpoints or wallet connection.
export async function inspectWallet(terms:Omit<Policy,"sequence"|"now"|"maxFee">,envelope:string,prepare:boolean){
  const server=new rpc.Server("https://soroban-testnet.stellar.org");
  const pass=Networks.TESTNET;
  if((await server.getNetwork()).passphrase!==pass)throw Error("Wrong network");
  const account=await server.getAccount(terms.source);
  const policy={...terms,sequence:account.sequenceNumber(),now:Math.floor(Date.now()/1000),maxFee:"5000000"};
  if(prepare){
    const op=terms.rail==="MERCHANT"?merchantCall(terms):terms.rail==="DIRECT"?
      transfer(terms.source,orderAddress(terms.recipient,terms.id),terms.instalment):
      Operation.payment({asset:circle,destination:terms.recipient,amount:formatAmount(BigInt(terms.instalment))});
    const builder=new TransactionBuilder(account,{fee:"1000",networkPassphrase:pass}).addOperation(op);
    if(terms.rail==="CLASSIC")builder.addMemo(Memo.text(terms.memo!));
    const tx=builder.setTimeout(180).build();
    envelope=(terms.rail==="CLASSIC"?tx:await server.prepareTransaction(tx)).toXDR();
  }
  const first=inspectPayment(policy,envelope,pass);
  if(first.status!=="REVIEW" || terms.rail==="CLASSIC")return {...first,envelope};
  const {transaction,hash}=readAuditEnvelope(envelope);
  const simulation=await server.simulateTransaction(transaction);
  if(!rpc.Api.isSimulationSuccess(simulation))return {status:"INCONCLUSIVE",reason:"Simulation failed",envelope};
  const latest=await server.getAccount(terms.source);
  const live={...policy,sequence:latest.sequenceNumber(),now:Math.floor(Date.now()/1000)};
  return {...inspectPayment(live,envelope,pass,hash),envelope};
}
