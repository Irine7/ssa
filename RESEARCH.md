# Stablecoin Settlement Assurance · SSA 2.4

A payment can be refunded after checkout. SSA follows Testnet USDC to the final recipient, then checks whether the WooCommerce order changed before a person records the review.

[Try SSA 2.4](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/) · [100 orders](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/store) · [Final review](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/#guard) · [Judge evidence](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/evidence#comparison24) · [Release files](https://github.com/Irine7/ssa/releases/tag/v2.4.0-hackathon) · [Video](https://github.com/Irine7/ssa/releases/download/v2.4.0-hackathon/SSA-Full-Orbit.mp4)

## Try 2.4 locally

Serve the extracted 2.4 site on localhost, or use the [source setup](#how-to-run) and run these commands from the repository root.

```sh
pnpm jury:stage fixtures/recorded/jury-shop output/jury24
python3 -m http.server 8080 --bind 127.0.0.1 --directory output/jury24
```

1. Open [the two payments](http://127.0.0.1:8080/). Move the refund in a practice report and replay the recorded receipts. Try expired history. On this 50-order example, a confirmed RPC expiry triggers a Horizon cross-check of 96 saved hashes and the refund effects. Missing records or conflicting evidence block review. Historical agreement still leaves the window on hold.
2. Open [the register](http://127.0.0.1:8080/store.html). Load 100 orders, download the registry and try importing it. Use one compatible Testnet contract, one merchant and a trusted register. An optional movement journal checks individual exits even when report totals match.
3. Inspect WC-10. The buyer received the half payment back. [See the return](https://stellar.expert/explorer/testnet/tx/7b9a2b90177f19684bfcf7d5486b639bd1678c43b82513581dc76b7271a1138e). Across five test buyers, 105 deposits totaled 147.5 Testnet USDC. The shop received 143 in 19 batches covering 94 orders. Buyers received 4.5 back in five partial returns and one full refund. All 100 local WooCommerce orders stayed pending.
4. Open [WC-60](http://127.0.0.1:8080/index.html#guard) in two tabs. Check the practice order in one, cancel it in the other, then try the old approval. Race two confirmations. The static version shares browser storage and Web Locks. The local Next app uses PostgreSQL. [WooCommerce](tools/woocommerce/ssa-settlement/readme.txt) uses a separate 60-second user ticket, a fresh order check and a durable marker. The trusted CLI attestation can last up to five minutes. It records a manual note, leaves payment allocations alone and cannot stop shipping through other actions.
5. [Practice the study](http://127.0.0.1:8080/pilot24.html?lang=ru) in English or Russian. Eight matched exercises per method, randomized starting order and voluntary local export. No independent results yet. Anonymous IDs can identify repeated files but cannot prove identity.
6. [Compare eight methods](http://127.0.0.1:8080/evidence.html#comparison24). SSA 2.4 and versioned replay tied on 2,400 and 12,000 synthetic pairs. Six snapshot methods reuse their initial decisions. See the [protocol](tools/jury-demo/protocol-24.md). This experiment measures simulated outcomes, not market prevalence or other hackathon entries.

## Reproduce the checks

Unzip the verifier kit and run the following in that directory with Node 24.19.0. No secrets or package installation are needed.

```sh
node verify24.mjs store24.json.gz
node verify24.mjs store24.json.gz --online
node verify-ssa.mjs merchant.json.gz
node verify-ssa.mjs merchant.json.gz --historical
```

The [100-order archive](fixtures/recorded/jury-shop/store24.json.gz) has 153 transaction records including setup. The online verifier discovers 130 movement transactions with 205 events in ledgers 6438951 through 6439015 and compares them with the archive. Offline replay checks the pinned bytes, contract deployment, signed terms and movement accounting. Only a successful network read checks ledger inclusion. WooCommerce status is a local observation. Testnet history can expire.

Use an unquoted CSV header as shown below or a JSON array with the same string fields. The optional journal uses integer units at scale seven and a zero-based event index. The scanner accepts up to 10,000 rows, 10,000 ledgers and 1,200 movement transactions, subject to byte, time and request limits. A saturated single ledger blocks the scan. Correctness depends on a complete RPC response and trustworthy order terms. A portable archive checksum detects corruption but cannot authenticate the shop. Unassigned direct transfers block review and may be stranded.

```text
order_id,invoice_id,payer,destination,amount,asset,issuer,contract,merchant,revision,status,ledger_start,ledger_end
invoice_id,transaction_hash,event,kind,units
```

Run the following from the source checkout after setup. Docker is needed for the isolated WooCommerce run. The replay option simulates a short verification lease on a disposable shop. Omit it for a fresh read of the 50-order Testnet fixture.

```sh
node tools/jury-demo/check-measurements.mjs
node tools/jury-demo/study24.mjs output/study24.json a1a8ee9f1955dc09d9a1e2371f4147e4
node tools/jury-demo/study24.mjs output/study24-large.json a1a8ee9f1955dc09d9a1e2371f4147e4 5
node tools/jury-demo/scale24.mjs output/scale24.json
SSA_HPOS=1 sh tools/woocommerce/sandbox.sh empty --guard24 --replay
```

To create a separate funded example, set SSA_MERCHANT_WASM to the supplied ssa_merchant_testnet.wasm and run `SSA_SHOP24=1 sh tools/woocommerce/sandbox.sh "$PWD/output/testnet/new24" --merchant` with a new directory name. This explicitly submits Stellar Testnet transactions, including payouts and refunds, using disposable accounts. The verifier accepts only the pinned release capture. A fresh capture has different hashes.

## SSA 2.3 · Published example


**Both orders were paid. Which one can ship?** A WooCommerce operator sees two matching receipts. Follow the exits: WC-58 paid the shop, but [WC-59 was refunded](https://stellar.expert/explorer/testnet/tx/95a3d9575f8d82fc4489e5780bd28360f1cd0c4922003ab188f951ec5538706b). Only WC-58 is eligible for manual review. All 50 orders stay pending.

[Try the store](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/) · [Play 60s](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/?play=1) · [Judge evidence](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/evidence#comparison23) · [Release files](https://github.com/Irine7/ssa/releases/tag/v2.3.0-hackathon) · [Setup](#how-to-run)

1. **Check settlement** links each receipt to a batch payout or refund by hash and event index. Check WC-58, event 3 in a four-order payout.
2. **Break the report** hides a refund in a practice copy. Move it to the other invoice without changing totals. Both records now disagree. Stop the import early to block the whole window. Reimport a corrected copy: WC-59 stays blocked.
3. **Simulate database loss** clears the in-memory book. **Recover the books** replays signed Testnet evidence with duplicate delivery. Private shop data and keys cannot be reconstructed. Keep the invoice registry.
4. **Verify on Stellar** queries Testnet RPC for incoming and outgoing USDC events in ledgers 6437909 through 6438003. The scanner finds 86 transactions containing 125 movements without using a list of movement hashes. It then checks all 96 transaction records including setup against the archive. Failed live checks block decisions. RPC history expires.

## Verify 2.3

Unzip `SSA-2.3-verify.zip` and run `node verify-ssa.mjs merchant.json.gz` using Node 24.19. Add `--online` for ledger confirmation. No package install or keys needed for the kit. To use the source checkout after the setup below:

```sh
node tools/jury-demo/verify-ssa.mjs fixtures/recorded/jury-shop/merchant.json.gz --online
node tools/jury-demo/pack-verifier.mjs output/verifier
pnpm jury:stage fixtures/recorded/jury-shop output/jury
python3 -m http.server 8080 --bind 127.0.0.1 --directory output/jury
```

[Recovery code](packages/stellar/src/recover.mjs) · [Order decisions](tools/jury-demo/settlement.mjs) · [Signed inputs](fixtures/recorded/jury-shop/merchant.json.gz) · [Contract tests](contracts/merchant/src/lib.rs)

This verifier is scoped to the pinned 2.2 merchant deployment and its complete, fully covered invoices. It uses invoice references and original payment terms. Recorded replay cannot establish ledger inclusion. Online discovery requires the full window, then checks the result against the saved evidence. An unexpected direct transfer stops recovery. It can leave funds stranded. The protocol does not restore funds, private orders or credentials.

| Check | Observed result |
|---|---|
| Deliberately omit the return from a copy of the real run | 1 mismatch among 50 invoices, 0 after repair. The refund still blocks shipping. |
| Ten empty in-memory SQLite databases | 50 matching invoices each, no new rows after reverse duplicate replay |
| Two concurrent SQLite workers | 250 event deliveries, 125 unique rows, no mismatches |
| Live Testnet verifier | 99 RPC reads including network and discovery, 1,353,989 response bytes in one run |
| Offline verifier | Zero network reads. Ten fresh imports with duplicate replay took 232 to 252 ms each in one local run. |

## Comparing six methods

[Protocol](tools/jury-demo/protocol-23.md) · [Generator](tools/jury-demo/cases23.mjs) · [Results and timings](fixtures/recorded/jury-shop/study23.json)

Twelve authored patterns, 100 variations each. Two invoices per case. The generator and oracle were committed locally before drawing the evaluation seed. This is an internal synthetic experiment with classified inputs. A simulated two-worker delivery pattern is separate from the SQLite race above.

| Method | Exact pairs / 1,200 | Unsafe decisions / 2,400 | Unnecessary holds / 2,400 |
|---|---:|---:|---:|
| Incoming total | 400 | 900 | 300 |
| Deposit hash | 600 | 900 | 0 |
| Deposit event | 600 | 900 | 0 |
| Independent full replay | 1,200 | 0 | 0 |
| Incremental accounting | 1,200 | 0 | 0 |
| SSA | 1,200 | 0 | 0 |

All three settlement-aware methods tied. Each incoming-only method exposed 34,861 synthetic USDC of invoice value to premature review. This is not a loss estimate. On a separate synthetic shift, removing every twentieth refund left 195,000 lines for 100,000 orders. SSA flagged 5,000 orders for review in a median 142.09 ms across five passes, process peak RSS 437,888 KiB. No operator time or customer adoption was measured.

```sh
node tools/jury-demo/study23.mjs output/study23.json 8a04a4d5f99a009675fa4eafc3a9bf94
node tools/jury-demo/check-measurements.mjs
```

## Public observations

[25 disjoint Horizon windows](fixtures/recorded/jury-shop/public23.json) contain 500,000 records sampled December 9 to 24, 2026. Within each window and asset group, keeping one row per transaction hash discards 5,011 of 26,196 direct Circle USDC payments. The same full destination, asset and amount repeated 4,562 times beyond first occurrences. Ignoring muxed IDs at equal hash, base destination, asset and amount collapsed zero extra Circle USDC rows. These counts do not identify orders.

In a separate 100-ledger [Circle USDC sample](fixtures/recorded/jury-shop/circle.json), 169 of 1,927 account and transaction pairs moved value both ways with zero net transfer. [XLM](fixtures/recorded/jury-shop/xlm.json) had 211 of 2,537. Normal routing can do this. Neither sample proves merchant mistakes or refunds. The daily workflow collects smaller read-only samples. Reproduce the fixed runs while history remains available:

```sh
node tools/jury-demo/public23.mjs output/public23.json
node tools/testnet-demo/events.mjs output/circle.json
node tools/testnet-demo/events.mjs output/xlm.json fixed xlm
```

## Earlier routing example

[Check before shipping](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/#routing) compares two 50 USDC orders. Both transfers reached the headphones. The keyboard has no matching receipt. This is separate from the WC-58 and WC-59 settlement run.

[WooCommerce plugin 2.2](https://github.com/Irine7/ssa/releases/download/v2.2.0-hackathon/ssa-settlement.zip) · [Recorded inputs](fixtures/recorded/jury-shop/bell.json) · [Routing code](packages/stellar/src/bell.ts) · [Plugin source](tools/woocommerce/ssa-settlement)

[Follow the money in 60 seconds](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/merchant?play=1) · [Verify 50 WooCommerce invoices](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/merchant#ledger) · [Check unsigned XDR](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/merchant#wallet)

## Merchant replay

A separate [Testnet shop contract](contracts/merchant/src/lib.rs) registers the payer and exact amount. Each authorized `pay` checks the Protocol 30 W destination, remaining balance and part number. The USDC transfer and invoice update share one invocation. The owner can pause processing, settle covered orders to the shop in batches of up to five, or return the entire deposited amount to the registered payer. A direct SAC transfer bypasses the entry point and can strand funds.

**Testnet only.** This is an unaudited custody prototype with disposable accounts. No emergency recovery, key rotation, independent dispute resolution or storage lifetime management. Never send funds to the demo. No automatic shipping. PHP trusts the local companion. The browser never asks for a key or submits a transaction.

| Recorded run | Result |
|---|---|
| 50 WooCommerce invoices for 1 Testnet USDC each | 25 split and 25 single payments |
| Local pre-sign checks | 20 wrong order drafts blocked, 75 simulated calls signed |
| Contract exits | 49 USDC to the merchant in ten batches, 1 USDC back to the payer |
| Replayed imports | 750 event deliveries across ten local replays, unchanged states and note counts |
| Store fulfillment | 50 pending orders |

[Deploy](https://stellar.expert/explorer/testnet/tx/a42e5f1b0c6b832aacfbcaab657e31f517643da15de00c819aa944d6f297a9d2) · [Signed records](fixtures/recorded/jury-shop/merchant.json.gz) · [Verifier](packages/stellar/src/merchant.mjs). Run after installing the dependencies below.

```sh
node tools/jury-demo/verify-merchant.mjs
node tools/jury-demo/verify-merchant.mjs --online
node tools/jury-demo/check-measurements.mjs
```

Offline replay checks public signatures, the pinned WASM digest, derived contract ID, calls and consistency of saved transfer events. It cannot prove ledger inclusion or authenticate store notes and local simulation logs. Online replay independently searches the bounded Testnet event window and compares all 96 transaction envelopes and result records. It sorts changed ledger keys within each operation, preserving state pairs and event order. It excludes the node-specific diagnostic timing metric `core_metrics.invoke_time_nsecs`. It requires RPC history before expiry or network reset. The first development run failed batch authorization after a refund. Its records are excluded. This release uses a fresh deployment with a single owner authorization per batch.

To reproduce locally with Stellar CLI 30.1, Rust, Node 24, pnpm and Docker, use a new output directory. The last command creates disposable Testnet accounts, deploys the contract and moves test USDC. Friendbot and DEX liquidity are required. No mainnet writes.

```sh
(cd contracts/merchant && cargo test --lib --locked && stellar contract build --out-dir ../../output/merchant-wasm)
SSA_MERCHANT_WASM="$PWD/output/merchant-wasm/ssa_merchant_testnet.wasm" sh tools/woocommerce/sandbox.sh "$PWD/output/merchant-fresh" --merchant
```

For a new invoice, export the WooCommerce reference and obtain the checksum separately. Import it under **Check XDR**. Choose the correct payment route, outstanding balance and part. Only use independently verified Testnet contracts. A reference QR carries data only. The supplied network label is outside XDR. The preflight restricts source, operation count, fee, time, sequence, amount, authorization and destination. Soroban also requires a simulation of the same transaction. Classic remains review-only.

## Measurements in 2.2

[Worker measurements](fixtures/recorded/jury-shop/db.json) cover 1,000 to 100,000 synthetic orders, two allocations per order. Five changed orders at 100,000 took 6.64 ms median after the write versus 1,638.04 ms to rebuild. Median write was 1.56 ms. Five trials per cell on one machine with warm PostgreSQL 16. The slowest of five is reported as p95. No throughput guarantee. A specialized in-memory sum cache is faster but excludes persistence. Run `sh packages/db/local.sh shift-study output/fresh-db.json` on a disposable database. Read the advisory result at `GET /api/v1/runs/{id}/summary?shift=1`. A stale revision or degraded run returns HOLD. Source allocations are authoritative. The worker compares allocations against internal snapshots, without verifying an external store report.

[Horizon sample](fixtures/recorded/jury-shop/research.json) covers 20 disjoint 5,000-record windows from December 9 to 23, 2026. Hash-only grouping loses 53,720 of 64,195 direct payment rows within windows. Adding recipient, asset and amount leaves 2,210 collisions across all assets and zero for 5,771 Circle USDC payments. [A separate RPC sample](fixtures/recorded/jury-shop/events.json) counts 1,270 USDC transfer events in 894 operations over 100 ledgers. These are structural differences, not estimates of incorrect merchant decisions. No claim about user time saved. The independent pilot has no returned results.

Run `node tools/jury-demo/research.mjs output/horizon.json` and `node tools/testnet-demo/events.mjs output/events.json` while provider history remains available. The read-only daily workflow collects a smaller rolling sample as a seven-day artifact. No raw memos or account lists are stored.

## Judge walkthrough

1. Choose **Check before paying**. Both proposed transfers point to the headphones. **Prepare corrected payment** creates new unsigned templates and checks them against the outstanding invoices. Try changing the network label in the inspector. This checks exact Testnet intent templates. The XDR alone carries no network identifier. Never sign these placeholders.
2. **Edit the orders** lets you change prices, add orders, swap destinations or reuse a receipt ID. Try the clean and incomplete scenarios. **MATCH** covers this synthetic input only. **HOLD** means review is required. Corrections change a report copy, never a transfer.
3. [Verify the store run](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/#store-proof). Recompute 30 signed deposits across 20 real WooCommerce test orders. Compare 10 exact and 10 partial deposits with the store snapshots. All 20 stayed pending. Read the [raw evidence](fixtures/recorded/jury-shop/woo-bell.json).

### Earlier direct deposit experiment (20 orders)

WooCommerce invoice → local TypeScript companion → W destination and unsigned intent → isolated CLI payer → Testnet USDC transfer → bounded RPC event search → signature and destination checks → private order note. Four replays checked 120 events without duplicating notes. The CLI blocked five wrong destinations with otherwise valid amounts. The first ten deposits were reviewed before replaying the full window. The supplied sandbox uses one disposable payer and one dedicated test SAC. No custom custody contract, payout or unattended W scanner. Classic and W views are separate and must never be summed.

With Node 24 and the dependencies installed, run `node tools/jury-demo/verify-shop.mjs` for offline verification. Add `--online` to rediscover the event window before RPC retention expires. For a fresh isolated store, run `sh tools/woocommerce/sandbox.sh output/testnet/new-w-shop --bell` with Docker and zip. This sends 30 test payments with a 70 Testnet XLM exchange cap. The output folder contains a new run under `bell/<uuid>/`.

### Five updates in a 100,000-order shift

[Protocol](tools/jury-demo/scale.md) · [Raw timings](fixtures/recorded/jury-shop/scale.json) · [Results](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/evidence#scale)

| Method | Median cold build | Median update | p95 update | Correct decisions |
|---|---:|---:|---:|---:|
| Independent rebuild | 56.010 ms | 55.376 ms | 67.090 ms | 28/28 |
| Specialized one-event cache | 57.030 ms | 0.007 ms | 0.025 ms | 28/28 |
| SSA shift index | 692.951 ms | 0.0355 ms | 0.107 ms | 28/28 |

The specialized cache won. SSA also supports multiple events per order. The new in-memory index requires full replacement rows and contiguous revisions. Rebuild after a gap. These are synthetic decision costs with preclassified events, excluding storage and network traffic. Seven repeats of four patterns at each scale are repeated measurements. The 2.2 worker now uses this index for advisory review, measured separately above. Separate hledger runs time CSV processing only. Operator effort remains unmeasured.

Run `sh tools/woocommerce/accounting.sh scale output/scale-new.json` with Docker to reproduce. The 440-case parity check runs before timing. Use `node tools/jury-demo/check-links.mjs output/jury` after staging there to check static targets.

## Check the Protocol 30 receipts

[First transfer](https://stellar.expert/explorer/testnet/tx/089daeaec5093f391ea493444d9c52a4a498094e890e775ac82ea84117c0b396) and [second transfer](https://stellar.expert/explorer/testnet/tx/fd6ade5defc742dc8fe00f6e8b4d7ecff9b7919c06f6a732988e0c34428b0bb1) are distinct Circle Testnet USDC transfers. Both use a Protocol 30 W destination with ID 1041. The receiving [standard Stellar Asset Contract](https://stellar.expert/explorer/testnet/tx/1e3d47ef868a799ea21e074253dcefef7471340e7fd1dc5714d5823f8d3d4f33) is dedicated to this disposable demonstration. It has no withdrawal workflow. No custom contract was needed.

The two order records were prepared before payment. The report error is deliberate. The [decoder](packages/stellar/src/sac-transfers.ts) compares the direct transfer arguments with the issuer-specific event, including its unsigned 64-bit `to_muxed_id`. The offline verifier checks the payer signature. The online option also checks transaction hashes, envelopes, results and all ordered event bytes against Testnet RPC. It does not require byte-identical unrelated ledger changes in metadata. The archive remains usable after RPC history expires. The comparison covers two receipts, without proving a complete payment history or merchant settlement. The Classic WooCommerce examples below are separate.

Run `node tools/jury-demo/verify-bell.mjs` to validate the saved transfers and repeat the six-method comparison. Add `--online` for fresh RPC confirmation. Optional `pnpm testnet:probe --bell` submits new transactions using a disposable Testnet payer and a 70 XLM test exchange cap. It saves fresh public evidence under `output/testnet/bell/` without replacing the archive. Never use real funds. The demo cannot ship orders or issue refunds.

## Which checks catch the error?

Open **Judge evidence** and choose **Run 440 batches**. The [generator and scoring rules](tools/jury-demo/shift-plan.mjs) and [controls](tools/jury-demo/multi.mjs) were committed locally at `938acf3` before the expanded run. Twenty seeds each exercise 22 patterns across three orders. The inputs are synthetic, already classified by destination. The separate W demonstration tests the actual decoder.

| Method | Correct / 440 | Unsafe decisions | Exact copies / 120 | Required holds / 260 |
|---|---:|---:|---:|---:|
| Totals only | 240 | 140 | 0 | 180 |
| Operation IDs | 300 | 40 | 0 | 240 |
| Event IDs per order | 380 | 60 | 120 | 200 |
| Events plus shared report IDs | 400 | 40 | 120 | 220 |
| Independent full rebuild | 440 | 0 | 120 | 260 |
| SSA joint review | 440 | 0 | 120 | 260 |

The report-only duplicate check missed 40 disputed assignments because one or both reports omitted the shared receipt. An independent rebuild checking network ownership tied SSA. A conservative hold on a repairable case is incorrect but safe. The table measures decisions on authored cases. It cannot establish field accuracy or time savings.

## Five checks for reviewers

1. Open **Check a file**, load WC-38 and run the live check. Repeat with the separate WC-99 file. Both orders are held after reload. A stale copy must pass another register check before download. Reopen WC-38 and explicitly confirm ownership to resolve the practice dispute. For your own order, load the WooCommerce reference and its admin checksum separately. Manual claims can block an order but cannot clear a dispute. A checksum depends on a trusted admin channel. The standalone preview uses IndexedDB per origin and browser profile. Clearing site data removes its history. The local Next app uses a shared, account-scoped PostgreSQL register on the same local service after migration. Neither register allocates money.
2. [Replace event 9 with 7](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/desk#pair). The two transfers have the same endpoints, asset, direction and amount. The pair still totals 0.02. One transfer loses its link to the report. This external [Testnet example](https://stellar.expert/explorer/testnet/tx/cc215dccf81520b3465aa263c2878756022a2bb228ce5cdeea8af8c5e30ab3e0) uses another issuer's USDC. It is only an inspector input and earns no merchant credit. The shop evidence comes from SSA's own runs.
3. [Rebuild the books](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/evidence#rebuild). Two new sandbox orders stayed pending without a payment gateway. Starting over with the correct CSV resolved both import errors. When we deliberately swapped two amounts per CSV, the rebuilt totals still matched. Check the four corrections. Repeating the final import left both journals unchanged.
4. Run the expanded comparison above. Download the inputs and inspect the `oneMissing` and `bothMissing` trials alongside the original `ambiguous` pattern. The original 320 cases remain in `pnpm study`.
5. [Hand off WC-38](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/check?order=38). Accounting reviews a decrease of 40 USDC. The store manager reviews 60 USDC in excess. Download the staff review and load it back on the same recorded case. This reproduces the local calculation only. Check Horizon separately for fresh confirmation.

The original SSA source is proprietary. See the [copyright notice](COPYRIGHT.md) and [third-party notices and credits](THIRD_PARTY_NOTICES.md).

## Store replay

[Replay WooCommerce order WC-36](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/case). The invoice is 100 USDC. The journal also shows 100. Click **Check against Stellar receipts** and compare the two imports. Select **Recheck a corrected copy**. All three payments match, but the order stays pending with 20 USDC excess. The optional online check reads Horizon Testnet for ledgers 6406510 to 6406514.

WordPress read real Testnet receipts of [60](https://stellar.expert/explorer/testnet/tx/6e89423e9f1cbcae329d635bb029b5e09554809094d813bfa07227204ab8d969), [40](https://stellar.expert/explorer/testnet/tx/55078fc47c410c77ab8e2daccd1ad941ada5568d75c9936f10d69c318c7362f5) and [20 USDC](https://stellar.expert/explorer/testnet/tx/0c4484c4bd45b6645b6948e550c18f4a604d5c6c6101a9d0abf4f94e4cb866c8). A separate read of the same Testnet account supplied the accounting feed to hledger 1.32.3. We checked the operation keys and amounts against the WordPress export. Both runs use the same CSV rules, date, path within each run and final input. A third import left both journals unchanged.

| Scenario | First CSV | Updated CSV | Actual journal | SSA |
|---|---|---|---|---|
| Append in order | 60, 40 | 60, 40, 20 | 60, 40, 20 | Matches, excess 20 |
| Delayed middle row | 60, 20 | 60, 40, 20 | 60, 20, 20 | Remove repeated 20, restore missing 40, excess 20 |

The [incremental import](https://hledger.org/import-new-transactions.html) uses a date checkpoint. In this version a late insertion changes the positions of previously seen rows on the same day. The second import skips two positions and adds the last row again. We deliberately controlled the timing of one CSV row. The [raw journals and inputs](fixtures/recorded/jury-shop/books.json) are actual program output and test inputs. This tests one workflow, with no claim about other versions or an independent merchant. hledger makes no shipping decision. The SSA sandbox checked the mismatch, saved a private review note once and left the order pending. No automatic refund, shipment or journal write-back. The browser replays the saved data locally.

With Node 24, pnpm dependencies installed and Docker running, repeat the comparison in an isolated Debian container. The initial download needs internet. The script disconnects the container before importing. It checks the hledger version and compares both journals with the committed capture.

```sh
sh tools/woocommerce/accounting.sh replay
```

Optional `sh tools/woocommerce/accounting.sh capture output/testnet/new-store` runs the entire sandbox with disposable wallets and fresh Testnet payments. Use a new folder. It needs the WooCommerce sandbox prerequisites below. Each group of three payments must occur on one UTC date. The other demo orders below are separate exercises.

### Try to break the report

On the [WooCommerce replay](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/case) choose **Edit the report yourself** and **Swap two receipt IDs**. Check your changes. The total stays at 120 and all identifiers are present, but the amounts are on the wrong rows. The editor only changes a browser copy. **When did the order look paid?** replays actual store snapshots. The order reached 100 before another 20 arrived. A match only holds through the last ledger checked.

[Check WC-38](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/check?order=38) uses a separate 60 USDC invoice and a different account. Receipts of 40, 20 and 60 add up to 120. The delayed journal shows 40, 60 and 60. The accounting error is 40, while the excess over the invoice is 60. See [both imports and the private note](fixtures/recorded/jury-shop/books-second.json). In both tests WordPress already tracked receipts before the journal review. The plugin scanned again and wrote the discrepancies into a private note. Running the same review twice returned the same note ID. This is a sandbox experiment, with no measured effect on shipments.

### Import a store journal

Use **Check a file** for your own export. Enter the order ID, its first and last ledgers, merchant account, invoice total and text memo from a separate store record. The scan uses those bounds even when CSV metadata differs. Without independent bounds a CSV check only covers the declared range. A journal always requires the store interval. The browser reads up to 100 ledgers and 30 successful account transactions, with at most 30 report rows and 32 KiB. It handles direct Circle USDC Testnet payments with an exact text memo. Only the address and ledger query go to Horizon for transaction lookup. The file stays local.

Use one dated hledger description per receipt, formatted as ORDER_HASH_INDEX, with the full lowercase transaction hash and zero-based operation index. The positive posting comes first and the other posting must balance it in USDC. For the selected order, use the Stellar payment date in UTC and explicit amounts on assets:stellar (positive) and income:store (negative). This is the sample store's posting policy. Both the browser and the plugin check all order IDs in the submitted journal for reuse of a transaction and operation pair before filtering. They also stop if the scan would add a receipt claimed by a different order. No other local files are searched. A six-column CSV has no dates or account paths. Its check covers payment rows only. If duplicates disagree, SSA retains the first exact row and removes extras. Split postings, arbitrary descriptions, directives, prices and other currencies require conversion before import. Unknown payment IDs need manual review. **Recheck proposed copy** checks the same receipts before allowing CSV export. No changes are written to the source journal.

For a monitored WooCommerce order, open **WooCommerce > Stellar Settlement** and paste the journal in **Check an hledger journal**. Use WC- followed by the order number as the ID. The plugin checks permissions, runs a fresh Testnet scan and records the differences in a private order note. The public website has no write access to your shop.

### Try the new checks

- [Try a shared receipt](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/check). Choose **Try a shared receipt**, then **Check against Testnet**. The practice journal assigns the same 40 USDC operation to WC-38 and synthetic WC-99. Both orders need review before a copy can be proposed.
- [Inspect a recorded Stellar Asset Contract call](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/desk#events). Event 2 received 610 XLM. Event 3 returned it. Repeat the incoming event to make the report appear to retain 1,220 XLM. Both unsigned amounts and the operation ID still match. SSA restores event 3 and checks that net movement is zero, excluding fees. Download the raw receipt and edited comparison. This Testnet example is separate from the Classic USDC plugin.
- [Rerun the expanded comparison](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/evidence#challenge). The [generator and scoring rules](https://github.com/Irine7/ssa/tree/933be5ccc38ebb3031f29ec1b1a93da33e59bb3e/tools/jury-demo) were committed locally before scoring. Seed 949920311 generates 40 original synthetic sets with 12 variants each. All methods use the same preclassified rows. The event control and SSA get 480 decisions right with 280 repairs, 40 unknown claims held and 80 history gaps. The operation control gets 460 right. Its 20 false matches are all in the SAC group. All three tie on Classic. These are authored scenarios and do not estimate real-world accuracy.

### Compare repairs

[Run the comparison](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/evidence#repairs) or run `pnpm study`. Download all inputs and 180 method results on the page. [Cases and scoring](https://github.com/Irine7/ssa/blob/78973d98cc419853b71e5e2b69474f82cab46268/tools/jury-demo/repair-plan.mjs) were committed locally before the scoring run and published with this release. These are authored synthetic tests, not an independent sample. Each method receives preclassified observations. The operation and event baselines compare sorted multisets and can rebuild from unambiguous known keys.

| Method | Correct / 60 | False matches | Safe repairs / 42 mismatches | Unresolved mismatches | Rows in unresolved reports |
|---|---:|---:|---:|---:|---:|
| Operation | 54 | 6 | 18 | 24 | 69 |
| Event | 60 | 0 | 36 | 6 | 18 |
| SSA | 60 | 0 | 36 | 6 | 18 |

All methods stopped on six history gaps and missed zero of 18 observable overpayments. No proposed repair was incorrect or changed again on recheck. Event and SSA tie. The six remaining mismatches for each involve unknown identities. Rows measure unresolved file size, not actual human effort. No claim is made about market frequency or speed.

## Additional payment audit

[Open the separate payment audit](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/audit). The merchant report and Stellar both show 120 USDC on a 100 USDC order. Are the rows correct?

The demo matches direct Classic and Stellar Asset Contract (SAC) USDC payments by transaction hash and operation index within a defined ledger range. The SALE-1042 Testnet capture and WooCommerce sandbox run are dated December 23, 2026, during the Full Orbit submission window. The matching-totals report is a practice fixture built from those receipts. [Evidence summary](fixtures/recorded/jury-shop/evidence-summary.json) · [WooCommerce capture](fixtures/recorded/jury-shop/woocommerce.json).

Start **Play the 25-second demo** for a guided replay of SALE-1042, or select **Verify evidence** to check the displayed report directly. The browser decodes the published Testnet archive and checks its contents against the selected order and ledger window. **Verify corrected copy** reruns the check on the proposed rows. The archive contains the underlying receipts and store export. The matching-totals exercise and edits are local variants. Use **Compare with Testnet** while RPC history is available. The separate 610 XLM example lives in Inspector.

1. Select **Check this order**. The practice report counts 60 twice and omits 40 and 20. **Preview corrections** and **Recheck copy** reconcile the rows. The order still has a 20 USDC overpayment to review. Download the line changes or the corrected CSV.
2. Open the [WooCommerce test order](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/?case=woo). The store register lists 60 + 40. Select **Check this order** to find [the missing 20 USDC](https://stellar.expert/explorer/testnet/tx/eaccbe2f5aba880c4820719bc513f03301b50d2e97f884eb390ee93be4342da7). A payment of 1 USDC to another muxed ID is excluded. Read the store note and download the recorded run. The matching-totals practice report is a separate exercise using the same receipts.
3. **Edit report** changes only practice rows in the current tab. Remove or duplicate a row, change an amount or add the transfer with a different reference. The CSV editor accepts the exported unquoted six-column format for the same order, range and recorded operations. It supports positive amounts with up to seven decimals, 30 data rows and 32 KiB. No report is uploaded.
4. **Check both operations** opens SALE-2042. [One Classic transaction](https://stellar.expert/explorer/testnet/tx/0d013041782a95ee93110e28e02c3baa43b9a237586d8e59e36df173f13bbeda) contains two payments of 10 USDC. Try substituting operation #0 for #1. The amount stays at 20, but SSA detects a duplicate and an omission.
5. **Simulate a missed notification** recovers both operations in a local register. A delayed order snapshot and its replay leave the total at 20. The browser simulates delivery. The optional CLI drill sends signed pilot snapshots to an in-memory loopback HTTP receiver, simulates a 503, recovers from verified receipts and retries the same event. No external provider failure or live store is claimed.

### Inspect a settlement

1. [Explain this transaction](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/desk) decodes Testnet XDR. The recipient of 610 XLM sends 610 back in the same transaction. The transfer net is zero. Event indices distinguish multiple movements inside an operation. Transfer totals group by asset and base account and exclude fees. Unsupported effects need review.
2. [Verify proof](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/desk?view=proof) replays the downloaded receipt or either published archive locally. Change a total and run it again. The original archives have pinned digests. A standalone receipt only proves internal consistency offline. Compare with Testnet to check its envelope, result, ledger and ordered operation events while RPC history lasts. Providers can normalize other state changes. A single provider is not a consensus proof.
3. **Fee bump & paths** uses the actual destination amounts of strict-send and strict-receive paths. Check the asset and reference for G + text memo or M. A W address identifies a contract deposit. It cannot confirm onward settlement. Try the [recorded routes](fixtures/recorded/jury-shop/routes.json) or create fresh Testnet payments with `pnpm testnet:probe --routes`.
4. [Chaos Lab](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/desk?view=chaos) terminates a browser worker and simulates delivery and RPC failures. For the signed local HTTP exercise run `pnpm audit:jury --delivery fixtures/recorded/jury-shop/ssa-full-orbit-evidence.json.gz`. Run `pnpm test:compose` for Docker recovery and `pnpm testnet:worker-restart` for the separate live Testnet exercise.
5. [Settlement history](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/desk?view=monitor) detects late receipts, overlaps, gaps and shared claims. User imports persist in this browser's IndexedDB until cleared. Practice reports are separate.
6. [WooCommerce](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/?case=woo) supports monitored invoices. See the [separate automatic plugin run](fixtures/recorded/jury-shop/books.json) and installation below.
7. [Wallet audit](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/desk?view=wallet) reads a public G account or asks Freighter for the public address and checks Testnet. No signatures. Horizon receives public queries. Check direct Classic USDC with a text memo over at most 100 ledgers. A CSV must match the selected range. **Watch recent payments** clears the fixed CSV and starts at the latest 20 ledgers, including after a historical example. The tab polls every 15 seconds and stops on a gap, error or range limit.

### Daily close and interactive checks

Start with **Daily close**. Five orders claim 221 USDC. The [four-ledger Testnet capture](fixtures/recorded/jury-shop/shift.json) contains 121 USDC in unique receipts. SHOP-305 intentionally reuses [SHOP-301's receipt](https://stellar.expert/explorer/testnet/tx/6dd444ffbf6e2ebb8dd7dbd46203bec6c90bbfee0d686d734c11bb9ee7ce916b). This is a practice dispute worth 100 USDC, not a financial loss. Rechecking the corrected copy clears the overlap. Three orders still need review for outstanding or excess funds. A simulated history gap disables correction. The example uses a short range. For your own CSV, supply trusted invoice terms with unique text memos for one G account and up to 100 ledgers. Horizon lookups support direct Classic Circle USDC, up to 10 orders and 30 rows.

**Challenge** uses the actual reconciliation functions with controlled changes, including simulated wrong issuer and incomplete history. The score and downloadable answers stay in the browser.

**Study** repeats ten designed patterns 100 times each with seed 1042. The public [generator and comparison](tools/jury-demo/study.mjs) use 300 valid reports, 600 erroneous reports and 100 history gaps. Only an unknown result is correct for a gap. Times are local to each run. These rules are independent baselines. No competitor, adoption or production accuracy was measured.

| Rule | Correct / 1000 | Errors missed / 600 | False alarms / 300 | Gaps incorrectly cleared / 100 |
|---|---:|---:|---:|---:|
| Sum only | 500 | 400 | 0 | 100 |
| Transaction hash set | 400 | 500 | 0 | 100 |
| Memo-filtered sum | 600 | 300 | 0 | 100 |
| Operation multiset | 1000 | 0 | 0 | 0 |
| Event multiset | 1000 | 0 | 0 | 0 |
| SSA | 1000 | 0 | 0 | 0 |

Both multiset controls check coverage, asset, memo, transaction, operation and units. In 200 additional synthetic Soroban cases, two equal events in one operation are either recorded correctly or replaced by two copies of the first event. The operation rule scores 100/200. Adding event index ties SSA at 200/200. Inspect the diagnosis and repair workflow to evaluate the product beyond classification.

### Mainnet observations

[Fifteen fixed samples](fixtures/recorded/jury-shop/mainnet-v2.json) from December 15 to 23, 2026 start at ledger 66010000 and advance by 10,000 ledgers per sample. We read the first 2,000 Horizon payment feed records per sample. Of 30,000 records, 17,362 were direct payments. Of 3,494 using the USDC code, 2,295 matched the [Circle issuer](https://developers.circle.com/stablecoins/usdc-contract-addresses). Other issuers account for 1,199. Grouping by transaction across recipients would omit 370 Circle rows. With recipient included there was only [one extra Circle row](https://stellar.expert/explorer/public/tx/96988c270660940064f4286e3e8537dd21f56274e879bd8c75894922103df492), with amounts 5.27 and 0.05. With amount included there were zero. There were 55 same-recipient, same-asset, same-amount extra rows across all assets. Batch payouts are normal. These windows measure grouping ambiguity, with no evidence of actual merchant errors or losses.

Run `node tools/jury-demo/mainnet-study.mjs --verify` to repeat the read-only sample while the public Horizon endpoint retains history. The script compares the aggregate results, examples and ordered operation ID digests. The settlement demo and plugin use Testnet.

```mermaid
flowchart LR
  A[Stellar Testnet RPC] --> B[Archive and replay]
  B --> C[Normalized operations]
  D[Invoice terms and report] --> E[Reconcile by hash and operation index]
  C --> E
  E --> F[Order exceptions and corrected copy]
  E --> G[Cross-order conflicts]
  H[Horizon Testnet] --> I[Classic batch import]
  I --> E
  H --> J[WooCommerce invoice checks]
```

### How to run

For local verification, use Node 24 and pnpm 10.12.4. Run `pnpm install --frozen-lockfile` from the repository root, then replay the v2 evidence. The replay requires no environment variables, credentials, database or network access after setup.

```sh
node tools/jury-demo/verify-bell.mjs
pnpm audit:jury --verify fixtures/recorded/jury-shop/ssa-full-orbit-evidence.json.gz
pnpm audit:shift --verify fixtures/recorded/jury-shop/shift.json.gz
pnpm study
pnpm --silent study --json > study.json
```

The expected result is `late.outcome: MISMATCH` for the WooCommerce register with a missing receipt, `corrected.outcome: MATCH` for the repaired practice report, and `duplicate.outcome: MISMATCH` when operation #0 is substituted for operation #1 in SALE-2042. SALE-1042 still has a 20 USDC overpayment after reconciliation.

Optional network check, local delivery drill and browser preview:

```sh
pnpm audit:jury --verify fixtures/recorded/jury-shop/ssa-full-orbit-evidence.json.gz --online
pnpm audit:jury --delivery fixtures/recorded/jury-shop/ssa-full-orbit-evidence.json.gz
pnpm jury:stage fixtures/recorded/jury-shop output/playwright/jury-demo/dist
python3 -m http.server 43829 --bind 127.0.0.1 --directory output/playwright/jury-demo/dist
```

[Local preview](http://127.0.0.1:43829/) · [Optional operator usability test](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/pilot)

**How SSA checked this** shows cutoffs, coverage and the evidence package. The browser uses normalized recorded observations. Staging compares those observations with a replay of the archived RPC responses. The CLI cross-checks the operation events against the ledger metadata. The online option reads the same ranges while RPC history remains available. A simulated outage disables correction. Claims apply to direct Classic and SAC payments in the stated windows. The merchant register comes from a temporary WooCommerce test order. The duplicate report and delivery failures are controlled tests. This read-only audit is separate from the Classic allocation worker.

For a second network check append `--online` to the shift verification command. A separate optional `pnpm testnet:probe --shift-audit` creates fresh Testnet payments with disposable accounts. Use `pnpm audit:shift --record output/testnet/shift-audit/<run-id>/run.json <empty-directory>` to capture them.

### WooCommerce plugin

For a Protocol 30 invoice set `SSA_TESTNET_CONTRACT` in wp-config.php to a Testnet C address dedicated to this store. Export the W reference from Stellar Settlement. In **Inspector**, select a transaction and open **Compare with an invoice**. Copy the admin checksum separately and load the JSON. The inspector derives the W address from the contract and order ID, then checks the transfer. It never credits a contract deposit as merchant revenue.

Run `pnpm woo:package` with zip installed. Upload `output/playwright/ssa24/ssa-settlement.zip` to a test store. Open **WooCommerce > Stellar Settlement** for a USDC test order. [Setup and test receipt](tools/woocommerce/ssa-settlement/readme.txt). The plugin compares one direct Classic payment with the order total. It saves up to 50 checks per order and exports CSV. Before payment, select **Create invoice and monitor** or configure automatic enrollment for new USDC orders. WP-Cron checks up to 20 monitored orders hourly when triggered. Scan now to test split payments. The plugin follows the transaction cursor 30 records per page through a fixed ledger. It withholds confirmation on missing pages, repeated cursors or incomplete coverage. A reused receipt flags both orders in this store. Manual checks cover one operation. No fulfillment or refund occurs.

Run `pnpm test:woo-plugin output/testnet/plugin-check` in a fresh directory with the sandbox dependencies below and zip installed. This installs the ZIP and tests the UI, authorization, history and CSV using recorded Horizon responses and controlled variants. A controlled 31-transaction test checks the second page, a missing response, a repeated cursor and recovery. Add `--direct` to create three fresh Testnet payments and let WordPress read Horizon Testnet directly. This mode gives the shop container outbound connectivity and allowlists the Horizon host in WordPress. The database stays on the internal network. The test invokes the scheduled handler and verifies 60, 100 and 120 USDC plus a retry. [Order 36](fixtures/recorded/jury-shop/books.json) is a recorded run of this mode. The `--auto` alternative uses fresh Testnet payments and replays HTTP responses through an isolated adapter. The separate store example below uses a CLI bridge.

[Load test](fixtures/recorded/jury-shop/woo-v2.json) uses 20 orders and 3,000 synthetic transactions in WordPress. With a common start, batch page reads fell from 2,020 to 101. Starting at 20 different ledgers they fell from 1,570 to 512. The simulator supplies the same synthetic transaction and operation records to the plugin via paginated responses and to a TypeScript reference by direct array traversal. It compares exact accepted operation keys and amounts, totals, verdict and pending status in 10 phases including a gap, a late 3,001st payment, replay and a wrong issuer. The reference does not test the networking layer. Every scheduled run starts a new cache. These page counts exclude operation requests and cannot predict production speed.

### WooCommerce sandbox

Run `pnpm woo:demo output/testnet/my-store` with Docker Compose, curl, unzip and OpenSSL. Use a new directory each time. This downloads WooCommerce 11.4.1 from WordPress.org, starts WordPress and MariaDB on a private Docker network without exposed ports, and removes only its disposable stack on exit. The default replays recorded receipts. The shop command uses WooCommerce order CRUD and a private receipt register in order metadata. It adds a private note once and checks the delayed receipt and its repeat. The order stays pending. No shipping, payment completion, customer email or refund is triggered. This single-writer CLI bridge is a sandbox integration, with no public production endpoint.

Optional `--online` verifies the same receipts with Testnet RPC. Optional `--fresh` creates the order first and submits new Testnet transfers from disposable accounts, using a capped test exchange. The separate paired example reuses its own existing Testnet receipt. Both network modes require the referenced ledgers to remain available. No Mainnet assets are involved. [Captured run](fixtures/recorded/jury-shop/woocommerce.json) · [Bridge](tools/woocommerce/bridge.php) · [Assertions](tools/woocommerce/run.ts).

### Check a separate Classic report

[Check a CSV or hledger journal](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/check) reads a public account on Horizon Testnet and compares direct Classic Circle USDC payments with an exact text memo. Load the sample or enter a G address, memo, expected amount and the following unquoted CSV header with 1 to 30 rows.

```csv
order,from_ledger,to_ledger,transaction_hash,operation_index,amount_usdc
```

Use one order and one inclusive range of up to 100 ledgers. The checker allows 30 successful account transactions, 30 payments and 32 KiB. It uses Horizon history and operation order. It does not independently replay RPC metadata or cover contract transfers. Unsupported or incomplete data blocks automatic correction. CSV and entered memo are processed locally. The account and cursor are sent to Horizon. No wallet access is required.

### Operator comparison

Independent pilot open. No external results yet. Target 8 to 12 participants and both starting orders. Use one session per person. Exclude incomplete sessions and internal runs. Compare median task time, incorrect reviews and unsafe releases. The predeclared targets are 30% less time and 50% fewer incorrect reviews, with zero unsafe releases. Random session IDs cannot establish distinct people. The organizer must check that separately.

[Practice solo](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/pilot?solo=1) for a private score. This mode marks the file as internal. No new account or wallet is needed. The separately reproducible accounting experiment above is the technical evaluation for this solo release.

[Russian pilot](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/pilot-ru) · [Random assignment](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/pilot) · [A, manual first](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/pilot?order=a) · [B, SSA first](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/pilot?order=b)

Each participant reviews four practice reports per method. The paired Testnet operations for SALE-2042 and SHOP-302 supply equal-value payments. The reports, invoice totals and gaps are controlled exercises. The same rows appear in the manual table and the SSA check, with different transactions across blocks. A spreadsheet CSV and Stellar Expert link are available for complete cases. The timer includes time outside the tab, ends at submission or skip, and excludes breaks between cases. The [answer key](tools/jury-demo/pilot.mjs) is fixed separately from SSA's calculations. No participant results were collected for this release.

Return the local v4 JSON to the organizer. **Organizer** on the same page compares files locally, excludes team runs, software tests and repeated session IDs, and exports per-task CSV. Median time includes completed attempts only. Correctness requires all five answers. Unsafe shipping decisions and missed overpayments are scored separately. Skips are reported separately and never count as correct. Download the anonymous summary for the paired comparison. For each participant, take the median manual time minus SSA time over matched cases solved correctly without help on both sides. Then take the median across those participants. Negative values mean SSA was slower. Check unique participants manually. Sessions are self-reported, unauthenticated and susceptible to learning effects. Report small samples as exploratory observations only.

## Start the Compose demo

```sh
docker compose up --build --wait
```

Open [the guided demo](http://127.0.0.1:3000/demo) and select **Start replay**. Apply the first payment, recheck the same transaction, then apply the remaining payment. Received amounts are 60, 60 and 100 SSAUSD with one, one and two credited operations. You can download evidence or start again in a separate run. This path works offline after the images are built. The first start initializes PostgreSQL, applies migrations and seeds one replay for the [workspace overview](http://127.0.0.1:3000). `GET /api/v1/health` checks the database and worker heartbeat after initialization.

```sh
docker compose down
docker compose up --wait
```

Both orders and replay progress persist in the named volume. Use `SSA_PORT` to choose another host port. Use `docker compose --project-name <name>` with a separate port for an independent demo. The web and development database ports bind to 127.0.0.1. The database password and local CLI signing key are generated at runtime. The API rotates the signing key on restart.

The opt-in tools can verify an export or run a fresh Testnet demo.

```sh
docker compose run --build --rm verify --file /evidence/sale-1042-v1.json
docker compose run --rm verify --run 4d8c0c6a-4f20-4b86-a0da-57e5d756fde3
docker compose run --build --rm testnet-demo
docker compose run --rm testnet-demo --step
```

Each `testnet-demo` command creates fresh Testnet accounts and submits demo payments. The `--step` variant requires an interactive terminal and waits before sending the final 40 SSAUSD. It saves public references under `output/testnet/pending/` before submitting payments and a complete capture under `output/testnet/runs/`. Use the printed `pnpm testnet:probe --verify <hash>` command from the host after stopping the containers. The `verify` service mounts `fixtures/recorded/evidence/` at `/evidence` read-only. Testnet requires working Horizon, RPC and Friendbot endpoints.

The isolated Compose smoke test runs the replay and its restart, HTTP security limits and credential checks. Add `--live` for the T20 Testnet portion. CI runs the recorded portion on its own Compose project.

```sh
pnpm test:compose
pnpm test:compose --live
pnpm audit:secrets --history
```

## Local checks

Run these commands from the directory containing this README. Use Node.js 24.19.0 and pnpm 10.12.4. If Homebrew's default Node is a different major and node@24 is installed, run `export PATH="$(brew --prefix node@24)/bin:$PATH"` first.

```sh
node --version
pnpm --version
pnpm install --frozen-lockfile
pnpm check
pnpm test:acceptance
pnpm test:acceptance -t 'T03'
```

The first installation and Prisma setup may download dependencies. `pnpm check` generates the Prisma client, checks strict TypeScript and runs Vitest without Docker or Stellar access. CI also runs the PostgreSQL tests below.

All 26 checkpoints in [T01 through T13](tests/domain/scenarios.expected.json) run independently. The adapter translates event descriptions to typed synthetic inputs and checks the expected outcomes transcribed from the acceptance tables. Use `-t 'T11b'` or any other scenario ID to select one case. T03 expects 60, still 60 on redelivery, then 100 after the distinct payment of 40.

## Order workspace

```sh
pnpm ui:demo
pnpm exec playwright install chromium
pnpm test:e2e
```

Open the loopback workspace URL printed by the demo. The overview shows coverage, issuer, outstanding balance and excess for the selected run. Select **Outstanding** or **Excess** to see the corresponding orders. The Orders page supports filters and cursor pagination. Create order opens the payment instructions. Order details show the status, review reasons, accepted and excluded operations, and history. Expand **Why this status** to see how the amount, timing, review cases and source coverage contribute to the current decision. Live runs support verification by transaction hash. Recorded runs support stepping through the capture from the overview.

The Review queue shows open and acknowledged cases by default. Filter by status, reason or exact external ID. Open a case to inspect its evidence and history, or use its Activity link to see the associated operation or order. Acknowledge a case with a reason before resolving it. Short payment and overdue cases close automatically once fully paid. Recorded cases are read-only.

Activity shows operations, latest manual checks, unconfirmed transactions and source coverage for the selected run. You can narrow the view by a transaction hash prefix or exact text memo. Unassigned receipts are grouped by asset code and issuer. If a live refresh fails, the last known amounts stay visible and the positive fulfillment suggestion is suspended until a fresh response supports it.

The browser suite uses a production build and a disposable PostgreSQL database. Run `PLAYWRIGHT_CHANNEL=chrome pnpm test:e2e` to use an installed Google Chrome. The demo remains available until Ctrl+C.

## PostgreSQL 16

Start Docker Desktop or a local Docker Engine with Compose. Run from the workspace root.

```sh
pnpm db:migrate
docker compose ps
pnpm test:integration
```

`pnpm db:migrate` starts the local `db` service, waits for readiness, applies pending Prisma migrations and compares every snapshot with its allocations. A discrepancy marks the affected run as NEEDS_RESYNC, writes an audit event and fails the command. No reset or seed is performed. The database uses a named volume with a generated local password. Set `SSA_DB_PORT` in the local `.env` to keep its loopback port stable across Docker restarts. Keep the existing Compose project name to reuse its volume. The development database restarts with Docker unless it was explicitly stopped.

After the database has been initialized, run `pnpm dev` to open the local workspace at `http://127.0.0.1:43903`. This command waits for the selected Compose database and connects to its published port. Use `SSA_DEV_PORT` to choose another web port.

`pnpm test:integration` creates a disposable Compose project with its own PostgreSQL database on tmpfs. It ignores any inherited DATABASE_URL and removes the test container on exit. Use `pnpm test:integration -t T15` for the writer races and rollback test alone. T17 checks the storage boundary and composite foreign keys. T18 keeps each order's outstanding balance and excess separate before aggregation. All inputs are synthetic.

The [database package](packages/db/src/index.ts) consumes verified, typed events. Inside one transaction it locks the hash and order, records the original operation indices, recalculates the total from allocations and writes the audit event. Replaying a confirmed envelope leaves the version unchanged. The database rejects attempts to rewrite confirmed evidence or allocations.

## HTTP v1 and sample merchant

With Docker running, try an isolated demo from the workspace root.

```sh
pnpm sample:merchant --temporary
pnpm test:http
```

The sample starts a local Next.js Node server, creates a SYNTHETIC run via HTTP and requests an instruction for SALE-1042. Expect 100.0000000 SSAUSD, a fresh 24-character text memo, a deadline one hour ahead and UNPAID. The client retries the same creation request, checks the response and reads the order and summary. The synthetic addresses are unfunded. Do not send funds.

Use `pnpm sample:merchant --temporary --serve` to keep the API running on 127.0.0.1. Open the order URL printed by the CLI to read its JSON. Press Ctrl+C to stop. Omitting `--temporary` uses the persistent local database and saves a fresh demo run each time. The HTTP tests always use a separate PostgreSQL 16 container. They start the production build and check actual HTTP responses, including two independent runs for T17.

Use `--run <id> --order <id> --watch --context merchant-context.json` with the local database to follow an existing order through HTTP and save its invoice terms once. The sample reports `PAYMENT_PENDING`, `REVIEW_REQUIRED`, `PAYMENT_OBSERVED` or `STATUS_UNAVAILABLE`. It keeps the latest known amount and version when the API fails or returns older data. The saved context can supply the order terms for a subsequent audit request with separately chosen ledger anchors.

`pnpm sample:merchant --temporary --circle-testnet` creates a synthetic 10 USDC order using the official [Circle Stellar Testnet issuer](https://developers.circle.com/stablecoins/usdc-contract-addresses). To open a live Testnet run, use `--circle-testnet --destination <G-address>` with a prepared Testnet account. The sample checks for an authorized USDC trustline through Testnet Horizon. Testnet USDC has no real-world value. The sample makes no payments or fulfillment decisions. Orders and Activity can export the current filtered page as CSV, with spreadsheet formula protection for text fields.

The [v1 schemas](packages/contracts/src/v1.ts) define the following routes under `/api/v1`.

| Method and path | Behavior |
|---|---|
| POST /runs | CLI bootstrap with mode, Testnet destination, and either an SSAUSD issuer or the allowlisted Circle Testnet USDC issuer. Returns 201. |
| GET /runs | Public run settings and pagination. |
| POST /runs/{runId}/intents | Requires Idempotency-Key and a JSON object with externalId, decimal amount and dueAt in UTC seconds. Returns 201 with the payment instruction. |
| GET /runs/{runId}/intents | Filters by `externalId`, `amountState` or `balance`. `OUTSTANDING` includes unpaid and partially paid orders. `EXCESS` includes overpaid orders. Filters combine. Lists use limit (default 25, maximum 100) and cursor from nextCursor. |
| GET /runs/{runId}/intents/{id} | Order amounts, review flags, operations and audit history. A foreign order returns 404. |
| GET /runs/{runId}/intents/{id}/evidence | Downloads evidence v1 as a JSON attachment. |
| GET /runs/{runId}/summary | Expected, received, outstanding and excess amounts for the run, with coverage and asOf. |
| GET /runs/{runId}/observations | Run-scoped activity with cursor paging. Filter by `txHash` (8 to 64 hexadecimal characters), exact `memo` or `intentId`. Combine a full `txHash` with `opIndex` to see one operation. Includes unassigned receipt totals for the run, recent checks and source coverage. |
| GET /runs/{runId}/exceptions | Review queue filtered by status, code or externalId. ACTIVE includes open and acknowledged cases. Lists accept limit and cursor. |
| GET /runs/{runId}/exceptions/{id} | Case status, current version, evidence, linked order and audit history. |
| POST /runs/{runId}/exceptions/{id}/actions | Accepts action (ACK or RESOLVE), reason and expectedVersion. Returns 200 or 409 VERSION_CONFLICT for a stale version. Uses the same write authorization as order creation. |
| POST /runs/{runId}/intents/{id}/verify | Queues a Testnet hash for a live order. The JSON body contains only txHash. Returns 202 and the check URL. |
| GET /runs/{runId}/checks/{checkId} | Reads the scoped check state and disposition. Submit the same hash again to retry a check that needs review. |
| POST /replay/import | Creates an isolated RECORDED_TESTNET run from the bundled capture `sale-1042-v1`. Accepts only captureId and requires local CLI authorization. Returns 201. |
| POST /demo/replay | Starts the fixed bundled replay from the local browser. Requires `{}`, a UUID Idempotency-Key, and local write authorization. A retry returns the same run with its current progress. |
| GET /runs/{runId}/replay | Returns saved progress and completed settlement steps for one recorded run. |
| POST /runs/{runId}/replay/next | Advances one recorded step. Requires an empty JSON object and Idempotency-Key. Returns 200 or 409 REPLAY_COMPLETE for a fresh key after the last step. |
| GET /health | Returns 200 when PostgreSQL and a fresh worker heartbeat are ready. An absent, unhealthy or stale worker returns 503. |

Use a fresh authorization token for each CLI write, including retries. The local launcher signs each request with a short-lived nonce. Browser writes require the configured origin, session cookie and X-SSA-CSRF header issued by GET /runs. The browser can start only the fixed bundled replay. Live bootstrap and capture imports require CLI authorization. The API accepts up to 4096 bytes of JSON per write and rejects unknown fields. The local API allows up to 120 authorized write attempts per rolling minute. Run IDs scope the demo data. Keep this single-process profile on loopback.

The same key and equivalent order fields return the saved instruction, even after a payment. A changed body returns 409 IDEMPOTENCY_CONFLICT. Reusing an external ID with a new key returns 409 EXTERNAL_ID_EXISTS.

## Testnet probe

The [recorded payment](fixtures/recorded/297128ee37a933909996e2ebabe88d84f1ff2fdd24e29c1c3228adb9673e1d39.json) is for 60.0000000 SSAUSD at [Testnet ledger 6299908, operation 0](https://horizon-testnet.stellar.org/transactions/297128ee37a933909996e2ebabe88d84f1ff2fdd24e29c1c3228adb9673e1d39). The ledger closed at 2026-12-17T15:59:54Z.

Decode the recorded envelope and check its hash and payer signature offline with `pnpm test packages/stellar/src/probe.test.ts`. Check the same transaction against live providers without creating accounts or submitting a payment with the following command.

```sh
pnpm testnet:probe --verify 297128ee37a933909996e2ebabe88d84f1ff2fdd24e29c1c3228adb9673e1d39
```

To deliberately make **one new transfer** with fresh accounts, run the command below once.

```sh
pnpm testnet:probe
```

The CLI verifies both network passphrases before creating three disposable accounts in memory. Friendbot funds them. A single setup transaction establishes trustlines and issues demo tokens to the payer. After setup succeeds, the payer sends 60 SSAUSD to the merchant. The CLI finds the hash via Horizon account payments, reads RPC getTransaction and compares the XDR hash, source, destination, memo, asset, amount and ledger time. It writes a public JSON file to `fixtures/recorded/` after validation. The expected terminal result is `LIVE_TESTNET SUCCESS` with operation index 0.

The CLI accepts no keys, recipient addresses or provider URLs. Testnet transactions, including their random memos, are public. The ignored `.probe/` folder holds public references for read-only retries outside Compose. The `--verify` command also reads retained Compose references and captures. After a submission timeout, use the exact `--verify` command printed before submission. A fresh probe would send another payment. If the network fails before a payment is built, wait for the [Testnet services](https://developers.stellar.org/docs/networks) to recover before retrying.

## Stellar envelope verification

`decodeTestnetReceipt` takes the checked provider passphrase, requested hash and raw RPC result. It matches the RPC hash against the Testnet hash computed from the envelope. The result carries ledger close time in UTC seconds and a slot for each original operation of a decoded Classic transaction. Each payment uses its explicit operation source when present and the transaction source otherwise.

The decoder supports direct Classic payments between G addresses. Fee-bump, muxed, Soroban and mixed payment/non-payment transactions are ineligible for allocation. The domain also rejects self-payments and direct issuance. The probe uses this same decoder to verify its one expected payment. Run `pnpm test packages/stellar/src/decoder.test.ts` for the recorded A02 receipt and synthetic XDR coverage of T06 through T09 and T19.

## Worker

Run `pnpm worker:start` in a separate terminal to apply pending migrations to the local Compose database and start the worker. Use Ctrl+C to stop it. A live run polls Horizon Testnet and verifies discovered and manually requested hashes through Stellar RPC. The worker stores each page cursor and its verification jobs in one transaction. Reclaimed jobs use a new lease token. Failed requests use jittered backoff and honor Retry-After.

Live coverage starts as DEGRADED and becomes READY after the worker drains the payments feed, resolves its discovered checks and confirms the sources are current. A fresh worker heartbeat and scan are required to keep that status. The deadline check uses the last covered ledger close, and sequence rollback or a detected history gap sets NEEDS_RESYNC. These checks cover known gaps and provider lag.

```sh
pnpm test:integration packages/db/tests/worker.integration.ts
pnpm test:http
pnpm testnet:worker-restart
```

The last command sends one new demo payment with disposable Testnet accounts and a temporary PostgreSQL database. It stops the worker after a committed scan, sends 60 SSAUSD while the worker is down, then confirms one allocation after restart. A manual repeat must return ALREADY_PROCESSED. The retained [A07 receipt](fixtures/recorded/9f1f9ccb9765af42a824d733613573d7d171e5b081ad3fca671d1197719f31ea.json) can be checked without sending a payment using `pnpm testnet:probe --verify 9f1f9ccb9765af42a824d733613573d7d171e5b081ad3fca671d1197719f31ea`.

## Live Testnet settlement demo

```sh
pnpm testnet:demo
pnpm test tools/testnet-demo/src/live-demo.test.ts
```

The demo launches the API and worker with their own temporary Compose database. The sample merchant creates a live run and SALE-1042 through HTTP. The CLI sends 60 SSAUSD, checks the first hash again through the order's verify route, then sends 40 SSAUSD. Expect PARTIAL with 60 received, PARTIAL still at 60 after ALREADY_PROCESSED, then EXACT with 100 received and two allocations.

Use `pnpm testnet:demo --step` to pause before sending 40 SSAUSD. Add `--serve` to keep the printed order URL available until Ctrl+C. Each invocation provisions fresh Testnet accounts and sends new demo payments. To check a previous payment, use the read-only verification command printed for its hash.

The CLI prints both transaction links and the capture path under `fixtures/recorded/runs/`. The capture carries the immutable order terms, two RPC receipts and all HTTP checkpoints. The offline test replays those receipts and compares the resulting decisions to the recorded checkpoints.

Add `--wrong-issuer` to `pnpm testnet:demo` or `docker compose run --build --rm testnet-demo` to try a third payment on SALE-1043. The generator opens the required trustlines before sending the same asset code from an alternate issuer. The first order stays settled. The second order should show `WRONG_ISSUER` in the review queue and zero received. `pnpm testnet:probe --wrong-issuer` runs the transfer and verifies the rule without a web or database process. The [bundled rule proof](fixtures/recorded/wrong-issuer/sale-1043-v1.json) records this standalone verification, with a [successful Testnet receipt](https://horizon-testnet.stellar.org/transactions/dbd59de83bebcebb44ff10a03974e4f27662d7402d787d3d28379e26c0db2aab) and a zero-credit decision.

## Recorded replay through the API

```sh
pnpm replay:demo
pnpm test:replay:offline
```

The demo imports the bundled A08 capture into a new temporary run. It calls the step endpoint and prints received amounts of 60, 60 and 100 SSAUSD. Run `pnpm replay:demo --interactive` to open a fresh import at zero and apply each step from the browser overview. Each step uses the capture's original asOf. A repeated request with the same idempotency key returns its saved step result, including after the replay completes.

The importer checks the bundled capture digest, Testnet XDR hashes, payer signatures and recorded settlement results. Every import gets its own order, allocations and position. Use `pnpm replay:demo --serve` to keep the printed JSON order URL available until Ctrl+C. The offline test builds first, then uses a macOS sandbox profile that restricts the API and test processes to loopback. The run uses local PostgreSQL.

## Evidence and local verification

Select **Download evidence** in the order details to save one JSON file. The file includes the order terms, allocations, linked rejected operations, review case statuses and public Testnet envelopes when available. It excludes internal review notes. SHA-256 covers the payload serialized using [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785.html).

```sh
pnpm verify --file fixtures/recorded/evidence/sale-1042-v1.json
pnpm verify --file fixtures/recorded/evidence/sale-1042-v1.json --online
pnpm verify --run <run-id> --api http://127.0.0.1:<port>
```

Use the run ID and loopback origin printed by `pnpm replay:demo --serve` for the second command. The first command only reads the provided file. The Compose verify service accepts the same flags and uses its internal API for `--run`.

The verifier prints `LOCAL_MATCH` after checking the digest, decoding the available envelopes, and recomputing amounts and review flags. It exits with status 1 and prints `LOCAL_MISMATCH` when these checks disagree. Local verification covers consistency of the supplied document. Network inclusion, coverage completeness and order authenticity require separate evidence.

With `--online`, the verifier checks the provider network and compares the supplied receipts with Stellar Testnet. `NETWORK_CONFIRMED` confirms the supplied transactions. `NETWORK_MISMATCH` exits with status 1. `NETWORK_UNAVAILABLE` exits with status 3 unless another order has a mismatch. A Testnet reset, an expired history window or an unavailable provider still permits the local calculation to run.

## Ledger Audit

Ledger Audit checks a merchant request against an Evidence v1 snapshot for a fixed Stellar Testnet range. It reports the local calculation, included receipt verification and ledger coverage separately. Its read-only CLI uses Stellar RPC and runs without the SSA web app or database.

Open **Verification Desk** from `/demo` to compare the recorded report with the later and earlier cutoffs. The **Live Testnet** tab accepts the request, evidence and result JSON files from the same local CLI run. Choose all three files together. The browser checks that the file digests agree and displays the verification time from the result.

```sh
pnpm audit:ledger --request fixtures/recorded/ledger-audit/late-request.json --evidence fixtures/recorded/ledger-audit/complete-evidence.json
pnpm --silent audit:ledger --request fixtures/recorded/ledger-audit/late-request.json --evidence fixtures/recorded/ledger-audit/omitted-evidence.json --json
```

In the recorded training case, the incomplete snapshot says 100 SSAUSD and contains two valid receipts. The audit found the omitted 20 SSAUSD operation and a total of 120 SSAUSD for the same cutoff. [Recorded results and payment hashes](fixtures/recorded/ledger-audit/recorded-results.json) describe that run. The CLI normally performs a fresh check and includes the last provider range it observed. Pass `--rpc-capture <name>-raw-rpc.json` with the original request and evidence to repeat the checks offline. The result is labeled `RECORDED_TESTNET`. Its network findings are limited to the supplied capture. Exit codes are 0 for `MATCH`, 1 for `MISMATCH` and 3 for `INCONCLUSIVE`. Use the separate request from the merchant as the source for invoice terms and anchors.

With the local Compose stack running, generate a fresh demo using disposable Testnet accounts and SSAUSD, an asset with no real-world value.

```sh
docker compose run --build --rm testnet-demo --audit
```

The demo writes the request, snapshots and captured responses below `output/testnet/ledger-audit/`. The CLI checks at most 60 closed ledgers, 3,000 transactions, 40 RPC calls and 32 MiB of network responses within 30 seconds. The scanner checks the provider's ledger headers, result-set commitments and transaction order for supported Testnet metadata. Missing history, unsupported metadata or unverifiable coverage can return `INCONCLUSIVE`. The scope is direct Classic payments for the specified address, memo and asset. The request digest identifies content. Trust in invoice terms comes from the merchant channel.

## Portfolio Audit

Open `/verify?mode=portfolio` to compare training invoices and download the result. The examples distinguish local claims, past Testnet checks and a simulated provider outage. The browser does not send documents to Stellar. Use the CLI to check current Testnet history without the web app or database.

Choose **Import files** to check your own merchant manifest and portfolio audit request offline. Add up to 15 audit evidence v1 reports, or leave them out to inspect the payment routes. Files stay in the current tab. The browser flags rejected and missing reports, checks the usable reports, and can download the result as JSON. The manifest is treated as unauthenticated unless you confirm it came from a separate source. Use files up to 2 MiB each and 16 MiB in total.

Start with two synthetic invoices claiming one 100 SSAUSD operation. The files claim 200, the unique amount is 100 and the claimed overlap is 100. Confirmed amounts are unavailable offline. The route inspector flags the shared address, asset and memo.

```sh
d=fixtures/synthetic/portfolio
pnpm --silent audit:portfolio --manifest "$d/manifest.json" --inspect
pnpm --silent audit:portfolio --manifest "$d/manifest.json" --request "$d/request.json" --evidence "$d/a.json" --evidence "$d/b.json" --mode offline --json
```

The inspector exits 1 for ambiguous routes and 0 for a valid list with distinct routes. The offline example exits 3 with `CLAIMED_OVERLAP`. Supply `--trusted-context` only when you have obtained the manifest independently. A trusted route collision produces a context mismatch even offline. The digest does not authenticate the author.

The [recorded training case](fixtures/recorded/portfolio/overlap-result.json) uses the [first 60 SSAUSD payment](https://horizon-testnet.stellar.org/transactions/c203123b1d85dfb62a37844b276d9f7a60b8bef7e44434b17052ce257d28318d) from the earlier Ledger Audit run. Two simulated external invoices reuse its receipt at index 0. The merchant terms and second obligation were constructed for this exercise after the payment. The original observation came from the worker export. The portfolio scanner independently checked ledgers 6318758 through 6318759. At capture, 120 was claimed, 60 was unique and 60 remained contested. The overlap measures repeated claims. It does not establish a financial loss.

```sh
d=fixtures/recorded/portfolio
pnpm --silent audit:portfolio --manifest "$d/manifest.json" --request "$d/request.json" --evidence "$d/a.json" --evidence "$d/b.json" --mode receipts --json
pnpm --silent audit:portfolio --manifest "$d/manifest.json" --request "$d/request.json" --evidence "$d/a.json" --evidence "$d/b.json" --mode scan --json
pnpm --silent audit:portfolio --manifest "$d/split-manifest.json" --request "$d/split-request.json" --evidence fixtures/recorded/ledger-audit/early-evidence.json --evidence "$d/split-b.json" --trusted-context --mode scan --json
```

`receipts` verifies included transaction hashes only. `scan` also enumerates the shared window once. Missing history limits coverage. A confirmed duplicate remains a finding if enumeration fails. The split example uses 60 and 40 for one invoice and an unpaid second invoice with a distinct memo. A matching audit can still require merchant review. No command changes an order or authorizes fulfillment.

With a valid manifest and request, `--mode scan` can run without `--evidence`. Missing or unreadable reports are flagged separately from ledger coverage. The scan can reconstruct observed payments, and report comparison stays inconclusive for obligations without usable reports. Document and request limits still apply.

Use 2 to 10 obligations in one namespace, at most 15 wrapped `audit-evidence` v1 files, 2 MiB per document and 16 MiB in total. The manifest digest covers the JCS body sorted by lowercase intent UUID. The request binds that digest and both ledger anchors. The Testnet profiles use SSAUSD or the allowlisted Circle USDC, exact issuers, G addresses and a 24-character lowercase hex text memo. Manifest amounts use seven decimal places. JSON totals use integer strings in units of 0.0000001 per asset and issuer. Scans allow 50 ledgers and inherit the Ledger Audit transaction and network budgets. Exit codes are 0 for `MATCH`, 1 for `MISMATCH` and 3 for `INCONCLUSIVE`. Inspect the context, allocation and coverage fields separately.

For signed context, run `pnpm audit:sign-context --purpose manifest --input manifest.json --private-key <ed25519-pkcs8.pem> --out manifest.signed.json`. Use `--purpose request` for the audit request and the caller's document key. Pass each generated envelope to `audit:portfolio` with `--manifest-signature` or `--request-signature` and the corresponding separately obtained SPKI public key via `--manifest-key` or `--request-key`. Set `--require-signed` to require both pinned roles before contacting RPC. Keep private document keys outside the repository. The signature authenticates the document against the pinned key. Invoice terms, timing and ledger activity still have their own checks.

## Local Testnet pilot

The pilot API lives at `/api/v1/pilot/runs`. Pilot sessions belong to one organization and are excluded from the demo API. The CLI provisions the organization and its Testnet sessions using your pilot database connection. Operator and administrator keys can create orders and act on review cases. Auditor keys can read orders, evidence and status. Administrators can revoke a key within their organization at `POST /api/v1/pilot/keys/{id}/revoke` with an empty JSON object.

```sh
pnpm pilot org "Integration test"
pnpm pilot run <organization-id> <testnet-bootstrap.json>
pnpm pilot key <organization-id> AUDITOR <new-private-file>
pnpm pilot revoke <organization-id> <key-id>
```

The bootstrap JSON uses the existing HTTP v1 bootstrap format with `LIVE_TESTNET`. Use the token from the private file as a Bearer credential. The versioned Node.js client is available from `@ssa/contracts/pilot` as `createPilotClient(origin, token)`. Testnet relay events carry an event ID, organization, intent version and observed amount. They represent database snapshots.

```sh
pnpm pilot relay <organization-id> <receiver-url> <webhook-secret-file>
pnpm pilot backfill <organization-id> <run-id> <audit-request.json> <secondary-testnet-rpc-url> <new-archive.json>
pnpm pilot replay-history <archive.json>
```

Run one relay configuration per organization. Receiver URLs come from local operator configuration. The relay uses HTTPS or loopback HTTP and signs the original body and delivery time with a separate 32-byte secret encoded as lowercase hex. Use `verifyPilotDelivery` from the client package to verify the strict event schema, signature, organization and timestamp. Persist the highest applied version for each organization, run and intent in the same transaction as the receiving update. Acknowledge duplicates and older versions with a successful response. Redelivery uses the same event ID and a fresh delivery timestamp. The outbox retains failed events for inspection after eight failed attempts.

Backfill compares the primary Stellar RPC with the separately configured HTTPS RPC over the same bounded range. It archives the responses in an operator-only file. Recheck that archive offline with `replay-history`. Add `--apply` to a live backfill to feed matching Classic observations into the ordinary settlement writer for this run. Repeating the observations does not create new allocations. A backfill does not advance the Horizon checkpoint or restore the fulfillment suggestion for an incomplete run. Keep the local pilot behind the loopback binding until a separate deployment and access review.

Use `pnpm testnet:pilot-checks` for the worker interruption and portfolio overlap cases with disposable SSAUSD Testnet accounts. To check Circle USDC, start the Compose stack and run `docker compose run --build --rm testnet-demo --circle-usdc`. Wait for the printed public Testnet address, then fund that address via Circle's faucet.

## Limits

- SYNTHETIC domain fixtures use symbolic addresses and hashes. Synthetic XDR tests use envelopes built by the Stellar SDK and carry no live payment evidence.
- RECORDED_TESTNET replays a past observation. A reset or expired RPC history can make live verification unavailable. A local match cannot establish current network inclusion or complete history.
- The domain operates on one immutable intent and an explicit time in UTC seconds. Amounts use bigint at scale 7. A conflicting delivery for one hash preserves the first envelope and disables the suggestion pending resynchronization.
- The replay catalog contains one bundled capture. A fresh Testnet run saves a separate capture for offline use.
- Local writes use one API process. Replay idempotency and settlement data persist in PostgreSQL. Write limits and used signing nonces are held in memory. An API restart rotates the signing key and resets the limits.
- A delayed or unavailable Testnet provider can defer live settlement and suppress the fulfillment suggestion. The worker reports its state through health and coverage.
- Evidence verification covers the supplied order and receipts. Network confirmation does not establish coverage completeness or authenticate the business order.
