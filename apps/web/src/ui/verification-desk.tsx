"use client";

import Link from "next/link";
import { useState, type ChangeEvent, type ReactNode } from "react";
import type { AuditOperation } from "@ssa/contracts/audit-schema";
import { detail } from "@ssa/contracts/v1";
import { formatAmount } from "@ssa/domain";
import { importAuditFiles, type AuditFiles } from "../audit-import.ts";
import { href, label, runPath, timestamp } from "./api.ts";
import { useResource } from "./resource.ts";
import { displayAmount } from "./settlement.tsx";
import { Copy, ErrorState, Loading, TransactionReference } from "./shared.tsx";

const demoCommand = "docker compose run --build --rm testnet-demo --audit";
const auditCommand = "pnpm --silent audit:ledger --request request.json --evidence evidence.json --json > audit-result.json";
const cases = {
  omitted: "Missing operation", complete: "Complete report", earlier: "Earlier snapshot",
  exact: "Before the third payment", unavailable: "Provider unavailable"
} as const;
type Case = keyof typeof cases;
const caseHelp: Record<Case, string> = {
  omitted: "The audit found a payment absent from the report even though both listed receipts were confirmed.",
  complete: "All three payments appear in the report for the same cutoff.",
  earlier: "The report predates the third payment. The later audit shows it as a new operation.",
  exact: "Review the original 60 and 40 payments using the earlier ledger cutoff.",
  unavailable: "Simulated provider failure. This scenario uses an archived report."
};
type ReturnOrder = { run: string; order: string };
const recovery = {
  STALE_SNAPSHOT: "Compare a report at the same cutoff, or use the request for the earlier snapshot.",
  OUTSIDE_SCOPE: "Choose an evidence snapshot whose anchors agree with the merchant request.",
  UNVERIFIED_SNAPSHOT: "Generate an audit evidence file for the requested cutoff.",
  UNSUPPORTED_RELEVANT: "Review the unsupported operations shown below.",
  ANCHOR_MISMATCH: "Confirm the ledger anchors with the merchant and rerun the audit."
} as const;

export function VerificationDesk({ mode, selected, files, returnOrder }: {
  mode: "recorded" | "live"; selected: Case; files: AuditFiles; returnOrder?: ReturnOrder | undefined;
}) {
  const [imported, setImported] = useState<AuditFiles | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const live = mode === "live";
  const data = live ? imported : files;
  const simulated = !live && selected === "unavailable";
  const query = returnOrder ? { run: returnOrder.run, order: returnOrder.order } : {};

  async function load(event: ChangeEvent<HTMLInputElement>) {
    const uploads = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!uploads.length) return;
    setImported(null);
    setBusy(true);
    setError("");
    try { setImported(await importAuditFiles(uploads)); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "The audit files could not be opened."); }
    finally { setBusy(false); }
  }

  const importCard = live && <section className="panel detail-panel audit-import-card" aria-label="Import live audit">
    <h2>Check your audit files</h2>
    <p className="muted">Select the request, evidence and result JSON files from the local CLI. The files stay in this tab.</p>
    <label className="audit-upload">Import audit files
      <input type="file" accept=".json,application/json" multiple onChange={load} disabled={busy} />
    </label>
    {busy && <Loading text="Checking the imported files" />}
    {error && <ErrorState text={error} />}
    <details className="audit-disclosure">
      <summary>Run an audit locally</summary>
      <p>Use your merchant request and evidence files with the read-only CLI.</p>
      <Command name="audit command" value={auditCommand} />
      <p>With Compose running, create a fresh 60/40/20 demo using disposable Testnet accounts.</p>
      <Command name="live demo command" value={demoCommand} />
      <p className="muted">For the demo, select <code>late-request.json</code>, <code>omitted-evidence.json</code> and
        <code> l02-omitted-result.json</code> from the same directory under <code>output/testnet/ledger-audit/</code>.</p>
    </details>
  </section>;

  return <div className="audit-desk">
    <header className="page-heading">
      <div><p className="eyebrow">Verification Desk</p><h1>Single order audit</h1>
        <p>Compare a settlement report with a merchant request and its audited ledger range.</p></div>
      <div className="copy-line">
        {returnOrder && <Link className="button secondary" href={href("/orders/" + returnOrder.order, returnOrder.run)}>Back to order</Link>}
        <Link className="button secondary" href="/verify?mode=portfolio">Portfolio Audit</Link>
      </div>
    </header>
    <div className="panel audit-controls">
      <nav className="audit-switches audit-modes" aria-label="Audit mode">
        <Link className="button" aria-current={live ? undefined : "page"} scroll={false}
          href={href("/verify", undefined, { ...query, case: selected })}>Recorded Testnet</Link>
        <Link className="button" aria-current={live ? "page" : undefined} scroll={false}
          href={href("/verify", undefined, { ...query, case: selected, mode: "live" })}>Live Testnet</Link>
        <Link className="button secondary audit-switch-action" href="/demo">Back to demo</Link>
      </nav>
      {!live && <nav className="audit-switches" aria-label="Recorded scenarios">
        {(Object.keys(cases) as Case[]).map(key => <Link key={key} scroll={false}
          className="button" aria-current={selected === key ? "page" : undefined}
          href={href("/verify", undefined, { ...query, case: key })}>{cases[key]}</Link>)}
        <Link className="button" href="/demo#wrong-issuer">Wrong issuer</Link>
      </nav>}
    </div>
    {data && <AuditOverview files={data} simulated={simulated} live={live}
      description={live ? undefined : caseHelp[selected]}>
      {importCard}
    </AuditOverview>}
    {!data && importCard}
  </div>;
}

function Command({ name, value }: { name: string; value: string }) {
  return <div className="copy-line audit-command"><code>{value}</code><Copy name={name} value={value} /></div>;
}

function AuditOverview({ files, simulated, live, description, children }: {
  files: AuditFiles; simulated: boolean; live: boolean; description?: string | undefined; children: ReactNode;
}) {
  const { request, evidence, result } = files;
  const { fromLedger, toLedger, verifiedAt, observedAmounts, progress } = result;
  const { order, result: report } = evidence.evidence;
  const fullRange = result.rangeCoverage === "OBSERVED_RANGE_COMPLETE";
  const hasAmounts = fullRange || progress.observedTransactions > 0;
  const reportedUnits = BigInt(report.received.replace(".", ""));
  const delta = BigInt(observedAmounts.receivedUnits) - reportedUnits;
  const deltaAmount = (delta > 0n ? "+" : delta < 0n ? "-" : "") + formatAmount(delta < 0n ? -delta : delta);
  const suggestion = result.reasons.map(reason => recovery[reason as keyof typeof recovery]).find(Boolean) ??
    (result.rangeCoverage === "INCOMPLETE" || result.receiptVerification === "NETWORK_UNAVAILABLE"
      ? "Retry the same request in the local CLI. Keep the cutoff fixed when comparing results." : undefined);

  const comparable = fullRange && result.intentComparison === "MATCH" && result.snapshotComparison === "SAME_CUTOFF";
  const verdict = {
    MATCH: { title: "No differences in range", tone: "state-exact" },
    MISMATCH: { title: "Settlement discrepancy", tone: "state-partial" },
    INCONCLUSIVE: { title: "Unable to conclude", tone: "state-unpaid" }
  }[result.auditOutcome];

  return <>
    <section className="audit-result-grid" aria-label="Audit result overview">
      <section className="panel detail-panel audit-verdict">
        <span className={"pill " + verdict.tone}>{result.auditOutcome}</span>
        <p className="eyebrow">{simulated ? "Simulated provider failure" : live ? "Live Testnet · Imported CLI result" : "Recorded Testnet"}
          {evidence.provenance === "TRAINING_OMITTED_OPERATION" && " · Training case"}</p>
        <h2>{verdict.title}</h2>
        {description && <p className="muted">{description}</p>}
        {suggestion && <p>{suggestion}</p>}
        <footer className="audit-verdict-footer">
          <dl><dt>Order</dt><dd>{request.externalId}</dd></dl>
          <Download name={simulated ? "simulated result" : "result"} data={result} />
        </footer>
      </section>
      <section id="audit-scope" className="panel detail-panel audit-scope-card" aria-label="Audit scope">
        <h2>Audit scope</h2>
        <dl className="audit-facts">
          <div><dt>Ledger range</dt><dd>{fromLedger.sequence} to {toLedger.sequence}</dd></div>
          <div><dt>Requested cutoff</dt><dd><time dateTime={result.cutoffTime}>{timestamp(result.cutoffTime)}</time></dd></div>
          <div><dt>Range coverage</dt><dd>{label(result.rangeCoverage)}</dd></div>
          <div><dt>{live ? "CLI verification time" : "Recorded verification time"}</dt>
            <dd>{simulated ? "No network attempt" : <time dateTime={verifiedAt}>{timestamp(verifiedAt)}</time>}</dd></div>
        </dl>
        <details className="audit-disclosure"><summary>Scope and ledger anchors</summary>
          <p>Checks direct Stellar Classic payments for the specified Testnet address, memo, asset and closed ledger range.</p>
          <p>Coverage depends on the selected RPC provider. The merchant supplies the trusted order terms.</p>
          <dl className="audit-facts">
            <div><dt>Rules</dt><dd>{result.rulesVersion}</dd></div>
            {[fromLedger, toLedger].map((anchor, index) => <div key={index}><dt>{index ? "End ledger" : "Start ledger"} {anchor.sequence}</dt>
              <dd><code>{anchor.hash}</code></dd></div>)}
          </dl>
        </details>
      </section>
      <section className="panel detail-panel audit-amounts-card" aria-label="Settlement comparison">
        <div className="between">
          <h2>Settlement comparison</h2><strong className="audit-asset">{request.asset.code}</strong>
        </div>
        <dl className="audit-amount-grid" aria-label="Settlement amounts">
          <div><dt>Expected</dt><dd title={request.expected}>{displayAmount(request.expected)}</dd></div>
          <div><dt>Reported{order.asset.code !== request.asset.code && " · " + order.asset.code}</dt>
            <dd title={report.received}>{displayAmount(report.received)}</dd></div>
          <div><dt>{fullRange ? "Rescanned" : "Rescanned so far"}</dt><dd>{hasAmounts
            ? displayAmount(formatAmount(BigInt(observedAmounts.receivedUnits))) : <span className="audit-amount-note">Unavailable</span>}</dd></div>
          <div className={comparable ? "audit-amount-accent" : undefined}>
            <dt>Difference</dt><dd title={comparable ? deltaAmount : undefined}>{comparable
              ? displayAmount(deltaAmount) : <span className="audit-amount-note">Not comparable</span>}</dd>
          </div>
        </dl>
        {fullRange && <p className="cell-caption">Observed excess {displayAmount(formatAmount(BigInt(observedAmounts.excessUnits)))} {request.asset.code}</p>}
      </section>
    </section>
    {children}
    <Operations files={files} />
    <div className="detail-grid">
      <section className="panel detail-panel audit-verification" aria-label="Verification statuses">
        <h2>Verification checks</h2>
        <div className="audit-checks">
          <Check title="Local calculation" text={result.localConsistency === "LOCAL_MATCH" ? "Consistent" : "Inconsistent"}
            state={result.localConsistency === "LOCAL_MATCH" ? "pass" : "fail"} code={result.localConsistency} />
          <Check title="Included receipts" text={result.receiptVerification === "NETWORK_CONFIRMED"
            ? live ? "Confirmed by CLI" : "Confirmed at capture"
            : result.receiptVerification === "NETWORK_MISMATCH" ? "Receipt mismatch" : "Unavailable"}
            state={result.receiptVerification === "NETWORK_CONFIRMED" ? "pass"
              : result.receiptVerification === "NETWORK_MISMATCH" ? "fail" : "caution"} code={result.receiptVerification} />
        </div>
        <dl className="audit-facts">
          <div><dt>Merchant context</dt><dd>{label(result.intentComparison)}</dd></div>
          <div><dt>Evidence snapshot</dt><dd>{{
            SAME_CUTOFF: "Same cutoff", STALE_SNAPSHOT: "Earlier snapshot", OUTSIDE_SCOPE: "Outside scope", UNVERIFIED: "Unverified"
          }[result.snapshotComparison]} <code>{result.snapshotComparison}</code></dd></div>
        </dl>
      </section>
      <section className="panel detail-panel" aria-label="Range coverage">
        <h2>Range coverage</h2>
        <p className={"pill " + (fullRange ? "state-exact" : "state-partial")}>{label(result.rangeCoverage)}</p>
        <dl className="facts">
          <div><dt>Ledgers reviewed</dt><dd>{progress.ledgers} of {toLedger.sequence - fromLedger.sequence + 1}</dd></div>
          <div><dt>Transactions inspected</dt><dd>{progress.observedTransactions}
            {progress.ledgers > 0 && <> of {progress.expectedTransactions} in reviewed ledgers</>}</dd></div>
          <div><dt>RPC pages requested</dt><dd>{progress.pages}</dd></div>
          <div><dt>Last observed provider range</dt><dd>{progress.providerRange
            ? `${progress.providerRange.oldestLedger} to ${progress.providerRange.latestLedger}` : "Unavailable in this result"}</dd></div>
        </dl>
        {!!result.reasons.length && <ul className="audit-reasons" aria-label="Audit diagnostics">
          {result.reasons.map(reason => <li key={reason}><code>{reason}</code></li>)}
        </ul>}
      </section>
    </div>
    <section className="panel detail-panel audit-documents" aria-label="Compared files">
      <h2>Compared files</h2>
      <div className="detail-grid">
        <Context title="Trusted merchant request" order={request} dateLabel="Created" date={request.createdAt}
          from={request.fromLedger.sequence} to={request.toLedger.sequence} />
        <Context title="Settlement evidence" order={order} dateLabel="As of" date={evidence.evidence.asOf}
          from={evidence.fromLedger.sequence} to={evidence.toLedger.sequence} />
      </div>
      {!!result.differences.differingFields.length && <p className="muted">Differing fields{" "}
        {result.differences.differingFields.map(field => <code key={field}>{field} </code>)}</p>}
      <div className="copy-line">
        <Download name="request" data={request} /><Download name="evidence" data={evidence} />
        {live && <LocalOrderLink runId={evidence.evidence.runId} orderId={order.id} />}
      </div>
    </section>
  </>;
}

function LocalOrderLink({ runId, orderId }: { runId: string; orderId: string }) {
  const { value, stale } = useResource(runPath(runId) + "/intents/" + encodeURIComponent(orderId), detail);
  if (stale || value?.id !== orderId || value.runId !== runId) return null;
  return <Link href={href("/orders/" + orderId, runId)} prefetch={false}>Open order in local SSA</Link>;
}

function Context({ title, order, dateLabel, date, from, to }: {
  title: string; order: AuditFiles["request"] | AuditFiles["evidence"]["evidence"]["order"];
  dateLabel: string; date: string; from: number; to: number;
}) {
  return <div className="audit-context">
    <h3>{title}</h3>
    <p>{order.externalId} · {order.expected} {order.asset.code}</p>
    <details><summary>Payment details</summary>
      <dl className="facts">
        <div><dt>{dateLabel}</dt><dd>{timestamp(date)}</dd></div>
        <div><dt>Declared ledger range</dt><dd>{from} to {to}</dd></div>
        <div><dt>Due</dt><dd>{timestamp(order.dueAt)}</dd></div>
        <div><dt>Issuer</dt><dd><code>{order.asset.issuer}</code></dd></div>
        <div><dt>Destination</dt><dd><code>{order.destination}</code></dd></div>
        <div><dt>Text memo</dt><dd><code>{order.memo}</code></dd></div>
      </dl>
    </details>
  </div>;
}

function Check({ title, text, state, code }: { title: string; text: string; state: "pass" | "fail" | "caution"; code: string }) {
  return <section aria-label={title} className="audit-check">
    <h3>{title}</h3>
    <p className={"pill " + { pass: "state-exact", fail: "state-overpaid", caution: "state-partial" }[state]}>{text}</p>
    <code className="cell-caption">{code}</code>
  </section>;
}

function Download({ name, data }: { name: string; data: object }) {
  function download() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2) + "\n"], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "audit-" + name.replaceAll(" ", "-") + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <button className="button secondary small" type="button" onClick={download}>Download {name}</button>;
}

function Operations({ files }: { files: AuditFiles }) {
  const { evidence, result } = files;
  const { differences } = result;
  const key = (operation: Pick<AuditOperation, "txHash" | "opIndex">) => operation.txHash + ":" + operation.opIndex;
  const included = evidence.evidence.operations.map(op => ({
    op, status: op.disposition === "ACCEPTED" ? "Included in evidence" : label(op.disposition)
  }));
  const rows = new Map(included.map(row => [key(row.op), { op: row.op as AuditOperation, status: row.status }]));
  for (const [status, operations] of [
    ["Missing from evidence", differences.missingOperations], ["Unexpected in evidence", differences.unexpectedOperations],
    ["After evidence cutoff", differences.newOperations]
  ] as const) {
    for (const op of operations) rows.set(key(op), { op, status });
  }
  for (const field of differences.differingFields) {
    const id = field.startsWith("operation.") ? field.slice(10) : "";
    const row = rows.get(id);
    if (row) row.status = "Fields differ";
  }
  const ordered = [...rows.values()].sort((a, b) => a.op.ledger - b.op.ledger ||
    a.op.applicationOrder - b.op.applicationOrder || a.op.opIndex - b.op.opIndex);
  return <section className="panel orders-panel" aria-label="Payment operation differences">
    <div className="section-heading"><h2>Payment operations</h2><span className="count">{ordered.length}</span></div>
    {ordered.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label="Scrollable audit operations">
      <table className="audit-table" aria-label="Audit operations">
        <thead><tr><th scope="col">Transaction</th><th scope="col">Index</th><th scope="col">Ledger</th>
          <th scope="col">Amount</th><th scope="col">Finding</th></tr></thead>
        <tbody>{ordered.map(({ op, status }) => <tr key={key(op)}>
          <th scope="row"><TransactionReference hash={op.txHash} mode={evidence.evidence.mode} />
            <details className="audit-trace"><summary>Operation trace</summary>
              <dl className="facts">
                <div><dt>Transaction hash</dt><dd><code>{op.txHash}</code></dd></div>
                <div><dt>Source</dt><dd><code>{op.source}</code></dd></div>
                <div><dt>Destination</dt><dd><code>{op.destination}</code></dd></div>
                <div><dt>Issuer</dt><dd><code>{op.asset.issuer ?? "Native asset"}</code></dd></div>
                {op.memo.type === "text" && <div><dt>Text memo</dt><dd><code>{op.memo.value}</code></dd></div>}
                <div><dt>Closed</dt><dd>{timestamp(op.closedAt)}</dd></div>
              </dl>
            </details>
          </th>
          <td>{op.opIndex}</td><td>{op.ledger}</td><td className="amount nowrap">{formatAmount(BigInt(op.units))} {op.asset.code}</td>
          <td><span className={status === "Missing from evidence" ? "pill state-overpaid" : undefined}>{status}</span></td>
        </tr>)}</tbody>
      </table>
    </div> : <p className="empty table-empty">No report operations or audit differences are available.</p>}
    {!!differences.unhandledRelevantOperations.length && <div className="detail-panel">
      <h3>Unsupported operations in scope</h3>
      <ul>{differences.unhandledRelevantOperations.map(op => <li key={key(op)}>
        <TransactionReference hash={op.txHash} mode={evidence.evidence.mode} />
        <span>Ledger {op.ledger} · operation {op.opIndex}</span>
      </li>)}</ul>
    </div>}
  </section>;
}
