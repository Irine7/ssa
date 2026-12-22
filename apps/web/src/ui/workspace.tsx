"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import * as v1 from "@ssa/contracts/v1";
import { href, modeLabel, runsPath, type Run } from "./api.ts";
import { useResource } from "./resource.ts";
import { ErrorState, Loading } from "./shared.tsx";
import { Overview, Orders, type OrderFilters } from "./orders.tsx";
import { NewOrder } from "./new-order.tsx";
import { Details } from "./details.tsx";
import { ReviewDetails, ReviewQueue, type ReviewFilters } from "./review.tsx";
import { Activity, type ActivityFilters } from "./activity.tsx";
import { Demo, type IssuerExample } from "./demo.tsx";

export type View = { run?: string | undefined } & (
  { page: "overview" | "new" } | { page: "demo"; example: IssuerExample } | { page: "verify"; desk: ReactNode; localOnly?: true } |
  { page: "orders"; filters: OrderFilters } |
  { page: "detail"; orderId: string } | { page: "activity"; filters: ActivityFilters } |
  { page: "exceptions"; filters: ReviewFilters } | { page: "exception"; id: string }
);

export function Workspace({ view }: { view: View }) {
  const router = useRouter();
  const requested = view.run;
  const localOnly = view.page === "verify" && view.localOnly;
  const prefetch = localOnly ? false : null;
  const sessions = useResource(localOnly ? null : runsPath + "?limit=100", v1.runs);
  const runs = sessions.value?.items ?? [];
  const active = requested ? runs.find(run => run.id === requested) : runs[0];
  const reviewing = view.page === "exceptions" || view.page === "exception";
  const base = reviewing ? "/exceptions" : view.page === "activity" ? "/activity" : view.page === "overview" || view.page === "detail"
    ? "/" : view.page === "new" ? "/orders/new" : "/orders";
  const runId = active?.id ?? requested;
  const section = reviewing ? "Review queue" : view.page === "activity" ? "Activity" : view.page === "demo" ? "Demo"
    : view.page === "verify" ? "Verify"
    : view.page === "overview" ? "Overview" : view.page === "new" ? "Create order" : "Orders";
  return <div className="shell">
    <aside className="rail">
      <Link href={href("/", runId)} className="brand" prefetch={prefetch}>
        <span className="brand-mark" aria-hidden="true">S</span>
        <span>Settlement<span className="brand-sub">Assurance</span></span>
      </Link>
      <nav aria-label="Workspace">
        <Link aria-current={view.page === "overview" ? "page" : undefined} href={href("/", runId)} prefetch={prefetch}>Overview</Link>
        <Link aria-current={view.page === "orders" || view.page === "detail" ? "page" : undefined} href={href("/orders", runId)} prefetch={prefetch}>Orders</Link>
        <Link aria-current={reviewing ? "page" : undefined} href={href("/exceptions", runId)} prefetch={prefetch}>Review queue</Link>
        <Link aria-current={view.page === "activity" ? "page" : undefined} href={href("/activity", runId)} prefetch={prefetch}>Activity</Link>
        <Link aria-current={view.page === "demo" ? "page" : undefined} href="/demo" prefetch={prefetch}>Demo</Link>
        <Link aria-current={view.page === "verify" ? "page" : undefined} href="/verify" prefetch={prefetch}>Verify</Link>
      </nav>
      <div className="rail-footer"><span className="network-dot" aria-hidden="true" /> Stellar Testnet</div>
    </aside>
    <div className="workspace">
      <header className="topbar">
        <div className="crumb">Workspace <span aria-hidden="true">/</span> <strong>{section}</strong></div>
        {view.page !== "demo" && view.page !== "verify" && !!runs.length && <label className="run-picker">
          <span>Run</span>
          <select aria-label="Run" value={active?.id ?? ""} onChange={event => router.push(href(base, event.target.value))}>
            {!active && <option value="">Select a run</option>}
            {runs.map(run => <option value={run.id} key={run.id}>
              {modeLabel[run.mode]} · {run.id.slice(0, 8)}
            </option>)}
          </select>
        </label>}
      </header>
      <main className="content" id="main">
        {view.page === "verify" ? view.desk
          : view.page === "demo" ? <Demo run={requested} example={view.example} liveRun={runs.find(run => run.mode === "LIVE_TESTNET")?.id} /> : <>
        {sessions.failure && <ErrorState text={sessions.failure} retry={sessions.retry} />}
        {!sessions.value && !sessions.failure && <Loading text="Loading runs" />}
        {sessions.value && !active && (requested
          ? <ErrorState text="This run is unavailable. Select another run." />
          : <section className="empty panel"><h1>No runs yet</h1>
            <p>Start a demo run to create orders or review recorded payments.</p>
            <code>pnpm sample:merchant --temporary --serve</code>
          </section>)}
        {active && <RunView key={active.id} run={active} view={view} />}
        </>}
      </main>
    </div>
  </div>;
}

function RunView({ run, view }: { run: Run; view: View }) {
  if (view.page === "overview") return <Overview run={run} />;
  if (view.page === "orders") return <Orders run={run} filters={view.filters} />;
  if (view.page === "new") return <NewOrder run={run} />;
  if (view.page === "detail") return <Details run={run} id={view.orderId} />;
  if (view.page === "exceptions") return <ReviewQueue run={run} filters={view.filters} />;
  if (view.page === "exception") return <ReviewDetails run={run} id={view.id} />;
  if (view.page === "activity") return <Activity run={run} filters={view.filters} />;
  return null;
}
