"use client";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import * as v1 from "@ssa/contracts/v1";
import { get, href, label, message, modeLabel, post, runPath, timestamp, type OrderDetail, type Run } from "./api.ts";
import { useResource } from "./resource.ts";
import { Amount, AssetCard } from "./settlement.tsx";
import { Copy, Coverage, ErrorState, Loading, Review, State, TransactionReference } from "./shared.tsx";

export function Details({ run, id }: { run: Run; id: string }) {
  const path = runPath(run.id) + "/intents/" + encodeURIComponent(id);
  const result = useResource(path, v1.detail, run.mode === "LIVE_TESTNET" ? 5000 : 0);
  const order = result.value;
  return <>
    {result.failure && <ErrorState text={result.failure} retry={result.retry} />}
    {!order && !result.failure && <Loading text="Loading order" />}
    {order && <>
      <div className="page-heading">
        <h1>{order.externalId}</h1>
        <Link className="button secondary" href={href("/orders", run.id)}>Back to orders</Link>
      </div>
      <div className="summary-grid">
        <AssetCard asset={run.asset} value={order.received} />
        <section className="panel detail-panel payment-status">
          <div className="between"><h2>Payment status</h2><State value={order.amountState} /></div>
          <dl className="demo-totals">
            {(["expected", "outstanding", "excess"] as const).map(key => <div key={key}>
              <dt>{key}</dt><dd data-testid={"amount-" + key} title={order[key]}><Amount value={order[key]} /></dd>
              <small>{order.asset.code}</small>
            </div>)}
          </dl>
          <span className="muted">{modeLabel[order.mode]} · Due {timestamp(order.dueAt)}</span>
          <div className="copy-line">
            <Link className="button primary" href={href("/verify", run.id, { mode: "live", order: order.id })}>Verification Desk</Link>
            <a href={path + "/evidence"} download className="button secondary">Download evidence</a>
          </div>
        </section>
      </div>
      <StatusExplanation order={order} stale={!!result.stale} />
      <div className="detail-grid">
        <section className="panel detail-panel">
          <h2>Order history</h2>
          <ol className="timeline">
            {order.history.map(event => <li key={event.eventNo}>
              <strong>{label(event.action)}</strong><time dateTime={event.occurredAt}>{timestamp(event.occurredAt)}</time>
            </li>)}
          </ol>
        </section>
        <section className="panel detail-panel">
          <h2>Payment instructions</h2>
          <p className="muted">{order.asset.code} · {order.asset.code === "USDC" ? "Circle Testnet, no real-world value" : "Testnet demo asset"}</p>
          <dl className="facts">
            <div><dt>Issuer</dt><dd><code>{order.asset.issuer}</code></dd></div>
            <div><dt>Destination</dt><dd className="copy-line"><code>{order.destination}</code>
              <Copy name="destination" value={order.destination} /></dd></div>
            <div><dt>Text memo</dt><dd className="copy-line"><code>{order.memo}</code>
              <Copy name="memo" value={order.memo} /></dd></div>
          </dl>
        </section>
      </div>
      <section className="panel detail-panel" aria-label="Review status">
        <h2>Review status</h2>
        {run.mode === "LIVE_TESTNET" && <VerifyForm path={path} refresh={result.retry} />}
        <div className="review-block"><Review order={order} /></div>
        <Coverage value={result.stale && order.coverage === "READY" ? "DEGRADED" : order.coverage} />
        <p className="decision" data-testid="fulfillment-status">
          {result.stale ? "Latest status unavailable" : order.readyForReviewFreeFulfillment
            ? order.mode === "RECORDED_TESTNET" ? "Ready in this recorded snapshot" : "Ready for review-free fulfillment"
            : "Fulfillment is not suggested"}
        </p>
        <p className="cell-caption">{result.stale ? "Last known calculation" : "Last calculated"} {timestamp(order.updatedAt)}</p>
        <Link className="cell-caption" href={href("/exceptions", run.id, { externalId: order.externalId, status: "ALL" })}>
          View review cases
        </Link>
      </section>
      <Operations order={order} />
    </>}
  </>;
}

function StatusExplanation({ order, stale }: { order: OrderDetail; stale: boolean }) {
  const { code } = order.asset;
  const amount = {
    UNPAID: "No payment has been credited. " + order.outstanding + " " + code + " is outstanding.",
    PARTIAL: order.received + " " + code + " was credited. " + order.outstanding + " " + code + " is outstanding.",
    EXACT: "The credited " + order.received + " " + code + " matches the expected amount.",
    OVERPAID: order.received + " " + code + " was credited, exceeding the expected amount by " + order.excess + " " + code + "."
  }[order.amountState];
  const excluded = order.operations.filter(op => op.disposition !== "ACCEPTED").length;
  const timing = [
    order.overdue ? "The due time passed with a balance still outstanding." : null,
    order.lateReceipt ? "A credited payment closed in a ledger after the due time." : null
  ].filter(Boolean).join(" ");
  const coverage = stale ? "The latest status is unavailable. The amounts shown come from the last successful check."
    : order.coverage === "NEEDS_RESYNC" ? "The source needs resynchronization. The fulfillment suggestion is withheld."
    : order.coverage === "DEGRADED" ? "Source coverage is incomplete. The fulfillment suggestion is withheld."
    : order.mode === "RECORDED_TESTNET" ? "This calculation reflects the recorded Testnet snapshot."
    : "Source coverage is ready for this calculation.";
  return <details className="panel detail-panel status-explanation">
    <summary>Why this status</summary>
    <dl className="facts">
      <div><dt>Amount</dt><dd>{amount}
        {excluded > 0 && <span className="cell-caption">{excluded === 1 ? "One excluded operation contributes zero." :
          excluded + " excluded operations contribute zero."}</span>}</dd></div>
      <div><dt>Timing</dt><dd>{timing || "No late receipt or overdue case is recorded."}</dd></div>
      <div><dt>Review</dt><dd>{order.reviewRequired ? "Review is open for " + order.openReasons.map(label).join(", ") + "." :
        "No open review cases."}</dd></div>
      <div><dt>Coverage</dt><dd>{coverage}</dd></div>
    </dl>
    {order.operations.length > 0 && <ul aria-label="Operation decisions">
      {order.operations.map(op => <li key={op.txHash + ":" + op.opIndex}>
        <TransactionReference hash={op.txHash} mode={order.mode} /> · Operation {op.opIndex} · {op.disposition === "ACCEPTED"
          ? op.amount + " " + code + " credited. The destination, memo and asset matched the order."
          : label(op.disposition) + ". This operation contributed zero to the order."}
      </li>)}
    </ul>}
  </details>;
}

function Operations({ order }: { order: OrderDetail }) {
  const accepted = order.operations.filter(op => op.disposition === "ACCEPTED");
  const excluded = order.operations.filter(op => op.disposition !== "ACCEPTED");
  return <>
    <section className="panel orders-panel list-panel">
      <div className="section-heading"><h2>Accepted payments</h2><span className="count">{accepted.length}</span></div>
      {accepted.length ? <OperationTable items={accepted} mode={order.mode} /> :
        <p className="empty table-empty" role="status">No observed payments yet.</p>}
    </section>
    {!!excluded.length && <section className="panel orders-panel list-panel">
      <div className="section-heading"><h2>Excluded payments</h2></div>
      <OperationTable items={excluded} mode={order.mode} expectedAsset={order.asset} />
    </section>}
  </>;
}

function OperationTable({ items, mode, expectedAsset }: {
  items: OrderDetail["operations"]; mode: Run["mode"]; expectedAsset?: OrderDetail["asset"];
}) {
  return <div className="table-scroll list-workspace" tabIndex={0} role="region" aria-label="Scrollable payments table">
    <table className="list-table order-payments" aria-label={expectedAsset ? "Excluded operations" : "Payments"}>
      <thead><tr><th scope="col">Transaction</th><th scope="col" className="order-payment-wide">Closed (UTC)</th>
        <th scope="col" className="order-payment-value">Amount</th><th scope="col" className="order-payment-result">Result</th>
        {expectedAsset && <th scope="col" className="order-payment-wide">Issuer comparison</th>}</tr></thead>
      <tbody>{items.map(op => <tr key={op.txHash + "-" + op.opIndex}>
        <th scope="row">
          <div className="order-payment-wide"><TransactionReference hash={op.txHash} mode={mode} />
            <span className="cell-caption">Ledger {op.ledger} / operation {op.opIndex}</span></div>
          <details className="order-payment-compact">
            <summary><code>{op.txHash.slice(0, 8)}…</code></summary>
            <TransactionReference hash={op.txHash} mode={mode} />
            <span className="cell-caption">Ledger {op.ledger} / operation {op.opIndex}</span>
            <span className="cell-caption">{timestamp(op.closedAt)}</span>
            {expectedAsset && <>
              <span className="cell-caption">Expected {expectedAsset.code}</span><code>{expectedAsset.issuer}</code>
              <span className="cell-caption">Observed {op.asset.code}</span><code>{op.asset.issuer ?? "Native asset"}</code>
            </>}
          </details>
        </th>
        <td className="order-payment-wide"><time dateTime={op.closedAt}>{timestamp(op.closedAt)}</time></td>
        <td className="order-payment-value"><strong><Amount value={op.amount} /></strong><span className="cell-caption">{op.asset.code}</span></td>
        <td><span className={"pill " + (expectedAsset ? "state-partial" : "state-exact")}>{label(op.disposition)}</span></td>
        {expectedAsset && <td className="asset-issuer order-payment-wide">
          <span className="cell-caption">Expected {expectedAsset.code}</span><code>{expectedAsset.issuer}</code>
          <span className="cell-caption">Observed {op.asset.code}</span><code>{op.asset.issuer ?? "Native asset"}</code>
        </td>}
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
