# Stablecoin Settlement Assurance · SSA 2.5

[Live demo](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/) · [Watch the 79-second demo](https://github.com/Irine7/ssa/releases/download/v2.5.0-hackathon/SSA-Full-Orbit.mp4) · [Release 2.5](https://github.com/Irine7/ssa/releases/tag/v2.5.0-hackathon) · [Verifier kit](https://github.com/Irine7/ssa/releases/download/v2.5.0-hackathon/SSA-2.5-verify.zip)

A shop receives two equal payments. Someone swaps the order numbers in a spreadsheet. The money still balances. Can the shop catch the mistake before shipping?

## Try the case

Open [WC-11 in the browser](https://ssa-full-orbit-audit.furryjade4.chatgpt.site/#case25) without a wallet. To run locally with Node 24 and pnpm 10.12.4, use the repository root.

```sh
pnpm install --frozen-lockfile
pnpm jury:stage fixtures/recorded/jury-shop output/jury
python3 -m http.server 8080 --bind 127.0.0.1 --directory output/jury
```

Open [WC-11](http://127.0.0.1:8080/index.html#case25). Swap the order IDs, restore the signed copy, then simulate cancellation. Save the evidence and inspect the [settlement transaction](https://stellar.expert/explorer/testnet/tx/6bcc0b0d9ef6d83632610e614a47bdc601ce495e8e234d6b7cef0c732d8ebedc). No wallet required. The [registry tool](http://127.0.0.1:8080/store.html) accepts a [CSV](fixtures/recorded/jury-shop/registry25.csv) and [detached proof](fixtures/recorded/jury-shop/signature25.json). Change one order label to invalidate the entire binding.

## Verify the evidence

```sh
node tools/jury-demo/verify25.mjs fixtures/recorded/jury-shop/shop25.json.gz
node tools/jury-demo/verify25.mjs fixtures/recorded/jury-shop/shop25.json.gz --online
```

The first command checks the pinned exercise offline. The second reads Stellar Testnet while RPC history lasts. Both leave the order on hold. The 2.5 shop recorded [the signed registry hash](https://stellar.expert/explorer/testnet/tx/5409a4ab298bcb9780131c8e4f04b01b9ec4701ea8e514c74bd50a12e4c49e0e) in ledger 6440955. The first customer payment followed in ledger 6440963. Five buyers deposited 8.5 Testnet USDC across 10 orders. Four settlements sent 4 to the merchant. Five partial returns and one full return sent 4.5 back.

In a local WooCommerce instance, a cancellation invalidated the WC-11 ticket. Two shop managers raced on WC-13. One review note survived a restart and a retry. The HPOS replay used a fresh simulated lease in a second store. Only a fresh shop check can issue a review ticket. SSA never ships an order.

## Separate SDF Test Anchor run

The [recorded SEP-24 observation](fixtures/recorded/jury-shop/anchor25.json) moved from incomplete to completed. The test form showed a 2 USD input and a 0.2 USD fee. Stellar recorded a [1.8 USDC transfer](https://stellar.expert/explorer/testnet/tx/63bae7dd6f773caaf78e8c2ba779aa7ad38ab53b702590b26b7024df49f57b33). Run `node tools/testnet-demo/src/anchor25.mjs --reread fixtures/recorded/jury-shop/anchor25.json` for fresh Horizon and RPC reads. The provider status and fee are snapshots. This separate deposit has no connection to the shop balance.

## What has been measured

In 40 internal synthetic pairs, SSA and authenticated Versioned replay each made zero unsafe decisions. Plain Versioned replay made 28 in 80 decisions. This is a tie between methods with the same trust checks. An independent operator study is pending. No production or demand claim.

[Procedure and limitations](tools/jury-demo/validation25.md) · [Preregistered protocol](tools/jury-demo/protocol-25.md) · [Earlier studies and setup](RESEARCH.md) · [Public 2.4 release](https://github.com/Irine7/ssa/releases/tag/v2.4.0-hackathon) · [Copyright](COPYRIGHT.md) · [Notices](THIRD_PARTY_NOTICES.md)
