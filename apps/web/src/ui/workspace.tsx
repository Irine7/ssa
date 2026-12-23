"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import * as v1 from "@ssa/contracts/v1";
import { href, modeLabel, runPath, runsPath, type Run } from "./api.ts";
import { useResource } from "./resource.ts";
import { ErrorState, Loading } from "./shared.tsx";
import { Overview, Orders, type OrderFilters } from "./orders.tsx";
import { NewOrder } from "./new-order.tsx";
import { Details } from "./details.tsx";
import { ReviewDetails, ReviewQueue, type ReviewFilters } from "./review.tsx";
import { Activity, type ActivityFilters } from "./activity.tsx";
import { Demo, type IssuerExample } from "./demo.tsx";

export type View = { run?: string | undefined } & (
  { page: "overview" | "new" | "orbit" } | { page: "demo"; example: IssuerExample } | { page: "verify"; desk: ReactNode; localOnly?: true } |
  { page: "orders"; filters: OrderFilters } |
  { page: "detail"; orderId: string } | { page: "activity"; filters: ActivityFilters } |
  { page: "exceptions"; filters: ReviewFilters } | { page: "exception"; id: string }
);

function Icon({ path }: { path: string }) {
  return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>;
}

export function Workspace({ view }: { view: View }) {
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const requested = view.run;
  const localOnly = view.page === "orbit" || view.page === "verify" && view.localOnly;
  const prefetch = localOnly ? false : null;
  const sessions = useResource(localOnly ? null : runsPath + "?limit=100", v1.runs, 0, true);
  const runs = sessions.value?.items ?? [];
  const active = requested ? runs.find(run => run.id === requested) : runs[0];
  const totals = useResource(view.page === "overview" && active ? runPath(active.id) + "/summary?daily=14" : null,
    v1.dashboard, active?.mode === "LIVE_TESTNET" ? 5000 : 0, true);
  const reviewing = view.page === "exceptions" || view.page === "exception";
  const base = reviewing ? "/exceptions" : view.page === "activity" ? "/activity" : view.page === "overview" || view.page === "detail"
    ? "/" : view.page === "new" ? "/orders/new" : "/orders";
  const runId = active?.id ?? requested;
  const section = view.page === "orbit" ? "Full Orbit" : reviewing ? "Review queue" : view.page === "activity" ? "Activity" : view.page === "demo" ? "Replay"
    : view.page === "verify" ? "Verify"
    : view.page === "overview" ? "Overview" : view.page === "new" ? "Create order" : "Orders";
  return <div className="shell">
    <aside className="rail">
      <Link href={href("/", runId)} className="brand" prefetch={prefetch}>
        <svg width="38" aria-hidden="true" viewBox="0 0 40 40" xmlns="http://www.w3.org/2000/svg"><path fill="#7735fa" d="M1 15 15 2h24L25 15zM1 22l6-5h32l-6 5zM1 37l14-13h24L25 37z"/></svg> SSA
      </Link>
      <button className="menu-toggle" type="button" aria-controls="workspace-nav" aria-expanded={menuOpen}
        aria-label="Workspace menu" onClick={() => setMenuOpen(!menuOpen)}>
        <Icon path={menuOpen ? "M5 5l14 14M19 5 5 19" : "M3 6h18M3 12h18M3 18h18"} />
      </button>
      <nav id="workspace-nav" aria-label="Workspace" onClick={event => { if ((event.target as Element).closest("a")) setMenuOpen(false); }}>
        <span>Workspace</span>
        <Link aria-current={view.page === "overview" ? "page" : undefined} href={href("/", runId)} prefetch={prefetch}>
          <Icon path="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z" />Overview</Link>
        <Link aria-current={view.page === "orders" || view.page === "detail" || view.page === "new" ? "page" : undefined} href={href("/orders", runId)} prefetch={prefetch}>
          <Icon path="M5 3h14v18l-3.5-2-3.5 2-3.5-2L5 21zM9 8h6M9 12h4" />Orders</Link>
        <Link aria-current={reviewing ? "page" : undefined} href={href("/exceptions", runId)} prefetch={prefetch}>
          <Icon path="M4 4h16v16H4zM8 2v4m8-4v4M8 12l3 3 5-6" />Review queue
          {!!totals.value?.openCases && <span className="case-badge" aria-hidden="true">{totals.value.openCases}</span>}</Link>
        <Link aria-current={view.page === "activity" ? "page" : undefined} href={href("/activity", runId)} prefetch={prefetch}>
          <Icon path="M2 12h5l3-9 4 18 3-9h5" />Activity</Link>
        <span>Tools</span>
        <Link aria-current={view.page === "verify" ? "page" : undefined} href="/verify" prefetch={prefetch}>
          <Icon path="M12 2 4 5v6q0 7 8 11 8-4 8-11V5zM8.5 12l2.5 2.5 5-5" />Verification desk</Link>
        <Link aria-current={view.page === "orbit" ? "page" : undefined} href={href("/full-orbit", runId)} prefetch={false}>
          <Icon path="M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M22 6c-3-5-25 8-20 12S25 10 22 6" />Full Orbit</Link>
        <Link aria-current={view.page === "demo" ? "page" : undefined} href="/demo" prefetch={prefetch}>
          <Icon path="M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM10 8l6 4-6 4z" />Replay</Link>
        <ThemeSwitch />
      </nav>
    </aside>
    <div className="workspace">
      <header className="topbar">
        <div className="crumb">Settlement Assurance <span aria-hidden="true">›</span> <strong>{section}</strong></div>
        <span className="network">Stellar Testnet</span>
        {view.page === "overview" && <Link className="demo-link" href={href("/full-orbit", runId)} prefetch={false}>
          <Icon path="M6 4l13 8-13 8z" />Demo</Link>}
        {view.page !== "demo" && view.page !== "verify" && !!runs.length && <label className="run-picker">
          <select aria-label="Run" value={active?.id ?? ""} onChange={event => router.push(href(base, event.target.value))}>
            {!active && <option value="">Select a run</option>}
            {runs.map(run => <option value={run.id} key={run.id}>
              {modeLabel[run.mode]} · {run.id.slice(0, 8)}
            </option>)}
          </select>
        </label>}
      </header>
      <main className="content" id="main">
        {view.page === "orbit" ? <OrbitDemo /> : view.page === "verify" ? view.desk
          : view.page === "demo" ? <Demo run={requested} example={view.example} liveRun={runs.find(run => run.mode === "LIVE_TESTNET")?.id} /> : <>
        {sessions.failure && <ErrorState text={sessions.failure} retry={sessions.retry} />}
        {!sessions.value && !sessions.failure && <Loading text="Loading runs" />}
        {sessions.value && !active && (requested
          ? <ErrorState text="This run is unavailable. Select another run." />
          : <section className="empty panel"><h1>No runs yet</h1>
            <p>Start a demo run to create orders or review recorded payments.</p>
            <code>pnpm sample:merchant --temporary --serve</code>
          </section>)}
        {active && (view.page === "overview"
          ? <Overview key={active.id} run={active} totals={totals} />
          : <RunView key={active.id} run={active} view={view} />)}
        </>}
      </main>
    </div>
  </div>;
}

function RunView({ run, view }: { run: Run; view: View }) {
  if (view.page === "orders") return <Orders run={run} filters={view.filters} />;
  if (view.page === "new") return <NewOrder run={run} />;
  if (view.page === "detail") return <Details run={run} id={view.orderId} />;
  if (view.page === "exceptions") return <ReviewQueue run={run} filters={view.filters} />;
  if (view.page === "exception") return <ReviewDetails run={run} id={view.id} />;
  if (view.page === "activity") return <Activity run={run} filters={view.filters} />;
  return null;
}

function ThemeSwitch() {
  const [light, setLight] = useState(false);
  useEffect(() => {
    setLight(document.documentElement.dataset.theme === "light");
    const sync = (event: StorageEvent) => {
      if (event.key === "ssa-theme") {
        document.documentElement.dataset.theme = event.newValue === "light" ? "light" : "dark";
        setLight(event.newValue === "light");
      }
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  function choose(theme: string) {
    document.documentElement.dataset.theme = theme;
    setLight(theme === "light");
    try { localStorage.setItem("ssa-theme", theme); } catch { /* Session-only theme. */ }
  }
  return <div className="toggle" role="group" aria-label="Theme">
    <button aria-pressed={light} onClick={() => choose("light")}><Icon path="M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1" />Light</button>
    <button aria-pressed={!light} onClick={() => choose("dark")}><Icon path="M10 3A9 9 0 1 0 21 14 9 9 0 0 1 10 3Z" />Dark</button>
  </div>;
}

function OrbitDemo() {
  const observer = useRef<ResizeObserver | null>(null);
  useEffect(() => () => observer.current?.disconnect(), []);
  return <iframe title="Full Orbit" className="orbit" src="/full-orbit/index.html" onLoad={event => {
    observer.current?.disconnect();
    const frame = event.currentTarget;
    const body = frame.contentDocument?.body;
    if (!body) return;
    observer.current = new ResizeObserver(() => { frame.style.height = body.offsetHeight + "px"; });
    observer.current.observe(body);
  }} />;
}
