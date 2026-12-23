"use client";
import Link from "next/link";
import { Fragment, useState } from "react";
import { ActivitySummary, Amount } from "./settlement.tsx";
import { activity } from "@ssa/contracts/v1";
import { downloadCsv } from "../csv.ts";
import { href, label, modeLabel, runPath, timestamp, type Run } from "./api.ts";
import { useResource } from "./resource.ts";
import { Coverage, ErrorState, Loading, TransactionReference } from "./shared.tsx";

type Observation = ReturnType<typeof activity.parse>["items"][number];

export type ActivityFilters = { txHash?: string; memo?: string; cursor?: string; intentId?: string; opIndex?: string };

export function Activity({ run, filters }: { run: Run; filters: ActivityFilters }) {
  const { txHash, memo, cursor, intentId, opIndex } = filters;
  const query = { txHash, memo, intentId, opIndex };
  const filtered = !!(txHash || memo || intentId || opIndex);
  const path = href(runPath(run.id) + "/observations", undefined, { ...query, cursor });
  const result = useResource(path, activity, run.mode === "LIVE_TESTNET" ? 5000 : 0);
  const log = result.value;
  const orderLink = (id: string) => href("/orders/" + id, run.id);
  return <>
    <div className="page-heading"><div><p className="eyebrow">{modeLabel[run.mode]}</p><h1>Payment activity</h1></div></div>
    {!filtered && <ActivitySummary run={run} />}
    <div className="list-workspace">
      <form className="panel list-filters activity-filters" aria-label="Activity filters" action="/activity" method="get" key={path}>
        <input type="hidden" name="run" value={run.id} />
        {intentId && <input type="hidden" name="intentId" value={intentId} />}
        {opIndex !== undefined && <input type="hidden" name="opIndex" value={opIndex} />}
        <label className="list-id-filter">Transaction hash or prefix
          <input name="txHash" defaultValue={txHash ?? ""} pattern="[0-9a-fA-F]{8,64}" maxLength={64} />
        </label>
        <label>Exact memo<input name="memo" defaultValue={memo ?? ""} maxLength={28} /></label>
        <div className="list-filter-actions">
          <button className="button primary" type="submit">Apply filters</button>
          {filtered && <Link className="button secondary" href={href("/activity", run.id)}>Clear filters</Link>}
        </div>
      </form>
      <section className="panel orders-panel list-panel" aria-label="Observations">
        <div className="section-heading">
          <div><h2>Payment observations</h2>
            {log && <span className="cell-caption">{log.items.length} {log.items.length === 1 ? "operation" : "operations"} on this page</span>}</div>
          {!!log?.items.length && <button className="button secondary small" type="button" aria-label="Download this page as CSV"
            onClick={() => downloadCsv("observations.csv", [
              ["Transaction", "Operation", "Order", "Memo", "Asset", "Issuer", "Amount", "Disposition", "Reason", "Ledger close (UTC)"],
              ...log.items.map(item => [item.txHash, item.opIndex, item.order?.externalId ?? null, item.memo,
                item.asset.code, item.asset.issuer, item.amount, item.disposition, item.reason, item.closedAt])
            ])}>Export CSV</button>}
        </div>
        {(intentId || opIndex) && <div className="activity-scope copy-line">
          <span>{opIndex ? "Transaction operation " + opIndex : "Activity for the linked order"}</span>
          {opIndex && <Link href={href("/activity", run.id, { txHash })}>Show full transaction</Link>}
        </div>}
        {result.failure && <ErrorState text={result.failure} retry={result.retry} />}
        {!log && !result.failure && <Loading text="Loading activity" />}
        {log && <>
          {log.items.length ? <ObservationTable key={path} items={log.items} run={run} />
            : <p className="empty table-empty" role="status">{filtered ? "No matching observations." : "No observed payments yet."}</p>}
          {(cursor || log.nextCursor) && <div className="pagination">
            {cursor && <Link className="button secondary small" href={href("/activity", run.id, query)}>First page</Link>}
            {log.nextCursor && <Link className="button secondary small" href={href("/activity", run.id, { ...query, cursor: log.nextCursor })}>Next page</Link>}
          </div>}
        </>}
      </section>
    </div>
    {log && <div className="detail-grid">
      <section className="panel detail-panel"><h2>Unassigned receipts in this run</h2>
        {log.unassigned.length ? <ul className="timeline">{log.unassigned.map(({ asset, amount, operations }) =>
          <li key={asset.code + ":" + asset.issuer}><div className="asset-issuer"><strong>{asset.code}</strong><div><code>{asset.issuer ?? "Native"}</code></div></div>
            <span className="amount">{amount}<span className="cell-caption">{operations} operation{operations === 1 ? "" : "s"}</span></span></li>)}</ul>
          : <p className="muted">No unassigned receipts.</p>}
      </section>
      <section className="panel detail-panel"><h2>Coverage</h2>
        <Coverage value={result.stale && log.coverage === "READY" ? "DEGRADED" : log.coverage} />
        <p className="cell-caption">{result.stale ? "Last known as of" : "As of"} {timestamp(log.asOf)}</p>
        {log.source && <dl className="facts">
          <div><dt>Worker</dt><dd>{result.stale ? "Unknown" : log.source.workerReady ? "Ready" : "Unavailable"}</dd></div>
          <div><dt>Last successful Horizon scan</dt><dd>{log.source.lastSuccess ? timestamp(log.source.lastSuccess) : "No successful scan yet"}</dd></div>
          <div><dt>Pending discovered checks</dt><dd>{log.source.pending}
            {log.source.oldestPending && <span className="cell-caption">Oldest since {timestamp(log.source.oldestPending)}</span>}</dd></div>
          {log.source.lastError && <div><dt>Horizon scan status</dt><dd>{label(log.source.lastError)}</dd></div>}
        </dl>}
      </section>
    </div>}
    {log && run.mode === "LIVE_TESTNET" && <section className="panel detail-panel"><h2>Recent manual checks</h2>
      {log.checks.length ? <ul className="timeline">{log.checks.map(check => <li key={check.checkId}>
        <div><TransactionReference hash={check.txHash} mode={run.mode} />
          <Link className="cell-caption" href={orderLink(check.intentId)}>Open checked order</Link></div>
        <div><strong>{label(check.result?.outcome ?? check.status)}</strong><time className="cell-caption">{timestamp(check.requestedAt)}</time></div>
      </li>)}</ul> : <p className="muted">No matching manual checks.</p>}
    </section>}
    {!!log?.unconfirmed.length && <section className="panel detail-panel"><h2>Transaction checks without confirmation</h2>
      <ul className="timeline">{log.unconfirmed.map(check => <li key={check.txHash}>
        <TransactionReference hash={check.txHash} mode={run.mode} />
        <div><strong>{label(check.outcome)}</strong><time className="cell-caption">{timestamp(check.observedAt)}</time></div>
      </li>)}</ul>
    </section>}
  </>;
}


function ObservationTable({ items, run }: { items: Observation[]; run: Run }) {
  const [expanded, setExpanded] = useState<string | null>(null);
  return <div className="table-scroll" tabIndex={0} role="region" aria-label="Scrollable observations">
    <table className="list-table activity-table" aria-label="Payment observations">
      <thead><tr>
        <th scope="col">Transaction</th><th scope="col" className="activity-wide">Order and memo</th>
        <th scope="col" className="activity-amount">Amount</th><th scope="col" className="activity-status">Disposition</th>
        <th scope="col" className="activity-wide">Ledger close (UTC)</th>
        <th scope="col" className="list-toggle"><span className="sr-only">Details</span></th>
      </tr></thead>
      <tbody>{items.map(item => {
        const open = expanded === item.id;
        const id = "observation-" + item.id;
        const order = item.order ? <Link href={href("/orders/" + item.order.id, run.id)}>{item.order.externalId}</Link>
          : <span className="muted">Unassigned</span>;
        return <Fragment key={item.id}>
          <tr>
            <th scope="row"><div className="activity-wide"><TransactionReference hash={item.txHash} mode={run.mode} /></div>
              <code className="activity-short-hash" title={item.txHash}>{item.txHash.slice(0, 8)}…</code>
              <span className="cell-caption"><span className="activity-wide">Ledger {item.ledger} / </span>Operation {item.opIndex}</span>
            </th>
            <td className="activity-wide">{order}
              <span className="cell-caption"><code>{item.memo ?? "No text memo"}</code></span></td>
            <td className="activity-amount"><strong><Amount value={item.amount} /></strong>
              <span className="cell-caption">{item.asset.code}</span>
              <details className="activity-wide activity-issuer"><summary>Issuer</summary><code>{item.asset.issuer ?? "Native asset"}</code></details></td>
            <td><span className={"pill " + (item.disposition === "ACCEPTED" ? "state-exact" : item.reason ? "state-partial" : "state-unpaid")}>
              {label(item.reason ?? item.disposition)}</span></td>
            <td className="activity-wide"><time dateTime={item.closedAt}>{timestamp(item.closedAt)}</time></td>
            <td className="list-toggle"><button type="button" aria-label={"Details for operation " + item.opIndex + " · " + item.txHash.slice(0, 8)}
              aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setExpanded(open ? null : item.id)}>
              <span aria-hidden="true" />
            </button></td>
          </tr>
          {open && <tr className="list-expanded"><td colSpan={4} id={id}>
            <dl className="list-row-facts activity-details">
              <div><dt>Order</dt><dd>{order}</dd></div>
              <div><dt>Memo</dt><dd><code>{item.memo ?? "No text memo"}</code></dd></div>
              <div><dt>Ledger</dt><dd>{item.ledger}</dd></div>
              <div><dt>Closed (UTC)</dt><dd><time dateTime={item.closedAt}>{timestamp(item.closedAt)}</time></dd></div>
              <div className="activity-evidence"><dt>Issuer</dt><dd><code>{item.asset.issuer ?? "Native asset"}</code></dd></div>
              <div className="activity-evidence"><dt>Transaction</dt><dd>
                <TransactionReference hash={item.txHash} mode={run.mode} /></dd></div>
            </dl>
          </td></tr>}
        </Fragment>;
      })}</tbody>
    </table>
  </div>;
}
