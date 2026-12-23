"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import type { Manifest, PortfolioResult } from "@ssa/contracts/portfolio";
import { formatAmount } from "@ssa/domain";
import { importPortfolioFiles } from "../portfolio-import.ts";
import { label, timestamp } from "./api.ts";
import { Copy, ErrorState, TransactionReference } from "./shared.tsx";

const cases = { overlap: "Recorded scan", receipts: "Recorded receipts", offline: "Files only",
  synthetic: "Synthetic 100", split: "Split payment", outage: "Simulated outage" };
type Example = keyof typeof cases;
const money = (units: string | null) => units === null ? "Not verified" : formatAmount(BigInt(units)).replace(/\.0+$/, "");
const nextAction: Partial<Record<PortfolioResult["conflicts"][number]["code"],string>> = {
  AMBIGUOUS_REFERENCE: "Check the payment routes on the original obligations.",
  CLAIMED_OVERLAP: "Compare the report references with the original obligations.",
  DUPLICATE_OPERATION_CLAIM: "Review both obligations before assigning this operation.",
  OMITTED_OPERATION: "Compare this operation with the report at the same cutoff.",
  UNASSIGNED_INFLOW: "Review the incoming operation and the declared routes."
};
const findingTitle: Partial<Record<PortfolioResult["conflicts"][number]["code"], string>> = {
  AMBIGUOUS_REFERENCE: "Shared payment reference",
  CLAIMED_OVERLAP: "Overlapping claims",
  DUPLICATE_OPERATION_CLAIM: "Operation claimed twice",
  UNVERIFIED_CLAIM: "Unverified claim"
};

export function PortfolioDesk(props: { selected: "import" } | { selected: Example; result: PortfolioResult; manifest: Manifest }) {
  const { selected } = props;
  const prefetch = selected === "import" ? false : null;
  return <div className="portfolio-desk">
    <header className="page-heading">
      <div><p className="eyebrow">Verification Desk</p><h1>Portfolio Audit</h1>
        <p>Check whether separate obligations claim the same Stellar operation.</p></div>
      <Link className="button secondary" href="/verify" prefetch={prefetch}>Single order audit</Link>
    </header>
    <nav className="panel audit-switches" aria-label="Portfolio examples">
      {Object.entries(cases).map(([id,title]) => <Link key={id} className="button"
        aria-current={selected === id ? "page" : undefined} href={"/verify?mode=portfolio&case=" + id} scroll={false} prefetch={prefetch}>{title}</Link>)}
      <Link className="button secondary audit-switch-action" aria-current={selected === "import" ? "page" : undefined}
        href="/verify?mode=portfolio&case=import" scroll={false} prefetch={prefetch}>Import files</Link>
    </nav>
    {props.selected === "import" ? <PortfolioImport /> :
      <PortfolioOutput result={props.result} manifest={props.manifest} example={props.selected} />}
  </div>;
}

function PortfolioImport() {
  const manifest = useRef<HTMLInputElement>(null);
  const request = useRef<HTMLInputElement>(null);
  const reports = useRef<HTMLInputElement>(null);
  const [trusted, setTrusted] = useState(false);
  const [data, setData] = useState<Awaited<ReturnType<typeof importPortfolioFiles>> | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");

  function resetResult() {
    setData(null);
    setFailure("");
  }

  async function checkFiles() {
    resetResult();
    const manifestFile = manifest.current?.files?.[0];
    const requestFile = request.current?.files?.[0];
    if (!manifestFile || !requestFile) {
      setFailure("Choose both a merchant manifest and a portfolio audit request.");
      return;
    }
    setBusy(true);
    try {
      setData(await importPortfolioFiles(manifestFile, requestFile, Array.from(reports.current?.files ?? []),
        trusted ? "VERIFIER_SUPPLIED" : "UNAUTHENTICATED"));
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "The files could not be checked.");
    } finally { setBusy(false); }
  }

  function clearFiles() {
    for (const field of [manifest, request, reports]) if (field.current) field.current.value = "";
    setTrusted(false);
    resetResult();
  }

  return <>
    <section className="panel detail-panel audit-import-card" aria-labelledby="portfolio-import-heading">
      <header>
        <h2 id="portfolio-import-heading">Check your files offline</h2>
        <p className="muted" id="portfolio-file-limits">Files stay in this tab. Choose JSON files up to 2 MiB each and 16 MiB in total.</p>
      </header>
      <div className="portfolio-files">
        <label className="audit-upload">Merchant manifest
          <input ref={manifest} type="file" accept=".json,application/json" onChange={resetResult} disabled={busy} />
        </label>
        <label className="audit-upload">Portfolio audit request
          <input ref={request} type="file" accept=".json,application/json" onChange={resetResult} disabled={busy} />
        </label>
        <label className="audit-upload">Evidence reports (optional)
          <input ref={reports} type="file" accept=".json,application/json" multiple onChange={resetResult} disabled={busy}
            aria-describedby="portfolio-reports-help" />
        </label>
      </div>
      <p className="cell-caption" id="portfolio-reports-help">Choose up to 15 audit evidence v1 files. Without reports, the check inspects the manifest and payment routes.</p>
      <label className="portfolio-trust"><input type="checkbox" checked={trusted} disabled={busy}
        onChange={event => { setTrusted(event.target.checked); resetResult(); }} />
        I obtained the manifest separately from the reports</label>
      <div className="copy-line portfolio-import-actions">
        <button className="button primary" type="button" disabled={busy} onClick={checkFiles}>
          {busy ? "Checking files…" : "Check files"}</button>
        <button className="button secondary" type="button" disabled={busy} onClick={clearFiles}>Clear files</button>
      </div>
      {failure && <ErrorState text={failure} />}
    </section>
    {data && <>
      {data.files.length > 0 && <section className="panel detail-panel" aria-label="Report files">
        <h2>Report files</h2>
        <ul className="audit-reasons">{data.files.map((file, index) =>
          <li key={index}>{file.name} · {label(file.status)}</li>)}</ul>
      </section>}
      <PortfolioOutput result={data.result} manifest={data.manifest} />
    </>}
  </>;
}

function downloadResult(result: PortfolioResult) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "portfolio-offline.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function PortfolioOutput({ result, manifest, example }: { result: PortfolioResult; manifest: Manifest; example?: Example }) {
  const { progress, verifiedAt, receiptVerification, rangeCoverage } = result;
  const recorded = result.source === "RECORDED_TESTNET";
  const overlap = result.conflicts.find(c => c.code === "CLAIMED_OVERLAP");
  const source = example === undefined ? "Local files" : example === "outage" ? "Simulated provider failure" :
    example === "synthetic" ? "Synthetic reports" : recorded ? "Recorded Testnet" : "Offline on recorded files";
  const directory = "fixtures/" + (example === "synthetic" ? "synthetic" : "recorded") + "/portfolio/";
  const split = example === "split" || example === "outage";
  const prefix = directory + (split ? "split-" : "");
  const command = "pnpm --silent audit:portfolio --manifest " + prefix + "manifest.json --request " + prefix +
    "request.json --evidence " + (split ? "fixtures/recorded/ledger-audit/early-evidence.json" : prefix + "a.json") +
    " --evidence " + prefix + "b.json --trusted-context --mode " +
    (result.mode === "OFFLINE" ? "offline" : result.mode === "RECEIPT_CHECK" ? "receipts" : "scan") + " --json";
  const outcomeTone = { MATCH: "state-exact", MISMATCH: "state-partial", INCONCLUSIVE: "state-unpaid" };
  const reportsPassed = result.reports.filter(report => report.localConsistency === "LOCAL_MATCH").length;
  return <section className="audit-result-grid" aria-label="Portfolio result">
    <section className="panel detail-panel audit-verdict">
      <dl className="portfolio-outcome">
        <div><dt className="sr-only">Portfolio</dt>
          <dd><span className={"pill " + outcomeTone[result.portfolioOutcome]}>{result.portfolioOutcome}</span></dd></div>
      </dl>
      <p className="eyebrow">{source} · {label(result.mode)}</p>
      <h2>{example === undefined ? "Offline check result" : overlap ? "Same receipt, distinct obligations" :
        example === "split" ? "Two payments for one obligation" : "Unable to verify the range"}</h2>
      <p className="muted">{example === undefined ? "The browser checked the supplied files and payment routes. Network verification requires the local CLI."
        : overlap ? "The invoices share a destination, memo and asset. Review the original invoices before assigning the payment."
        : example === "split" ? "The first invoice received 60 and 40. The second remains unpaid. The reports agree with the recorded scan."
        : "The simulated provider returned HTTP 503. Retry the same window before relying on any reported amount."}</p>
      <footer className="audit-verdict-footer">
        <dl><dt>Recommendation</dt><dd>{result.recommendation === "HOLD_REVIEW" ? "Hold for merchant review" : "Merchant policy applies"}</dd></dl>
        {example === undefined ? <button className="button secondary" type="button" onClick={() => downloadResult(result)}>Download JSON</button> :
          <a className="button secondary" download={"portfolio-" + example + ".json"}
            href={"data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(result, null, 2))}>Download JSON</a>}
      </footer>
    </section>
    <section className="panel detail-panel audit-scope-card" aria-labelledby="portfolio-scope-title">
      <h2 id="portfolio-scope-title">Audit scope</h2>
      <dl className="audit-facts">
        <div><dt>Receipts</dt><dd>{label(receiptVerification)}</dd></div>
        <div><dt>Range coverage</dt><dd>{label(rangeCoverage)}</dd></div>
        <div><dt>Ledgers</dt><dd>{result.fromLedger.sequence} to {result.toLedger.sequence}</dd></div>
        <div><dt>Cutoff</dt><dd>{timestamp(result.cutoffTime)}</dd></div>
      </dl>
      <details className="audit-disclosure">
        <summary>Verification details</summary>
        <dl className="audit-facts">
          <div><dt>{result.contextOrigin === "VERIFIER_SUPPLIED" ? "Verifier-supplied context" : "Unverified context"}</dt>
            <dd>{label(result.contextOutcome)}</dd></div>
          <div><dt>Allocation</dt><dd>{label(result.allocationOutcome)}</dd></div>
          {recorded && verifiedAt && <div><dt>Captured at</dt><dd>{timestamp(verifiedAt)}</dd></div>}
          {progress && <div><dt>Transactions checked</dt><dd>{progress.observedTransactions} of {progress.expectedTransactions}</dd></div>}
          {result.mode === "BOUNDED_SCAN" && <div><dt>Last observed provider range</dt><dd>{progress?.providerRange
            ? `${progress.providerRange.oldestLedger} to ${progress.providerRange.latestLedger}` : "Unavailable in this result"}</dd></div>}
        </dl>
      </details>
    </section>
    {result.summaryByAsset.map(row => {
      const confirmed = row.confirmedOverlapDelta !== null;
      const overlapUnits = confirmed ? row.confirmedOverlapDelta : row.claimedOverlapDelta;
      const overlapLabel = confirmed ? (row.confirmedPartial ? "Confirmed overlap (partial)" : "Confirmed overlap") : "Claimed overlap";
      return <section key={row.asset.code + ":" + row.asset.issuer} className="panel detail-panel audit-amounts-card">
        <div className="between">
          <h2>Portfolio amounts</h2><strong className="audit-asset">{row.asset.code}</strong>
        </div>
        <dl className="audit-amount-grid">
          <div><dt>Expected</dt><dd>{money(row.declaredExpected)}</dd></div>
          <div><dt>{row.claimsPartial ? "Claimed (partial)" : "Claimed"}</dt><dd>{money(row.reportedClaimTotal)}</dd></div>
          <div><dt>Unique claimed</dt><dd>{money(row.uniqueClaimedUnits)}</dd></div>
          <div className={overlapUnits && BigInt(overlapUnits) > 0n ? "audit-amount-accent" : undefined}>
            <dt>{overlapLabel}</dt><dd>{money(overlapUnits)}</dd>
          </div>
        </dl>
        <details className="audit-disclosure">
          <summary>More amounts and asset issuer</summary>
          <dl className="audit-facts">
            <div><dt>Unique confirmed</dt><dd>{money(row.uniqueConfirmedClaimed)}</dd></div>
            {confirmed ? <div><dt>Claimed overlap</dt><dd>{money(row.claimedOverlapDelta)}</dd></div>
              : <div><dt>Confirmed overlap</dt><dd>Not verified</dd></div>}
            {result.mode === "BOUNDED_SCAN" && <>
              <div><dt>Observed in scope</dt><dd>{money(row.uniqueObservedInScope)}</dd></div>
              <div><dt>Assigned</dt><dd>{money(row.observedAssigned)}</dd></div>
              <div><dt>Unassigned</dt><dd>{money(row.observedUnassigned)}</dd></div>
              <div><dt>Contested</dt><dd>{money(row.observedContested)}</dd></div>
            </>}
            <div className="portfolio-issuer"><dt>Issuer</dt><dd><code>{row.asset.issuer}</code></dd></div>
          </dl>
        </details>
        {!confirmed && <p className="cell-caption">Confirmed overlap: Not verified</p>}
      </section>;
    })}
    <section className="panel detail-panel portfolio-findings" aria-labelledby="portfolio-findings-title">
      <h2 id="portfolio-findings-title">Findings</h2>
      <p className="muted">{result.reports.length === 0 ? "No evidence reports supplied." :
        reportsPassed + " of " + result.reports.length + " reports passed local checks."}</p>
      {result.conflicts.length > 0 && <ul className="portfolio-findings-list" aria-label="Portfolio findings">{result.conflicts.map((c, index) =>
        <li key={index}>
          <div className="between"><strong>{findingTitle[c.code] ?? label(c.code)}</strong>
            <span className="pill state-unpaid">{label(c.certainty)}</span></div>
          <code className="muted">{c.code}</code>
          {c.intentIds.length > 0 && <p className="cell-caption">{c.intentIds.map(id =>
            manifest.intents.find(item => item.intentId === id)?.externalId ?? id).join(", ")}</p>}
          {c.operation && <details className="audit-trace"><summary>Operation trace</summary>
            <div className="copy-line"><code>{c.operation.txHash}</code>
              <Copy name={"transaction " + c.operation.txHash} value={c.operation.txHash} /></div>
            <p>Index {c.operation.opIndex}{c.units !== null && c.asset && <> · {money(c.units)} {c.asset.code}</>}</p>
            {c.asset && <p>Issuer <code>{c.asset.issuer}</code></p>}
            {result.intents.filter(row => c.intentIds.includes(row.intentId)).map(row => {
              const route = manifest.intents.find(intent => intent.intentId === row.intentId);
              const reports = [...new Set(row.claims.filter(op => op.txHash === c.operation!.txHash &&
                op.opIndex === c.operation!.opIndex).map(op => op.digest))];
              return <div key={row.intentId}><p>{row.externalId}{route && <> · Memo <code>{route.memo}</code>
                {" · Destination "}<code>{route.destination}</code></>}</p>
                {reports.map(digest => <p key={digest}>Report <code>{digest}</code></p>)}
              </div>;
            })}
            {nextAction[c.code] && <p>{nextAction[c.code]}</p>}
          </details>}
        </li>)}</ul>}
      {!result.conflicts.length && <p className="portfolio-no-findings">No conflicts in this result.</p>}
    </section>
    <section className="panel detail-panel portfolio-obligations" aria-label="Obligations">
      <h2>Obligations and operation references</h2>
      {result.intents.map((row,i) => <details className="audit-context" key={row.intentId}>
        <summary><span className="portfolio-obligation">
          <strong>{row.externalId}</strong>
          <span>{row.reportedUnits === null ? "No comparable report" : money(row.reportedUnits) + " " + row.asset.code + " claimed"}</span>
          <small className="muted">{row.claims.length} {row.claims.length === 1 ? "operation" : "operations"}</small>
        </span></summary>
        <p>Destination <code>{manifest.intents[i]!.destination}</code></p>
        <p>Memo <code>{manifest.intents[i]!.memo}</code></p>
        <p>Intent <code>{row.intentId}</code></p>
        <p>{row.reconstructed ? label(row.reconstructed.amountState) : "Allocation unresolved"}</p>
        {row.claims.map(op => <div key={op.digest + ":" + op.txHash + ":" + op.opIndex}>
          {example === undefined ? <div className="copy-line"><code>{op.txHash}</code>
            <Copy name={"transaction " + op.txHash} value={op.txHash} /></div> :
            <TransactionReference hash={op.txHash} mode={example === "synthetic" ? "SYNTHETIC" : "RECORDED_TESTNET"} />}
          <p>Index {op.opIndex} · {money(op.units)} {row.asset.code} · {op.confirmed ? "Confirmed at capture" : "Not verified"}</p>
          <p>Report <code>{op.digest}</code></p>
        </div>)}
      </details>)}
      {example !== undefined && <details className="audit-context">
        <summary>{result.mode === "OFFLINE" ? "Repeat offline" : "Check current Testnet history"}</summary>
        <p>{result.mode === "OFFLINE" ? "This command reads local files only." :
          "This read-only command depends on retained Testnet history."}</p>
        <code>{command}</code>
      </details>}
    </section>
    {example !== undefined && <p className="portfolio-note cell-caption">Training invoices. {recorded ? "Saved Testnet result." : "This example runs without Stellar requests."}
      {" "}SSAUSD is a Testnet asset with no monetary value.</p>}
  </section>;
}
