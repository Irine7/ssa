# SSA 2.6 evidence map

## What you can check

| Claim | Reproduction | Limit |
| --- | --- | --- |
| The shop signed invoice terms before the first payment | [Register commitment](https://stellar.expert/explorer/testnet/tx/a22eba52fa52c802d0805942e368757f1b1ec49c710a8d753b139ecb1e77ad47) in ledger 6442609. [First payment](https://stellar.expert/explorer/testnet/tx/b551ef3677257cdf6e17909983613b62a468e9bc86d3c45c454dcb4319238dbc) in 6442620. [Document checks](packages/stellar/src/registry25.ts) | The shop supplies the initial terms. A signed mistake can still be wrong. |
| One fresh buyer used a real SDF Test Anchor deposit | [Deposit](https://stellar.expert/explorer/testnet/tx/d73279d4f6794e2763084646f861dff46d270a57927092bd130a21b791ce9158) in 6442600 and the WC-13 payment above. [Read both directions](packages/stellar/src/buyer26.ts) over this interval | SDF recorded a 2 test USD input. Its UI displayed 0.2 USD fee. The ledger records 1.8 USDC received and 1 spent. The provider status and balances are captured observations. Only this test quote is supported. |
| WC-11 and WC-13 both settled for 1 USDC | [Batch](https://stellar.expert/explorer/testnet/tx/c3e4b5cee8a053d2e22883488c47303334f3f92831e0bcb5b88b207e7992354e) in 6442649, events 0 and 2. See [decoder](packages/stellar/src/store24.ts) | A transaction hash alone identifies neither order. One supported contract per exercise. |
| 147.5 USDC received, 143 settled, 4.5 returned | [Capture](fixtures/recorded/jury-shop/shop26.json.gz). Run the [verifier](tools/jury-demo/verify26.mjs) with --online. 105 payment transactions, 19 settlement batches and six returns result in 205 movements | The SDF deposit is separate from shop revenue. RPC history can expire. Offline replay verifies the pinned capture, without establishing current network coverage. |
| Four edits restore the journal without changing totals | [Repair logic](tools/jury-demo/recovery26.mjs). Two displaced order labels, one omitted return and one repeat. Both returns are 0.5. After repair, export the CSV and reimport it | Only this captured shop and its rows are supported here. An unknown event or conflicting claims stop repair. The journal cannot reconstruct customer details or replace lost signing keys. |
| WooCommerce accepted one review after two simultaneous requests | [Sandbox driver](tools/woocommerce/guard25.mjs) and [guard](tools/woocommerce/ssa-settlement/guard.php). Inspect trace in the capture. WC-12 confirmed once, WC-11 canceled, WC-109 returned, WC-13 reviewed once after concurrent requests. Retry after PHP restart returned ALREADY_REVIEWED | Two automated shop managers. Original run used standard storage. Fresh standard and HPOS rehearsals rebuild the windows on separate shops with isolated simulated leases. No shipping, payment status change or fresh approval from archive. |
| Independent runs can recompute the comparison | [Protocol](tools/jury-demo/protocol-26.md), [runner](tools/jury-demo/study26.mjs), [results](fixtures/recorded/jury-shop/study26.json) | Internal software experiment. No external reviewers or measured staff time. |
| Multiple movements in one transaction occur on public Stellar | [100 ledgers of USDC transfer events](fixtures/recorded/jury-shop/events26.json) and [1,000 Horizon rows](fixtures/recorded/jury-shop/daily26.json) | Read-only observations. Cannot measure incorrect shipping or adoption. |

## Internal recovery comparison

With Node 24, run `node tools/jury-demo/study26.mjs /tmp/ssa-study.json 2601` using an absent output path. Use another integer seed to change the sampled histories. The default sample digest is a31281ac4da9f94354fcd54146335377ac36a75a2b0eca2c66f9b9884e56e3c7. The local protocol digest is 137444d03d0bbaabcdc31ec851738622a19c10a57d8036b70cf34b4b6416e53e. Neither digest independently proves chronology.

Each trial uses a subset of complete invoice histories from the same verified capture. The ten families each contain 100 related examples. A stale snapshot is an explicit input flag. Reordered clean inputs provide 100 extra controls. Counts are by journal. These are synthetic alterations. No method receives another network feed.

| Approach | Detected / 1,000 | Clean files flagged / 100 |
| --- | ---: | ---: |
| Compare CSV sums by movement kind | 698 | 0 |
| Keep last row per transaction hash | 642 | 100 |
| Compare transfer tuples without invoice labels | 700 | 0 |
| Check order to invoice mapping only | 200 | 0 |
| Full authenticated replay | 1,000 | 0 |
| SSA recovery | 1,000 | 0 |

The hash-only method is order dependent. The first four methods only flag differences. Both full methods restored 800 damaged journals exactly, retained 100 clean controls and withheld 200 copies (100 conflicts and 100 stale snapshots). No wrong copy was emitted. Both full methods have the same trusted reference. There is no measured accuracy advantage over authenticated replay. SSA supplies a per-event explanation and a verified export. Timing covers already classified data, excluding network, decoding and shop writes. SSA also serializes and checks the CSV again. On the recorded run, replay was faster.

## Where the problem comes up

These public reports informed the cases. They describe other software and may have been resolved. The links document workflows. No customer relationship, defect in a current release or prevention of the reported incident is implied.

| Report | Related SSA check | Outside scope |
| --- | --- | --- |
| [Manual refund recorded without a transfer](https://github.com/woocommerce/woocommerce/issues/68406) | Distinguish a shop refund from a Stellar return | Gateway reconciliation |
| [Payment after cancellation](https://github.com/woocommerce/woocommerce/issues/70018) | Recheck current status before confirming | Stock reservation |
| [Repayment after restocking](https://github.com/woocommerce/woocommerce/issues/71296) | Keep the return visible after payment | Product quantities |
| [Reservation fails at checkout](https://github.com/woocommerce/woocommerce/issues/70381) | A paid invoice cannot authorize shipping alone | Inventory |
| [Unrecognized order status](https://github.com/woocommerce/woocommerce/issues/70257) | Reject unsupported terms | Third-party status repair |
| [Repeated payment intent processing](https://github.com/woocommerce/woocommerce-gateway-stripe/issues/2785) | Recheck order eligibility | Card authorization |
| [Duplicate processing notes](https://github.com/woocommerce/woocommerce-gateway-stripe/issues/889) | Persist one review despite retries | Email delivery |
| [Renewal notes repeated](https://github.com/woocommerce/woocommerce-gateway-stripe/issues/3568) | Count notes separately from transfers | Subscription billing |
| [Late failure from another gateway](https://github.com/woocommerce/woocommerce-gateway-stripe/issues/5812) | Separate provider status from ledger evidence | Alternate gateways |
| [Validation before payout](https://github.com/stellar/stellar-disbursement-platform-backend/pull/1002) | Check receiver and asset evidence before review | Registration in SDP |
| [Observer completeness](https://github.com/stellar/anchor-platform/issues/1056) | Keep missing movements visible | SEP-31 integration |
| [Unexpected event shape](https://github.com/stellar/js-stellar-sdk/issues/1263) | Stop on unverifiable evidence | SDK compatibility beyond pinned versions |

In the new public sample, 655 of 1,535 operations emitted multiple USDC transfers. For 404 of 3,630 account and transaction pairs, value moved both ways with zero net change. The [collector](tools/testnet-demo/events.mjs) counted transfers in ledgers 66188946 through 66189045. A separate [Horizon sample](tools/jury-demo/public23.mjs) found 88 direct USDC payments with 13 rows beyond one per transaction. [Earlier research](RESEARCH.md#public-observations) covers 500,000 records. These samples are not independent estimates of merchant errors.
