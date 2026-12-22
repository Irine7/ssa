"use client";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { reviewAction, reviewCases, reviewChanged, reviewCodes, reviewDetail, reviewStatuses } from "@ssa/contracts/review";
import { ApiError, href, label, message, modeLabel, post, runPath, timestamp, type Run } from "./api.ts";
import { useResource } from "./resource.ts";
import { Copy, ErrorState, Loading, State } from "./shared.tsx";

export type ReviewFilters = { status?: string | undefined; code?: string | undefined; externalId?: string | undefined; cursor?: string | undefined };
type Case = ReturnType<typeof reviewDetail.parse>;
const queuePath = "/exceptions";

function badge(status: string) {
  const tone = status === "OPEN" ? "state-partial" : status === "ACKNOWLEDGED" ? "state-unpaid" : "state-exact";
  return <span className={"pill " + tone}>{label(status)}</span>;
}

export function ReviewQueue({ run, filters }: { run: Run; filters: ReviewFilters }) {
  const { status, code, externalId, cursor } = filters;
  const path = href(runPath(run.id) + queuePath, undefined, { status, code, externalId, cursor });
  const result = useResource(path, reviewCases, run.mode === "LIVE_TESTNET" ? 5000 : 0);
  return <>
    <div className="page-heading"><div><p className="eyebrow">{modeLabel[run.mode]}</p><h1>Review queue</h1></div></div>
    <section className="panel orders-panel" aria-label="Review cases">
      <form className="filters" action={queuePath} method="get" key={path}>
        <input type="hidden" name="run" value={run.id} />
        <label><span id="review-status-label">Case status</span><select name="status" aria-labelledby="review-status-label" defaultValue={status ?? "ACTIVE"}>
          <option value="ACTIVE">Open and acknowledged</option><option value="ALL">All cases</option>
          {reviewStatuses.map(value => <option value={value} key={value}>{label(value)}</option>)}
        </select></label>
        <label><span id="review-code-label">Reason</span><select name="code" aria-labelledby="review-code-label" defaultValue={code ?? ""}>
          <option value="">All reasons</option>
          {reviewCodes.map(value => <option value={value} key={value}>{label(value)}</option>)}
        </select></label>
        <label>External ID<input name="externalId" defaultValue={externalId ?? ""} placeholder="SALE-1042" maxLength={64} /></label>
        <button className="button secondary" type="submit">Apply filters</button>
        {(status || code || externalId) && <Link className="reset" href={href(queuePath, run.id)}>Clear filters</Link>}
      </form>
      {result.failure && <ErrorState text={result.failure} retry={result.retry} />}
      {!result.value && !result.failure && <Loading text="Loading review cases" />}
      {result.value && (result.value.items.length ? <>
        <div className="table-scroll" tabIndex={0} role="region" aria-label="Scrollable review queue">
          <table aria-label="Payment exceptions"><thead><tr>
            <th scope="col">Reason</th><th scope="col">Order</th><th scope="col">Case status</th>
            <th scope="col">Opened</th>
          </tr></thead><tbody>
            {result.value.items.map(item => <tr key={item.id}>
              <th scope="row"><Link href={href(queuePath + "/" + item.id, run.id)}>{label(item.code)}</Link></th>
              <td>{item.order ? <Link href={href("/orders/" + item.order.id, run.id)}>{item.order.externalId}</Link>
                : <span className="muted">Unassigned</span>}</td>
              <td>{badge(item.status)}</td><td className="nowrap">{timestamp(item.openedAt)}</td>
            </tr>)}
          </tbody></table>
        </div>
        {(cursor || result.value.nextCursor) && <div className="pagination">
          {cursor && <Link href={href(queuePath, run.id, { status, code, externalId })}>First page</Link>}
          {result.value.nextCursor && <Link href={href(queuePath, run.id, {
            status, code, externalId, cursor: result.value.nextCursor
          })}>Next page</Link>}
        </div>}
      </> : <div className="empty table-empty" role="status"><h3>No matching cases</h3>
        <p>Try changing the status, reason, or order filter.</p></div>)}
    </section>
  </>;
}

export function ReviewDetails({ run, id }: { run: Run; id: string }) {
  const path = runPath(run.id) + queuePath + "/" + encodeURIComponent(id);
  const result = useResource(path, reviewDetail, run.mode === "LIVE_TESTNET" ? 5000 : 0);
  const item = result.value;
  return <>
    <Link className="back-link" href={href(queuePath, run.id)}>Back to review queue</Link>
    {result.failure && <ErrorState text={result.failure} retry={result.retry} />}
    {!item && !result.failure && <Loading text="Loading review case" />}
    {item && <>
      <div className="page-heading"><div><p className="eyebrow">{modeLabel[run.mode]}</p>
        <div className="headline-status"><h1>{label(item.code)}</h1>{badge(item.status)}</div>
        <p>Opened {timestamp(item.openedAt)} · Version {item.version}</p></div></div>
      <div className="detail-grid">
        <section className="panel detail-panel">
          <h2>Case details</h2>
          <dl className="facts">
            <div><dt>Order</dt><dd>{item.order
              ? <Link href={href("/orders/" + item.order.id, run.id)}>{item.order.externalId}</Link> : "Unassigned"}</dd></div>
            {item.order && <>
              <div><dt>Settlement status</dt><dd><State value={item.order.amountState} /></dd></div>
              <div><dt>Expected</dt><dd>{item.order.expected} {run.asset.code}</dd></div>
              <div><dt>Received</dt><dd>{item.order.received} {run.asset.code}</dd></div>
              <div><dt>Due</dt><dd>{timestamp(item.order.dueAt)}</dd></div>
            </>}
            {item.payment && <>
              <div><dt>Observed amount</dt><dd>{item.payment.amount} {item.payment.asset.code}</dd></div>
              {item.code === "WRONG_ISSUER" && <div><dt>Expected asset</dt><dd>{run.asset.code} <code>{run.asset.issuer}</code></dd></div>}
              {item.payment.asset.issuer && <div><dt>Observed asset</dt><dd>{item.payment.asset.code} <code>{item.payment.asset.issuer}</code></dd></div>}
              <div><dt>Transaction · operation {item.payment.opIndex}</dt><dd className="copy-line">
                <code>{item.payment.txHash}</code><Copy name="transaction hash" value={item.payment.txHash} />
              </dd></div>
            </>}
            {item.resolvedAt && <div><dt>Closed</dt><dd>{timestamp(item.resolvedAt)}</dd></div>}
          </dl>
          {item.payment ? <Link href={href("/activity", run.id, {
            txHash: item.payment.txHash, opIndex: String(item.payment.opIndex)
          })}>View payment in Activity</Link> : item.order &&
            <Link href={href("/activity", run.id, { intentId: item.order.id })}>View order in Activity</Link>}
        </section>
        <section className="panel detail-panel">
          <h2>Review action</h2>
          <Actions key={item.id} item={item} path={path} refresh={result.retry} readOnly={run.mode === "RECORDED_TESTNET"} />
        </section>
      </div>
      <section className="panel detail-panel">
        <h2>Review history</h2>
        {!item.history.length ? <p className="muted">No review events recorded.</p> :
          <ol className="timeline review-timeline" aria-label="Review history">{item.history.map(event => <li key={event.eventNo}>
            <div><strong>{label(event.action)}</strong>
              <span className="cell-caption">{label(event.actor)}{event.version ? " · Version " + event.version : ""}</span>
              {event.reason && <p className="review-note">{event.reason}</p>}
            </div><time dateTime={event.occurredAt}>{timestamp(event.occurredAt)}</time>
          </li>)}</ol>}
      </section>
    </>}
  </>;
}

function Actions({ item, path, readOnly, refresh }: { item: Case; path: string; readOnly: boolean; refresh: () => void }) {
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");
  const [failure, setFailure] = useState("");
  const [feedback, setFeedback] = useState("");
  const [submittedVersion, setSubmittedVersion] = useState<number>();
  const action = item.canAcknowledge ? "ACK" : item.canResolve ? "RESOLVE" : null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = reviewAction.safeParse({ action, reason, expectedVersion: item.version });
    if (!parsed.success) { setFailure("Enter a reason of 1 to 500 characters."); return; }
    setBusy(true);
    setFeedback("");
    setFailure("");
    try {
      await post(path + "/actions", reviewChanged, parsed.data);
      setSubmittedVersion(item.version);
      setReason("");
      setFeedback(action === "ACK" ? "Case acknowledged" : "Case resolved");
      refresh();
    } catch (error) {
      setFailure(message(error));
      if (error instanceof ApiError && error.code === "VERSION_CONFLICT") refresh();
    } finally { setBusy(false); }
  }

  return <>
    {failure && <ErrorState text={failure} />}
    {feedback && <p className="notice" role="status">{feedback}</p>}
    {action ? <form className="review-form" onSubmit={submit} aria-label="Review case action">
      <label htmlFor="review-reason">Reason</label>
      <textarea id="review-reason" value={reason} onChange={event => setReason(event.target.value)} rows={4} maxLength={500} required />
      <button className="button primary" disabled={busy || submittedVersion === item.version}>
        {busy ? "Saving…" : action === "ACK" ? "Acknowledge" : "Resolve case"}
      </button>
    </form> : <p className="muted">{readOnly ? "Recorded cases are read-only."
      : item.status === "ACKNOWLEDGED" ? "This case closes automatically when the order is fully paid."
        : "This case is closed."}</p>}
  </>;
}
