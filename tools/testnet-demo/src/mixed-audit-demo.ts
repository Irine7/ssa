import { randomBytes } from "node:crypto";
import { circleTestnetUsdc } from "@ssa/contracts/v1";
import { Account, Address, Asset, BASE_FEE, Contract, Keypair, Memo, Networks, Operation, TransactionBuilder,
  nativeToScVal, rpc, type Transaction } from "@stellar/stellar-sdk";
import { writePublicFixture } from "./public-fixture.ts";

export type Services = {
  fund: (address: string) => Promise<Account>;
  loadAccount: (address: string) => Promise<Account>;
  submitOnce: (transaction: Transaction) => Promise<void>;
  confirmed: (hash: string) => Promise<{ txHash: string; ledger: number; createdAt: string }>;
  output: URL;
};

export async function runMixedAuditDemo({ fund, loadAccount, submitOnce, confirmed, output }: Services, paired = false, shift = false,
  shop?: {second:boolean; before:(account:string)=>Promise<string>; after:(hash:string)=>Promise<void>}) {
  const payer = Keypair.random();
  const merchant = Keypair.random();
  const payerAddress = payer.publicKey();
  const account = merchant.publicKey();
  const asset = new Asset(circleTestnetUsdc.code, circleTestnetUsdc.issuer);
  const sac = new Contract(asset.contractId(Networks.TESTNET));
  const rpcServer = new rpc.Server("https://soroban-testnet.stellar.org");
  const options = { fee: BASE_FEE, networkPassphrase: Networks.TESTNET };
  const memo = randomBytes(12).toString("hex");
  const capture = new URL(`${shift ? "shift" : paired ? "paired" : "mixed"}-audit/${memo}/`, output);

  function muxedAddress(id: bigint) {
    const suffix = Buffer.alloc(8);
    suffix.writeBigUInt64BE(id);
    return Address.muxedAccount(Buffer.concat([merchant.rawPublicKey(), suffix]));
  }
  const route = muxedAddress(1042n);
  const wrongRoute = muxedAddress(1043n);
  const terms = { orderId: paired ? "SALE-2042" : "SALE-1042", account, memo,
    sacDestination: route.toString(), expectedUnits: paired ? "200000000" : "1000000000" };
  const target = paired ? "20" : "121";

  async function send(tx: Transaction, label: string, ...signers: Keypair[]) {
    tx.sign(...signers);
    const hash = Buffer.from(tx.hash()).toString("hex");
    await writePublicFixture(new URL(`${label}.json`, capture), { hash, network: "TESTNET" });
    console.log("Pending Testnet receipt", label, hash);
    await submitOnce(tx);
    return confirmed(hash);
  }

  const [payerAccount] = await Promise.all([fund(payerAddress), fund(account)]);
  const setup = new TransactionBuilder(payerAccount, options)
    .addOperation(Operation.changeTrust({ asset }))
    .addOperation(Operation.changeTrust({ source: account, asset })).setTimeout(90).build();
  await send(setup, "trustlines", payer, merchant);
  const quote = new URL("https://horizon-testnet.stellar.org/paths/strict-receive");
  quote.search = new URLSearchParams({ source_assets: "native", destination_asset_type: "credit_alphanum4",
    destination_asset_code: asset.code, destination_asset_issuer: circleTestnetUsdc.issuer,
    destination_amount: target }).toString();
  const response = await fetch(quote, { redirect: "error", signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error("CIRCLE_TESTNET_QUOTE_UNAVAILABLE");
  const quotes = (await response.json())?._embedded?.records as { source_amount: string; path: unknown[] }[] | undefined;
  if (!quotes?.some(row => row.path.length === 0 && Number(row.source_amount) > 0 && Number(row.source_amount) < 70)) {
    throw new Error("CIRCLE_TESTNET_QUOTE_EXCEEDS_BUDGET");
  }
  const funding = new TransactionBuilder(await loadAccount(payerAddress), options)
    .addOperation(Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: "70", destination: payerAddress,
      destAsset: asset, destAmount: target })).setTimeout(90).build();
  await send(funding, "funding", payer);
  if (shop) {
    const reference=await shop.before(account);
    if(!/^[a-f0-9]{24}$/.test(reference))throw Error("INVALID_STORE_REFERENCE");
    for(const amount of shop.second?["40","20","60"]:["60","40","20"]){
      const tx=new TransactionBuilder(await loadAccount(payerAddress),options).addMemo(Memo.text(reference))
        .addOperation(Operation.payment({destination:account,asset,amount})).setTimeout(90).build();
      const receipt=await send(tx,"store-"+amount,payer);
      await shop.after(receipt.txHash);
    }
    return;
  }
  if (shift) {
    const orders = ["100","10","9","3","100"].map((amount, i) => ({
      orderId: "SHOP-" + (301+i), account, memo: randomBytes(12).toString("hex"),
      sacDestination: muxedAddress(BigInt(301+i)).toString(), expectedUnits: String(BigInt(amount)*10_000_000n)
    }));
    await writePublicFixture(new URL("orders.json", capture), orders);
    const receipts = [];
    for (const [i, amounts] of [["100"],["5","5"],["7"],["4"]].entries()) {
      const builder = new TransactionBuilder(await loadAccount(payerAddress), options).addMemo(Memo.text(orders[i]!.memo));
      for (const amount of amounts) builder.addOperation(Operation.payment({destination:account, asset, amount}));
      const {txHash,ledger} = await send(builder.setTimeout(90).build(), "order-"+i, payer);
      receipts.push({txHash,ledger});
    }
    await writePublicFixture(new URL("run.json", capture), {orders, receipts});
    console.log("Shift confirmed", memo, receipts);
    return;
  }
  await writePublicFixture(new URL("order.json", capture), terms);

  if (paired) {
    const tx = new TransactionBuilder(await loadAccount(payerAddress), options).addMemo(Memo.text(memo))
      .addOperation(Operation.payment({ destination: account, asset, amount: "10" }))
      .addOperation(Operation.payment({ destination: account, asset, amount: "10" })).setTimeout(90).build();
    const pair = await send(tx, "classic-pair", payer);
    await writePublicFixture(new URL("run.json", capture), { terms, pair });
    console.log("Paired Circle USDC payments confirmed", memo, pair.ledger);
    return;
  }

  const classic = new TransactionBuilder(await loadAccount(payerAddress), options).addMemo(Memo.text(memo))
    .addOperation(Operation.payment({ destination: account, asset, amount: "60" })).setTimeout(90).build();
  const first = await send(classic, "classic-60", payer);
  async function sendSac(destination: Address, units: bigint, label: string) {
    const tx = new TransactionBuilder(await loadAccount(payerAddress), options)
      .addOperation(sac.call("transfer", Address.fromString(payerAddress).toScVal(), destination.toScVal(),
        nativeToScVal(units, { type: "i128" }))).setTimeout(90).build();
    const prepared = await rpcServer.prepareTransaction(tx);
    return send(prepared, label, payer);
  }
  const second = await sendSac(route, 400_000_000n, "sac-40");
  const omitted = await sendSac(route, 200_000_000n, "sac-20");
  const excluded = await sendSac(wrongRoute, 10_000_000n, "wrong-reference-1");
  const run = { terms, first, second, omitted, excluded };
  await writePublicFixture(new URL("run.json", capture), run);
  console.log("Mixed Circle USDC payments confirmed", memo, first.ledger, second.ledger, omitted.ledger, excluded.ledger);
}
