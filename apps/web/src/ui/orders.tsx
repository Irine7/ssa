"use client";
import Link from "next/link";
import { useState } from "react";
import * as v1 from "@ssa/contracts/v1";
import { replayAdvanced } from "@ssa/contracts/replay";
import { downloadCsv } from "../csv.ts";
import { ApiError, href, label, message, modeLabel, post, runPath, stateLabel, stateOptions, timestamp, type Order, type Run } from "./api.ts";
import { useResource } from "./resource.ts";
import { Coverage, ErrorState, Loading, Metrics, Review, State } from "./shared.tsx";

export type OrderFilters = {
  externalId?: string | undefined; amountState?: string | undefined;
  balance?: string | undefined; cursor?: string | undefined;
};

function Create({ run }: { run: Run }) {
  if (run.mode === "RECORDED_TESTNET") return null;
  return <a className="button primary" href={href("/orders/new", run.id)}>Create order</a>;
}

function Replay({ run, updated }: { run: Run; updated: () => void }) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [feedback, setFeedback] = useState("");
  const [completed, setCompleted] = useState(false);
  const [pendingKey, setPendingKey] = useState("");
  async function next() {
    const key = pendingKey || crypto.randomUUID();
    setPendingKey(key);
    setBusy(true);
    setFailure("");
    try {
      const result = await post(runPath(run.id) + "/replay/next", replayAdvanced, {}, key);
      setFeedback("Step " + result.completedSteps + " of " + result.totalSteps + " · " + label(result.outcome));
      setCompleted(result.complete);
      setPendingKey("");
      updated();
    } catch (error) {
      if (error instanceof ApiError && error.code === "REPLAY_COMPLETE") {
        setCompleted(true);
        setFeedback(error.message);
      } else setFailure(message(error));
    } finally { setBusy(false); }
  }
  return <div className="replay-actions">
    <button className="button primary" onClick={next} disabled={busy || completed}>
      {busy ? "Applying step…" : completed ? "Replay complete" : "Apply next step"}
    </button>
    {feedback && <span className="cell-caption" role="status">{feedback}</span>}
    {failure && <ErrorState text={failure} />}
  </div>;
}

export function Overview({ run }: { run: Run }) {
  const path = runPath(run.id);
  const interval = run.mode === "LIVE_TESTNET" ? 5000 : 0;
  const totals = useResource(path + "/summary", v1.summary, interval);
  const orders = useResource(path + "/intents?limit=5", v1.orders, interval);
  return <>
    <div className="page-heading">
      <div><p className="eyebrow">{modeLabel[run.mode]}</p><h1>Settlement overview</h1>
        <p>Track received payments, outstanding balances and orders that need review.</p></div>
      {run.mode === "RECORDED_TESTNET"
        ? <Replay run={run} updated={() => { totals.retry(); orders.retry(); }} />
        : <Create run={run} />}
    </div>
    {totals.failure && <ErrorState text={totals.failure} retry={totals.retry} />}
    {!totals.value && !totals.failure && <Loading text="Loading settlement summary" />}
    {totals.value && <>
      <Metrics totals={totals.value} title="Run totals" balanceLinks={{
        outstanding: href("/orders", run.id, { balance: "OUTSTANDING" }),
        excess: href("/orders", run.id, { balance: "EXCESS" })
      }} />
      <section className="run-context panel" aria-label="Run details">
        <div><span className="meta-label">Settlement asset</span><strong>{run.asset.code}</strong>
          <span className="cell-caption">{run.asset.code === "USDC" ? "Circle Testnet, no real-world value" : "Testnet demo asset"}</span></div>
        <div><span className="meta-label">Issuer</span><code>{totals.value.asset.issuer}</code></div>
        <div><span className="meta-label">Source coverage</span>
          <Coverage value={totals.stale && totals.value.coverage === "READY" ? "DEGRADED" : totals.value.coverage} />
          <span className="cell-caption">{totals.stale ? "Last known as of" : "As of"} {timestamp(totals.value.asOf)}</span></div>
        <div><span className="meta-label">Open review cases</span>
          <strong className="case-count" data-testid="case-count">{totals.value.openCases}</strong>
          <span className="cell-caption"><Link href={href("/exceptions", run.id)}>View queue</Link></span></div>
      </section>
    </>}
    <section className="panel orders-panel">
      <div className="section-heading"><h2>Recent orders</h2>
        <Link href={href("/orders", run.id)}>View all orders</Link></div>
      {orders.failure && <ErrorState text={orders.failure} retry={orders.retry} />}
      {!orders.value && !orders.failure && <Loading text="Loading recent orders" />}
      {orders.value && <OrderTable orders={orders.value.items} run={run} />}
    </section>
  </>;
}

export function Orders({ run, filters: { externalId, amountState, balance, cursor } }: { run: Run; filters: OrderFilters }) {
  const filters = { externalId, amountState, balance };
  const filtered = !!(amountState || externalId || balance);
  const path = href(runPath(run.id) + "/intents", undefined, { ...filters, cursor });
  const result = useResource(path, v1.orders, run.mode === "LIVE_TESTNET" ? 5000 : 0);
  return <>
    <div className="page-heading"><div><p className="eyebrow">{modeLabel[run.mode]}</p>
      <h1>Orders</h1><p>Review settlement status and trace payments to an order.</p></div><Create run={run} /></div>
    <section className="panel orders-panel" aria-label="Orders">
      <form className="filters" action="/orders" method="get" key={path}>
        <input type="hidden" name="run" value={run.id} />
        <label>External ID<input name="externalId" defaultValue={externalId ?? ""} placeholder="SALE-1042" maxLength={64} /></label>
        <label>Payment status<select name="amountState" defaultValue={amountState ?? ""}>
          <option value="">All statuses</option>
          {stateOptions.map(option => <option key={option} value={option}>{stateLabel[option]}</option>)}
        </select></label>
        <label>Balance<select name="balance" defaultValue={balance ?? ""}>
          <option value="">All balances</option>
          <option value="OUTSTANDING">Outstanding</option>
          <option value="EXCESS">Excess</option>
        </select></label>
        <button className="button secondary" type="submit">Apply filters</button>
        {filtered && <Link className="reset" href={href("/orders", run.id)}>Clear filters</Link>}
      </form>
      {result.failure && <ErrorState text={result.failure} retry={result.retry} />}
      {!result.value && !result.failure && <Loading text="Loading orders" />}
      {result.value && <>
        {result.value.items.length > 0 && <div className="page-filter">
          <button className="button secondary small" type="button" onClick={() => {
            const page = result.value!;
            downloadCsv("orders.csv", [
              ["Order", "Expected", "Received", "Outstanding", "Excess", "Asset", "Issuer", "Payment status", "Review required", "Due (UTC)", "As of (UTC)"],
              ...page.items.map(row => [row.externalId, row.expected, row.received, row.outstanding, row.excess,
                row.asset.code, row.asset.issuer, row.amountState, row.reviewRequired, row.dueAt, page.asOf])
            ]);
          }}>Download this page as CSV</button>
        </div>}
        <OrderTable orders={result.value.items} run={run} filtered={filtered} showExcess />
        {(result.value.nextCursor || cursor) && <div className="pagination">
          {cursor && <Link href={href("/orders", run.id, filters)}>First page</Link>}
          {result.value.nextCursor && <Link href={href("/orders", run.id, { ...filters, cursor: result.value.nextCursor })}>Next page</Link>}
        </div>}
      </>}
    </section>
  </>;
}

function OrderTable({ orders, run, filtered, showExcess }: { orders: Order[]; run: Run; filtered?: boolean; showExcess?: boolean }) {
  if (!orders.length) return <div className="empty table-empty" role="status">
    <h3>{filtered ? "No matching orders" : "No orders yet"}</h3>
    <p>{filtered ? "Change the filters to see more orders." : run.mode === "RECORDED_TESTNET" ? "This run has no recorded orders." : "Create an order to generate payment instructions."}</p>
  </div>;
  return <div className="table-scroll" tabIndex={0} role="region" aria-label="Scrollable order table">
    <table aria-label="Order settlements">
      <thead><tr><th scope="col">Order</th><th scope="col">Expected</th><th scope="col">Received</th>
        <th scope="col">Outstanding</th>{showExcess && <th scope="col">Excess</th>}
        <th scope="col">Payment status</th><th scope="col">Review</th><th scope="col">Due</th></tr></thead>
      <tbody>{orders.map(order => <tr key={order.id}>
        <th scope="row"><Link href={href("/orders/" + order.id, run.id)}>{order.externalId}</Link>
          <span className="cell-caption">Updated {timestamp(order.updatedAt)}</span></th>
        <td className="amount">{order.expected}</td><td className="amount">{order.received}</td>
        <td className="amount">{order.outstanding}</td>{showExcess && <td className="amount">{order.excess}</td>}
        <td><State value={order.amountState} /></td>
        <td><Review order={order} /></td><td className="nowrap">{timestamp(order.dueAt)}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}
