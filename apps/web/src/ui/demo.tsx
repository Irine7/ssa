"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { archiveAvailability, replayAdvanced, replayImported, replayOverview } from "@ssa/contracts/replay";
import { prefix } from "@ssa/contracts/v1";
import { href, message, post, runPath, timestamp } from "./api.ts";
import { useResource } from "./resource.ts";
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
    <header className="page-heading"><div><h1>Settlement demo</h1>
      <p>Follow a 100 SSAUSD order through two payments and a repeated transaction check.</p></div></header>
    <section className="panel detail-panel demo-session"><div className="section-heading demo-heading"><div>
      <p className="eyebrow">Recorded Testnet</p><h2>Replay order SALE-1042</h2>
      <p className="muted">Uses captured Testnet operations. Works offline after setup.</p></div>
      <button className={"button " + (run ? "secondary" : "primary")} disabled={busy} onClick={start}>
        {busy ? "Starting replay…" : run ? "Start a new replay" : "Start replay"}</button></div>
      {error && <ErrorState text={error} retry={start} />}
      {run && <ReplaySession key={run} run={run} />}
    </section>
    <section id="wrong-issuer" className="panel detail-panel"><p className="eyebrow">Recorded Testnet · rule verification</p>
      <h2>Wrong issuer on SALE-1043</h2>
      <p className="muted">The network confirmed {example.amount} SSAUSD. The rule credited {example.received} SSAUSD to the example order.</p>
      <dl className="facts">
        <div><dt>Expected SSAUSD issuer</dt><dd><code>{example.expectedIssuer}</code></dd></div>
        <div><dt>Observed SSAUSD issuer</dt><dd><code>{example.observedIssuer}</code></dd></div>
        <div><dt>Testnet ledger {example.ledger} / operation 0</dt><dd><TransactionReference hash={example.hash} mode="RECORDED_TESTNET" /></dd></div>
      </dl>
    </section>
    <section className="panel detail-panel">
      <div className="section-heading"><h2>Archived receipt availability</h2>
        <button className="button secondary" disabled={checkArchive && !archive.value && !archive.failure} onClick={() => {
          if (checkArchive) archive.retry();
          else setCheckArchive(true);
        }}>Check Testnet receipts</button>
      </div>
      <p className="muted">Checks current Testnet RPC availability for the bundled receipts. Replay keeps its recorded result.</p>
      {checkArchive && !archive.value && !archive.failure && <p role="status">Checking Testnet…</p>}
      {archive.failure && <ErrorState text={archive.failure} retry={archive.retry} />}
      {archive.value && <>
        <p className="cell-caption">Checked {timestamp(archive.value.checkedAt)}</p>
        <ul>{archive.value.receipts.map(({ hash, status }) => <li key={hash}>
          <TransactionReference hash={hash} mode="RECORDED_TESTNET" />{" "}
          {{ CONFIRMED: "Confirmed on Testnet", NOT_FOUND: "Receipt unavailable in current RPC history",
            MISMATCH: "Receipt differs from capture", UNAVAILABLE: "Testnet RPC unavailable" }[status]}
        </li>)}</ul>
      </>}
    </section>
    <section className="panel detail-panel"><p className="eyebrow">Recorded Testnet</p>
      <h2>Find a missing payment</h2>
      <p className="muted">Two included receipts confirm 100 SSAUSD. Audit the same ledger range to find the third payment.</p>
      <div className="copy-line demo-command"><Link className="button primary" href="/verify?case=omitted">
        Open Verification Desk</Link></div>
    </section>
    <section className="panel detail-panel"><h2>Live Testnet</h2>
      <p className="muted">Send fresh payments from disposable Testnet accounts using the local CLI.</p>
      <div className="copy-line demo-command"><code>docker compose run --build --rm testnet-demo --step</code>
        <Copy name="live demo command" value="docker compose run --build --rm testnet-demo --step" /></div>
      {liveRun && <Link href={href("/", liveRun)}>Open latest live run</Link>}
      <div className="copy-line demo-command"><Link href="/verify?mode=live">Run a live ledger audit locally</Link></div>
    </section>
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
  return <div className="demo-progress">
    <dl className="demo-totals" aria-label="Current settlement">
      <div><dt>Received</dt><dd data-testid="replay-received">{latest?.received ?? "0.0000000"} <small>SSAUSD</small></dd></div>
      <div><dt>Outstanding</dt><dd data-testid="replay-outstanding">{latest?.outstanding ?? replay.expected} <small>SSAUSD</small></dd></div>
      <div><dt>Credited operations</dt><dd data-testid="replay-operations">{latest?.allocations ?? 0}</dd></div>
      <div><dt>Payment status</dt><dd><State value={latest?.amountState ?? "UNPAID"} /></dd></div>
    </dl>
    <p className="cell-caption" role="status">{history.length} of {replay.totalSteps} steps · As of {timestamp(latest?.asOf ?? replay.asOf)}</p>
    <ol className="demo-steps">{steps.map((step, index) => {
      const observed = history[index];
      return <li key={step.title} aria-current={index === history.length ? "step" : undefined}>
        <div><strong>{step.title}</strong>{observed && <p className="muted">{step.explanation}</p>}</div>
        {observed && <div><strong>{observed.received} SSAUSD received</strong>
          <TransactionReference hash={observed.txHash} mode="RECORDED_TESTNET" /></div>}
      </li>;
    })}</ol>
    {result.failure && <ErrorState text={result.failure} retry={result.retry} />}
    {error && <ErrorState text={error} />}
    <div className="copy-line">
      {next && <button className="button primary" onClick={apply} disabled={busy || awaitingHistory}>{busy ? "Applying…" : next.action}</button>}
      <Link href={href("/orders/" + replay.intentId, run)}>Open order</Link>
      <a href={runPath(run) + "/intents/" + replay.intentId + "/evidence"} download={replay.externalId + "-evidence.json"}>Download evidence</a>
    </div>
    {!next && <p className="cell-caption">Check the downloaded file with <code>pnpm verify --file &lt;path&gt;</code>.
      Add <code>--online</code> to check its receipts on Testnet.</p>}
  </div>;
}
