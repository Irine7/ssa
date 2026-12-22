import { Networks, StrKey, Transaction, TransactionBuilder, xdr } from "@stellar/stellar-sdk/base";

export function validAccount(address: string) {
  return StrKey.isValidEd25519PublicKey(address);
}

export function requireTestnet(rpcPassphrase: unknown, horizonPassphrase: unknown) {
  if (rpcPassphrase !== Networks.TESTNET || horizonPassphrase !== Networks.TESTNET) {
    throw new Error("NETWORK_MISMATCH");
  }
  return Networks.TESTNET;
}

const hashPattern = /^[0-9a-f]{64}$/i;
const maxXdrLength = 256 * 1024;

function isUInt32(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
}

function parseEnvelope(value: unknown) {
  if (typeof value !== "string" || !value || value.length > maxXdrLength) return;
  const raw = atob(value);
  if (btoa(raw) !== value) return;
  const envelope = xdr.TransactionEnvelope.fromXdr(Uint8Array.from(raw, byte => byte.charCodeAt(0)));
  const transaction = TransactionBuilder.fromXdr(envelope, Networks.TESTNET);
  return { envelope, transaction };
}

function readMemo(tx: Transaction) {
  const memo = tx.memo;
  if (memo.type === "none") return null;
  if (memo.type === "text" && memo.value !== null) {
    // Decode the original bytes without trimming, case conversion or BOM removal.
    const value = typeof memo.value === "string" ? memo.value :
      new TextDecoder("utf-8", { ignoreBOM: true }).decode(memo.value);
    return { type: "text" as const, value };
  }
  return { type: "other" as const };
}

function readOperations(tx: Transaction) {
  const source = tx.source;
  return tx.tx.operations.map((op, index) => {
    const operation = tx.operations[index];
    if (op.body.type === "payment" && operation?.type === "payment") {
      const units = BigInt(op.body.value.amount.toString());
      const effectiveSource = operation.source ?? source;
      if (units > 0n && validAccount(effectiveSource) && validAccount(operation.destination)) {
        return {
          kind: "payment" as const, source: effectiveSource, destination: operation.destination,
          asset: { code: operation.asset.getCode(), issuer: operation.asset.getIssuer() ?? null }, units
        };
      }
    }
    return { kind: "unsupported" as const };
  });
}

// Callers supply the passphrase obtained from the configured provider and the raw
// result of getTransaction. Replay uses a trusted recorded Testnet fixture.
export function decodeTestnetReceipt(passphrase: unknown, requestedHash: string, receipt: unknown) {
  const identity = { network: "testnet", hash: requestedHash.toLowerCase() } as const;
  if (passphrase !== Networks.TESTNET) return { ...identity, status: "NETWORK_MISMATCH" as const };
  if (!hashPattern.test(requestedHash)) return { ...identity, status: "HASH_MISMATCH" as const };
  const unverified = (reason: "INVALID_RECEIPT" | "INVALID_LEDGER" | "INVALID_XDR") =>
    ({ ...identity, status: "UNVERIFIED" as const, reason });
  if (receipt === null || typeof receipt !== "object") return unverified("INVALID_RECEIPT");
  const { status, txHash, ledger, applicationOrder, createdAt, feeBump, envelopeXdr } =
    receipt as Record<string, unknown>;
  if (status !== "SUCCESS" && status !== "FAILED" && status !== "NOT_FOUND") {
    return unverified("INVALID_RECEIPT");
  }
  if (typeof txHash !== "string" || !hashPattern.test(txHash)) return unverified("INVALID_RECEIPT");
  if (txHash.toLowerCase() !== identity.hash) return { ...identity, status: "HASH_MISMATCH" as const };
  if (status !== "SUCCESS") return { ...identity, status } as const;

  // RPC timestamps are strings in Unix seconds. The upper bound also rejects
  // contemporary millisecond timestamps and stays within serializable UTC years.
  const ledgerClosedAt = typeof createdAt === "string" && /^[1-9][0-9]{0,11}$/.test(createdAt)
    ? Number(createdAt) : NaN;
  if (!isUInt32(ledger) || ledger === 0 || !isUInt32(applicationOrder) ||
      !Number.isSafeInteger(ledgerClosedAt) || ledgerClosedAt > 253402300799) {
    return unverified("INVALID_LEDGER");
  }
  try {
    const parsed = parseEnvelope(envelopeXdr);
    if (!parsed) return unverified("INVALID_XDR");
    const { transaction, envelope } = parsed;
    const envelopeHash = Array.from(transaction.hash(), byte => byte.toString(16).padStart(2, "0")).join("");
    if (envelopeHash !== identity.hash) return { ...identity, status: "HASH_MISMATCH" as const };

    const feeBumped = envelope.type === "envelopeTypeTxFeeBump";
    if (feeBump !== feeBumped) return unverified("INVALID_RECEIPT");
    const metadata = { ...identity, status: "SUCCESS" as const, envelopeHash, ledger, applicationOrder, ledgerClosedAt };
    if (!(transaction instanceof Transaction)) {
      return { ...metadata, envelopeType: "unsupported" as const, source: "", memo: null, operations: [] };
    }
    const source = transaction.source;
    const operations = readOperations(transaction);
    const soroban = envelope.type === "envelopeTypeTx" && envelope.value.tx.ext.type !== "v0";
    const supported = validAccount(source) && !soroban && operations.length > 0 &&
      operations.every(op => op.kind === "payment");
    return {
      ...metadata, envelopeType: supported ? "classic" as const : "unsupported" as const,
      source, memo: readMemo(transaction), operations
    };
  } catch {
    return unverified("INVALID_XDR");
  }
}
