import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { basename, resolve } from "node:path";

// Serve the same recorded example as the standalone jury site, without a second build.
const root = basename(process.cwd()) === "web" ? resolve(process.cwd(), "../..") : process.cwd();
const assets = new Map([
  ["shop26.json.gz","application/gzip"], ["study26.json","application/json"], ["events26.json","application/json"], ["daily26.json","application/json"],
  ["anchor25.json","application/json"], ["shop25.json.gz","application/gzip"], ["signature25.json","application/json"], ["registry25.csv","text/csv"],
  ["store24.json.gz","application/gzip"], ["study24.json","application/json"], ["study24-large.json","application/json"],
  ["study23.json","application/json"], ["public23.json","application/json"],
  ["circle.json","application/json"], ["xlm.json","application/json"],
  ["pilot24.html","text/html"], ["store.html","text/html"], ["merchant.html","text/html"], ["pilot-ru.html","text/html"],
  ["merchant.json.gz","application/gzip"], ["events.json","application/json"],
  ["db.json","application/json"], ["research.json","application/json"],
  ["scale.json","application/json"], ["woo-bell.json","application/json"],
  ["bell.json","application/json"],
  ["store-comparison.json","application/json"],
  ["multi.mjs","text/javascript"],
  ["shift-plan.mjs","text/javascript"],
  ["register.mjs","text/javascript"],
  ["challenge-plan.mjs","text/javascript"],
  ["books-second.json", "application/json"], ["repair-plan.mjs","text/javascript"], ["repairs.mjs","text/javascript"],
  ["books.json", "application/json"], ["mainnet-v2.json", "application/json"], ["woo-v2.json", "application/json"],
  ["audit.html", "text/html"], ["case.html", "text/html"], ["books.mjs", "text/javascript"], ["case.mjs", "text/javascript"],
  ["evidence.html", "text/html"], ["evidence.mjs", "text/javascript"], ["automatic-v13.json", "application/json"],
  ["woo-load.json", "application/json"], ["mainnet-study.json", "application/json"],
  ["chaos.mjs", "text/javascript"], ["desk.html", "text/html"], ["index.html", "text/html"], ["style.css", "text/css"], ["judge.mjs", "text/javascript"],
  ["lab.html", "text/html"], ["lab.mjs", "text/javascript"], ["batch.mjs", "text/javascript"],
  ["study.mjs", "text/javascript"], ["shift.json", "application/json"], ["shift.json.gz", "application/gzip"],
  ["pilot.html", "text/html"], ["pilot.mjs", "text/javascript"],
  ["check.html", "text/html"], ["check.mjs", "text/javascript"], ["report.mjs", "text/javascript"],
  ["automatic.json", "application/json"], ["woocommerce.json", "application/json"], ["evidence-summary.json", "application/json"], ["ssa-full-orbit-evidence.json.gz", "application/gzip"]
]);

export async function GET(_: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  if (file === "reconcile-window.mjs") {
    const source = await readFile(resolve(root, "packages/domain/src/reconcile-window.ts"), "utf8");
    return new Response(stripTypeScriptTypes(source), { headers: { "Content-Type": "text/javascript" } });
  }
  const type = assets.get(file);
  if (!type) return new Response(null, { status: 404 });
  const dir = file.endsWith(".csv") || file.endsWith(".json") || file.endsWith(".gz") ? "fixtures/recorded/jury-shop" : "tools/jury-demo";
  const data = await readFile(resolve(root, dir, file));
  if(file==="index.html")return new Response(data.toString().replace('<html lang="en">','<html lang="en" data-guard="postgres">'),{headers:{"Content-Type":type}});
  if(file==="check.html")return new Response(data.toString().replace('<html lang="en">','<html lang="en" data-register="postgres">'),{headers:{"Content-Type":"text/html"}});
  return new Response(new Uint8Array(data), { headers: { "Content-Type": type } });
}
