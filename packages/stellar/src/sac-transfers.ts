import { Address, scValToNative, xdr } from "@stellar/stellar-sdk";
import { LedgerAuditError, readAuditEnvelope, type LedgerAuditTransaction } from "./ledger-audit.ts";

export function muxedDestination(address: Address) {
  const sc = address.toScAddress();
  if (sc.type === "scAddressTypeMuxedAccount") {
    return { base: Address.account(sc.value.ed25519.toBytes()).toString(), id: sc.value.id.toString() };
  }
  if (sc.type === "scAddressTypeMuxedContract") {
    return { base: Address.contract(sc.value.contractId.value).toString(), id: sc.value.id.toString() };
  }
  return { base: address.toString(), id: null };
}

export function auditedInvocation(tx: LedgerAuditTransaction) {
  const { transaction, feeBump } = readAuditEnvelope(tx.envelopeXdr);
  const operation = transaction.operations[0];
  if (tx.status !== "SUCCESS" || feeBump || transaction.operations.length !== 1 ||
      operation?.type !== "invokeHostFunction" || operation.func.type !== "hostFunctionTypeInvokeContract") return null;
  const { contractAddress, functionName, args } = operation.func.value;
  return { contract: Address.fromScAddress(contractAddress).toString(), method: functionName.toString(), args };
}

export function ledgerTransfers(tx: LedgerAuditTransaction) {
  if (tx.status !== "SUCCESS" || !tx.metaXdr) return [];
  const meta = xdr.TransactionMeta.fromXdr(tx.metaXdr, "base64");
  if (meta.type !== "v4") return [];
  return meta.value.operations.flatMap((operation, opIndex) => operation.events.flatMap((event, eventIndex) => {
    const { topics, data } = event.body.value;
    const [name, from, to] = topics;
    if (event.type.name !== "contract" || !event.contractId || name?.type !== "scvSymbol" ||
        scValToNative(name) !== "transfer" || from?.type !== "scvAddress" || to?.type !== "scvAddress") return [];
    const amount = data.type === "scvI128" ? data : data.type === "scvMap" ? data.value?.find(entry =>
      entry.key.type === "scvSymbol" && scValToNative(entry.key) === "amount")?.val : undefined;
    const id = data.type === "scvMap" ? data.value?.find(entry =>
      entry.key.type === "scvSymbol" && scValToNative(entry.key) === "to_muxed_id")?.val : undefined;
    if (amount?.type !== "scvI128" || (id && id.type !== "scvU64")) return [];
    return [{ opIndex, eventIndex, contract: Address.contract(event.contractId.toBytes()).toString(),
      source: Address.fromScVal(from).toString(), destination: Address.fromScVal(to).toString(),
      muxedId: id ? String(scValToNative(id)) : null, units: BigInt(scValToNative(amount)) }];
  }));
}

export function directSacTransfer(tx: LedgerAuditTransaction) {
  const invocation = auditedInvocation(tx);
  if (!invocation || invocation.method !== "transfer" || invocation.args.length !== 3) return null;
  const [from, to, amount] = invocation.args;
  if (from?.type !== "scvAddress" || to?.type !== "scvAddress" || amount?.type !== "scvI128") return null;
  const source = Address.fromScVal(from).toString();
  const address = Address.fromScVal(to);
  const { base, id } = muxedDestination(address);
  const units = BigInt(scValToNative(amount));
  const events = ledgerTransfers(tx).filter(event => event.contract === invocation.contract && event.opIndex === 0 &&
    event.source === source && event.destination === base && event.muxedId === id && event.units === units);
  if (events.length !== 1 || !events[0] || units <= 0n) throw new LedgerAuditError("CONTRACT_UNVERIFIED");
  return { ...events[0], address: address.toString() };
}
