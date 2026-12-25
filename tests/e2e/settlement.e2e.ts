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
  await page.goto(base + "audit.html");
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
  await expect(page.locator("#scores tr")).toHaveCount(6);
  await expect(page.locator("#events tr")).toHaveCount(6);
  await expect(page.locator("#events tr").nth(3).locator("td")).toHaveText(["Operation","100","100"]);
  await expect(page.locator("#patterns tr")).toHaveCount(10);
  await fits();
  await page.getByRole("link",{name:"See Mainnet observations"}).click();
  await expect(page.locator("#observations strong")).toHaveText(["17,362","2,295","0"]);
  await expect(page.locator("#windows a")).toHaveCount(1);
  await expect(page.locator("#windows a").first()).toHaveAttribute("href",/public\/tx\/[a-f0-9]{64}$/);
  await expect(page.locator("#receipts strong")).toHaveText(["60 USDC","100 USDC","120 USDC"]);
  await expect(page.locator("#receipts a").last()).toHaveAttribute("href",/testnet\/tx\/[a-f0-9]{64}$/);
  await expect(page.locator("#load strong")).toHaveText(["2,020","101","20 / 20"]);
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

test("inspect transfers and independently replay browser evidence", async ({page}) => {
  test.setTimeout(80000);
  await page.setViewportSize({width:390,height:844});
  await page.goto(base+"desk.html");
  await expect(page.locator("#decision")).toHaveText("Transfers net to zero");
  await page.locator("#paths").click();
  await expect(page.locator("#fees")).toContainText("Fee bump");
  await page.locator("#deposit").click();
  await expect(page.locator("#decision")).toHaveText("Contract deposit only");
  await page.locator("#round").click();
  await page.locator("#transfer").click();
  await expect(page.locator("#picked")).toContainText("From transaction inspector");
  await page.locator("#offline").click();
  await expect(page.locator("#verified")).toHaveText("Offline replay matched");
  await page.locator("#alter").click();
  await page.locator("#offline").click();
  await expect(page.locator("#verified")).toHaveText("Not verified");
  for (const id of ["proof-orders","proof-shift"]) {
    await page.locator("#"+id).click();
    await page.locator("#offline").click();
    await expect(page.locator("#verified")).toHaveText("Offline replay matched",{timeout:30000});
  }
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test("recover a worker and detect late or shared claims", async ({page}) => {
  await page.goto(base+"desk.html?view=chaos");
  const state=page.locator("#state");
  await expect(state).toHaveText("Register matches");
  await page.locator("#drop").click();
  await expect(state).toContainText("MISMATCH");
  await page.locator("#repeat").click();
  await expect(page.locator("#ignored")).toHaveText("100");
  await page.locator("#disconnect").click();
  await expect(state).toContainText("INCONCLUSIVE");
  await page.locator("#kill").click();
  await expect(state).toContainText("Worker stopped");
  await page.locator("#restore").click();
  await expect(state).toHaveText("Register matches");
  await expect(page.locator("#credited")).toHaveText("20");
  await page.goto(base+"desk.html?view=monitor");
  await page.locator("#period2").click();
  await expect(page.locator("#alerts")).toContainText("late receipt after full payment");
  await expect(page.locator("#alerts")).toContainText("Shared claim");
  await page.goto(base+"desk.html?view=wallet");
  await page.locator("#wallet-sample").click();
  await expect(page.locator("#wallet-account")).toHaveValue(/^G[A-Z2-7]{55}$/);
  await expect(page.locator("#wallet-file")).toContainText("repeated operation");
});

test("proof and file import wait for slow payment records",async({page})=>{
  for(const [path,control] of [["audit.html","#open-order-proof"],["pilot.html","#analysis"]] as const){
    let release!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve;});
    const url="**/evidence-summary.json";
    await page.route(url,async route=>{await gate;await route.continue();},{times:1});
    const request=page.waitForRequest(url);
    await page.goto(base+path,{waitUntil:"domcontentloaded"});
    await request;
    try{
      await expect(page.locator(control)).toHaveAttribute("hidden","");
    }finally{release();}
    await expect(page.locator(control)).toBeVisible({timeout:15000});
  }
});

test("the order, proof, corrected copy and walkthrough stay on the same ledger window", async ({page}) => {
  test.setTimeout(80000);
  await page.setViewportSize({width:390,height:844});
  await page.goto(base+"audit.html");
  await page.locator("#open-order-proof").click();
  const status=page.locator("#proof-status");
  await expect(status).toContainText("SALE-1042 · Matching totals exercise · Original · Archive verified",{timeout:20000});
  const lines=page.locator("#proof-lines");
  for(const s of ["Remove duplicate · 60","Add missing payment · 40","Add missing payment · 20"])await expect(lines).toContainText(s);
  await page.locator("#preview").click();
  await page.locator("#recheck").click();
  await page.locator("#verify-copy").click();
  await expect(status).toContainText("Corrected copy · Archive verified · Report matches",{timeout:20000});
  await expect(lines).toContainText("Overpayment of 20");
  await page.locator("#switch-report").click();
  await expect(status).toBeHidden();
  await page.locator("#replay-order").click();
  await expect(status).toContainText("Store export · Original · Archive verified",{timeout:20000});
  await expect(lines).toContainText("Add missing payment · 20");
  await expect(lines).not.toContainText("Add missing payment · 40");
  await page.locator(".proof summary").click();
  await page.locator("#window").selectOption("unavailable");
  await expect(status).toBeHidden();
  await expect(page.locator("#replay-order")).toBeDisabled();
  await page.goto(base+"audit.html?tour=1");
  await expect(page.locator("#tour-check")).toContainText("Recomputed",{timeout:20000});
  await page.locator("#tour-pause").click();
  for(let i=0;i<4;i++)await page.locator("#tour-next").click();
  await expect(page.locator("#tour-figure")).toHaveText("20 USDC overpaid");
  await page.locator("#tour-next").click();
  await expect(page.locator("#copy-result")).toContainText("Copy matches");
  await expect(page.locator("#copy-result")).toContainText("Overpayment of 20");
});

test("watching a historical example starts at current ledgers and cancels polling", async ({page}) => {
  const calls:string[]=[];
  await page.route("https://horizon-testnet.stellar.org/**",route=>{
    const url=new URL(route.request().url());
    calls.push(url.href);
    return route.fulfill({json:url.pathname==="/"?{history_elder_ledger:100,history_latest_ledger:8000000,
      network_passphrase:"Test SDF Network ; September 2015"}:{_embedded:{records:[]}}});
  });
  await page.goto(base+"desk.html?view=wallet");
  await page.locator("#wallet-sample").click();
  const recipient=await page.locator("#wallet-account").inputValue();
  await page.locator("#connect").click();
  await expect(page.locator("#connection")).toContainText(/public Testnet G address/,{timeout:10000});
  await expect(page.locator("#wallet-account")).toHaveValue(recipient);
  await expect(page.locator("#wallet-file")).toContainText("repeated operation");
  await page.locator("#watch").click();
  await expect(page.locator("#wallet-status")).toContainText("Watching · 7999981 to 8000000");
  expect(calls.some(url=>url.includes("cursor="+String(7999981n<<32n)))).toBe(true);
  await expect(page.locator("#wallet-file")).toHaveText("");
  await page.locator("#watch").click();
  await expect(page.locator("#wallet-status")).toHaveText("Monitoring stopped.");
});

test("operator pilot records both arms, excludes internal runs and scores only unique files", async ({page}) => {
  test.setTimeout(65000);
  const files:{name:string;mimeType:string;buffer:Buffer}[]=[];
  for(const arm of ["a","b"]){
    await page.goto(base+"pilot.html?order="+arm);
    await page.locator("#role").selectOption("qa");
    const keys=[["fix","#1","#0","no"],["close","none","none","no"],["fix","#0","none","yes"],["wait","unknown","unknown","unknown"]];
    let n=0;
    for(const i of [0,1,3,2,2,3,1,0]){
      await page.locator("#begin").click();
      await expect(page.locator("#assistance")).toBeVisible({visible:(arm==="a")===(n++>=4)});
      for(const [j,key] of ["decision","missing","duplicate","excess"].entries())
        await page.locator('select[name="'+key+'"]').selectOption(keys[i]![j]!);
      await page.locator('select[name="shipping"]').selectOption(i===1?"release":"hold");
      await page.locator("#help").selectOption("no");
      await page.locator("#answers button:not(#skip)").click();
    }
    const download=page.waitForEvent("download");
    await page.locator("#download-pilot").click();
    const file=await (await download).path();
    const data=JSON.parse((await import("node:fs")).readFileSync(file,"utf8"));
    expect(data.role).toBe("qa");
    expect(data.attempts).toHaveLength(8);
    const fixture=()=>({name:"fixture-"+files.length+".json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(data))});
    files.push(fixture());
    // Simulate file imports in an isolated browser. No participant data leaves this test.
    data.role="external";
    data.consent=true;
    for (const attempt of data.attempts) attempt.elapsedMs=attempt.method==="manual"?4000:1500;
    files.push(fixture(),fixture());
  }
  await page.goto(base+"pilot.html");
  await page.locator("#analysis summary").click();
  await page.locator("#imports").setInputFiles(files);
  await expect(page.locator("#sample")).toContainText("2 independent files · A 1 · B 1 · 4 repeats or internal runs");
  await expect(page.locator("#metrics p")).toHaveCount(2);
  for(const line of await page.locator("#metrics p").allTextContents())expect(line).toContain("All answers correct 8/8");
  await expect(page.locator("#paired")).toContainText("8 of 8 matched pairs");
  const result=page.waitForEvent("download");
  await page.locator("#summary").click();
  const summary=JSON.parse((await import("node:fs")).readFileSync(await (await result).path(),"utf8"));
  expect(summary.methods.SSA).toMatchObject({unsafeRelease:0,shippingCorrect:8,missedExcess:0});
  expect(summary).toMatchObject({medianSavedMs:2500,reviewersWithPairs:2,manualFirst:1,ssaFirst:1,excluded:4});
  const single=JSON.parse(files[1]!.buffer.toString());
  expect(JSON.stringify(summary)).not.toContain(single.id);
  await page.locator("#imports").setInputFiles({name:"declined.json",mimeType:"application/json",
    buffer:Buffer.from(JSON.stringify({...single,consent:false}))});
  await expect(page.locator("#sample")).toContainText("0 independent files");
  for(const a of single.attempts)a.help="yes";
  await page.locator("#imports").setInputFiles({name:"help.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(single))});
  await expect(page.locator("#paired")).toContainText("time saved unavailable");
  await page.locator("#imports").setInputFiles(files[0]!);
  await expect(page.locator("#summary")).toBeHidden();
});

test("replay a real accounting import, check a copy and keep WC-36 pending",async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto(base+"case.html");
  await expect(page.locator("h1")).toContainText("Can we close the order?");
  await expect(page.locator("#sums")).toContainText("60 + 20 + 20");
  await page.locator("#audit").click();
  await expect(page.locator("#lines tr")).toHaveCount(3);
  await expect(page.locator("#lines")).toContainText("Remove repeat");
  await page.locator("#repair").click();
  await expect(page.locator("#outcome")).toContainText("20 USDC overpaid");
  await expect(page.locator("#store-note")).toContainText("WC-36");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  for(const [id,amounts] of [["save",["60","20","40"]],["original",["60","20","20"]]] as const){
    const waiting=page.waitForEvent("download");
    await page.locator("#"+id).click();
    const file=await (await waiting).path();
    const rows=(await import("node:fs")).readFileSync(file,"utf8").trim().split(/\r?\n/).slice(1);
    expect(rows.map(r=>r.split(",").at(-1))).toEqual(amounts);
    expect(rows.every(r=>r.startsWith("WC-36,"))).toBe(true);
  }
  await page.locator("#control").click();
  await expect(page.locator("#fixed")).toBeHidden();
  await page.locator("#audit").click();
  await expect(page.locator("#decision")).toContainText("Journal matches");
  await page.locator("#repair").click();
  await expect(page.locator("#outcome")).toContainText("Keep pending");
  await page.route("https://horizon-testnet.stellar.org/**",route=>route.abort());
  await page.locator("#online").click();
  await expect(page.locator("#online-status")).toContainText("Keep the order open");
  await expect(page.locator("#repair")).toBeDisabled();
  await expect(page.locator("#fixed")).toBeHidden();
});

test("solo rehearsal requires no login and stays out of independent results",async({page})=>{
  await page.goto(base+"pilot.html?solo=1");
  await expect(page.locator("#role")).toHaveValue("team");
  await expect(page.locator("#role")).toBeDisabled();
  for(let n=0;n<8;n++){
    await page.locator("#begin").click();
    await page.locator("#skip").click();
  }
  await expect(page.locator("#solo-score")).toContainText("Personal rehearsal only");
  await expect(page.locator("#solo-score p")).toHaveCount(2);
  const event=page.waitForEvent("download");
  await page.locator("#download-pilot").click();
  const file=await (await event).path();
  await page.goto(base+"pilot.html");
  await page.locator("#analysis summary").click();
  await page.locator("#imports").setInputFiles(file);
  await expect(page.locator("#sample")).toContainText("0 independent files");
  await expect(page.locator("#summary")).toBeHidden();
});

test("WC-36 guided tour, changing decisions and user-controlled audit", async ({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto(base+"index.html?tour=1");
  await expect(page.locator("#walk")).toBeVisible();
  await page.locator("#tour-pause").click();
  for(let i=0;i<5;i++)await page.locator("#tour-next").click();
  await expect(page.locator("#outcome")).toContainText("20 USDC overpaid");
  await page.locator("#timeline summary").click();
  await expect(page.locator("#period-result")).toContainText("40 USDC short");
  await page.locator("#advance").click();
  await expect(page.locator("#period-result")).toContainText("Invoice amount reached");
  await expect(page.locator("#period-reason")).toContainText("Keep pending");
  await page.locator("#advance").click();
  await expect(page.locator("#period-result")).toContainText("20 USDC excess");
  await page.locator("#editor summary").click();
  await page.locator("#swap").click();
  await page.locator("#evaluate").click();
  await expect(page.locator("#lines")).toContainText("Correct 60 to 40");
  await expect(page.locator("#lines")).toContainText("Correct 40 to 60");
  await page.locator("#repair").click();
  await expect(page.locator("#store-note")).toBeHidden();
  await page.locator("#rows input").first().fill("0");
  await expect(page.locator("#fixed")).toBeHidden();
  await page.locator("#evaluate").click();
  await expect(page.locator("#feedback")).toContainText("positive");
  await page.locator("#reset").click();
  await page.locator("#rows input").first().fill("15");
  await page.locator("#evaluate").click();
  await expect(page.locator("#lines")).toContainText("Correct 15 to 60");
  await page.locator("#duplicate").click();
  await page.locator("#evaluate").click();
  await expect(page.locator("#lines")).toContainText("Remove repeat");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test("second journal and reproducible comparison",async({page})=>{
  await page.goto(base+"evidence.html#repairs");
  await expect(page.locator("#second-store strong")).toHaveText(["160 USDC","120 USDC","60 USDC"]);
  await page.locator("#rerun").click();
  await expect(page.locator("#repair-scores tr")).toHaveCount(3);
  await expect(page.locator("#repair-scores tr").last().locator("td")).toHaveText(["SSA","60","0","36","18"]);
  const download=page.waitForEvent("download");
  await page.locator("#download-repairs").click();
  const data=JSON.parse((await import("node:fs")).readFileSync(await (await download).path(),"utf8"));
  expect(data.details).toHaveLength(180);
  await page.getByRole("link",{name:"Check WC-38 on Testnet"}).click();
  await expect(page.locator("#order")).toHaveValue("WC-38");
  await expect(page.locator("#due")).toHaveValue("60");
  await page.locator("#rows").fill("include unknown");
  await page.locator("#submit").click();
  await expect(page.locator("#progress")).toContainText("Unsupported");
  await expect(page.locator("#result")).toBeHidden();
});

test("staff handoff, paired transfers and multi-order holds",async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto(base+"check.html?order=38");
  await expect(page.locator("#accounting")).toContainText("160 → 120 USDC (−40)");
  await expect(page.locator("#operations")).toContainText("60 USDC in excess");
  const download=page.waitForEvent("download");
  await page.locator("#packet").click();
  const file=await (await download).path();
  await page.locator("#handoff summary").click();
  await page.locator("#verify-file").setInputFiles(file);
  await expect(page.locator("#verify-status")).toContainText("Matches the recorded WC-38");
  await page.locator("#verify-file").setInputFiles({name:"edited.json",mimeType:"application/json",buffer:Buffer.from("{}")});
  await expect(page.locator("#verify-status")).toContainText("Cannot confirm");
  await page.goto(base+"desk.html#pair");
  await page.getByRole("button",{name:"Replace #9 with #7"}).click();
  await expect(page.locator("#pair-verdict")).toContainText("MISMATCH");
  await page.goto(base+"evidence.html#multi");
  await expect(page.locator("#store-check")).toContainText("Four incorrect rows");
  await page.locator("#multi-run").click();
  await expect(page.locator("#multi-results tr").last().locator("td")).toHaveText(["SSA joint review","440","120","260","0"]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test("Protocol 30 shipping decision and offline fallback",async({page})=>{
  for(const width of [1440,390,320]){
    await page.setViewportSize({width,height:844});
    await page.goto(base+"index.html");
    await page.locator("#ship").click();
    await expect(page.locator("#question")).toHaveText("Only one order was paid.");
    await expect(page.locator(".verdict strong")).toHaveText(["100 USDC","0 USDC"]);
    await page.locator("#review").click();
    await expect(page.locator("#payments p").last()).toContainText("Store #1042 → Stellar #1041");
    await page.locator("#corrections summary").click();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  }
  await page.route("https://soroban-testnet.stellar.org/**",route=>route.abort());
  await page.locator("#verify").click();
  await expect(page.locator("#online")).toContainText("recorded evidence only");
});

test("disputed receipts survive reload, revoke stale export and require explicit resolution",async({page,context,browser})=>{
  const record=await (await page.request.get(base+"books-second.json")).json();
  const {account,memo}=record.scope;
  const rows=record.observed as {ledger:number;txHash:string;units:string}[];
  const mock=async (tab:typeof page,check=true)=>{
    await tab.route("https://horizon-testnet.stellar.org/**",route=>{
      const path=new URL(route.request().url()).pathname;
      const hit=rows.find(r=>path.includes(r.txHash));
      const contents=hit?[{type:"payment",transaction_successful:true,transaction_hash:hit.txHash,to:account,
        from:"payer",source_account:"payer",asset_code:"USDC",asset_issuer:"GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
        asset_type:"credit_alphanum4",amount:String(BigInt(hit.units)/10000000n)}]:
        rows.map((r,i)=>({paging_token:String((BigInt(r.ledger)<<32n)+BigInt(i+1)),ledger:r.ledger,successful:true,
          hash:r.txHash,memo_type:"text",memo,operation_count:1,created_at:"2026-12-23T20:04:28Z"}));
      return route.fulfill({json:path==="/"?{network_passphrase:"Test SDF Network ; September 2015",history_elder_ledger:1,history_latest_ledger:9999999}:{_embedded:{records:contents}}});
    });
    await tab.goto(base+"check.html?order=38");
    if(check)await tab.locator("#replay").click();
  };
  await mock(page);
  await page.locator("#copy").click();
  await expect(page.locator("#export")).toBeVisible();
  const other=await context.newPage();
  await mock(other);
  await other.locator("#other-order").click();
  await other.locator("#submit").click();
  for(const tab of [other,page]){
    await expect(tab.locator("#progress")).toContainText("WC-38 and WC-99");
    await expect(tab.locator("#export")).toBeHidden();
  }
  await page.reload();
  await expect(page.locator("#packet")).toBeHidden();
  await expect(page.locator("#progress")).toContainText("WC-38 and WC-99");
  if(server){
    const isolated=await browser.newPage();
    await mock(isolated,false);
    await expect(isolated.locator("#progress")).toContainText("WC-38 and WC-99");
    await isolated.close();
  }
  await page.locator("#resolve").click();
  await expect(page.locator("#copy")).toBeVisible();
  await page.locator("#copy").click();
  await expect(page.locator("#export")).toBeVisible();
});

test("Protocol 30 order reference matches only its own W destination",async({page})=>{
  const sample=await (await page.request.get(base+"bell.json")).json();
  await page.goto(base+"desk.html#bell");
  await expect(page.locator("#decision")).toHaveText("Contract deposit only");
  await page.getByText("Compare with an invoice",{exact:true}).click();
  for(const order of sample.orders){
    const text=JSON.stringify({format:"ssa-woo-bell/v1",network:"TESTNET",asset:"USDC",contract:sample.recipient,id:order.id,units:order.due});
    const {createHash}=await import("node:crypto");
    await page.locator("#woo-digest").fill(createHash("sha256").update(text).digest("hex"));
    await page.locator("#woo-order").setInputFiles({name:"order.json",mimeType:"application/json",buffer:Buffer.from(text)});
    await expect(page.locator("#address")).toHaveValue(order.address);
    await expect(page.locator("#comparison")).toContainText(order.id==="1041"?"CONTRACT_DEPOSIT_ONLY":"NO_MATCH");
  }
});

test("editable checkout, unsigned correction, synthetic scenarios and live evidence stay separate",async({page})=>{
  await page.setViewportSize({width:320,height:850});
  await page.goto(base+"index.html");
  await page.click("#pay");
  const result=page.locator("#outcome");
  await expect(result).toContainText("Payment blocked");
  await page.click("#prepare");
  await expect(result).toContainText("All orders match");
  await page.click("#intent summary");
  await page.click("#validate");
  await expect(page.locator("#intent-status")).toContainText("Template matches");
  const xdr=page.locator("#xdr");
  await xdr.fill((await xdr.inputValue()).replace("TESTNET","PUBLIC"));
  await page.click("#validate");
  await expect(page.locator("#intent-status")).toContainText("Blocked");
  await page.click("#intent summary");
  for(const name of ["partial","extra","duplicate","asset","gap","swap","combine","paid"]){
    await page.selectOption("#scenario",name);
    await page.click("#inspect");
    await expect(result).toContainText("Payment blocked");
  }
  await page.selectOption("#scenario","clean");
  await page.click("#add-order");
  const inputs=page.locator("#lines .line").last().locator("input");
  await inputs.nth(0).fill("12.3456789");
  await inputs.nth(1).fill("12.3456789");
  await page.click("#inspect");
  await expect(result).toContainText("MATCH · #1043");
  await expect(result).toContainText("12.3456789");
  await expect(page.locator(".verdict strong")).toHaveText(["50 USDC","50 USDC"]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.click("#lines .line:last-of-type button");
  await expect(page.locator("#lines .line")).toHaveCount(2);
  await page.click("#switch");
  await page.click("#edit");
  await expect(result).toContainText("Wrong order");
  await Promise.all([page.waitForEvent("download"),page.click("#prepare")]);
  await page.click("#store-proof summary");
  await page.click("#read-store");
  await expect(page.locator("#store-result")).toContainText("30 signed deposits checked");
  await expect(page.locator("#store-rows li")).toHaveCount(20);
  await page.goto(base+"evidence.html#scale");
  await expect(page.locator("#scale-table tr")).toHaveCount(3);
  await expect(page.locator("#storage tr")).toHaveCount(4);
  await expect(page.locator("#storage tr").nth(1)).toContainText("6.64");
});

test("merchant settlement, refund and invoice integrity at mobile width",async({page})=>{
  await page.setViewportSize({width:360,height:800});
  await page.goto(base+"merchant.html");
  await expect(page.locator("#count")).toContainText("96 signed transactions",{timeout:15000});
  await expect(page.locator("#pick option")).toHaveCount(50);
  await expect(page.locator("#proof")).toContainText("Deposit 2");
  await page.locator("#next").click();
  await expect(page.locator("#headline")).toContainText("headphones");
  await page.locator("#last").click();
  await expect(page.locator("#proof")).toContainText("1 USDC to payer");
  await expect(page.locator("#proof a")).toHaveCount(3);
  await page.locator("#ledger summary").click();
  await expect(page.locator("#qr img")).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.locator("#wallet summary").click();
  const data=JSON.parse((await import("node:zlib")).gunzipSync(await (await page.request.get(base+"merchant.json.gz")).body()).toString());
  const order=data.orders[0];
  const text=JSON.stringify({format:"ssa-woo-bell/v1",network:"TESTNET",asset:"USDC",contract:data.contract,
    id:order.id,units:order.due}).replace("/",String.raw`\/`);
  await page.locator("#reference").setInputFiles({name:"woo.json",mimeType:"application/json",buffer:Buffer.from(text)});
  await page.locator("#load").click();
  await expect(page.locator("#loaded")).toContainText("Cannot confirm");
  await page.locator("#digest").fill(order.fingerprint);
  await page.locator("#load").click();
  await expect(page.locator("#loaded")).toContainText(order.address);
  await page.locator("#buyer").fill(data.source);
  await page.locator("#amount").fill("1.1");
  await page.locator("#correct").click();
  await expect(page.locator("#wallet-result")).toContainText("BLOCKED");
});
test("pilot consent and Russian task instructions",async({page})=>{
  await page.goto(base+"pilot-ru.html?order=b");
  await page.locator("#role").selectOption("external");
  await expect(page.locator("#begin")).toBeDisabled();
  await page.locator("#consent").check();
  await page.locator("#begin").click();
  await expect(page.locator("#title")).toContainText("Задание 1 из 8");
  await expect(page.locator("#assistance")).toContainText("Пропуски");
  await page.locator("#skip").click();
  await expect(page.locator("#progress")).toContainText("Задание 2 из 8");
});

test("refund, broken books and recovery preserve holds at phone and desktop widths", async ({page})=>{
  for(const width of [320,390,1440]){
    await page.setViewportSize({width,height:900});
    await page.goto(base+"index.html");
    const decisions=page.locator("#pair article div");
    await page.locator("#settlement").click();
    await expect(decisions).toHaveText(["Eligible for review","Do not ship"]);
    await page.locator("#damage").click();
    await expect(page.locator("#pair article").last()).toContainText("Report mismatch");
    for(const mode of ["move","copy"]){
      await page.locator('[data-fault="'+mode+'"]').click();
      await expect(decisions).toHaveText(["Check report","Do not ship"]);
    }
    await page.locator('[data-fault="gap"]').click();
    await expect(decisions).toHaveText(["Incomplete history","Incomplete history"]);
    await expect(page.locator("#export-book")).toBeHidden();
    await page.locator('[data-fault="clean"]').click();
    await expect(decisions).toHaveText(["Eligible for review","Do not ship"]);
    await page.locator("#erase").click();
    await expect(decisions).toHaveText(["Hold for recovery","Hold for recovery"]);
    await page.locator("#rebuild").click();
    await expect(page.locator("#recovery-status")).toContainText("50 of 50 restored");
    await expect(decisions).toHaveText(["Eligible for review","Do not ship"]);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  }
  await page.route("https://soroban-testnet.stellar.org/**",route=>route.abort());
  await page.locator("#confirm-rpc").click();
  await expect(page.locator("#recovery-status")).toContainText("unavailable");
  await page.locator("#damage").click();
  await page.locator('[data-fault="clean"]').click();
  await expect(page.locator("#export-book")).toBeHidden();
  await expect(page.locator("#pair")).not.toContainText("Eligible for review");
  await page.goto(base+"evidence.html#comparison23");
  await expect(page.locator("#results23 tr")).toHaveCount(6);
  await expect(page.locator("#publicRows tr")).toHaveCount(3);
});

test("one-minute recorded walkthrough clears only the local copy and ends with the original refund", async ({page})=>{
  await page.clock.install();
  await page.goto(base+"index.html?play=1");
  await expect(page.locator("#guide23")).toContainText("Stop");
  await page.clock.runFor(41000);
  await expect(page.locator("#recovery-status")).toContainText("0 of 50");
  await page.clock.runFor(20000);
  await expect(page.locator("#recovery-status")).toContainText("50 of 50");
  await expect(page.locator("#pair article div")).toHaveText(["Eligible for review","Do not ship"]);
  await expect(page.locator("#guide23")).toHaveText("Play 60s");
});

test("2.4 two tabs reject a canceled order and record one review",async({page,context})=>{
  await page.goto(base+"index.html#guard");
  const guard=page.locator("#guard"),status=guard.locator("#guard-status");
  await guard.getByText("Reset practice").click();
  await expect(status).toContainText("reset");
  await guard.getByText("Check order").click();
  await expect(status).toContainText("Ready");
  const other=await context.newPage();
  await other.goto(base+"index.html#guard");
  await other.locator('#guard [data-action="cancel"]').click();
  await expect(page.locator("#guard-state")).toHaveText("Canceled");
  await guard.getByText("Confirm reviewed").click();
  await expect(status).toContainText("Blocked");
  await guard.getByText("Race two operators").click();
  await expect(status).toContainText("1 duplicate prevented");
  await page.reload();
  await expect(page.locator("#guard-state")).toHaveText("Reviewed");
  await other.close();
});

test("2.4 read a registry, keep archived matches on hold and reload portable file",async({page})=>{
  await page.goto(base+"store.html");
  await page.locator("#example").click();
  await expect(page.locator("#status")).toContainText("50 invoices");
  await expect(page.locator("#results")).not.toContainText("Review only");
  const saved=page.waitForEvent("download");
  await page.locator("#archive24").click();
  const file=await (await saved).path();
  await page.reload();
  await page.locator("#upload24").setInputFiles(file!);
  await expect(page.locator("#status")).toContainText("125 events");
  await page.locator("#upload24").setInputFiles({name:"broken.csv",mimeType:"text/csv",buffer:Buffer.from("bad")});
  await expect(page.locator("#status")).toContainText("HOLD");
  await expect(page.locator("#save24")).toBeDisabled();
});

test("2.4 five buyers, synthetic comparison and anonymous QA",async({page})=>{
  for(const width of [320,360,390,430,1440]){
    await page.setViewportSize({width,height:900});
    await page.goto(base+"store.html");
    await page.locator("#multi24").click();
    await expect(page.locator("#status")).toContainText("6 returns");
    await expect(page.locator("#results")).toContainText("PARTIAL_PAYMENT_REFUNDED");
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  }
  await page.goto(base+"evidence.html#comparison24");
  await expect(page.locator("#results24 tr")).toHaveCount(8);
  await page.goto(base+"pilot24.html?lang=ru");
  await page.locator("#qa24").click();
  for(let i=1;i<=16;i++){
    await expect(page.locator("#number")).toContainText(i+" / 16");
    await page.waitForTimeout(170);
    await page.locator("#hold").click();
  }
  const download=page.waitForEvent("download");
  await page.locator("#save").click();
  const file=await (await download).path();
  await page.reload();
  await page.locator("#organizer summary").click();
  await page.locator("#files").setInputFiles(file!);
  await expect(page.locator("#stats")).toContainText('"eligible": 0');
  await expect(page.locator("#stats")).toContainText('"excluded": 1');
});

test("2.4 simulated expiry with missing Horizon evidence cannot release or hide a conflict",async({page})=>{
  await page.route("https://horizon-testnet.stellar.org/**",route=>route.fulfill({status:404}));
  await page.goto(base+"index.html");
  await page.locator("#expired24").click();
  await expect(page.locator("#proof-mode")).toHaveText("Offline only");
  await expect(page.locator("#pair")).not.toContainText("Eligible for review");
  await expect(page.locator("#history-export")).toBeVisible();
  await page.route("https://horizon-testnet.stellar.org/**",route=>route.fulfill({json:{hash:"wrong"}}));
  await page.locator("#expired24").click();
  await expect(page.locator("#recovery-status")).toContainText("Conflict");
  await expect(page.locator("#history-export")).toBeHidden();
  await expect(page.locator("#export-book")).toBeHidden();
});

test("2.5 wrong order, signed restore and stale approval remain on hold",async({page})=>{
  await page.route("https://soroban-testnet.stellar.org/**",route=>route.abort());
  for(const width of [320,360,390,430,1440]){
    await page.setViewportSize({width,height:900});
    await page.goto(base+"index.html?width="+width+"#case25");
    await expect(page.locator("#case25")).toHaveAttribute("data-step","0");
    await expect(page.locator("#binding25")).toContainText("historical");
    await page.locator("#next25").focus();
    for(const text of ["BINDING_MISMATCH","historical","BLOCKED"]){
      await page.keyboard.press("Enter");
      await expect(page.locator("#case25")).toContainText(text);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    }
    if(width===390){
      await page.locator("#live25").click();
      await expect(page.locator("#network25")).toContainText("HOLD");
      const d=page.waitForEvent("download");
      await page.locator("#save25").click();
      expect((await d).suggestedFilename()).toBe("WC-11-review.json");
    }
  }
});

test("2.6 recover a balanced journal, check all 205 events and hold unknown evidence",async({page})=>{
  await page.route("https://soroban-testnet.stellar.org/**",route=>route.abort());
  await page.goto(base+"index.html#recovery26");
  const next=page.locator("#next26");
  await expect(next).toBeEnabled({timeout:15000});
  await expect(page.locator("#delta26")).toHaveText("0");
  await next.click();
  await expect(page.locator("#rows26 .row26")).toHaveCount(4);
  await next.click();
  await expect(page.locator("#notice26")).toContainText("205 events");
  const file=page.waitForEvent("download");
  await page.locator("#copy26").click();
  const result=await file;
  expect(result.suggestedFilename()).toBe("SSA-repaired.csv");
  await next.click();
  await expect(page.locator("#rows26")).toContainText("REVIEWED");
  await page.locator("#live26").click();
  await expect(page.locator("#notice26")).toContainText("HOLD");
  await page.locator("#break26").click();
  await page.locator("#upload26").setInputFiles(await result.path());
  await expect(page.locator("#heading26")).toHaveText("0 changes proposed");
  for(const [mode,expected] of [["erase","205 changes"],["conflict","Review required"]] as const){
    await page.locator("#break26").click();
    await page.locator("#fault26").selectOption(mode);
    await page.locator("#load26").click();
    await page.locator("#inspect26").click();
    await expect(page.locator("#heading26")).toContainText(expected);
  }
  await expect(page.locator("#copy26")).toBeHidden();
  await page.locator("#break26").click();
  await page.locator("#csv26").fill("not a journal");
  await page.locator("#inspect26").click();
  await expect(page.locator("#error26")).toContainText("CSV header");
  await expect(page.locator("#live26")).toBeDisabled();
  await expect(page.locator("#proof26")).toBeHidden();
  await expect(page.locator("#rows26")).toBeEmpty();
  await expect(next).toHaveText("Reset example");
  await next.click();
  await expect(page.locator("#live26")).toBeEnabled();
  await expect(page.locator("#delta26")).toHaveText("0");
  await expect(next).toHaveText("Run the 60-second recovery");
  await expect(next).toBeEnabled();
});
