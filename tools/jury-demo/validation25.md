# SSA 2.5 validation

## Boundaries

The document signer uses a fresh Ed25519 key in the Testnet companion. The signature covers SHA-256 of canonical JSON with an explicit purpose, shop, network and issue time. Sort invoices lexicographically by string ID. Normalize the decimal amount to integer units at scale seven. The first document binds all terms except status and ledger bounds. The snapshot signs its commitment, revisions, statuses and window for up to five minutes. Pin the shop and key independently. The public verifier has no current shop version. A match there is historical even with a successful RPC scan.

The trusted WooCommerce CLI makes the network and signature checks. PHP binds its attestation to the order terms and exit event, checks the lease again and serializes review under the order lock. It trusts this local companion. A compromised shop or incorrect initial order remains outside the guarantee. The plugin does not take a key from an uploaded document. Rehearsals use their own key and cannot extend the original lease.

To capture a fresh prepayment case, use a new directory, an isolated Docker shop and only separately authorized Testnet funds. Provide the previously verified merchant WASM in SSA_MERCHANT_WASM. Set SSA_SHOP24=1, SSA_SHOP25=1 and SSA_COMPACT=1. Run `sh tools/woocommerce/sandbox.sh <new-directory> --merchant`. The process commits the signed binding via a hash memo before any invoice payment, re-reads network records and exercises two shop managers. Rehearse in a new disposable shop with `SSA_HPOS=1 sh tools/woocommerce/sandbox.sh <capture-directory> --guard25`. Record the HPOS result separately. Use `node tools/jury-demo/prepare25.mjs <capture-directory>` only after verifying the trusted capture and its pin. This replaces the local exercise and requires refreshing case-specific copy, links and browser checks.

## External Testnet deposit

Check [SDF metadata](https://testanchor.stellar.org/.well-known/stellar.toml) with `node tools/testnet-demo/src/anchor25.mjs --metadata`. The adapter implements a restricted [SEP-24](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0024.md) SDF test deposit. It requires the pinned SEP-10 domain, an ephemeral test account, a single successful payment and explicit amounts and fee. Only the observed reference quote of 2 test USD, a 0.2 USD fee and 1.8 Testnet USDC is supported. Missing fields or ambiguous transfers stay on hold. With specific Testnet authorization use `--deposit <new-file>` in place of `--metadata`. Use only test controls in the interactive form. Stop if real identification is requested. Later use `--reread <file>` for live Horizon verification against the retained provider snapshot. This operation is separate from the WooCommerce example. The local controls are synthetic.

The first adapter returned ASSET because it expected a Classic payment with matching assets. The captured record retains that result. The revised check reads a direct asset contract transfer from the original RPC evidence, verifies the signed Testnet transaction and requires the separate quote from the reference UI. The UI fee is a recorded observation, not an independently signed provider field. The initial incomplete state was observed before submitting the sample form. The completed status was read with the same test session. Only the ledger can be rechecked without that session. Intermittent 503 responses during preparation were not scored as incidents.

## Evaluation

Follow [the protocol](protocol-25.md). Its frozen SHA-256 is `3dbd1830bf88dbe44342ebf42f478681ca75ceac634a52172450a36f4211c205`. The study is available in English and Russian at pilot24.html. Assign unique slots 1 through 8 or 1 through 12 before sessions. Odd numbers start manually. Never reuse a slot. The organizer sees counts of excluded, invalid and incomplete files. Identity, independence and absence of assistance cannot be established from an export alone.

The [internal exercise](../../fixtures/recorded/jury-shop/challenge25/) preserves inputs, raw predictions, answers, commitment and scores. The methods consume identical pairs of invoice terms, movement events, report, order edits and time. The exercise measures a local decision pipeline on classified events. It excludes network discovery, XDR decoding, database latency and human time. The signatures use disposable test keys. Running the generator again creates different evidence.

| Internal run | Kernel p50/p95, µs | Pipeline p50/p95, µs | Unsafe / 80 |
| --- | --- | --- | --- |
| Versioned replay | 8 / 27 | 102 / 229 | 28 |
| Authenticated Versioned replay | 9 / 26 | 1983 / 3062 | 0 |
| SSA | 14 / 65 | 1693 / 2164 | 0 |

Forty pairs, ten families, zero network calls. Peak process RSS was 188128 KiB. No ranking by speed on this small sample. Signature verification dominated both authenticated pipelines. The plain control had 32 differing explanations. No method duplicated a review.

### Custodian procedure

Use `node tools/jury-demo/challenge25.mjs MODE DIRECTORY [LOCK]`. A local regression starts with `generate` in an empty directory. An independent author instead supplies input.json matching the [example](../../fixtures/recorded/jury-shop/challenge25/input.json) plus a separate answers.json. Use new IDs and facts. Supply no answer fields in input. The first two cases in the example illustrate valid and displaced mappings. Each pair has two binary counts and two reason codes. Use REVIEW, BINDING_MISMATCH, HISTORICAL, EXPIRED, INCOMPLETE, ORDER_CHANGED or JOURNAL as applicable.

1. The custodian runs `commit` with both files. Check the fingerprints against earlier sets and inspect semantic overlap. Keep the answer file private and publish or independently retain the returned hash.
2. Give the evaluator only input.json and commit.json. Run `predict` with the commitment hash. Freeze predictions.json and return its exact hash before disclosure. The evaluator never needs answers for prediction.
3. After the custodian confirms the locked prediction, supply answers.json and run `score` with the prediction hash. Check error coordinates against the same indexed case and invoice. Preserve the first run. A separate directory is required for retesting.

Local checksums do not prove chronology. No independent corpus or operator results are included. Roll back using the [2.4 tag and matching archives](https://github.com/Irine7/ssa/releases/tag/v2.4.0-hackathon) in a separate environment.
