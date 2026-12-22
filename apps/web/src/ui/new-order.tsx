"use client";
import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as v1 from "@ssa/contracts/v1";
import { href, message, modeLabel, post, runPath, type Run } from "./api.ts";
import { ErrorState } from "./shared.tsx";

export function NewOrder({ run }: { run: Run }) {
  const router = useRouter();
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [defaultDue] = useState(() => new Date(Date.now() + 3600000).toISOString().slice(0, 16));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const date = String(values.get("dueAt"));
    const parsed = v1.createOrder.safeParse({
      externalId: values.get("externalId"), amount: values.get("amount"),
      dueAt: date.length === 16 ? date + ":00Z" : date + "Z"
    });
    if (!parsed.success) {
      setFailure("Enter an ASCII order ID, a positive decimal amount and a valid UTC deadline.");
      return;
    }
    const fingerprint = JSON.stringify(parsed.data);
    if (!attempt.current || attempt.current.fingerprint !== fingerprint) {
      attempt.current = { fingerprint, key: crypto.randomUUID() };
    }
    setFailure("");
    setBusy(true);
    try {
      const result = await post(runPath(run.id) + "/intents", v1.instruction, parsed.data, attempt.current.key);
      router.push(href("/orders/" + result.id, run.id));
    } catch (error) {
      setFailure(message(error));
      setBusy(false);
    }
  }

  return <>
    <div className="page-heading"><div><p className="eyebrow">{modeLabel[run.mode]}</p><h1>Create order</h1>
      <p>Set the expected amount and the payment deadline for this run.</p></div></div>
    {run.mode === "RECORDED_TESTNET" ? <div className="notice" role="status">Recorded orders are read-only.</div> :
      <div className="form-grid">
        <form className="panel order-form" onSubmit={submit} aria-label="Create order">
          <h2>Order details</h2>
          {failure && <ErrorState text={failure} />}
          <label htmlFor="external-id">External ID</label>
          <input id="external-id" name="externalId" autoComplete="off" placeholder="SALE-1042"
            pattern="[A-Za-z0-9._\-]{1,64}" maxLength={64} required aria-describedby="external-hint" />
          <small id="external-hint">Letters, numbers, periods, underscores and hyphens.</small>
          <label htmlFor="order-amount">Expected amount</label>
          <div className="amount-entry"><input id="order-amount" name="amount" inputMode="decimal" placeholder="100.0000000"
            maxLength={20} required aria-describedby="amount-hint" /><span>{run.asset.code}</span></div>
          <small id="amount-hint">Use a positive decimal amount with up to 7 decimal places.</small>
          <label htmlFor="due-at">Deadline (UTC)</label>
          <input id="due-at" type="datetime-local" name="dueAt" defaultValue={defaultDue} required />
          <div className="actions">
            <button type="submit" className="button primary" disabled={busy}>{busy ? "Creating…" : "Create order"}</button>
            <Link href={href("/orders", run.id)}>Cancel</Link>
          </div>
        </form>
        <section className="panel detail-panel">
          <h2>Payment asset</h2>
          <dl className="facts">
            <div><dt>Network</dt><dd>Stellar Testnet</dd></div>
            <div><dt>Asset</dt><dd>{run.asset.code} · {run.asset.code === "USDC" ? "Circle Testnet, no real-world value" : "Testnet demo asset"}</dd></div>
            <div><dt>Issuer</dt><dd><code>{run.asset.issuer}</code></dd></div>
            <div><dt>Destination</dt><dd><code>{run.destination}</code></dd></div>
          </dl>
          <p className="muted">SSA assigns the text memo when you create the order. Payments without it require review.</p>
        </section>
      </div>}
  </>;
}
