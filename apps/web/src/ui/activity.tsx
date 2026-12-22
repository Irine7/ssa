"use client";
import Link from "next/link";
import { activity } from "@ssa/contracts/v1";
import { downloadCsv } from "../csv.ts";
import { href, label, modeLabel, runPath, timestamp, type Run } from "./api.ts";
import { useResource } from "./resource.ts";
import { Coverage, ErrorState, Loading, TransactionReference } from "./shared.tsx";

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
    <section className="panel orders-panel" aria-label="Observations">
      <form className="filters" action="/activity" method="get" key={path}>
        <input type="hidden" name="run" value={run.id} />
        {intentId && <input type="hidden" name="intentId" value={intentId} />}
        <label>Transaction hash or prefix<input name="txHash" defaultValue={txHash ?? ""} pattern="[0-9a-fA-F]{8,64}" maxLength={64} /></label>
        <label>Exact memo<input name="memo" defaultValue={memo ?? ""} maxLength={28} /></label>
        <button className="button secondary">Apply filters</button>
        {filtered && <Link className="reset" href={href("/activity", run.id)}>Clear filters</Link>}
      </form>
      {(intentId || opIndex) && <div className="page-filter copy-line">
        <span>{opIndex ? "Transaction operation " + opIndex : "Activity for the linked order"}</span>
        {opIndex && <Link href={href("/activity", run.id, { txHash })}>Show full transaction</Link>}
      </div>}
      {result.failure && <ErrorState text={result.failure} retry={result.retry} />}
      {!log && !result.failure && <Loading text="Loading activity" />}
      {log && <>
        {log.items.length > 0 && <div className="page-filter">
          <button className="button secondary small" type="button" onClick={() => downloadCsv("observations.csv", [
            ["Transaction", "Operation", "Order", "Memo", "Asset", "Issuer", "Amount", "Disposition", "Reason", "Ledger close (UTC)"],
            ...log.items.map(item => [item.txHash, item.opIndex, item.order?.externalId ?? null, item.memo,
              item.asset.code, item.asset.issuer, item.amount, item.disposition, item.reason, item.closedAt])
          ])}>Download this page as CSV</button>
        </div>}
        {log.items.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label="Scrollable observations">
          <table aria-label="Payment observations"><thead><tr><th>Transaction</th><th>Order and memo</th><th>Asset</th><th>Amount</th><th>Disposition</th><th>Ledger close (UTC)</th></tr></thead>
            <tbody>{log.items.map(item => <tr key={item.id}>
              <th scope="row"><TransactionReference hash={item.txHash} mode={run.mode} />
                <span className="cell-caption">Ledger {item.ledger} / operation {item.opIndex}</span></th>
              <td>{item.order ? <Link href={orderLink(item.order.id)}>{item.order.externalId}</Link> : "Unassigned"}
                <span className="cell-caption"><code>{item.memo ?? "No text memo"}</code></span></td>
              <td><strong>{item.asset.code}</strong><span className="cell-caption asset-issuer"><code>{item.asset.issuer ?? "Native"}</code></span></td>
              <td className="amount">{item.amount}</td><td>{label(item.reason ?? item.disposition)}</td>
              <td className="nowrap">{timestamp(item.closedAt)}</td>
            </tr>)}</tbody>
          </table>
        </div> : <p className="empty table-empty" role="status">{filtered ? "No matching observations." : "No observed payments yet."}</p>}
        {(cursor || log.nextCursor) && <div className="pagination">
          {cursor && <Link href={href("/activity", run.id, query)}>First page</Link>}
          {log.nextCursor && <Link href={href("/activity", run.id, { ...query, cursor: log.nextCursor })}>Next page</Link>}
        </div>}
      </>}
    </section>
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
