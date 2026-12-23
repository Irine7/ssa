"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { archiveAvailability, replayAdvanced, replayImported, replayOverview } from "@ssa/contracts/replay";
import { prefix } from "@ssa/contracts/v1";
import { href, message, post, runPath, timestamp } from "./api.ts";
import { useResource } from "./resource.ts";
import { Amount } from "./settlement.tsx";
import { Copy, ErrorState, Loading, State, TransactionReference } from "./shared.tsx";

const steps = [
  { action: "Apply first payment", title: "First payment", explanation: "60 SSAUSD arrives. The order needs 40 more." },
  { action: "Recheck the same transaction", title: "Same transaction checked again", explanation: "The first operation was already credited. The received total stays at 60." },
  { action: "Apply remaining payment", title: "Remaining payment", explanation: "A different transaction brings the total to 100. The short payment case closes." }
];

export type IssuerExample = {
  expectedIssuer: string; observedIssuer: string; amount: string; received: string; hash: string; ledger: number;
};

export function Demo({ run, liveRun, example }: {
  run?: string | undefined; liveRun?: string | undefined; example: IssuerExample;
}) {
  const router = useRouter();
  const key = useRef<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [checkArchive, setCheckArchive] = useState(false);
  const archive = useResource(checkArchive ? prefix + "/demo/archive-status" : null, archiveAvailability);
  async function start() {
    setError("");
    setBusy(true);
    key.current ??= crypto.randomUUID();
    try {
      const replay = await post(prefix + "/demo/replay", replayImported, {}, key.current);
      router.replace(href("/demo", replay.runId));
      key.current = undefined;
    } catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }
  return <>
    <header className="page-heading"><div><p className="eyebrow">Recorded Testnet</p><h1>Settlement demo</h1>
      <p>Follow order SALE-1042 from the first payment to settlement.</p></div>
      <button className={"button " + (run ? "secondary" : "primary")} disabled={busy} onClick={start}>
        {busy ? "Starting replay…" : run ? "Start a new replay" : "Start replay"}</button>
    </header>
    {error && <ErrorState text={error} retry={start} />}
    {run ? <ReplaySession key={run} run={run} /> : <section className="panel detail-panel replay-panel">
      <div className="between"><h2>Replay steps</h2><strong className="audit-asset">100 SSAUSD</strong></div>
      <ol className="replay-timeline">
        {steps.map(step => <li key={step.title}><strong>{step.title}</strong><p className="muted">{step.explanation}</p></li>)}
      </ol>
    </section>}
    <div className="detail-grid replay-tools">
      <section id="wrong-issuer" className="panel detail-panel replay-panel">
        <h2>Wrong issuer on SALE-1043</h2>
        <dl className="audit-amount-grid">
          <div><dt>Observed</dt><dd><Amount value={example.amount} /> <small>SSAUSD</small></dd></div>
          <div><dt>Credited</dt><dd><Amount value={example.received} /> <small>SSAUSD</small></dd></div>
        </dl>
        <details className="audit-disclosure">
          <summary>Issuer and transaction details</summary>
          <dl className="facts">
            <div><dt>Expected SSAUSD issuer</dt><dd><code>{example.expectedIssuer}</code></dd></div>
            <div><dt>Observed SSAUSD issuer</dt><dd><code>{example.observedIssuer}</code></dd></div>
            <div><dt>Testnet ledger {example.ledger} / operation 0</dt><dd><TransactionReference hash={example.hash} mode="RECORDED_TESTNET" /></dd></div>
          </dl>
        </details>
      </section>
      <section className="panel detail-panel replay-panel">
        <h2>Archived receipt availability</h2>
        <p className="muted">Check whether Testnet still has the receipts used in the replay.</p>
        <button className="button secondary" disabled={checkArchive && !archive.value && !archive.failure} onClick={() => {
          if (checkArchive) archive.retry();
          else setCheckArchive(true);
        }}>Check Testnet receipts</button>
        {checkArchive && !archive.value && !archive.failure && <p role="status">Checking Testnet…</p>}
        {archive.failure && <ErrorState text={archive.failure} retry={archive.retry} />}
        {archive.value && <>
          <p className="cell-caption">Checked {timestamp(archive.value.checkedAt)}</p>
          <ul className="timeline replay-receipts">{archive.value.receipts.map(({ hash, status }) => <li key={hash}>
            <TransactionReference hash={hash} mode="RECORDED_TESTNET" />
            <span className={"pill " + (status === "CONFIRMED" ? "state-exact" : "state-partial")}>
              {{ CONFIRMED: "Confirmed on Testnet", NOT_FOUND: "Receipt unavailable in current RPC history",
                MISMATCH: "Receipt differs from capture", UNAVAILABLE: "Testnet RPC unavailable" }[status]}
            </span>
          </li>)}</ul>
        </>}
      </section>
      <section className="panel detail-panel replay-panel">
        <h2>Find a missing payment</h2>
        <p className="muted">Two included receipts confirm 100 SSAUSD. Audit the same ledger range to find the third payment.</p>
        <Link className="button secondary" href="/verify?case=omitted">Open Verification Desk</Link>
      </section>
      <section className="panel detail-panel replay-panel">
        <h2>Live Testnet</h2>
        <div className="copy-line">
          {liveRun && <Link className="button secondary" href={href("/", liveRun)}>Open latest live run</Link>}
          <Link className="button secondary" href="/verify?mode=live">Run a live ledger audit locally</Link>
        </div>
        <details className="audit-disclosure">
          <summary>Send Testnet payments with the CLI</summary>
          <div className="copy-line audit-command"><code>docker compose run --build --rm testnet-demo --step</code>
            <Copy name="live demo command" value="docker compose run --build --rm testnet-demo --step" /></div>
        </details>
      </section>
    </div>
  </>;
}

function ReplaySession({ run }: { run: string }) {
  const path = runPath(run) + "/replay";
  const result = useResource(path, replayOverview);
  const [advances, setAdvances] = useState<ReturnType<typeof replayAdvanced.parse>[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const key = useRef<string | undefined>(undefined);
  const replay = result.value;
  if (!replay) return result.failure ? <ErrorState text={result.failure} retry={result.retry} /> : <Loading text="Loading replay" />;
  const history = [...replay.steps];
  for (const step of advances) if (step.completedSteps === history.length + 1) history.push(step);
  const latest = history.at(-1);
  const next = steps[history.length];
  const awaitingHistory = (advances.at(-1)?.completedSteps ?? 0) > history.length;
  async function apply() {
    setBusy(true);
    setError("");
    key.current ??= crypto.randomUUID();
    try {
      const step = await post(path + "/next", replayAdvanced, {}, key.current);
      setAdvances(previous => [...previous, step]);
      key.current = undefined;
      result.retry();
    } catch (failure) { setError(message(failure)); result.retry(); }
    finally { setBusy(false); }
  }
  return <>
    <section className="panel detail-panel replay-panel">
      <div className="between"><h2>Current settlement</h2><strong className="audit-asset">SSAUSD</strong></div>
      <dl className="audit-amount-grid" aria-label="Current settlement">
        <div className="audit-amount-accent"><dt>Received</dt><dd data-testid="replay-received">
          <Amount value={latest?.received ?? "0.0000000"} /></dd></div>
        <div><dt>Outstanding</dt><dd data-testid="replay-outstanding"><Amount value={latest?.outstanding ?? replay.expected} /></dd></div>
        <div><dt>Credited operations</dt><dd data-testid="replay-operations">{latest?.allocations ?? 0}</dd></div>
        <div><dt>Payment status</dt><dd><State value={latest?.amountState ?? "UNPAID"} /></dd></div>
      </dl>
      <p className="cell-caption" role="status">{history.length} of {replay.totalSteps} steps · As of {timestamp(latest?.asOf ?? replay.asOf)}</p>
      {result.failure && <ErrorState text={result.failure} retry={result.retry} />}
      {error && <ErrorState text={error} />}
      <div className="copy-line replay-actions-row">
        {next && <button className="button primary" onClick={apply} disabled={busy || awaitingHistory}>{busy ? "Applying…" : next.action}</button>}
        <Link className="button secondary" href={href("/orders/" + replay.intentId, run)}>Open order</Link>
        <a className="button secondary" href={runPath(run) + "/intents/" + replay.intentId + "/evidence"} download={replay.externalId + "-evidence.json"}>Download evidence</a>
      </div>
      {!next && <p className="cell-caption">Check the downloaded file with <code>pnpm verify --file &lt;path&gt;</code>.
        Add <code>--online</code> to check its receipts on Testnet.</p>}
    </section>
    <section className="panel detail-panel replay-panel">
      <h2>Replay steps</h2>
      <ol className="replay-timeline">{steps.map((step, index) => {
        const observed = history[index];
        return <li key={step.title} aria-current={index === history.length ? "step" : undefined}>
          <div className="between"><strong>{step.title}</strong><span className={"pill " + (observed ? "state-exact" : "state-unpaid")}>
            {observed ? "Completed" : index === history.length ? "Next" : "Pending"}
          </span></div>
          {observed && <><p className="muted">{step.explanation}</p>
            <div className="copy-line"><strong><Amount value={observed.received} /> SSAUSD received</strong>
              <TransactionReference hash={observed.txHash} mode="RECORDED_TESTNET" /></div></>}
        </li>;
      })}</ol>
    </section>
  </>;
}
