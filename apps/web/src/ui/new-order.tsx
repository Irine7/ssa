"use client";
import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as v1 from "@ssa/contracts/v1";
import { href, message, modeLabel, post, runPath, type Run } from "./api.ts";
import { AssetCard } from "./settlement.tsx";
import { Copy, ErrorState } from "./shared.tsx";

function fillExample(event: KeyboardEvent<HTMLInputElement>, update: (value: string) => void) {
  const { value, placeholder } = event.currentTarget;
  if (event.key === "Tab" && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && value === "") {
    update(placeholder);
  }
}

export function NewOrder({ run }: { run: Run }) {
  const router = useRouter();
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);
  const [preview, setPreview] = useState<{ externalId: string; dueAt: string } | null>(null);
  const [externalId, setExternalId] = useState("");
  const [amount, setAmount] = useState("");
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
    if ((event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "preview") {
      setFailure("");
      setPreview(parsed.data);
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
      <div className="form-grid create-order-grid">
        <form className="panel order-form" onSubmit={submit} aria-label="Create order">
          {failure && <ErrorState text={failure} />}
          {preview && <>
            <div className="between"><h2>Order preview</h2><span className="pill state-unpaid">Draft</span></div>
            <dl className="facts">
              <div><dt>Order ID</dt><dd>{preview.externalId}</dd></div>
              <div><dt>Expected</dt><dd>{amount} {run.asset.code}</dd></div>
              <div><dt>Deadline (UTC)</dt><dd>{preview.dueAt}</dd></div>
            </dl>
          </>}
          <div className="order-fields" hidden={!!preview}>
            <h2>Order details</h2>
            <label htmlFor="external-id">External ID</label>
            <input id="external-id" name="externalId" autoComplete="off" placeholder="SALE-1042" value={externalId}
              onChange={event => setExternalId(event.target.value)} onKeyDown={event => fillExample(event, setExternalId)}
              pattern="[A-Za-z0-9._\-]{1,64}" maxLength={64} required aria-describedby="external-hint" />
            <small id="external-hint">Letters, numbers, periods, underscores and hyphens. Tab in an empty field uses the example.</small>
            <label htmlFor="order-amount">Expected amount</label>
            <div className="amount-entry"><input id="order-amount" name="amount" value={amount} inputMode="decimal" placeholder="100.0000000"
              onChange={event => setAmount(event.target.value)} onKeyDown={event => fillExample(event, setAmount)}
              maxLength={20} required aria-describedby="amount-hint" /><span>{run.asset.code}</span></div>
            <small id="amount-hint">Use a positive decimal amount with up to 7 decimal places. Tab in an empty field uses the example.</small>
            <label htmlFor="due-at">Deadline (UTC)</label>
            <input id="due-at" type="datetime-local" name="dueAt" defaultValue={defaultDue} required />
          </div>
          <div className="actions">
            {preview ? <button key="edit" className="button secondary" type="button" disabled={busy} onClick={() => setPreview(null)}>Edit</button>
              : <button key="preview" className="button secondary" type="submit" value="preview" disabled={busy}>Preview order</button>}
            <button type="submit" className="button primary" disabled={busy}>{busy ? "Creating…" : "Create order"}</button>
            <Link href={href("/orders", run.id)}>Cancel</Link>
          </div>
        </form>
        <aside className="order-sidebar" aria-label="Payment preview">
          <AssetCard asset={run.asset} preview value={/^\d+(\.\d{0,7})?$/.test(amount) ? amount : "0"} />
          <section className="panel detail-panel payment-asset">
            <div className="between">
              <h2>Payment asset</h2>
              <span className="muted">Stellar Testnet</span>
            </div>
            <p className="muted">{run.asset.code === "USDC" ? "Circle USDC" : run.asset.code} · Testnet asset</p>
            <dl className="facts payment-addresses">
              <div><dt>Issuer</dt><dd><code>{run.asset.issuer}</code><Copy name="issuer" value={run.asset.issuer} /></dd></div>
              <div><dt>Destination</dt><dd><code>{run.destination}</code><Copy name="destination" value={run.destination} /></dd></div>
            </dl>
            <p className="cell-caption">SSA assigns a memo on creation. Payments without it require review.</p>
          </section>
        </aside>
      </div>}
  </>;
}
