/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { startLocalApi, type LocalApi } from "../../tools/testnet-demo/src/local-api.ts";

let server: LocalApi | undefined;
let base = process.env.SSA_JURY_PREVIEW;
test.beforeAll(async () => {
  if (!base) {
    server = await startLocalApi();
    base = server.origin + "/full-orbit/";
  }
});
test.afterAll(async () => { await server?.stop(); });

for (const width of [390, 1440]) test("judge routes at " + width, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.goto(base + "index.html");
  await page.locator("#check-order").click();
  await page.locator("#preview").click();
  await page.locator("#recheck").click();
  await fits();
  await page.getByRole("link", { name: "Daily close" }).click();
  await expect(page.locator("#claimed")).toHaveText("221");
  await expect(page.locator("#unique")).toHaveText("121");
  await expect(page.locator("#overlap")).toHaveText("100");
  await fits();
  await page.locator("#filter").check();
  await expect(page.locator("#queue details")).toHaveCount(4);
  await page.locator("#outage").click();
  await expect(page.locator("#export")).toBeDisabled();
  await expect(page.locator("#unique")).toHaveText("Unknown");
  await page.locator("#outage").click();
  await page.locator("#repair").click();
  await expect(page.locator("#overlap")).toHaveText("0");
  await expect(page.locator("#queue details")).toHaveCount(3);
  const csv = page.waitForEvent("download");
  await page.locator("#export").click();
  expect((await csv).suggestedFilename()).toBe("corrected-batch.csv");
  await page.getByRole("link", { name: "Challenge" }).click();
  for (const [i, choice] of [1,0,2,1,0,2,1].entries()) {
    if (i) await page.locator("#next").click();
    await page.locator("#answers button").nth(choice).click();
    await expect(page.locator("#feedback")).toContainText("Correct.");
  }
  await expect(page.locator("#score")).toContainText("7 correct");
  await expect(page.locator("#save-score")).toBeVisible();
  await fits();
  await page.locator("#restart").click();
  await expect(page.locator("#score")).toContainText("0 correct");
  await page.getByRole("link", { name: "Study" }).click();
  await page.locator("#run").click();
  await expect(page.locator("#scores tr")).toHaveCount(4);
  await expect(page.locator("#patterns tr")).toHaveCount(10);
  await fits();
  await page.goto(base + "index.html?case=woo");
  await page.locator("#check-order").click();
  await expect(page.getByRole("link", {name:"Download WooCommerce plugin"})).toHaveAttribute("href", /ssa-settlement.zip$/);
  expect(errors).toEqual([]);
});

test("Full Orbit navigation inside the merchant workspace", async ({page}) => {
  test.skip(!server, "Only the local Next app embeds the lab");
  await page.goto(server!.origin + "/full-orbit");
  const demo = page.frameLocator('iframe[title="Full Orbit"]');
  await demo.getByRole("link", { name: "Daily close" }).click();
  await expect(demo.locator("#unique")).toHaveText("121");
  await demo.getByRole("link", { name: "Challenge" }).click();
  await expect(demo.locator("#score")).toContainText("0 of 7");
});
