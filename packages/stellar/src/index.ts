import { Keypair, Networks, Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import { decodeTestnetReceipt, validAccount } from "./decoder.ts";

export { decodeTestnetReceipt, requireTestnet, validAccount } from "./decoder.ts";

export type DemoAmount = "60.0000000" | "40.0000000" | "20.0000000";
export type ProbeAmount = DemoAmount | "100.0000000" | "6.0000000" | "4.0000000" | "2.0000000";

export type ProbePayment = {
  hash: string;
  issuer: string;
  payer: string;
  merchant: string;
  memo: string;
  amount?: ProbeAmount;
  code?: "USDC";
};

// Public RPC fields kept for offline verification.
export type Receipt = {
  status: string;
  txHash: string;
  ledger: number;
  applicationOrder: number;
  createdAt: string;
  feeBump: boolean;
  envelopeXdr: string;
};

export function verifyProbe(expected: ProbePayment, receipt: Receipt, passphrase: string) {
  const { hash, issuer, payer, merchant, memo, amount = "60.0000000", code = "SSAUSD" } = expected;
  const allowedAmounts = expected.code ? ["6.0000000", "4.0000000", "2.0000000"]
    : ["60.0000000", "40.0000000", "20.0000000", "100.0000000"];
  const expectedUnits = allowedAmounts.includes(amount) ? BigInt(amount.replace(".", "")) : null;
  const tx = decodeTestnetReceipt(passphrase, hash, receipt);
  if (tx.status === "UNVERIFIED") throw new Error(tx.reason);
  if (tx.status === "FAILED" || tx.status === "NOT_FOUND") throw new Error("UNVERIFIED");
  if (tx.status !== "SUCCESS") throw new Error(tx.status);
  if (tx.envelopeType !== "classic" || tx.operations.length !== 1) throw new Error("UNSUPPORTED");

  const addresses = [issuer, payer, merchant];
  if (new Set(addresses).size !== 3 || !addresses.every(validAccount)) throw new Error("INVALID_ACCOUNT");
  const op = tx.operations[0];
  if (op?.kind !== "payment" || tx.source !== payer || op.source !== payer ||
      op.destination !== merchant || op.asset.code !== code ||
      op.asset.issuer !== issuer || op.units !== expectedUnits) {
    throw new Error("PAYMENT_MISMATCH");
  }
  if (tx.memo?.type !== "text" || !/^[0-9a-f]{24}$/.test(memo) || tx.memo.value !== memo) {
    throw new Error("MEMO_MISMATCH");
  }
  return {
    hash: tx.hash, ledger: tx.ledger, applicationOrder: tx.applicationOrder,
    ledgerClosedAt: tx.ledgerClosedAt, opIndex: 0, amount,
    code: op.asset.code, issuer, payer, merchant
  };
}

export function verifyRecordedPayment(expected: ProbePayment, receipt: Receipt) {
  const operation = verifyProbe(expected, receipt, Networks.TESTNET);
  const tx = TransactionBuilder.fromXdr(receipt.envelopeXdr, Networks.TESTNET);
  const payer = Keypair.fromPublicKey(expected.payer);
  if (!(tx instanceof Transaction) || !tx.signatures.some(s => payer.verify(tx.hash(), s.signature))) {
    throw new Error("INVALID_PAYER_SIGNATURE");
  }
  const event = decodeTestnetReceipt(Networks.TESTNET, expected.hash, receipt);
  if (event.status !== "SUCCESS") throw new Error("INVALID_RECORDED_RECEIPT");
  return { event, operation };
}
