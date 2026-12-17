import { readFileSync } from "node:fs";
import {
  Account, Asset, BASE_FEE, Memo, MuxedAccount, Networks, Operation, SorobanDataBuilder,
  StrKey, TransactionBuilder, FeeBumpTransaction, type Transaction
} from "@stellar/stellar-sdk";
import { expect, test } from "vitest";
import { match, reduce, type PaymentIntent } from "../../domain/src/index.ts";
import { decodeTestnetReceipt, requireTestnet, type ProbePayment, type Receipt } from "./index.ts";

const address = (n: number) => StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(n));
const [merchant, issuer, payer, other] = [address(1), address(2), address(3), address(4)] as const;
const createdAt = 1_797_508_800;
const testnet = Networks.TESTNET;
const intent: PaymentIntent = {
  runId: "xdr-test", mode: "SYNTHETIC", id: "order", externalId: "SALE-1042",
  destination: merchant, asset: { code: "SSAUSD", issuer }, memo: "f9345d8f6e9419ff1c0b3921",
  expectedUnits: 1_000_000_000n, createdAt, dueAt: createdAt + 100
};
const scope = { runId: intent.runId, mode: intent.mode };
const asset = new Asset("SSAUSD", issuer);

function builder(sequence = "1", source: Account | MuxedAccount = new Account(payer, sequence), passphrase: string = testnet) {
  return new TransactionBuilder(source, {
    fee: BASE_FEE, networkPassphrase: passphrase, timebounds: { minTime: 0, maxTime: createdAt + 400 }
  });
}

function payment(amount = "100", overrides: Partial<Parameters<typeof Operation.payment>[0]> = {}) {
  return Operation.payment({ destination: merchant, asset, amount, ...overrides });
}

function envelope(operations: ReturnType<typeof payment>[], sequence = "1", memo: Memo = Memo.text(intent.memo)) {
  const tx = builder(sequence).addMemo(memo);
  for (const op of operations) tx.addOperation(op);
  return tx.build();
}

function receipt(tx: Transaction | FeeBumpTransaction, elapsed = 1): Receipt {
  return {
    status: "SUCCESS", txHash: Buffer.from(tx.hash()).toString("hex"), envelopeXdr: tx.toXdr(),
    ledger: 100 + elapsed, applicationOrder: 1, createdAt: String(createdAt + elapsed),
    feeBump: tx instanceof FeeBumpTransaction
  };
}

function decode(result: Receipt) {
  return { ...scope, ...decodeTestnetReceipt(testnet, result.txHash, result) };
}

test("T06 distinguishes asset, destination and memo issues from real XDR fields", () => {
  const cases = [
    [envelope([payment("100", { asset: new Asset("OTHER", issuer) })], "1"), "WRONG_ASSET"],
    [envelope([payment("100", { destination: other })], "2"), "WRONG_DESTINATION"],
    [envelope([payment()], "3", Memo.text(intent.memo.toUpperCase())), "UNKNOWN_MEMO"],
    [envelope([payment()], "4", Memo.none()), "MISSING_MEMO"]
  ] as const;
  const events = cases.map(([tx, expected], index) => {
    const event = decode(receipt(tx, index + 1));
    expect(match(intent, event, createdAt + 5).outcome).toBe(expected);
    return event;
  });
  expect(reduce(intent, { rulesVersion: "v1", coverage: "READY", asOf: createdAt + 5, events }))
    .toMatchObject({ amountState: "UNPAID", allocations: [], openReasons: ["WRONG_ASSET"] });
});

test("T07 a failed envelope and an absent receipt cannot credit a payment", () => {
  const failed = receipt(envelope([payment()], "1"));
  const valid = receipt(envelope([payment()], "2"), 2);
  const a = decode({ ...failed, status: "FAILED" });
  const b = { ...scope, ...decodeTestnetReceipt(testnet, valid.txHash, {
    status: "NOT_FOUND", txHash: valid.txHash, ledger: 0, applicationOrder: 0, createdAt: "0", feeBump: false
  }) };
  const events = [a, b, decode(valid)];
  expect(events.map(event => match(intent, event, createdAt + 3).outcome))
    .toEqual(["FAILED", "NOT_FOUND", "ACCEPTED"]);
  const at = { rulesVersion: "v1", coverage: "READY", asOf: createdAt + 3 } as const;
  expect(reduce(intent, { ...at, events: events.slice(0, 2) }).allocations).toHaveLength(0);
  expect(reduce(intent, { ...at, events })).toMatchObject({ amountState: "EXACT", receivedUnits: 1_000_000_000n });
});

test("T08 two payments retain their original operation indices and add exactly", () => {
  const event = decode(receipt(envelope([payment("60"), payment("40")])));
  const state = reduce(intent, { rulesVersion: "v1", coverage: "READY", asOf: createdAt + 2, events: [event] });
  expect(state.allocations.map(op => [op.opIndex, op.units])).toEqual([[0, 600_000_000n], [1, 400_000_000n]]);
  expect(state.amountState).toBe("EXACT");
});

test("T09 reversing delivery order preserves ledger order and settlement", () => {
  const first = decode(receipt(envelope([payment("60")], "1"), 1));
  const later = decode(receipt(envelope([payment("40")], "2"), 2));
  const at = { rulesVersion: "v1", coverage: "READY", asOf: createdAt + 3 } as const;
  const reversed = reduce(intent, { ...at, events: [later, first] });
  expect(reversed.allocations).toEqual(reduce(intent, { ...at, events: [first, later] }).allocations);
  expect(reversed.allocations.map(op => op.hash)).toEqual([first.hash, later.hash]);
  expect(reversed).toMatchObject({ receivedUnits: 1_000_000_000n, amountState: "EXACT" });
});

test("an explicit operation source overrides the transaction source without moving its index", () => {
  const tx = builder("1", new Account(merchant, "1")).addMemo(Memo.text(intent.memo))
    .addOperation(payment("5", { destination: other }))
    .addOperation(payment("100", { source: payer })).build();
  const result = match(intent, decode(receipt(tx)), createdAt + 2);
  expect(result.observations).toMatchObject([
    { source: merchant, opIndex: 0, disposition: "WRONG_DESTINATION" },
    { source: payer, opIndex: 1, disposition: "ACCEPTED" }
  ]);
});

test("the decoder keeps int64 amounts exact and identifies native XLM separately", () => {
  const event = decode(receipt(envelope([
    payment("922337203685.4775807"), payment("0.0000001", { asset: Asset.native() })
  ])));
  expect(event).toMatchObject({
    status: "SUCCESS", operations: [
      { units: 9_223_372_036_854_775_807n, asset: { code: "SSAUSD", issuer } },
      { units: 1n, asset: { code: "XLM", issuer: null } }
    ]
  });
  expect(match(intent, event, createdAt + 2).observations.map(op => op.disposition))
    .toEqual(["ACCEPTED", "WRONG_ASSET"]);
});

test("ledger close seconds set PRE_INTENT and the inclusive payment deadline", () => {
  const tx = envelope([payment()]);
  for (const [seconds, outcome, lateReceipt] of [
    [-1, "PRE_INTENT", false], [0, "ACCEPTED", false], [100, "ACCEPTED", false], [101, "ACCEPTED", true]
  ] as const) {
    const rpc = { ...receipt(tx, seconds), latestLedgerCloseTime: String(createdAt + 500) };
    const event = decode(rpc);
    expect(event).toMatchObject({ ledgerClosedAt: createdAt + seconds });
    const result = reduce(intent, { rulesVersion: "v1", coverage: "READY", asOf: createdAt + 500, events: [event] });
    expect(result).toMatchObject({ outcome, lateReceipt });
    expect(result.allocations).toHaveLength(outcome === "ACCEPTED" ? 1 : 0);
  }
  expect(decode({ ...receipt(tx), createdAt: String(createdAt * 1000) }))
    .toMatchObject({ status: "UNVERIFIED", reason: "INVALID_LEDGER" });
});

test("T19 unsupported envelopes and addresses cannot partially allocate payments", () => {
  const muxed = new MuxedAccount(new Account(payer, "1"), "10");
  const mixed = envelope([Operation.manageData({ name: "test", value: "value" }), payment()]);
  const wrapped = TransactionBuilder.buildFeeBumpTransaction(other, BASE_FEE, envelope([payment()]), testnet);
  const soroban = builder().setSorobanData(new SorobanDataBuilder().build())
    .addOperation(Operation.restoreFootprint({})).build();
  const cases = {
    mixed, wrapped, soroban,
    muxedSource: builder("1", muxed).addOperation(payment()).build(),
    muxedOperationSource: envelope([payment("10"), payment("90", { source: muxed.accountId() })]),
    muxedDestination: envelope([payment("100", { destination: muxed.accountId() })]),
    pathPayment: envelope([Operation.pathPaymentStrictSend({
      sendAsset: asset, sendAmount: "100", destination: merchant, destAsset: asset, destMin: "100", path: []
    })])
  };
  for (const [name, tx] of Object.entries(cases)) {
    const event = decode(receipt(tx));
    expect(event, name).toMatchObject({ status: "SUCCESS", envelopeType: "unsupported" });
    const result = reduce(intent, { rulesVersion: "v1", coverage: "READY", asOf: createdAt + 2, events: [event] });
    expect(result, name).toMatchObject({ outcome: "UNSUPPORTED", allocations: [], receivedUnits: 0n });
  }
  expect(match(intent, decode(receipt(mixed)), createdAt + 2).observations)
    .toMatchObject([{ opIndex: 1, disposition: "UNSUPPORTED" }]);
});

test("T19 Classic self-transfer and direct issuance are decoded but never allocated", () => {
  for (const [source, expected] of [[merchant, "SELF_TRANSFER"], [issuer, "DIRECT_ISSUANCE"]] as const) {
    const event = decode(receipt(envelope([payment("100", { source })])));
    expect(event).toMatchObject({ status: "SUCCESS", envelopeType: "classic" });
    const result = reduce(intent, { rulesVersion: "v1", coverage: "READY", asOf: createdAt + 2, events: [event] });
    expect(result).toMatchObject({ outcome: expected, allocations: [], receivedUnits: 0n });
  }
});

test("reject a wrong network, mismatched XDR hash and malformed receipt", () => {
  const rpc = receipt(envelope([payment()]));
  expect(decodeTestnetReceipt("different network", rpc.txHash, rpc).status).toBe("NETWORK_MISMATCH");
  const foreign = receipt(builder("1", new Account(payer, "1"), "different network").addOperation(payment()).build());
  expect(decode(foreign).status).toBe("HASH_MISMATCH");
  const different = receipt(envelope([payment("99")]));
  expect(decode({ ...rpc, envelopeXdr: different.envelopeXdr }).status).toBe("HASH_MISMATCH");
  expect(decode({ ...rpc, envelopeXdr: "AAAA" })).toMatchObject({ status: "UNVERIFIED", reason: "INVALID_XDR" });
  expect(decode({ ...rpc, envelopeXdr: rpc.envelopeXdr + "AAAA" }).status).toBe("UNVERIFIED");
  expect(decode({ ...rpc, feeBump: true }).status).toBe("UNVERIFIED");
  expect(decodeTestnetReceipt(testnet, rpc.txHash, { ...rpc, txHash: different.txHash }).status)
    .toBe("HASH_MISMATCH");
  expect(decodeTestnetReceipt(testnet, rpc.txHash, { status: "NOT_FOUND" }).status).toBe("UNVERIFIED");
});

test("RECORDED_TESTNET A02 passes Testnet validation and reconciles without changing provenance", () => {
  const data = JSON.parse(readFileSync(new URL(
    "../../../fixtures/recorded/297128ee37a933909996e2ebabe88d84f1ff2fdd24e29c1c3228adb9673e1d39.json",
    import.meta.url
  ), "utf8")) as { expected: ProbePayment; receipt: Receipt; mode: "RECORDED_TESTNET" };
  const { expected, receipt: rpc } = data;
  const passphrase = requireTestnet(testnet, testnet);
  const event = { runId: intent.runId, mode: data.mode, ...decodeTestnetReceipt(passphrase, expected.hash, rpc) };
  expect(event).toMatchObject({
    status: "SUCCESS", envelopeHash: expected.hash, ledger: 6299908, applicationOrder: 3,
    ledgerClosedAt: 1797523194,
    operations: [{ source: expected.payer, destination: expected.merchant, units: 600_000_000n }]
  });
  const order: PaymentIntent = {
    ...intent, mode: data.mode, memo: expected.memo, destination: expected.merchant,
    asset: { code: "SSAUSD", issuer: expected.issuer }, createdAt: 1797523193, dueAt: 1797523195
  };
  const input = { rulesVersion: "v1", coverage: "READY", asOf: 1797523194, events: [event] } as const;
  expect(reduce(order, input)).toMatchObject({
    amountState: "PARTIAL", allocations: [{ opIndex: 0 }], outstandingUnits: 400_000_000n
  });
  expect(reduce({ ...order, mode: "LIVE_TESTNET" }, input)).toMatchObject({ outcome: "UNVERIFIED", allocations: [] });
});
