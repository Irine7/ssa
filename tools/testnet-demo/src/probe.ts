import { randomBytes } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { captureV1 } from "@ssa/contracts/replay";
import {
  Account, Asset, BASE_FEE, Keypair, Memo, Networks, Operation, TransactionBuilder,
  type Transaction
} from "@stellar/stellar-sdk";
import { requireTestnet, validAccount, verifyProbe, type DemoAmount, type ProbePayment, type Receipt } from "@ssa/stellar";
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
        (expected.amount !== undefined && expected.amount !== "60.0000000" && expected.amount !== "40.0000000")) {
      throw new ProbeError("Invalid local reference");
    }
    return expected;
  }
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
  await request(friendbot + "/?addr=" + g);
  return loadAccount(g);
}

function hashOf(tx: Transaction) {
  return Buffer.from(tx.hash()).toString("hex");
}

async function submitOnce(tx: Transaction) {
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

async function setupDemo() {
  const a = Keypair.random();
  const p = Keypair.random();
  const m = Keypair.random();
  const issuer = a.publicKey(), payer = p.publicKey(), merchant = m.publicKey();
  if (new Set([issuer, payer, merchant]).size !== 3) throw new ProbeError("Account collision");
  const asset = new Asset("SSAUSD", issuer);
  const issuerAccount = await fund(issuer);
  await fund(payer);
  await fund(merchant);

  // The issuer pays the setup fee. Only its sequence changes in this atomic setup.
  const options = { fee: BASE_FEE, networkPassphrase: Networks.TESTNET };
  stage = "setup";
  const setup = new TransactionBuilder(issuerAccount, options)
    .addOperation(Operation.changeTrust({ source: payer, asset }))
    .addOperation(Operation.changeTrust({ source: merchant, asset }))
    .addOperation(Operation.payment({ destination: payer, asset, amount: "1000" }))
    .setTimeout(90).build();
  setup.sign(a, p, m);
  await submitOnce(setup);
  await confirmed(hashOf(setup));
  console.log("Setup confirmed on Testnet.");

  async function send(amount: DemoAmount, memo: string) {
    const payerAccount = await loadAccount(payer);
    stage = "payment";
    const payment = new TransactionBuilder(payerAccount, options)
      .addMemo(Memo.text(memo))
      .addOperation(Operation.payment({ destination: merchant, asset, amount }))
      .setTimeout(90).build();
    payment.sign(p);
    const hash = hashOf(payment);
    const expected: ProbePayment = { hash, issuer, payer, merchant, memo, amount };
    const pending = process.env.SSA_CAPTURE_DIR ? composePending : localPending;
    await writePublicFixture(new URL(hash + ".json", pending), expected);
    console.log("Read-only verification: pnpm testnet:probe --verify " + hash);
    await submitOnce(payment);
    return expected;
  }

  return { issuer, payer, merchant, send };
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
      row.asset_code !== "SSAUSD" || row.asset_issuer !== expected.issuer) {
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

async function main() {
  const args = process.argv.slice(2);
  const hash = args[1];
  const restart = args.length === 1 && args[0] === "--worker-restart";
  const demoFlags = args.slice(1);
  const demo = args[0] === "--live-demo" && demoFlags.every(flag => flag === "--step" || flag === "--serve") &&
    new Set(demoFlags).size === demoFlags.length;
  if (!demo && !restart && args.length && (args.length !== 2 || args[0] !== "--verify" || !hash || !/^[0-9a-f]{64}$/.test(hash))) {
    throw new ProbeError("Expected no arguments, --verify <hash>, or --live-demo [--step] [--serve]");
  }
  stage = "local public reference";
  const expected = args[0] === "--verify" && hash ? await publicReference(hash) : undefined;
  stage = "RPC getNetwork";
  const network = await rpc<{ passphrase: string }>("getNetwork");
  stage = "Horizon network";
  const root = await request<{ network_passphrase: string }>(horizon);
  const passphrase = requireTestnet(network.passphrase, root.network_passphrase);

  if (demo) {
    const { runLiveDemo } = await import("./live-demo.ts");
    return runLiveDemo({
      step: demoFlags.includes("--step"), serve: demoFlags.includes("--serve"), setupDemo,
      verify: expected => verify(expected, passphrase)
    });
  }
  if (restart) {
    const { proveWorkerRestart } = await import("./worker-restart.ts");
    return proveWorkerRestart(sendPayment, expected => verify(expected, passphrase));
  }
  if (expected) return verify(expected, passphrase, false);
  return verify(await sendPayment(), passphrase);
}

main().catch(error => {
  // Never emit network bodies, SDK internals, envelopes or signing material.
  const status = (error as { status?: unknown } | null)?.status;
  const reason = typeof status === "number" && Number.isInteger(status) && status >= 400 && status < 600
    ? "API HTTP " + status
    : error instanceof ProbeError || (error instanceof Error && /^[A-Z_]+$/.test(error.message))
    ? error.message : error instanceof Error ? error.name : "Unknown error";
  console.error("Testnet probe stopped at " + stage + ": " + reason);
  process.exitCode = 1;
});
