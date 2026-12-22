"use client";
import Link from "next/link";
import { useState } from "react";
import { label, stateLabel, type Order, type Summary, type OrderDetail, type Run } from "./api.ts";

export function State({ value }: { value: Order["amountState"] }) {
  return <span className={"pill state-" + value.toLowerCase()}>{stateLabel[value]}</span>;
}

export function Coverage({ value }: { value: Order["coverage"] }) {
  const description = { READY: "Coverage ready", DEGRADED: "Coverage incomplete", NEEDS_RESYNC: "Resync required" };
  return <span className={"pill " + (value === "READY" ? "state-exact" : "state-partial")}>{description[value]}</span>;
}

export function TransactionReference({ hash, mode }: { hash: string; mode: Run["mode"] }) {
  const compact = hash.length > 24 ? hash.slice(0, 12) + "…" + hash.slice(-6) : hash;
  return <div className="copy-line">
    {mode !== "SYNTHETIC" && /^[0-9a-f]{64}$/.test(hash)
      ? <a href={"https://horizon-testnet.stellar.org/transactions/" + hash} target="_blank" rel="noreferrer"
          className="hash" title={hash}>{compact}</a>
      : <code className="hash" title={hash}>{compact}</code>}
    <Copy name={"transaction " + hash} value={hash} />
  </div>;
}

export function Review({ order }: { order: Order }) {
  if (order.reviewRequired) return <><strong>Review required</strong>{order.openReasons.length > 0 &&
    <span className="cell-caption">{order.openReasons.map(label).join(", ")}</span>}</>;
  if (order.lateReceipt) return <strong>Paid late</strong>;
  return <span className="muted">No open review</span>;
}

export function ErrorState({ text, retry }: { text: string; retry?: () => void }) {
  return <div className="notice error" role="alert">
    <span>{text}</span>{retry && <button className="button secondary small" onClick={retry}>Retry</button>}
  </div>;
}

export function Loading({ text }: { text: string }) {
  return <div className="notice" role="status" aria-busy="true">{text}</div>;
}

export function Metrics({ totals, title = "Settlement amounts", balanceLinks }: {
  totals: Pick<Summary | OrderDetail, "expected" | "received" | "outstanding" | "excess">; title?: string;
  balanceLinks?: { outstanding: string; excess: string };
}) {
  const rows = [
    ["Expected", totals.expected], ["Received", totals.received],
    ["Outstanding", totals.outstanding, balanceLinks?.outstanding], ["Excess", totals.excess, balanceLinks?.excess]
  ] as const;
  return <dl className="metrics" aria-label={title}>
    {rows.map(([name, value, target]) => <div key={name}>
      <dt>{target ? <Link className="metric-link" href={target}>{name}</Link> : name}</dt>
      <dd data-testid={"amount-" + name.toLowerCase()}>{value}</dd><span>SSAUSD</span>
    </div>)}
  </dl>;
}

export function Copy({ value, name }: { value: string; name: string }) {
  const [feedback, setFeedback] = useState("");
  async function copy() {
    try { await navigator.clipboard.writeText(value); setFeedback(name + " copied"); }
    catch { setFeedback("Clipboard unavailable. Select the value to copy it."); }
  }
  return <div className="copy">
    <button className="button secondary small" type="button" onClick={copy} aria-label={"Copy " + name}>Copy</button>
    <span className="sr-only" role="status">{feedback}</span>
  </div>;
}
