/// <reference lib="dom" />
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { canonicalDigest } from "../../packages/contracts/src/evidence.ts";
import { portfolioResult } from "../../packages/contracts/src/portfolio.ts";
import { replayImported } from "../../packages/contracts/src/replay.ts";
import { connect, createIntent, record } from "../../packages/db/src/index.ts";
import { parseAmount } from "../../packages/domain/src/index.ts";
import { startLocalApi, type LocalApi } from "../../tools/testnet-demo/src/local-api.ts";
import { read, syntheticMerchant } from "../../tools/testnet-demo/src/merchant.ts";

const url = new URL(process.env.DATABASE_URL!);
if (url.hostname !== "127.0.0.1" || url.pathname !== "/ssa_test") throw new Error("Expected disposable ssa_test");
const db = connect(url.href);
const at = new Date("2026-12-17T17:00:00Z");
const paidAt = new Date("2026-12-17T17:01:00Z");
const dueAt = new Date("2026-12-17T18:00:00Z");
let api: LocalApi;
const errors = new WeakMap<Page, string[]>();

test.beforeAll(async () => { api = await startLocalApi(); });
test.afterAll(async () => { await api?.stop(); await db.$disconnect(); });
test.beforeEach(({ page }) => {
  const logged: string[] = [];
  errors.set(page, logged);
  page.on("pageerror", error => logged.push(error.message));
  page.on("console", consoleMessage => {
    if (consoleMessage.type() === "error" && !consoleMessage.text().startsWith("Failed to load resource")) {
      logged.push(consoleMessage.text());
    }
  });
});
test.afterEach(({ page }) => { expect(errors.get(page)).toEqual([]); });

async function run(coverage: "READY" | "DEGRADED" = "READY", mode: "SYNTHETIC" | "LIVE_TESTNET" = "SYNTHETIC") {
  const seed = syntheticMerchant();
  return db.run.create({ data: {
    mode, coverage, merchantG: seed.destination, issuerG: seed.asset.issuer, assetCode: "SSAUSD",
    startedAt: at, asOf: paidAt
  } });
}

type Session = Awaited<ReturnType<typeof run>>;
async function order(session: Session, externalId = "SALE-1042") {
  return createIntent(db, {
    runId: session.id, externalId, key: externalId, expectedUnits: parseAmount("100"), createdAt: at, dueAt
  });
}

async function payment(session: Session, intent: { id: string; memo: string }, value: string, marker: string) {
  const hash = marker.repeat(64);
  const event = {
    runId: session.id, mode: session.mode, network: "testnet", hash, envelopeHash: hash,
    status: "SUCCESS", source: syntheticMerchant().destination, envelopeType: "classic",
    ledger: 42, applicationOrder: 1, ledgerClosedAt: +paidAt / 1000,
    memo: { type: "text", value: intent.memo },
    operations: [{ kind: "payment", destination: session.merchantG,
      asset: { code: "SSAUSD", issuer: session.issuerG }, units: parseAmount(value) }]
  } as const;
  expect(await record(db, { runId: session.id, intentId: intent.id, event, observedAt: paidAt, provider: "TEST_FIXTURE" }))
    .toBe("ACCEPTED");
}

async function open(page: Page, path: string, runId: string) {
  await page.goto(api.origin + path + "?run=" + runId);
}
async function amounts(page: Page, received: string, outstanding: string, excess: string) {
  await expect(page.getByTestId("amount-received")).toHaveText(received);
  await expect(page.getByTestId("amount-outstanding")).toHaveText(outstanding);
  await expect(page.getByTestId("amount-excess")).toHaveText(excess);
}

test("T01 creates an unpaid order through the form, shows its instructions and handles a duplicate ID", async ({ page }) => {
  const session = await run();
  await open(page, "/orders", session.id);
  await expect(page.getByRole("heading", { name: "No orders yet" })).toBeVisible();
  await page.getByRole("link", { name: "Create order" }).click();
  async function fill() {
    // The outgoing list has its own External ID filter during client navigation.
    const form = page.getByRole("form", { name: "Create order" });
    await form.getByLabel("External ID").fill("SALE-1042");
    await form.getByLabel("Expected amount").fill("100.0000000");
    await form.getByRole("button", { name: "Create order" }).click();
  }
  await fill();
  await expect(page.getByRole("heading", { name: "SALE-1042" })).toBeVisible();
  await expect(page.getByText("Unpaid", { exact: true })).toBeVisible();
  await amounts(page, "0.0000000", "100.0000000", "0.0000000");
  const instructions = page.getByRole("heading", { name: "Payment instructions" }).locator("..");
  await expect(instructions.getByText(session.issuerG)).toBeVisible();
  await expect(instructions.getByText(session.merchantG)).toBeVisible();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: api.origin });
  await page.getByRole("button", { name: "Copy memo" }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toMatch(/^[a-f0-9]{24}$/);
  await expect(page.getByText("No observed payments yet.")).toBeVisible();

  await open(page, "/orders/new", session.id);
  await fill();
  await expect(page.getByRole("form", { name: "Create order" }).getByRole("alert"))
    .toHaveText("An order with this external ID already exists.");
});

test("T02 shows exact settlement, ledger evidence and a positive suggestion", async ({ page }, info) => {
  const session = await run();
  const intent = await order(session);
  await payment(session, intent, "100", "a");
  await open(page, "/orders/" + intent.id, session.id);
  await amounts(page, "100.0000000", "0.0000000", "0.0000000");
  await expect(page.getByText("Exact", { exact: true })).toBeVisible();
  await expect(page.getByTestId("fulfillment-status")).toHaveText("Ready for review-free fulfillment");
  await expect(page.getByRole("row").filter({ hasText: "aaaaaaaaaaaa…aaaaaa" })).toContainText("42");
  await expect(page.getByText("Payment reconciled")).toBeVisible();
  await page.screenshot({ path: info.outputPath("order-desktop.png"), fullPage: true });
});

test("T03 steps through the recorded 60, repeat and 40 sequence from the overview", async ({ page }, info) => {
  const imported = replayImported.parse(await read(await api.post("/api/v1/replay/import", { captureId: "sale-1042-v1" }), 201));
  await open(page, "/", imported.runId);
  await expect(page.getByText("Recorded Testnet", { exact: true })).toBeVisible();
  const advance = page.getByRole("button", { name: "Apply next step" });
  await advance.click();
  await amounts(page, "60.0000000", "40.0000000", "0.0000000");
  await expect(page.getByRole("table", { name: "Order settlements" })).toContainText("Short payment");
  await advance.click();
  await expect(page.getByRole("status")).toContainText("Step 2 of 3 · Already processed");
  await amounts(page, "60.0000000", "40.0000000", "0.0000000");
  await advance.click();
  await expect(page.getByRole("button", { name: "Replay complete" })).toBeDisabled();
  await amounts(page, "100.0000000", "0.0000000", "0.0000000");
  await page.getByRole("link", { name: "SALE-1042" }).click();
  await expect(page.getByRole("table", { name: "Payments" }).locator("tbody tr")).toHaveCount(2);
  await expect(page.getByTestId("fulfillment-status")).toHaveText("Ready in this recorded snapshot");
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download evidence" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe(imported.intentId + "-evidence.json");
  await file.saveAs(info.outputPath("sale-1042-v1.json"));
});

test("C09 portfolio examples and JSON exports leave a settled order unchanged", async ({ page }) => {
  const session = await run();
  const intent = await order(session, "TRAINING-A");
  await payment(session, intent, "60", "c");
  await payment(session, intent, "40", "d");
  const where = { runId: session.id };
  const snapshot = () => db.$transaction([
    db.intentSnapshot.findMany({ where }),
    db.allocation.findMany({ where, orderBy: { observationId: "asc" } }),
    db.exception.count({ where }), db.auditEvent.count({ where })
  ]);
  const before = await snapshot();
  expect(before[1]).toHaveLength(2);
  const writes: string[] = [];
  page.on("request", req => {
    if (new URL(req.url()).pathname.startsWith("/api/") && req.method() !== "GET") writes.push(req.method());
  });
  const runs = page.waitForResponse(r => r.url().startsWith(api.origin + "/api/v1/runs?"));
  await page.goto(api.origin + "/verify");
  expect((await runs).status()).toBe(200);
  await page.getByRole("link", { name: "Portfolio Audit" }).click();
  const panel = page.getByRole("region", { name: "Portfolio result" });
  for (const [name, source, outcome, coverage, overlap] of [
    ["Recorded scan", "RECORDED_TESTNET", "MISMATCH", "OBSERVED_RANGE_COMPLETE", "600000000"],
    ["Recorded receipts", "RECORDED_TESTNET", "MISMATCH", "NOT_RUN", "600000000"],
    ["Files only", "FILES", "MISMATCH", "NOT_RUN", null],
    ["Synthetic 100", "FILES", "MISMATCH", "NOT_RUN", null],
    ["Split payment", "RECORDED_TESTNET", "MATCH", "OBSERVED_RANGE_COMPLETE", "0"],
    ["Simulated outage", "SYNTHETIC", "INCONCLUSIVE", "INCOMPLETE", null]
  ] as const) {
    const tab = page.getByRole("link", { name, exact: true });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-current", "page");
    await expect(panel.locator("div").filter({ has: page.locator("dt", { hasText: /^Portfolio$/ }) })
      .locator("dd")).toHaveText(outcome);
    if (overlap === null) await expect(panel).toContainText("Not verified");
    const download = page.waitForEvent("download");
    await panel.getByRole("link", { name: "Download JSON" }).click();
    const { digest, ...body } = portfolioResult.parse(JSON.parse(await readFile(await (await download).path(), "utf8")));
    expect(digest).toBe(canonicalDigest(body));
    expect(body).toMatchObject({ source, portfolioOutcome: outcome, rangeCoverage: coverage, recommendation: "HOLD_REVIEW" });
    expect(body.summaryByAsset[0]!.confirmedOverlapDelta).toBe(overlap);
    if (name === "Recorded scan") {
      const finding = panel.getByRole("list", { name: "Portfolio findings" }).getByRole("listitem")
        .filter({ hasText: "DUPLICATE_OPERATION_CLAIM" });
      const overlapFinding = body.conflicts.find(item => item.code === "DUPLICATE_OPERATION_CLAIM")!;
      await finding.getByText("Operation trace", { exact: true }).click();
      await expect(finding.getByText(overlapFinding.operation!.txHash, { exact: true })).toBeVisible();
      for (const id of overlapFinding.intentIds) {
        await expect(finding.getByText(body.intents.find(item => item.intentId === id)!.externalId, { exact: false }).last()).toBeVisible();
      }
    }
  }
  expect(writes).toEqual([]);
  expect(await snapshot()).toEqual(before);
  await open(page, "/orders/" + intent.id, session.id);
  await amounts(page, "100.0000000", "0.0000000", "0.0000000");
});

test("archived receipt status is read only after the operator requests it", async ({ page }) => {
  const session = await run();
  let requests = 0;
  await page.route("**/api/v1/demo/archive-status", async route => {
    requests++;
    await route.fulfill({ json: { checkedAt: "2026-12-22T15:00:00Z", receipts: [
      { hash: "a".repeat(64), status: "CONFIRMED" },
      { hash: "b".repeat(64), status: "NOT_FOUND" }
    ] } });
  });
  await open(page, "/demo", session.id);
  const check = page.getByRole("button", { name: "Check Testnet receipts" });
  await expect(check).toBeVisible();
  expect(requests).toBe(0);
  await check.click();
  await expect(page.getByText("Confirmed on Testnet", { exact: false })).toBeVisible();
  await expect(page.getByText("Receipt unavailable in current RPC history", { exact: false })).toBeVisible();
  expect(requests).toBe(1);
});

test("Portfolio imports usable, corrupt and missing reports with Chrome offline", async ({ page }) => {
  const file = (name: string) => fileURLToPath(new URL("../../fixtures/recorded/portfolio/" + name + ".json", import.meta.url));
  await page.goto(api.origin + "/verify?mode=portfolio&case=import", { waitUntil: "networkidle" });
  const requests: string[] = [];
  page.on("request", request => requests.push(request.method()));
  await page.context().setOffline(true);
  const checks = page.getByRole("button", { name: "Check files", exact: true });
  const panel = page.getByRole("region", { name: "Portfolio result" });
  await page.getByLabel("Merchant manifest", { exact: true }).setInputFiles(file("manifest"));
  await page.getByLabel("Portfolio audit request", { exact: true }).setInputFiles(file("request"));
  const reports = page.getByLabel("Evidence reports (optional)");
  const proof = await Promise.all(["a", "b"].map(async name => ({ name: name + ".json", mimeType: "application/json",
    buffer: await readFile(file(name)) })));
  await reports.setInputFiles([...proof, { name: "broken.json", mimeType: "application/json", buffer: Buffer.from("{") }]);
  await checks.click();
  await expect(panel).toContainText("2 of 3 reports passed local checks.");
  await expect(page.getByText("broken.json · Rejected", { exact: true })).toBeVisible();
  await expect(panel.getByText("CLAIMED_OVERLAP", { exact: true })).toBeVisible();
  await expect(panel.getByText("DUPLICATE_OPERATION_CLAIM", { exact: true })).toHaveCount(0);
  const download = page.waitForEvent("download");
  await panel.getByRole("button", { name: "Download JSON" }).click();
  const { digest, ...body } = portfolioResult.parse(JSON.parse(await readFile(await (await download).path(), "utf8")));
  expect(digest).toBe(canonicalDigest(body));
  expect(body).toMatchObject({ mode: "OFFLINE", rangeCoverage: "NOT_RUN", source: "FILES" });
  await reports.setInputFiles([]);
  await checks.click();
  await expect(panel.getByText("No evidence reports supplied.", { exact: true })).toBeVisible();
  await expect(panel.getByText("MISSING_REPORT", { exact: true })).toHaveCount(2);
  await page.setViewportSize({ width: 320, height: 800 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole("button", { name: "Clear files" }).click();
  await expect(panel).toHaveCount(0);
  expect(requests).toEqual([]);
});

test("T04 shows the overpayment and review reason in both list and details", async ({ page }) => {
  const session = await run();
  const intent = await order(session);
  await payment(session, intent, "100", "a");
  await payment(session, intent, "100", "b");
  await open(page, "/orders", session.id);
  await page.getByLabel("Payment status").selectOption("OVERPAID");
  await page.getByRole("button", { name: "Apply filters" }).click();
  const row = page.getByRole("row", { name: /SALE-1042/ });
  await expect(row).toContainText("Overpaid");
  await expect(row).toContainText("Overpayment");
  await row.getByRole("link", { name: "SALE-1042" }).click();
  await amounts(page, "200.0000000", "0.0000000", "100.0000000");
  await expect(page.getByText("Review required", { exact: true })).toBeVisible();
  await expect(page.getByTestId("fulfillment-status")).toHaveText("Fulfillment is not suggested");

  await page.getByRole("link", { name: "View review cases" }).click();
  await page.getByLabel("Reason", { exact: true }).selectOption("OVERPAYMENT");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await page.getByRole("link", { name: "Overpayment", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Overpayment", exact: true })).toBeVisible();
  const form = page.getByRole("form", { name: "Review case action" });
  const history = page.getByRole("list", { name: "Review history" });
  await form.getByLabel("Reason").fill("Compared the two payment records");
  await form.getByRole("button", { name: "Acknowledge" }).click();
  await expect(history).toContainText("Compared the two payment records");
  await form.getByLabel("Reason").fill("Merchant follow-up documented");
  await form.getByRole("button", { name: "Resolve case" }).click();
  await expect(history).toContainText("Merchant follow-up documented");
  await expect(form).toHaveCount(0);

  await page.getByRole("link", { name: "SALE-1042" }).click();
  await amounts(page, "200.0000000", "0.0000000", "100.0000000");
  await expect(page.getByText("Overpaid", { exact: true })).toBeVisible();
  await expect(page.getByText("Review required", { exact: true })).toHaveCount(0);
});

test("T13 keeps exact funds visible but withholds the suggestion when coverage is incomplete", async ({ page }) => {
  const session = await run("DEGRADED", "LIVE_TESTNET");
  const intent = await order(session);
  await payment(session, intent, "100", "a");
  await open(page, "/orders/" + intent.id, session.id);
  await expect(page.getByText(/^Live Testnet · Due /)).toBeVisible();
  await amounts(page, "100.0000000", "0.0000000", "0.0000000");
  await expect(page.getByText("Exact", { exact: true })).toBeVisible();
  await expect(page.getByText("Coverage incomplete", { exact: true })).toBeVisible();
  await expect(page.getByTestId("fulfillment-status")).toHaveText("Fulfillment is not suggested");
  await page.getByText("Why this status", { exact: true }).click();
  await expect(page.getByText("Source coverage is incomplete. The fulfillment suggestion is withheld.")).toBeVisible();
  await expect(page.getByText("The credited 100.0000000 SSAUSD matches the expected amount.")).toBeVisible();
});

test("Operator follows outstanding and excess balances to scoped orders", async ({ page }) => {
  const session = await run();
  const other = await run();
  await order(other, "BALANCE-FOREIGN");
  await order(session, "BALANCE-UNPAID");
  const partial = await order(session, "BALANCE-PARTIAL");
  const exact = await order(session, "BALANCE-EXACT");
  const excess = await order(session, "BALANCE-EXCESS");
  await payment(session, partial, "60", "a");
  await payment(session, exact, "100", "b");
  await payment(session, excess, "140", "c");
  await open(page, "/", session.id);
  await amounts(page, "300.0000000", "140.0000000", "40.0000000");

  const outstanding = page.getByRole("link", { name: "Outstanding", exact: true });
  await outstanding.focus();
  await page.keyboard.press("Enter");
  const rows = page.getByRole("table", { name: "Order settlements" }).locator("tbody tr");
  await expect(page.getByRole("combobox", { name: "Balance", exact: true })).toHaveValue("OUTSTANDING");
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: "BALANCE-UNPAID" })).toHaveCount(1);
  await expect(rows.filter({ hasText: "BALANCE-PARTIAL" })).toHaveCount(1);
  const listUrl = api.origin + "/api/v1/runs/" + session.id + "/intents?balance=OUTSTANDING&limit=1";
  const first = await (await page.request.get(listUrl)).json();
  expect(first.nextCursor).toBe(first.items[0].id);
  const next = await (await page.request.get(listUrl + "&cursor=" + first.nextCursor)).json();
  expect(next.nextCursor).toBeNull();
  expect(new Set([...first.items, ...next.items].map(row => row.externalId))).toEqual(new Set(["BALANCE-PARTIAL", "BALANCE-UNPAID"]));
  await page.getByLabel("Payment status").selectOption("EXACT");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByRole("heading", { name: "No matching orders" })).toBeVisible();

  await page.getByRole("link", { name: "Overview", exact: true }).click();
  const amount = page.getByTestId("amount-excess");
  await expect(amount).toHaveText("40.0000000");
  await amount.scrollIntoViewIfNeeded();
  const tile = (await amount.boundingBox())!;
  await page.mouse.click(tile.x + tile.width / 2, tile.y + tile.height / 2);
  await expect(page.getByRole("combobox", { name: "Balance", exact: true })).toHaveValue("EXCESS");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("BALANCE-EXCESS");
  await expect(rows.first()).toContainText("40.0000000");
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download this page as CSV" }).click();
  const csv = await readFile(await (await pending).path(), "utf8");
  expect(csv).toContain('"BALANCE-EXCESS","100.0000000","140.0000000","0.0000000","40.0000000"');
  expect(csv).not.toContain("BALANCE-PARTIAL");
  await page.getByRole("link", { name: "Clear filters" }).click();
  await expect(rows).toHaveCount(4);
});

test("Operator follows review cases to the exact operation or order and sees why a payment was excluded", async ({ page }) => {
  const session = await run();
  const intent = await order(session);
  const other = await order(session, "OTHER-ORDER");
  const alternateIssuer = "GAJ53ME3QHKZJ4XRBX4F2ZCHBKPWDASFDBO3ASU6UDL2EF3GENY4FGY7";
  const hash = "d".repeat(64);
  const incoming = { kind: "payment", destination: session.merchantG, units: parseAmount("60") } as const;
  expect(await record(db, { runId: session.id, intentId: intent.id, observedAt: paidAt, provider: "TEST_FIXTURE",
    event: {
      runId: session.id, mode: session.mode, network: "testnet", hash, envelopeHash: hash, status: "SUCCESS",
      source: syntheticMerchant().destination, envelopeType: "classic", ledger: 42, applicationOrder: 1,
      ledgerClosedAt: +paidAt / 1000, memo: { type: "text", value: intent.memo },
      operations: [
        { ...incoming, asset: { code: "SSAUSD", issuer: alternateIssuer } },
        { ...incoming, asset: { code: "SSAUSD", issuer: session.issuerG } }
      ]
    }
  })).toBe("ACCEPTED");
  await payment(session, other, "100", "e");
  await open(page, "/orders/" + intent.id, session.id);
  await page.getByText("Why this status", { exact: true }).click();
  await expect(page.getByText("60.0000000 SSAUSD was credited. 40.0000000 SSAUSD is outstanding.")).toBeVisible();
  await expect(page.getByText("One excluded operation contributes zero.")).toBeVisible();
  const excluded = page.getByRole("table", { name: "Excluded operations" });
  await expect(excluded).toContainText("Wrong issuer");
  await expect(excluded).toContainText(session.issuerG);
  await expect(excluded).toContainText(alternateIssuer);
  await page.setViewportSize({ width: 320, height: 800 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("link", { name: "View review cases" }).click();
  await page.getByRole("link", { name: "Wrong issuer", exact: true }).click();
  await page.getByRole("link", { name: "View payment in Activity" }).click();
  const rows = page.getByRole("table", { name: "Payment observations" }).locator("tbody tr");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Ledger 42 / Operation 0");
  await expect(rows.first()).toContainText("Wrong issuer");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download this page as CSV" }).click();
  const csv = await readFile(await (await download).path(), "utf8");
  expect(csv).toContain(`"${hash}","0","SALE-1042"`);
  expect(csv).toContain('"WRONG_ISSUER"');
  expect(csv).not.toContain(`"${hash}","1"`);
  await page.getByRole("link", { name: "Show full transaction" }).click();
  await expect(rows).toHaveCount(2);
  await page.getByRole("link", { name: "Review queue", exact: true }).click();
  await page.getByRole("link", { name: "Short payment", exact: true }).click();
  await page.getByRole("link", { name: "View order in Activity" }).click();
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: "OTHER-ORDER" })).toHaveCount(0);
});

test("T18 sums each order's outstanding balance and excess separately, including on mobile", async ({ page }, info) => {
  const session = await run();
  const partial = await order(session, "SALE-1042");
  const excess = await order(session, "SALE-1043");
  await payment(session, partial, "60", "a");
  await payment(session, excess, "140", "b");
  await open(page, "/", session.id);
  await expect(page.getByTestId("amount-expected")).toHaveText("200.0000000");
  await amounts(page, "200.0000000", "40.0000000", "40.0000000");
  await expect(page.getByTestId("case-count")).toHaveText("2");
  await expect(page.getByRole("row", { name: /SALE-1042/ })).toContainText("Partial");
  await expect(page.getByRole("row", { name: /SALE-1043/ })).toContainText("Overpaid");
  await page.screenshot({ path: info.outputPath("overview-desktop.png"), fullPage: true });
  for (const width of [1024, 768, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await page.screenshot({ path: info.outputPath("overview-mobile.png"), fullPage: true });
  const scroller = page.getByRole("region", { name: "Scrollable order table" });
  await scroller.focus();
  await expect(scroller).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => scroller.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
});
