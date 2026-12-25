import { randomBytes, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { captureV1 } from "@ssa/contracts/replay";
import { circleTestnetUsdc } from "@ssa/contracts/v1";
import { formatAmount, parseAmount, reduce, type PaymentIntent } from "@ssa/domain";
import {
  Account, Asset, BASE_FEE, Keypair, Memo, Networks, Operation, TransactionBuilder,
  type Transaction, type FeeBumpTransaction, Address, Contract, nativeToScVal, rpc as stellarRpc
} from "@stellar/stellar-sdk";
import { requireTestnet, validAccount, verifyProbe, verifyRecordedPayment, type ProbeAmount, type ProbePayment, type Receipt } from "@ssa/stellar";
import { writePublicFixture } from "./public-fixture.ts";

const horizon = "https://horizon-testnet.stellar.org";
const rpcUrl = "https://soroban-testnet.stellar.org";
const friendbot = "https://friendbot.stellar.org";
const localPending = new URL("../../../.probe/", import.meta.url);
const composeOutput = process.env.SSA_CAPTURE_DIR
  ? pathToFileURL(process.env.SSA_CAPTURE_DIR + "/")
  : new URL("../../../output/testnet/", import.meta.url);
const composePending = new URL("pending/", composeOutput);
const recorded = new URL("../../../fixtures/recorded/", import.meta.url);
let stage = "arguments";

class ProbeError extends Error {}

function missingFile(error: unknown) {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

async function publicReference(hash: string): Promise<ProbePayment> {
  const file = hash + ".json";
  for (const directory of [localPending, composePending, recorded]) {
    const json = await readFile(new URL(file, directory), "utf8").catch(error => {
      if (!missingFile(error)) throw error;
    });
    if (json === undefined) continue;
    const data = JSON.parse(json);
    const expected: ProbePayment | undefined = data?.expected ?? data;
    if (!expected || expected.hash !== hash || ![expected.merchant, expected.issuer, expected.payer].every(validAccount) ||
        !/^[0-9a-f]{24}$/.test(expected.memo) ||
        (expected.code !== undefined && (expected.code !== "USDC" || expected.issuer !== circleTestnetUsdc.issuer)) ||
        (expected.amount !== undefined && !(expected.code === "USDC" ? ["6.0000000", "4.0000000", "2.0000000"]
          : ["60.0000000", "40.0000000", "20.0000000", "100.0000000"]).includes(expected.amount))) {
      throw new ProbeError("Invalid local reference");
    }
    return expected;
  }
  const wrongIssuer = JSON.parse(await readFile(new URL("wrong-issuer/sale-1043-v1.json", recorded), "utf8")
    .catch(error => { if (!missingFile(error)) throw error; return "null"; }));
  if (wrongIssuer?.capture?.expected?.hash === hash) return wrongIssuer.capture.expected;
  // Older Compose runs saved two receipts together, under the first payment hash.
  const captures = new URL("runs/", composeOutput);
  const names = await readdir(captures).catch(error => {
    if (!missingFile(error)) throw error;
    return [];
  });
  for (const name of names.sort()) {
    if (!/^[0-9a-f]{64}\.json$/.test(name)) continue;
    const json = await readFile(new URL(name, captures), "utf8");
    if (!json.includes(hash)) continue;
    const capture = captureV1.parse(JSON.parse(json));
    const payment = capture.transactions.find(tx => tx.expected.hash === hash);
    if (payment) return payment.expected;
  }
  throw new ProbeError("Public payment reference not found");
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new ProbeError("HTTP " + response.status);
  return await response.json() as T;
}

async function rpc<T>(method: string, params = {}) {
  const response = await request<{ result?: T }>(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", method, id: 1, params })
  });
  if (!response.result) throw new ProbeError(method + " RPC error");
  return response.result;
}

async function poll<T>(read: () => Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + 60_000;
  do {
    const value = await read();
    if (value !== undefined) return value;
    await sleep(2000);
  } while (Date.now() < deadline);
  throw new ProbeError("No confirmation within 60 seconds");
}

async function loadAccount(g: string) {
  stage = "Horizon account";
  return poll(async () => {
    try {
      const row = await request<{ account_id: string; sequence: string }>(horizon + "/accounts/" + g);
      if (row.account_id !== g || !/^\d+$/.test(row.sequence)) throw new ProbeError("Invalid account");
      return new Account(g, row.sequence);
    } catch (error) {
      if (error instanceof ProbeError && error.message === "HTTP 404") return;
      throw error;
    }
  });
}

async function fund(g: string) {
  stage = "Friendbot";
  if(process.env.SSA_SHOP24==="1"){
    // Friendbot can confirm after the response deadline. Poll the same account, never fund twice.
    try{
      const response=await fetch(friendbot+"/?addr="+g,{redirect:"error",signal:AbortSignal.timeout(45000)});
      await response.body?.cancel();
      if(!response.ok)console.warn("Friendbot HTTP",response.status);
    }catch{console.warn("Checking account after a lost Friendbot response");}
  }else await request(friendbot + "/?addr=" + g);
  return loadAccount(g);
}

function hashOf(tx: Transaction | FeeBumpTransaction) {
  return Buffer.from(tx.hash()).toString("hex");
}

async function submitOnce(tx: Transaction | FeeBumpTransaction) {
  // A lost response is ambiguous. Poll the original hash and never rebuild or resend.
  const sent = await rpc<{ status: string; hash: string }>("sendTransaction", {
    transaction: tx.toXDR()
  }).catch(() => undefined);
  if (!sent) {
    console.warn("Submission response unavailable. Checking the original hash.");
    return;
  }
  if (sent.hash !== hashOf(tx)) throw new ProbeError("Submission hash mismatch");
  if (sent.status !== "PENDING" && sent.status !== "DUPLICATE") {
    throw new ProbeError("Submission rejected");
  }
}

async function confirmed(hash: string) {
  return poll(async () => {
    const receipt = await rpc<Receipt>("getTransaction", { hash });
    if (receipt.status === "NOT_FOUND") return;
    if (receipt.status !== "SUCCESS" || receipt.txHash !== hash) {
      throw new ProbeError("RPC did not confirm the requested transaction");
    }
    const { status, txHash, ledger, applicationOrder, createdAt, feeBump, envelopeXdr } = receipt;
    return { status, txHash, ledger, applicationOrder, createdAt, feeBump, envelopeXdr };
  });
}

async function setupDemo(wrongIssuer = false) {
  const a = Keypair.random();
  const p = Keypair.random();
  const m = Keypair.random();
  const issuer = a.publicKey(), payer = p.publicKey(), merchant = m.publicKey();
  if (new Set([issuer, payer, merchant]).size !== 3) throw new ProbeError("Account collision");
  await fund(payer);
  await fund(merchant);

  const options = { fee: BASE_FEE, networkPassphrase: Networks.TESTNET };
  async function setupAsset(signer: Keypair) {
    const asset = new Asset("SSAUSD", signer.publicKey());
    const account = await fund(signer.publicKey());
    stage = "setup";
    // Both trustlines and issuance are atomic. Only the issuer's sequence changes.
    const setup = new TransactionBuilder(account, options)
      .addOperation(Operation.changeTrust({ source: payer, asset }))
      .addOperation(Operation.changeTrust({ source: merchant, asset }))
      .addOperation(Operation.payment({ destination: payer, asset, amount: "1000" }))
      .setTimeout(90).build();
    setup.sign(signer, p, m);
    await submitOnce(setup);
    await confirmed(hashOf(setup));
    return asset;
  }
  const asset = await setupAsset(a);
  const alternate = wrongIssuer ? await setupAsset(Keypair.random()) : undefined;
  console.log("Setup confirmed on Testnet.");

  async function send(amount: ProbeAmount, memo: string, useAlternate = false) {
    const token = useAlternate ? alternate : asset;
    if (!token) throw new ProbeError("Alternate issuer was not provisioned");
    return sendProbePayment(p, merchant, token, amount, memo);
  }

  return { issuer, payer, merchant, send };
}

async function sendProbePayment(p: Keypair, merchant: string, asset: Asset, amount: ProbeAmount, memo: string) {
  const payer = p.publicKey();
  const issuer = asset.getIssuer();
  if (!issuer) throw new ProbeError("Credit asset required");
  const payerAccount = await loadAccount(payer);
  stage = "payment";
  const payment = new TransactionBuilder(payerAccount, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addMemo(Memo.text(memo))
    .addOperation(Operation.payment({ destination: merchant, asset, amount }))
    .setTimeout(90).build();
  payment.sign(p);
  const hash = hashOf(payment);
  const expected: ProbePayment = { hash, issuer, payer, merchant, memo, amount,
    ...(asset.getCode() === "USDC" && { code: "USDC" as const }) };
  await writePublicFixture(new URL(hash + ".json", process.env.SSA_CAPTURE_DIR ? composePending : localPending), expected);
  console.log("Read-only verification: pnpm testnet:probe --verify " + hash);
  await submitOnce(payment);
  return expected;
}

async function setupCircle() {
  const p = Keypair.random();
  const m = Keypair.random();
  const payer = p.publicKey();
  const merchant = m.publicKey();
  const { code, issuer } = circleTestnetUsdc;
  const asset = new Asset(code, issuer);
  const [payerAccount] = await Promise.all([fund(payer), fund(merchant)]);
  const setup = new TransactionBuilder(payerAccount, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.changeTrust({ asset }))
    .addOperation(Operation.changeTrust({ source: merchant, asset }))
    .setTimeout(90).build();
  setup.sign(p, m);
  await submitOnce(setup);
  await confirmed(hashOf(setup));
  console.log("CIRCLE_FAUCET_WAITING", payer);
  const deadline = Date.now() + 10 * 60_000;
  while (Date.now() < deadline) {
    const account = await request<{ balances: { asset_code?: string; asset_issuer?: string; balance: string }[] }>(
      horizon + "/accounts/" + payer);
    const balance = account.balances.find(b => b.asset_code === code && b.asset_issuer === issuer);
    if (balance && /^\d{1,12}\.\d{7}$/.test(balance.balance) && BigInt(balance.balance.replace(".", "")) >= 120_000_000n) {
      return { issuer, merchant, send: (amount: ProbeAmount, memo: string) => sendProbePayment(p, merchant, asset, amount, memo) };
    }
    await sleep(5000);
  }
  throw new ProbeError("CIRCLE_FAUCET_TIMEOUT");
}
async function sendPayment(prepare?: (addresses: Pick<ProbePayment, "issuer" | "merchant">) => Promise<string>) {
  const { issuer, merchant, send } = await setupDemo();
  const memo = prepare ? await prepare({ issuer, merchant }) : randomBytes(12).toString("hex");
  return send("60.0000000", memo);
}

type HorizonPayment = {
  type: string; transaction_hash: string; transaction_successful: boolean;
  from: string; to: string; amount: string; asset_code: string; asset_issuer: string;
  created_at: string;
};

async function verify(expected: ProbePayment, passphrase: string, saveReceipt = true) {
  stage = "Horizon payments";
  const url = horizon + "/accounts/" + expected.merchant + "/payments?order=asc&limit=100";
  const row = await poll(async () => {
    const page = await request<{ _embedded: { records: HorizonPayment[] } }>(url);
    return page._embedded.records.find(op => op.transaction_hash === expected.hash);
  });
  if (row.type !== "payment" || row.transaction_successful !== true || row.from !== expected.payer ||
      row.to !== expected.merchant || row.amount !== (expected.amount ?? "60.0000000") ||
      row.asset_code !== (expected.code ?? "SSAUSD") || row.asset_issuer !== expected.issuer) {
    throw new ProbeError("Horizon payment mismatch");
  }
  stage = "RPC getTransaction";
  const receipt = await confirmed(row.transaction_hash);
  stage = "envelope";
  const operation = verifyProbe(expected, receipt, passphrase);
  if (Date.parse(row.created_at) !== operation.ledgerClosedAt * 1000) {
    throw new ProbeError("Ledger time mismatch");
  }
  const fixture = { mode: "RECORDED_TESTNET" as const, network: "testnet" as const, expected, receipt, operation };
  if (saveReceipt) {
    stage = "public fixture";
    await writePublicFixture(new URL(expected.hash + ".json", recorded), fixture);
  }
  console.log("LIVE_TESTNET SUCCESS", {
    hash: operation.hash, ledger: operation.ledger, opIndex: operation.opIndex,
    amount: operation.amount, closedAt: new Date(operation.ledgerClosedAt * 1000).toISOString()
  });
  return fixture;
}

async function proveWrongIssuer(passphrase: string) {
  const { issuer, merchant, send } = await setupDemo(true);
  const createdAt = Math.floor(Date.now() / 1000);
  const intent: PaymentIntent = {
    id: randomUUID(), runId: randomUUID(), mode: "LIVE_TESTNET", externalId: "SALE-1043",
    destination: merchant, asset: { code: "SSAUSD", issuer }, memo: randomBytes(12).toString("hex"),
    expectedUnits: parseAmount("100"), createdAt, dueAt: createdAt + 3600
  };
  const payment = await send("60.0000000", intent.memo, true);
  const capture = await verify(payment, passphrase, false);
  const { event } = verifyRecordedPayment(payment, capture.receipt);
  const result = reduce(intent, {
    rulesVersion: "v1", coverage: "DEGRADED", asOf: event.ledgerClosedAt,
    events: [{ ...event, mode: intent.mode, runId: intent.runId }]
  });
  if (result.outcome !== "WRONG_ISSUER" || result.receivedUnits !== 0n || result.allocations.length) {
    throw new ProbeError("Unexpected wrong-issuer result");
  }
  const proof = {
    validation: "DOMAIN_ONLY", capture,
    order: { externalId: intent.externalId, destination: intent.destination, asset: intent.asset,
      memo: intent.memo, expected: formatAmount(intent.expectedUnits), createdAt, dueAt: intent.dueAt },
    result: { outcome: result.outcome, amountState: result.amountState, received: formatAmount(result.receivedUnits) }
  };
  await writePublicFixture(new URL("wrong-issuer/" + payment.hash + ".json", composeOutput), proof);
  console.log("T05 LIVE_TESTNET DOMAIN PASS", { hash: payment.hash, ...proof.result });
}

async function main() {
  const args = process.argv.slice(2);
  const hash = args[1];
  const restart = args.length === 1 && args[0] === "--worker-restart";
  const wrongIssuer = args.length === 1 && args[0] === "--wrong-issuer";
  const ledgerAudit = args.length === 2 && args[0] === "--live-demo" && args[1] === "--audit";
  const paired = args.length === 1 && args[0] === "--paired-audit";
  const merchant=args.length===1 && args[0]==="--merchant";
  const wooBell=args.length===1 && args[0]==="--woo-bell";
  const bell = wooBell || (args.length === 1 && args[0] === "--bell");
  const routes = args.length === 1 && args[0] === "--routes";
  const shift = args.length === 1 && args[0] === "--shift-audit";
  const mixedAudit = shift || paired || (args.length === 1 && args[0] === "--mixed-audit");
  const pilotChecks = args[0] === "--pilot-checks" &&
    (args.length === 1 || args.length === 2 && args[1] === "--portfolio-only");
  const circle = args.length === 2 && args[0] === "--live-demo" && args[1] === "--circle-usdc";
  const demoFlags = args.slice(1);
  const demo = args[0] === "--live-demo" && demoFlags.every(flag => ["--step", "--serve", "--wrong-issuer"].includes(flag)) &&
    new Set(demoFlags).size === demoFlags.length;
  if (!merchant && !bell && !routes && !demo && !restart && !wrongIssuer && !ledgerAudit && !mixedAudit && !pilotChecks && !circle && args.length &&
      (args.length !== 2 || args[0] !== "--verify" || !hash || !/^[0-9a-f]{64}$/.test(hash))) {
    throw new ProbeError("Expected --bell, --verify <hash>, --worker-restart, --wrong-issuer, --pilot-checks, --mixed-audit, --paired-audit, --routes, --shift-audit, or --live-demo with optional --step, --serve, --wrong-issuer, --audit or --circle-usdc");
  }
  stage = "local public reference";
  const expected = args[0] === "--verify" && hash ? await publicReference(hash) : undefined;
  stage = "RPC getNetwork";
  const network = await rpc<{ passphrase: string }>("getNetwork");
  stage = "Horizon network";
  const root = await request<{ network_passphrase: string }>(horizon);
  const passphrase = requireTestnet(network.passphrase, root.network_passphrase);

  if(merchant){
    if((await rpc<{protocolVersion:number}>("getNetwork")).protocolVersion<30)throw Error("PROTOCOL_REQUIRED");
    const {runMerchant}=await import("./merchant-contract.ts");
    return runMerchant({fund,loadAccount,submitOnce,confirmed,output:composeOutput});
  }
  if (bell) {
    if ((await rpc<{protocolVersion:number}>("getNetwork")).protocolVersion < 30) throw Error("PROTOCOL_REQUIRED");
    const { runBell } = await import("./bell.ts");
    return runBell({fund, loadAccount, submitOnce, confirmed, output:composeOutput},wooBell);
  }
  if (routes) {
    // All destinations are fresh, disposable Testnet identifiers. No application contract is deployed.
    const payer=Keypair.random(), recipient=Keypair.random();
    const [account]=await Promise.all([fund(payer.publicKey()),fund(recipient.publicKey())]);
    const options={fee:BASE_FEE,networkPassphrase:Networks.TESTNET};
    const dir=new URL("routes/"+randomUUID()+"/",composeOutput);
    const suffix=Buffer.alloc(8);
    suffix.writeBigUInt64BE(1042n);
    const m=Address.muxedAccount(Buffer.concat([recipient.rawPublicKey(),suffix])).toString();
    const w=Address.muxedContract(Buffer.concat([randomBytes(32),suffix]));
    const native=Asset.native();
    async function record(tx:Transaction|FeeBumpTransaction,name:string) {
      const hash=hashOf(tx);
      await writePublicFixture(new URL(name+".json",dir),{hash,network:"TESTNET"});
      console.log("Testnet",name,hash);
      await submitOnce(tx);
      await confirmed(hash);
    }
    const inner=new TransactionBuilder(account,options)
      .addOperation(Operation.payment({destination:m,asset:native,amount:"2"}))
      .addOperation(Operation.pathPaymentStrictReceive({destination:recipient.publicKey(),sendAsset:native,sendMax:"2",destAsset:native,destAmount:"1"}))
      .addOperation(Operation.pathPaymentStrictSend({destination:recipient.publicKey(),sendAsset:native,sendAmount:"3",destAsset:native,destMin:"2"}))
      .addMemo(Memo.text("shop1042")).setTimeout(90).build();
    inner.sign(payer);
    const wrapper=TransactionBuilder.buildFeeBumpTransaction(recipient,"200",inner,Networks.TESTNET);
    wrapper.sign(recipient);
    await record(wrapper,"fee");
    stage="W route";
    const sac=new Contract(native.contractId(Networks.TESTNET));
    const deposit=new TransactionBuilder(await loadAccount(payer.publicKey()),options)
      .addOperation(sac.call("transfer",Address.fromString(payer.publicKey()).toScVal(),w.toScVal(),
        nativeToScVal(10000000n,{type:"i128"}))).setTimeout(90).build();
    const prepared=await new stellarRpc.Server(rpcUrl).prepareTransaction(deposit);
    prepared.sign(payer);
    await record(prepared,"deposit");
    console.log("Routes confirmed",m,w.toString());
    return;
  }
  if (mixedAudit) {
    stage = "Classic and SAC Circle USDC demo";
    const { runMixedAuditDemo } = await import("./mixed-audit-demo.ts");
    return runMixedAuditDemo({ fund, loadAccount, submitOnce, confirmed, output: composeOutput }, paired, shift);
  }
  if (circle || pilotChecks) {
    stage = circle ? "Circle Testnet USDC" : "Testnet coverage and allocation checks";
    const { runCircleDemo, runPilotChecks } = await import("./pilot-live.ts");
    const verifyPayment = (payment: ProbePayment) => verify(payment, passphrase, false);
    return circle ? runCircleDemo(setupCircle, verifyPayment, composeOutput)
      : runPilotChecks(setupDemo, verifyPayment, composeOutput, args[1] === "--portfolio-only");
  }
  if (ledgerAudit) {
    stage = "Ledger Audit demo";
    const { runLedgerAuditDemo } = await import("./audit-demo.ts");
    return runLedgerAuditDemo(setupDemo, expected => verify(expected, passphrase), composeOutput);
  }
  if (demo) {
    const { runLiveDemo } = await import("./live-demo.ts");
    return runLiveDemo({
      step: demoFlags.includes("--step"), serve: demoFlags.includes("--serve"),
      wrongIssuer: demoFlags.includes("--wrong-issuer"), setupDemo,
      verify: expected => verify(expected, passphrase)
    });
  }
  if (restart) {
    const { proveWorkerRestart } = await import("./worker-restart.ts");
    return proveWorkerRestart(sendPayment, expected => verify(expected, passphrase));
  }
  if (wrongIssuer) return proveWrongIssuer(passphrase);
  if (expected) return verify(expected, passphrase, false);
  return verify(await sendPayment(), passphrase);
}

export async function testShop(before:(account:string)=>Promise<string>,after:(hash:string)=>Promise<void>,second=false) {
  if(!/^ssa-woo-[a-f0-9]{12}$/.test(process.env.COMPOSE_PROJECT_NAME??""))throw Error("DISPOSABLE_SHOP_REQUIRED");
  const network=await rpc<{passphrase:string}>("getNetwork");
  requireTestnet(network.passphrase,(await request<{network_passphrase:string}>(horizon)).network_passphrase);
  const {runMixedAuditDemo}=await import("./mixed-audit-demo.ts");
  return runMixedAuditDemo({fund,loadAccount,submitOnce,confirmed,output:composeOutput},false,false,{before,after,second});
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) main().catch(error => {
  // Never emit network bodies, SDK internals, envelopes or signing material.
  const status = (error as { status?: unknown } | null)?.status;
  const reason = typeof status === "number" && Number.isInteger(status) && status >= 400 && status < 600
    ? "API HTTP " + status
    : error instanceof ProbeError || (error instanceof Error && /^[A-Z_]+$/.test(error.message))
    ? error.message : error instanceof Error ? error.name : "Unknown error";
  console.error("Testnet probe stopped at " + stage + ": " + reason);
  process.exitCode = 1;
});
