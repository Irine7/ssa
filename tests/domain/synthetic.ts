import {
  parseAmount, type Payment, type PaymentIntent, type Success
} from "../../packages/domain/src/index.ts";

export const epoch = Date.parse("2026-12-17T12:00:00Z") / 1000;

export function sale(runId: string): PaymentIntent {
  return {
    runId, mode: "SYNTHETIC", id: "order", externalId: "SALE-1042",
    destination: "M", asset: { code: "SSAUSD", issuer: "A" },
    expectedUnits: parseAmount("100"), memo: "f9345d8f6e9419ff1c0b3921",
    createdAt: epoch, dueAt: epoch + 100
  };
}

export function payment(amount: string, changes: Partial<Payment> = {}): Payment {
  return {
    kind: "payment", destination: "M", asset: { code: "SSAUSD", issuer: "A" },
    units: parseAmount(amount), ...changes
  };
}

export function success(
  runId: string, hash: string, t: number, operations: Success["operations"], changes: Partial<Success> = {}
): Success {
  return {
    runId, mode: "SYNTHETIC", network: "testnet", hash, envelopeHash: hash,
    status: "SUCCESS", source: "P", envelopeType: "classic",
    memo: { type: "text", value: "f9345d8f6e9419ff1c0b3921" },
    ledger: 1000 + t, ledgerClosedAt: epoch + t, applicationOrder: 1, operations, ...changes
  };
}
