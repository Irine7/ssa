import {Keypair} from "@stellar/stellar-sdk";
import {binding25,snapshot25,digest25,bytes25} from "../../../packages/stellar/src/registry25.ts";
import {readTerms,type Terms} from "../../../packages/stellar/src/store24.ts";

// Keep the document key in a short-lived CLI closure. Only public material leaves it.
export function sign25(terms:Terms[],shop:string,issued=Date.now()){
  const signer=Keypair.random(),key=signer.publicKey();
  const sign=(payload:object)=>Buffer.from(signer.sign(bytes25(payload))).toString("hex");
  const body=binding25(readTerms(JSON.stringify(terms)),shop,issued);
  const binding=sign(body);
  const commitment=digest25({body,key,signature:binding});
  return {commitment,finish(rows:Terms[],checked=Date.now()){
    const store=readTerms(JSON.stringify(rows));
    if(digest25(binding25(store,shop,issued))!==digest25(body))throw Error("Changed order binding");
    const expires=checked+300000;
    const state=snapshot25(store,commitment,checked,expires);
    return {proof:{shop,issued,checked,expires,binding,snapshot:sign(state)},pin:{shop,key,latest:digest25(state)}};
  }};
}
