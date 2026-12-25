"use client";
import { useState } from "react";
import Link from "next/link";
import { dashboard } from "@ssa/contracts/v1";
import { href, runPath, type Run } from "./api.ts";
import { useResource } from "./resource.ts";
import { ErrorState } from "./shared.tsx";

export function displayAmount(value: string) {
  const [whole, fraction = ""] = value.split(".");
  return whole + "." + fraction.replace(/0+$/, "").padEnd(2, "0");
}

export function Amount({ value }: { value: string }) {
  const compact = displayAmount(value);
  return <>{compact}<span className="sr-only">{value.slice(compact.length)}</span></>;
}

export function AssetCard({ asset, value, preview = false }: { asset: Run["asset"]; value: string; preview?: boolean }) {
  const [feedback, setFeedback] = useState("");
  const { code, issuer } = asset;
  return <section className="asset-card">
    <div className="between"><h2>{preview ? "Expected amount" : "Total received"}</h2>
      <svg width="30" height="30" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
        <path d="M5 17A11 11 0 0 1 23 7M27 15A11 11 0 0 1 9 25M2 19 30 5M2 27 30 13"/>
      </svg></div>
    <div>
      <strong className="big-amount" title={value} data-testid={preview ? undefined : "amount-received"}>
        <Amount value={value} />
      </strong>
      <div className="currency">{code === "USDC" && <svg viewBox="0 0 32 32" width="21" height="21" fill="none" stroke="white" strokeWidth="1.8" aria-hidden="true">
        <circle cx="16" cy="16" r="16" fill="#2775ca" stroke="none"/>
        <path d="M12 6a10.8 10.8 0 0 0 0 20M20 6a10.8 10.8 0 0 1 0 20M16 8v2m0 12v2m4-11c-.4-4-8-4-8 0s8 1.8 8 6c0 4-7.6 4-8 0"/>
      </svg>}{code}</div>
    </div>
    {!preview && <div className="between issuer">
      <div>Asset issuer
        <button type="button" aria-label="Copy asset issuer" title={issuer} onClick={async () => {
          try { await navigator.clipboard.writeText(issuer); setFeedback("Copied"); }
          catch { setFeedback(issuer); }
        }}><code>{issuer.slice(0,8)}…{issuer.slice(-4)}</code>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <path d="M9 8h11v13H9zM15 5V3H4v13h2"/></svg></button>
        <span aria-live="polite">{feedback}</span>
      </div>
      <span>{code === "USDC" ? "Circle USDC" : "Testnet demo asset"}</span>
    </div>}
  </section>;
}

export function SettlementProgress({ totals, runId }: { totals: Dashboard; runId: string }) {
  const total = BigInt(totals.expected.replace(".", ""));
  const covered = total - BigInt(totals.outstanding.replace(".", ""));
  const percent = total ? Number(100n * covered / total) : 0;
  const rows = [["Expected", totals.expected], ["Outstanding", totals.outstanding], ["Excess", totals.excess]] as const;
  return <section className="panel progress">
    <div className="between"><h2>Settlement progress</h2>
      <Link className="progress-shortcut" aria-label="Open orders" href={href("/orders", runId)}>↗</Link></div>
    <div className="gauge">
      <svg viewBox="0 0 160 160" aria-hidden="true">
        {Array.from({ length: 72 }, (_, i) => <path key={i} d="M80 4v10" strokeWidth="4" strokeLinecap="round"
          transform={"rotate(" + i * 5 + " 80 80)"} stroke={BigInt(i) * total >= 72n * covered ? "var(--line)"
            : i < 21 ? "var(--accent)" : i < 44 ? "#0cbff0" : "#00c6a3"} />)}
      </svg>
      <div><strong>{!total ? "N/A" : (covered && !percent ? "<1" : percent) + "%"}</strong>Covered</div>
    </div>
    <dl>{rows.map(([name, value]) => <div className="between" key={name}>
      <dt>{name !== "Expected" ? <Link href={href("/orders", runId, { balance: name.toUpperCase() })}>{name}</Link> : name}</dt>
      <dd><strong data-testid={"amount-" + name.toLowerCase()} title={value}><Amount value={value} /></strong> {totals.asset.code}</dd>
    </div>)}</dl>
  </section>;
}

export type Dashboard = ReturnType<typeof dashboard.parse>;
const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const tick = new Intl.NumberFormat("en", { notation: "compact", maximumSignificantDigits: 3 });

export function PaymentChart({ totals, title = "Payment activity" }: { totals: Dashboard; title?: string }) {
  const [days, setDays] = useState(7);
  const [focus, setFocus] = useState<number | null>(null);
  const data = totals.daily.slice(-days);
  const peak = Math.max(...data.map(row => Number(row.amount)));
  const scale = peak ? 10 ** Math.floor(Math.log10(peak)) : 1;
  // Leave room for the tooltip above the largest daily value.
  const top = peak ? Math.ceil(peak * 3 / scale) * scale * .4 : 4;
  const points = data.map(row => 100 - 100 * Number(row.amount) / top);
  const step = 100 / (days - 1);
  const path = points.map((y, i) => {
    const mid = (i - .5) * step;
    return i ? 'C' + mid + ' ' + points[i-1] + ' ' + mid + ' ' + y + ' ' + i*step + ' ' + y : 'M0 ' + y;
  }).join(" ");
  const current = focus ?? (peak ? points.indexOf(Math.min(...points)) : days - 1);
  return <section className="panel chart" aria-label="Daily payments in UTC">
    <div className="between"><h2>{title}</h2>
      <div className="toggle">{[7,14].map(n => <button key={n} aria-pressed={days === n}
        onClick={() => { setDays(n); setFocus(null); }}>{n}D</button>)}</div>
    </div>
    <div className="plot" onPointerLeave={() => setFocus(null)}>
      {[0,1,2,3,4].map(n => <span className="gridline" key={n} style={{ top: n*25+"%" }}><span>{tick.format(top*(4-n)/4)}</span></span>)}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id="fill" x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="var(--accent)" stopOpacity=".24"/><stop offset="1" stopColor="var(--accent)" stopOpacity=".02"/>
        </linearGradient></defs>
        <path d={path+"V100H0Z"} fill="url(#fill)"/>
        <path d={path} fill="none" vectorEffect="non-scaling-stroke" stroke="var(--accent)" strokeWidth="3" />
      </svg>
      {data.map(({ day, amount }, i) => <button key={day} type="button" className="day" style={{ left: i*step+"%", width: step+"%" }}
        aria-label={day + ", " + amount + " " + totals.asset.code} onFocus={() => setFocus(i)} onBlur={() => setFocus(null)}
        onPointerEnter={() => setFocus(i)} onClick={() => setFocus(i)}>
        {(days === 7 || i % 2 === 1) && <span className="date">{date.format(new Date(day))}</span>}
        {i === current && <span className="point" style={{ top: points[i]+"%" }}>
          <span title={day} style={{ transform: "translateX(" + (-i * step) + "%)" }}>{displayAmount(amount)} {totals.asset.code}</span>
        </span>}
      </button>)}
    </div>
  </section>;
}

export function ActivitySummary({ run }: { run: Run }) {
  const result = useResource(runPath(run.id) + "/summary?daily=14", dashboard, run.mode === "LIVE_TESTNET" ? 5000 : 0);
  return <>
    {result.failure && <ErrorState text={result.failure} retry={result.retry} />}
    {result.value && <div className="summary-grid activity-summary">
      <PaymentChart totals={result.value} title="Daily receipts" /><AssetCard asset={run.asset} value={result.value.received} />
    </div>}
  </>;
}
