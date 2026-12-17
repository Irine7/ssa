"use client";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import * as v1 from "@ssa/contracts/v1";
import { get, href, label, message, modeLabel, post, runPath, timestamp, type OrderDetail, type Run } from "./api.ts";
import { useResource } from "./resource.ts";
import { Copy, Coverage, ErrorState, Loading, Metrics, Review, State } from "./shared.tsx";

export function Details({ run, id }: { run: Run; id: string }) {
  const path = runPath(run.id) + "/intents/" + encodeURIComponent(id);
  const result = useResource(path, v1.detail, run.mode === "LIVE_TESTNET" ? 5000 : 0);
  const order = result.value;
  return <>
    <Link className="back-link" href={href("/orders", run.id)}>Back to orders</Link>
    {result.failure && <ErrorState text={result.failure} retry={result.retry} />}
    {!order && !result.failure && <Loading text="Loading order" />}
    {order && <>
      <div className="page-heading"><div>
        <p className="eyebrow">{modeLabel[order.mode]}</p>
        <div className="headline-status"><h1>{order.externalId}</h1><State value={order.amountState} /></div>
        <p>Due {timestamp(order.dueAt)}</p>
        <a href={path + "/evidence"} download className="back-link">Download evidence</a>
      </div>{run.mode === "LIVE_TESTNET" && <VerifyForm path={path} refresh={result.retry} />}</div>
      <Metrics totals={order} />
      <div className="detail-grid">
        <section className="panel detail-panel">
          <h2>Payment instructions</h2>
          <p className="muted">SSAUSD · Testnet demo asset</p>
          <dl className="facts">
            <div><dt>Issuer</dt><dd><code>{order.asset.issuer}</code></dd></div>
            <div><dt>Destination</dt><dd className="copy-line"><code>{order.destination}</code>
              <Copy name="destination" value={order.destination} /></dd></div>
            <div><dt>Text memo</dt><dd className="copy-line"><code>{order.memo}</code>
              <Copy name="memo" value={order.memo} /></dd></div>
          </dl>
        </section>
        <section className="panel detail-panel" aria-label="Review status">
          <h2>Review status</h2>
          <div className="review-block"><Review order={order} /></div>
          <Coverage value={order.coverage} />
          <p className="decision" data-testid="fulfillment-status">
            {order.readyForReviewFreeFulfillment
              ? order.mode === "RECORDED_TESTNET" ? "Ready in this recorded snapshot" : "Ready for review-free fulfillment"
              : "Fulfillment is not suggested"}
          </p>
          <p className="cell-caption">Last calculated {timestamp(order.updatedAt)}</p>
          <Link className="cell-caption" href={href("/exceptions", run.id, { externalId: order.externalId, status: "ALL" })}>
            View review cases
          </Link>
        </section>
      </div>
      <Operations order={order} />
      <section className="panel detail-panel">
        <h2>Order history</h2>
        <ol className="timeline">
          {order.history.map(event => <li key={event.eventNo}>
            <strong>{label(event.action)}</strong><time dateTime={event.occurredAt}>{timestamp(event.occurredAt)}</time>
          </li>)}
        </ol>
      </section>
    </>}
  </>;
}

function Operations({ order }: { order: OrderDetail }) {
  const accepted = order.operations.filter(op => op.disposition === "ACCEPTED");
  const excluded = order.operations.filter(op => op.disposition !== "ACCEPTED");
  return <>
    <section className="panel orders-panel">
      <div className="section-heading"><h2>Accepted payments</h2><span className="count">{accepted.length}</span></div>
      {accepted.length ? <OperationTable items={accepted} /> :
        <p className="empty table-empty" role="status">No observed payments yet.</p>}
    </section>
    {!!excluded.length && <section className="panel orders-panel">
      <div className="section-heading"><h2>Excluded payments</h2></div><OperationTable items={excluded} />
    </section>}
  </>;
}

function OperationTable({ items }: { items: OrderDetail["operations"] }) {
  return <div className="table-scroll" tabIndex={0} role="region" aria-label="Scrollable payments table">
    <table aria-label="Payments">
      <thead><tr><th scope="col">Transaction</th><th scope="col">Index</th><th scope="col">Ledger</th>
        <th scope="col">Closed (UTC)</th><th scope="col">Amount</th><th scope="col">Result</th></tr></thead>
      <tbody>{items.map(op => <tr key={op.txHash + "-" + op.opIndex}>
        <th scope="row"><div className="copy-line">
          {/^[0-9a-f]{64}$/.test(op.txHash)
            ? <a href={"https://horizon-testnet.stellar.org/transactions/" + op.txHash}
                target="_blank" rel="noreferrer" className="hash" title={op.txHash}>{op.txHash.slice(0, 12)}…{op.txHash.slice(-6)}</a>
            : <code className="hash">{op.txHash}</code>}
          <Copy name={"transaction " + op.txHash} value={op.txHash} />
        </div></th>
        <td>{op.opIndex}</td><td>{op.ledger}</td><td className="nowrap">{timestamp(op.closedAt)}</td>
        <td className="amount">{op.amount} {op.asset.code}</td><td>{label(op.disposition)}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}

function VerifyForm({ path, refresh }: { path: string; refresh: () => void }) {
  const controller = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  useEffect(() => () => controller.current?.abort(), []);
  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = { txHash: String(new FormData(event.currentTarget).get("txHash")) };
    const active = new AbortController();
    controller.current = active;
    setBusy(true);
    setError("");
    setFeedback("Verification queued");
    try {
      const queued = await post(path + "/verify", v1.verificationQueued, input, undefined, active.signal);
      const deadline = Date.now() + 20_000;
      do {
        const check = await get(queued.url, v1.verificationCheck, active.signal);
        if (check.status === "DONE" || check.status === "NEEDS_REVIEW") {
          setFeedback(check.result ? label(check.result.outcome) : label(check.status));
          refresh();
          return;
        }
        await new Promise(resolve => setTimeout(resolve, 1200));
      } while (!active.signal.aborted && Date.now() < deadline);
      if (!active.signal.aborted) setFeedback("Verification is pending. The order updates as payments are confirmed.");
    } catch (error) {
      if (!active.signal.aborted) { setFeedback(""); setError(message(error)); }
    } finally { if (!active.signal.aborted) setBusy(false); }
  }
  return <form className="verify" onSubmit={verify}>
    <label htmlFor="tx-hash">Transaction hash</label>
    <div className="copy-line"><input id="tx-hash" name="txHash" pattern="[0-9a-fA-F]{64}" maxLength={64} required />
      <button className="button secondary" disabled={busy}>{busy ? "Checking…" : "Verify hash"}</button></div>
    {error && <ErrorState text={error} />}
    {feedback && <span className="cell-caption" role="status">{feedback}</span>}
  </form>;
}
