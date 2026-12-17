import { readdirSync, readFileSync } from "node:fs";
import {
  Account, Asset, BASE_FEE, Keypair, Memo, Networks, Operation, StrKey, TransactionBuilder
} from "@stellar/stellar-sdk";
import { expect, test } from "vitest";
import { verifyProbe } from "./index.ts";

test("SYNTHETIC unsigned XDR checks hash, RPC status, memo bytes and seconds", () => {
  const account = (n: number) => StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(n));
  const issuer = account(1), payer = account(2), merchant = account(3);
  const memo = "f9345d8f6e9419ff1c0b3921";
  const tx = new TransactionBuilder(new Account(payer, "1"), {
    fee: BASE_FEE, networkPassphrase: Networks.TESTNET
  }).addMemo(Memo.text(memo)).addOperation(Operation.payment({
    asset: new Asset("SSAUSD", issuer), destination: merchant, amount: "60"
  })).setTimeout(60).build();
  const hash = Buffer.from(tx.hash()).toString("hex");
  const expected = { hash, issuer, payer, merchant, memo };
  const receipt = {
    status: "SUCCESS", txHash: hash, ledger: 5, applicationOrder: 1,
    createdAt: "1797510000", feeBump: false, envelopeXdr: tx.toXDR()
  };
  expect(verifyProbe(expected, receipt, Networks.TESTNET)).toMatchObject({
    hash, ledgerClosedAt: 1797510000, amount: "60.0000000", opIndex: 0
  });
  const other = "0".repeat(64);
  expect(() => verifyProbe({ ...expected, hash: other }, { ...receipt, txHash: other }, Networks.TESTNET)).toThrow("HASH_MISMATCH");
  expect(() => verifyProbe(expected, { ...receipt, status: "FAILED" }, Networks.TESTNET)).toThrow("UNVERIFIED");
  expect(() => verifyProbe(expected, { ...receipt, createdAt: "1797510000000" }, Networks.TESTNET)).toThrow("INVALID_LEDGER");
  expect(() => verifyProbe({ ...expected, memo: "1".repeat(24) }, receipt, Networks.TESTNET)).toThrow("MEMO_MISMATCH");
});

const directory = new URL("../../../fixtures/recorded/", import.meta.url);
const files = readdirSync(directory).filter(name => /^[a-f0-9]{64}\.json$/.test(name));
expect(files).toContain("297128ee37a933909996e2ebabe88d84f1ff2fdd24e29c1c3228adb9673e1d39.json");
for (const file of files) {
  test("RECORDED_TESTNET offline decoder " + file, () => {
    const data = JSON.parse(readFileSync(new URL(file, directory), "utf8"));
    expect(data.mode).toBe("RECORDED_TESTNET");
    expect(data.network).toBe("testnet");
    expect(data.expected.hash + ".json").toBe(file);
    expect(verifyProbe(data.expected, data.receipt, Networks.TESTNET)).toEqual(data.operation);
    const tx = TransactionBuilder.fromXDR(data.receipt.envelopeXdr, Networks.TESTNET);
    const payer = Keypair.fromPublicKey(data.expected.payer);
    expect(tx.signatures.some(s => payer.verify(tx.hash(), s.signature))).toBe(true);
  });
}
