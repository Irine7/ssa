# Stablecoin Settlement Assurance · SSA 2.6

[Live demo](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/) · [Watch the 93-second demo](https://github.com/Irine7/ssa/releases/download/v2.6.0-hackathon/SSA-Full-Orbit.mp4) · [Release 2.6](https://github.com/Irine7/ssa/releases/tag/v2.6.0-hackathon) · [Verifier kit](https://github.com/Irine7/ssa/releases/download/v2.6.0-hackathon/SSA-2.6-verify.zip)

A WooCommerce operator sees 147.5 USDC received, 143 settled and 4.5 returned. The books balance. Two orders have traded labels and a repeated return hides another refund. Which rows can the operator trust?

SSA reconstructs a copy of the settlement journal from signed order terms and Stellar Testnet events. It explains each change and rechecks the export. Unknown transfers and conflicting rows stop recovery. The shop must still check the current order before a human review. SSA never ships an order.

## How to run

Use Node 24, pnpm 10.12.4 and Python 3. No environment variables, wallet or private keys are required for the browser exercise. Run from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm jury:stage fixtures/recorded/jury-shop output/jury26 && python3 -m http.server 8080 --bind 127.0.0.1 --directory output/jury26
```

Open [the recovery desk](http://127.0.0.1:8080/). Run the recovery and inspect four changes. Repair the copy. Save the CSV and open it again under **Break the records yourself**. Expect zero changes. Load the empty journal to recover all 205 entries, or try conflicting amounts to see a hold. Input stays in the browser.

## Follow one buyer

The [SDF Test Anchor deposit](https://stellar.expert/explorer/testnet/tx/d73279d4f6794e2763084646f861dff46d270a57927092bd130a21b791ce9158) credited a fresh buyer with 1.8 Testnet USDC. The shop [committed the signed register](https://stellar.expert/explorer/testnet/tx/a22eba52fa52c802d0805942e368757f1b1ec49c710a8d753b139ecb1e77ad47) before the [first purchase](https://stellar.expert/explorer/testnet/tx/b551ef3677257cdf6e17909983613b62a468e9bc86d3c45c454dcb4319238dbc). The buyer spent 1 on WC-13 and had 0.8 left. In the [settlement batch](https://stellar.expert/explorer/testnet/tx/c3e4b5cee8a053d2e22883488c47303334f3f92831e0bcb5b88b207e7992354e), event 2 belongs to WC-13 and event 0 belongs to WC-11. Both paid the shop 1 USDC.

Testnet contract `CD4TMD7EQ6YRQYNNS43XQNMTBOHCMRSL2PUYGJLKLCDY7BH3YKENRQQO`. The shop window covers ledgers 6442603 through 6442667. The earlier deposit is separate from sales.

## Verify the evidence

```sh
node tools/jury-demo/verify26.mjs fixtures/recorded/jury-shop/shop26.json.gz
node tools/jury-demo/verify26.mjs fixtures/recorded/jury-shop/shop26.json.gz --online
```

The first command checks the pinned archive offline. The second also reads Stellar Testnet while RPC history lasts. Both report HOLD because a historical exercise cannot authorize a new review. The SDF quote and WooCommerce records are observations. Add `--input broken.csv --output new.csv` to check a journal for this shop and write a separate copy. Use a new output path.

## Rehearse in WooCommerce

With Docker Compose, curl and unzip installed, run the following from the same checkout. The sandbox downloads WooCommerce 11.4.1 and uses temporary containers. Use new output directories for each run.

```sh
sh tools/woocommerce/sandbox.sh "$PWD/output/standard26" --recovery
SSA_HPOS=1 sh tools/woocommerce/sandbox.sh "$PWD/output/hpos26" --recovery
```

Each shop imports the repaired windows twice and uses a separate simulated review lease. Two automated managers race to confirm WC-13. One note should survive a restart and retry. A cancellation or a partial accounting refund after ticket creation must prevent review. There is no live checkout or payment submission in these commands.

## What was measured

Run `node tools/jury-demo/study26.mjs output/recovery-results.json` with a new filename after staging. In 1,000 internal faults, SSA and authenticated replay each restored 800 journals exactly and withheld 200. Both retained all 100 additional clean controls. The trials reuse one captured shop. No independent adoption or time savings were measured.

[Evidence and limits](CLAIMS.md) · [Study protocol](tools/jury-demo/protocol-26.md) · [Earlier research](RESEARCH.md) · [Previous release 2.5](https://github.com/Irine7/ssa/releases/tag/v2.5.0-hackathon) · [Copyright](COPYRIGHT.md) · [Notices](THIRD_PARTY_NOTICES.md)

AI assistance included code, tests, documentation and demo narration. See the [CI workflow](.github/workflows/ci.yml) for reproducibility checks.
