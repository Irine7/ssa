"use client";
import Link from "next/link";
import { Fragment, useState } from "react";
import * as v1 from "@ssa/contracts/v1";
import { replayAdvanced } from "@ssa/contracts/replay";
import { downloadCsv } from "../csv.ts";
import { ApiError, href, label, message, modeLabel, post, runPath, stateLabel, stateOptions, timestamp, type Order, type Run } from "./api.ts";
import { useResource } from "./resource.ts";
import { Coverage, ErrorState, Loading, Review, State } from "./shared.tsx";
import { Amount, AssetCard, displayAmount, PaymentChart, SettlementProgress, type Dashboard } from "./settlement.tsx";

export type OrderFilters = {
  externalId?: string | undefined; amountState?: string | undefined;
  balance?: string | undefined; cursor?: string | undefined;
};

function Create({ run }: { run: Run }) {
  if (run.mode === "RECORDED_TESTNET") return null;
  return <Link className="button primary" href={href("/orders/new", run.id)}>
    <svg aria-hidden="true" width="17" height="17" viewBox="0 0 18 18"><path stroke="currentColor" d="M2 9h14M9 2v14"/></svg>Create order
  </Link>;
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

export function Overview({ run, totals }: {
  run: Run; totals: ReturnType<typeof useResource<Dashboard>>;
}) {
  const path = runPath(run.id);
  const interval = run.mode === "LIVE_TESTNET" ? 5000 : 0;
  const orders = useResource(path + "/intents?limit=5", v1.orders, interval, true);
  return <>
    <div className="page-heading overview-heading">
      <h1><span className="desktop-title">Settlement </span>overview</h1>
      {run.mode === "RECORDED_TESTNET"
        ? <Replay run={run} updated={() => { totals.retry(); orders.retry(); }} />
        : <Create run={run} />}
    </div>
    {totals.failure && <ErrorState text={totals.failure} retry={totals.retry} />}
    {!totals.value && !totals.failure && <Loading text="Loading settlement summary" />}
    {totals.value && <div className="summary-grid">
      <AssetCard asset={run.asset} value={totals.value.received} />
      <PaymentChart totals={totals.value} />
    </div>}
    <div className="dashboard-grid">
      <section className="panel orders-panel recent">
        <div className="section-heading"><h2>Recent orders</h2>
          <Link className="button secondary small" href={href("/orders", run.id)} aria-label="View all orders">View all <span aria-hidden="true">→</span></Link></div>
        {orders.failure && <ErrorState text={orders.failure} retry={orders.retry} />}
        {!orders.value && !orders.failure && <Loading text="Loading recent orders" />}
        {orders.value && <OrderTable orders={orders.value.items} run={run} />}
      </section>
      {totals.value && <SettlementProgress totals={totals.value} runId={run.id} />}
    </div>
    {totals.value && <section className="panel run-context" aria-label="Run details">
      <span>{modeLabel[run.mode]}</span>
      <Coverage value={totals.stale && totals.value.coverage === "READY" ? "DEGRADED" : totals.value.coverage} />
      <span>{totals.stale ? "Last known as of" : "As of"} {timestamp(totals.value.asOf)}</span>
      <Link className="button secondary small" href={href("/exceptions", run.id)}>View queue · <strong data-testid="case-count">{totals.value.openCases}</strong></Link>
    </section>}
  </>;
}

export function Orders({ run, filters: { externalId, amountState, balance, cursor } }: { run: Run; filters: OrderFilters }) {
  const filters = { externalId, amountState, balance };
  const filtered = !!(amountState || externalId || balance);
  const path = href(runPath(run.id) + "/intents", undefined, { ...filters, cursor });
  const result = useResource(path, v1.orders, run.mode === "LIVE_TESTNET" ? 5000 : 0);
  const page = result.value;
  const pageSize = page?.items.length ?? 0;
  return <>
    <div className="page-heading"><div><p className="eyebrow">{modeLabel[run.mode]}</p>
      <h1>Orders</h1></div><Create run={run} /></div>
    <div className="list-workspace">
      <form className="panel list-filters" aria-label="Order filters" action="/orders" method="get" key={path}>
        <input type="hidden" name="run" value={run.id} />
        <label className="list-id-filter">External ID<input name="externalId" defaultValue={externalId ?? ""} placeholder="SALE-1042" maxLength={64} /></label>
        <label><span id="orders-status-label">Payment status</span><select name="amountState" aria-labelledby="orders-status-label" defaultValue={amountState ?? ""}>
          <option value="">All statuses</option>
          {stateOptions.map(option => <option key={option} value={option}>{stateLabel[option]}</option>)}
        </select></label>
        <label><span id="orders-balance-label">Balance</span><select name="balance" aria-labelledby="orders-balance-label" defaultValue={balance ?? ""}>
          <option value="">All balances</option>
          <option value="OUTSTANDING">Outstanding</option>
          <option value="EXCESS">Excess</option>
        </select></label>
        <div className="list-filter-actions">
          <button className="button primary" type="submit">Apply filters</button>
          {filtered && <Link className="button secondary" href={href("/orders", run.id)}>Clear filters</Link>}
        </div>
      </form>
      <section className="panel orders-panel list-panel" aria-labelledby="orders-list-title">
        <div className="section-heading">
          <div><h2 id="orders-list-title">Settlements</h2>
            {page && <span className="cell-caption">{pageSize} {pageSize === 1 ? "order" : "orders"} on this page · {run.asset.code}</span>}</div>
          {page && pageSize > 0 && <button className="button secondary small" type="button" aria-label="Download this page as CSV"
            onClick={() => downloadCsv("orders.csv", [
              ["Order", "Expected", "Received", "Outstanding", "Excess", "Asset", "Issuer", "Payment status", "Review required", "Due (UTC)", "As of (UTC)"],
              ...page.items.map(row => [row.externalId, row.expected, row.received, row.outstanding, row.excess,
                row.asset.code, row.asset.issuer, row.amountState, row.reviewRequired, row.dueAt, page.asOf])
            ])}>Export CSV</button>}
        </div>
        {result.failure && <ErrorState text={result.failure} retry={result.retry} />}
        {!page && !result.failure && <Loading text="Loading orders" />}
        {page && <>
          {pageSize > 0 ? <SettlementsTable key={path} orders={page.items} run={run} /> : <EmptyOrders run={run} filtered={filtered} />}
          {(page.nextCursor || cursor) && <div className="pagination">
            {cursor && <Link className="button secondary small" href={href("/orders", run.id, filters)}>First page</Link>}
            {page.nextCursor && <Link className="button secondary small" href={href("/orders", run.id, { ...filters, cursor: page.nextCursor })}>Next page</Link>}
          </div>}
        </>}
      </section>
    </div>
  </>;
}

function EmptyOrders({ run, filtered }: { run: Run; filtered?: boolean }) {
  return <div className="empty table-empty" role="status">
    <h3>{filtered ? "No matching orders" : "No orders yet"}</h3>
    <p>{filtered ? "Change the filters to see more orders." : run.mode === "RECORDED_TESTNET" ? "This run has no recorded orders." : "Create an order to generate payment instructions."}</p>
  </div>;
}

function OrderTable({ orders, run }: { orders: Order[]; run: Run }) {
  if (!orders.length) return <EmptyOrders run={run} />;
  return <div className="table-scroll" tabIndex={0} role="region" aria-label="Scrollable order table">
    <table aria-label="Order settlements">
      <thead><tr><th>Order ID</th><th>Updated</th><th>Expected</th><th>Received</th><th>Status</th></tr></thead>
      <tbody>{orders.map(order => <tr key={order.id}>
        <th scope="row"><Link href={href("/orders/" + order.id, run.id)}>
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <path d="M5 3h14v18l-3.5-2-3.5 2-3.5-2L5 21zM9 8h6M9 12h4" /></svg>{order.externalId}</Link></th>
        <td className="nowrap muted" title={timestamp(order.updatedAt)}>{new Date(order.updatedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}</td>
        <td className="amount">{displayAmount(order.expected)}</td><td className="amount">{displayAmount(order.received)}</td>
        <td><State value={order.amountState} />{order.reviewRequired && <span className="cell-caption">{order.openReasons.map(label).join(", ")}</span>}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}

const orderDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function SettlementsTable({ orders, run }: { orders: Order[]; run: Run }) {
  const [expanded, setExpanded] = useState<string | null>(null);
  return <div className="table-scroll" tabIndex={0} role="region" aria-label="Scrollable order table">
    <table className="list-table settlements-table" aria-label="Order settlements">
      <thead><tr><th scope="col">Order</th><th scope="col" className="orders-wide">Expected</th>
        <th scope="col" className="orders-received">Received</th>
        <th scope="col" className="orders-wide">Outstanding</th><th scope="col" className="orders-wide">Excess</th>
        <th scope="col" className="orders-status">Status</th>
        <th scope="col" className="orders-wide">Review</th><th scope="col" className="orders-wide">Due (UTC)</th>
        <th scope="col" className="list-toggle"><span className="sr-only">Details</span></th>
      </tr></thead>
      <tbody>{orders.map(order => {
        const open = expanded === order.id;
        const detailsId = "order-details-" + order.id;
        return <Fragment key={order.id}>
          <tr>
            <th scope="row"><Link href={href("/orders/" + order.id, run.id)}>{order.externalId}</Link>
              <span className="cell-caption orders-wide" title={timestamp(order.updatedAt)}>Updated {orderDate.format(new Date(order.updatedAt))}</span></th>
            <td className="orders-total orders-wide" title={order.expected}><Amount value={order.expected} /></td>
            <td className="orders-total orders-received" title={order.received}><Amount value={order.received} /></td>
            <td className="orders-total orders-wide" title={order.outstanding}><Amount value={order.outstanding} /></td>
            <td className="orders-total orders-wide" title={order.excess}><Amount value={order.excess} /></td>
            <td><State value={order.amountState} />
              {order.reviewRequired && <span className="cell-caption orders-mobile-review">Review required</span>}
            </td>
            <td className="orders-wide"><Review order={order} /></td>
            <td className="orders-wide"><time dateTime={order.dueAt}>{orderDate.format(new Date(order.dueAt))}
              <span className="cell-caption">{order.dueAt.slice(11, 19)} UTC</span></time></td>
            <td className="list-toggle">
              <button type="button" aria-label={"Details for " + order.externalId} aria-expanded={open}
                aria-controls={open ? detailsId : undefined} onClick={() => setExpanded(open ? null : order.id)}>
                <span aria-hidden="true" />
              </button>
            </td>
          </tr>
          {open && <tr className="list-expanded"><td colSpan={4} id={detailsId}>
            <dl className="list-row-facts">
              <div><dt>Expected</dt><dd><Amount value={order.expected} /> {order.asset.code}</dd></div>
              <div><dt>Outstanding</dt><dd><Amount value={order.outstanding} /> {order.asset.code}</dd></div>
              <div><dt>Excess</dt><dd><Amount value={order.excess} /> {order.asset.code}</dd></div>
              <div><dt>Due (UTC)</dt><dd><time dateTime={order.dueAt}>{timestamp(order.dueAt)}</time></dd></div>
              <div><dt>Updated (UTC)</dt><dd><time dateTime={order.updatedAt}>{timestamp(order.updatedAt)}</time></dd></div>
              <div className="order-row-review"><dt>Review</dt><dd><Review order={order} /></dd></div>
            </dl>
          </td></tr>}
        </Fragment>;
      })}</tbody>
    </table>
  </div>;
}
