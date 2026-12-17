"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as v1 from "@ssa/contracts/v1";
import { href, modeLabel, runsPath, type Run } from "./api.ts";
import { useResource } from "./resource.ts";
import { ErrorState, Loading } from "./shared.tsx";
import { Overview, Orders } from "./orders.tsx";
import { NewOrder } from "./new-order.tsx";
import { Details } from "./details.tsx";
import { ReviewDetails, ReviewQueue, type ReviewFilters } from "./review.tsx";

export type View = { run?: string | undefined } & (
  { page: "overview" | "new" } | { page: "orders"; externalId?: string | undefined; state?: string | undefined; cursor?: string | undefined } |
  { page: "detail"; orderId: string } |
  { page: "exceptions"; filters: ReviewFilters } | { page: "exception"; id: string }
);

export function Workspace({ view }: { view: View }) {
  const router = useRouter();
  const requested = view.run;
  const sessions = useResource(runsPath + "?limit=100", v1.runs);
  const runs = sessions.value?.items ?? [];
  const active = requested ? runs.find(run => run.id === requested) : runs[0];
  const reviewing = view.page === "exceptions" || view.page === "exception";
  const base = reviewing ? "/exceptions" : view.page === "overview" || view.page === "detail"
    ? "/" : view.page === "new" ? "/orders/new" : "/orders";
  const runId = active?.id ?? requested;
  const section = reviewing ? "Review queue" : view.page === "overview" ? "Overview" : view.page === "new" ? "Create order" : "Orders";
  return <div className="shell">
    <aside className="rail">
      <Link href={href("/", runId)} className="brand">
        <span className="brand-mark" aria-hidden="true">S</span>
        <span>Settlement<span className="brand-sub">Assurance</span></span>
      </Link>
      <nav aria-label="Workspace">
        <Link aria-current={view.page === "overview" ? "page" : undefined} href={href("/", runId)}>Overview</Link>
        <Link aria-current={view.page === "orders" || view.page === "detail" ? "page" : undefined} href={href("/orders", runId)}>Orders</Link>
        <Link aria-current={reviewing ? "page" : undefined} href={href("/exceptions", runId)}>Review queue</Link>
      </nav>
      <div className="rail-footer"><span className="network-dot" aria-hidden="true" /> Stellar Testnet</div>
    </aside>
    <div className="workspace">
      <header className="topbar">
        <div className="crumb">Workspace <span aria-hidden="true">/</span> <strong>{section}</strong></div>
        {!!runs.length && <label className="run-picker">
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
        {sessions.failure && <ErrorState text={sessions.failure} retry={sessions.retry} />}
        {!sessions.value && !sessions.failure && <Loading text="Loading runs" />}
        {sessions.value && !active && (requested
          ? <ErrorState text="This run is unavailable. Select another run." />
          : <section className="empty panel"><h1>No runs yet</h1>
            <p>Start a demo run to create orders or review recorded payments.</p>
            <code>pnpm sample:merchant --temporary --serve</code>
          </section>)}
        {active && <RunView key={active.id} run={active} view={view} />}
      </main>
    </div>
  </div>;
}

function RunView({ run, view }: { run: Run; view: View }) {
  if (view.page === "overview") return <Overview run={run} />;
  if (view.page === "orders") return <Orders run={run} externalId={view.externalId} state={view.state} cursor={view.cursor} />;
  if (view.page === "new") return <NewOrder run={run} />;
  if (view.page === "detail") return <Details run={run} id={view.orderId} />;
  if (view.page === "exceptions") return <ReviewQueue run={run} filters={view.filters} />;
  if (view.page === "exception") return <ReviewDetails run={run} id={view.id} />;
  return null;
}
