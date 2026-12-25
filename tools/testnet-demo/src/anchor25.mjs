// Explicit, separate Testnet experiment. No persisted token, cookie, interactive URL or signing key.
import {Keypair,Networks,WebAuth,Horizon,Operation,TransactionBuilder} from "@stellar/stellar-sdk";
import {circle,lookup} from "../../../packages/stellar/src/inspector.ts";
import {checkSdf25} from "../../../packages/stellar/src/anchor25.ts";
import {writeFileSync,readFileSync} from "node:fs";
const domain="testanchor.stellar.org",host="https://"+domain,base=host+"/sep24";
const formOrigin="https://anchor-ref-ui-testanchor.stellar.org";
const referenceApi="https://anchor-reference-server-testanchor.stellar.org";
const horizon="https://horizon-testnet.stellar.org";
const signing="GCHLHDBOKG2JWMJQBTLSL5XG6NO7ESXI2TAQKZXCXWXB5WI2X6W233PR";
const check=(x)=>{if(!x)throw Error("HOLD");};
let stage="metadata";
async function get(url,options={}){
  const readable=!options.method&&url.startsWith(host+"/");
  for(let n=0;;n++){
    let r;
    try{r=await fetch(url,{...options,redirect:"error",signal:AbortSignal.timeout(readable?12000:45000)});}
    catch(error){
      if(!readable||n===10)throw error;
      await new Promise(resolve=>setTimeout(resolve,3000));continue;
    }
    if(r.ok)return r;
    if(!readable||r.status<500||n===10){console.error("HTTP",r.status);throw Error("Unavailable");}
    await r.body?.cancel();
    await new Promise(resolve=>setTimeout(resolve,Math.min(15000,2000*(n+1))));
  }
}
const json=async(...args)=>(await get(...args)).json();
const select=(o,keys)=>Object.fromEntries(keys.split(" ").filter(k=>typeof o[k]==="string"||typeof o[k]==="boolean").map(k=>[k,o[k]]));
async function compare(observation){
  const {report}=observation;
  stage="Horizon reread";
  const hash=report.stellar_transaction_id;
  check(/^[0-9a-f]{64}$/.test(hash));
  const path=horizon+"/transactions/"+hash;
  const tx=await json(path),ops=await json(path+"/operations?limit=200");
  check(tx.hash===hash&&tx.successful===true&&ops._embedded.records.length===tx.operation_count);
  const payments=ops._embedded.records.map(o=>({...select(o,"id transaction_hash transaction_successful type to amount asset_code asset_issuer"),
    memo:tx.memo??"",memo_type:tx.memo_type}));
  const {txHash,status,ledger,envelopeXdr,resultXdr,resultMetaXdr}=await lookup(hash);
  check(tx.ledger===ledger&&tx.envelope_xdr===envelopeXdr&&tx.result_xdr===resultXdr);
  const receipt={txHash,status,ledger,envelopeXdr,resultXdr,resultMetaXdr};
  const verified={...observation,payments,receipt,readAt:new Date().toISOString()};
  return {...verified,verdict:checkSdf25(verified)};
}
import {pathToFileURL} from "node:url";
import {createInterface} from "node:readline/promises";

export async function runAnchor(mode,file,buyer){
  if(mode==="--reread"){
    const saved=JSON.parse(readFileSync(file));
    check(checkSdf25(saved)==="MATCH");
    const {verdict,payments}=await compare(saved);
    check(payments[0]?.id===saved.payments[0].id);
    console.log("Historical provider snapshot / live network",verdict);check(verdict==="MATCH");return;
  }
  const toml=await (await get(host+"/.well-known/stellar.toml")).text();
  const fields=Object.fromEntries([...toml.matchAll(/^([A-Z_0-9]+)\s*=\s*"([^"]+)"/gm)].map(m=>[m[1],m[2]]));
  check(fields.NETWORK_PASSPHRASE===Networks.TESTNET&&fields.SIGNING_KEY===signing&&fields.WEB_AUTH_ENDPOINT===host+"/auth"&&
    fields.TRANSFER_SERVER_SEP0024===base&&toml.includes(circle.getIssuer()));
  const info=(await json(base+"/info")).deposit.USDC;
  check(info.enabled===true&&+info.min_amount<=2&&+info.max_amount>=2);
  console.log("Verified Testnet deposit metadata");
  if(mode!=="--deposit"||!file)return;
  stage="fund temporary account";
  const user=buyer??Keypair.random(),account=user.publicKey();
  check((await json(horizon+"/")).network_passphrase===Networks.TESTNET);
  if(!buyer){
    const funding=await get("https://friendbot.stellar.org/?addr="+account);
    await funding.body?.cancel();
  }
  const server=new Horizon.Server(horizon);
  const trust=new TransactionBuilder(await server.loadAccount(account),{fee:"1000",networkPassphrase:Networks.TESTNET})
    .addOperation(Operation.changeTrust({asset:circle,limit:buyer?"50":"10"})).setTimeout(120).build();
  trust.sign(user);await server.submitTransaction(trust);
  stage="SEP-10";
  const challenge=await json(host+"/auth?account="+account);
  const {tx,clientAccountID,matchedHomeDomain}=WebAuth.readChallengeTx(challenge.transaction,signing,Networks.TESTNET,domain,domain);
  check(account===clientAccountID&&matchedHomeDomain===domain);
  tx.sign(user);
  const {token}=await json(host+"/auth",{method:"POST",body:new URLSearchParams({transaction:tx.toXDR()})});
  check(typeof token==="string"&&token.length>0);
  stage="SEP-24 deposit";
  const headers={Authorization:"Bearer "+token};
  const form=new FormData();
  for(const [k,v] of Object.entries({asset_code:"USDC",account,amount:"2"}))form.append(k,v);
  const {url,id}=await json(base+"/transactions/deposit/interactive",{headers,method:"POST",body:form});
  const target=new URL(url);
  check([formOrigin,host].includes(target.origin)&&!target.username&&!target.password&&typeof id==="string"&&/^[\w-]{1,120}$/.test(id));
  const request={id,account};
  async function observe(){
    const {transaction:t}=await json(base+"/transaction?id="+encodeURIComponent(id),{headers});
    check(t.id===id&&t.kind==="deposit");
    return {...select(t,"id kind status amount_in amount_fee amount_out amount_in_asset amount_out_asset amount_fee_asset stellar_transaction_id deposit_memo_type"),to:t.to===account?account:"",observed:new Date().toISOString()};
  }
  stage="initial status";
  const before=await observe();
  check(before.status!=="completed");
  stage="interactive test form";
  const {chromium}=await import("@playwright/test");
  const browser=await chromium.launch({channel:"chrome",headless:Boolean(buyer)});
  try{
    const page=await browser.newPage();
    await page.route("**/*",route=>[host,formOrigin,referenceApi].includes(new URL(route.request().url()).origin)?route.continue():route.abort());
    await page.goto(url,{waitUntil:"domcontentloaded",timeout:60000});
    console.log("Use only test controls. Stop if real identity or credentials are required.");
    let quote;
    let prompt=buyer?createInterface({input:process.stdin,output:process.stdout}):null;
    try{
    for(let i=0;i<60&&!page.isClosed();i++){
      await new Promise(resolve=>setTimeout(resolve,3000));
      const body=await page.locator("body").innerText();
      if(body.includes(id)&&/SEND AMOUNT\s+2 USD\s+RECEIVE AMOUNT\s+1\.8 USDC\s+FEE AMOUNT\s+0\.2 USD/i.test(body)){
        quote={source:"SDF_REFERENCE_UI",input:"2 USD",output:"1.8 USDC",fee:"0.2 USD"};
      }
      if(prompt){
        const buttons=page.locator("button:visible,input[type=submit]:visible");
        const labels=await buttons.evaluateAll(list=>list.map(b=>(b.innerText||b.value).trim()));
        const fields=page.locator("input:visible:not([type=submit]),select:visible");
        const names=await fields.evaluateAll(list=>list.map(b=>b.name));
        check(labels.every(t=>t.length<56));
        if(names.join()==="amount,name,surname,email"&&labels.includes("Submit")&&i===0){
          for(const [j,value] of ["2","Test","Sandbox","test@example.com"].entries())await fields.nth(j).fill(value);
          await buttons.nth(labels.indexOf("Submit")).click({timeout:8000});
          continue;
        }
        check(!names.length);
        console.log("Sandbox buttons",labels,"quote",Boolean(quote));
        const choice=await prompt.question("Test button number (0-based), wait, poll or stop: ");
        if(choice==="stop")throw Error("Stopped");
        if(/^[0-9]$/.test(choice))await buttons.nth(Number(choice)).click({timeout:8000});
        if(choice!=="poll")continue;
        prompt.close();prompt=null;
      }
      const report=await observe();
      if(report.status!=="completed")continue;
      check(quote);
      const comparison=await compare({network:"TESTNET",provider:domain,request,before,report,quote});
      writeFileSync(file,JSON.stringify(comparison,null,2),{flag:"wx"});
      console.log(comparison.verdict);check(comparison.verdict==="MATCH");return;
    }
    throw Error("Incomplete");
    }finally{prompt?.close();}
  }finally{await browser.close();}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)runAnchor(...process.argv.slice(2,4)).catch(()=>{console.error("HOLD. Incomplete at",stage);process.exitCode=1;});
