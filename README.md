# Stablecoin Settlement Assurance

SSA checks incoming Stellar Classic payments against a merchant's order. The local API creates orders and reads settlement records from PostgreSQL. An isolated CLI can also probe Stellar Testnet. SSAUSD is a Testnet demo asset with no backing or monetary value. A positive suggestion never triggers fulfillment.

The original SSA source is proprietary. See the [copyright notice](COPYRIGHT.md) and [third-party notices and credits](THIRD_PARTY_NOTICES.md).

## Start the Compose demo

```sh
docker compose up --build --wait
```

Open [the workspace](http://127.0.0.1:3000) and apply each recorded step from the overview. The bundled replay shows 60, still 60 on redelivery, then 100 SSAUSD. This path works offline after the images are built. The first start initializes PostgreSQL, applies migrations and seeds one replay. Web and worker health checks run after initialization. `GET /api/v1/health` checks the database and the worker heartbeat. The idle worker is healthy while there are no live runs to poll.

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

Open the loopback workspace URL printed by the demo. The overview shows coverage, issuer, outstanding balance and excess for the selected run. The Orders page supports filters and cursor pagination. Create order opens the payment instructions. Order details show the status, review reasons, accepted and excluded operations, and history. Live runs support verification by transaction hash. Recorded runs support stepping through the capture from the overview.

The Review queue shows open and acknowledged cases by default. Filter by status, reason or exact external ID. Open a case to inspect its evidence and history. Acknowledge it with a reason before resolving it. Short payment and overdue cases close automatically once fully paid. Recorded cases are read-only.

The browser suite uses a production build and a disposable PostgreSQL database. Run `PLAYWRIGHT_CHANNEL=chrome pnpm test:e2e` to use an installed Google Chrome. The demo remains available until Ctrl+C.

## PostgreSQL 16

Start Docker Desktop or a local Docker Engine with Compose. Run from the workspace root.

```sh
pnpm db:migrate
docker compose ps
pnpm test:integration
```

`pnpm db:migrate` starts the local `db` service, waits for readiness, applies pending Prisma migrations and compares every snapshot with its allocations. A discrepancy marks the affected run as NEEDS_RESYNC, writes an audit event and fails the command. No reset or seed is performed. The database uses a named volume with a generated local password and a dynamic port bound to 127.0.0.1. No .env file is required. Use `docker compose stop db` to stop it and `pnpm db:migrate` to resume with the same data.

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

The [v1 schemas](packages/contracts/src/v1.ts) define the following routes under `/api/v1`.

| Method and path | Behavior |
|---|---|
| POST /runs | CLI bootstrap with mode, Testnet destination and SSAUSD issuer. Returns 201. |
| GET /runs | Public run settings and pagination. |
| POST /runs/{runId}/intents | Requires Idempotency-Key and a JSON object with externalId, decimal amount and dueAt in UTC seconds. Returns 201 with the payment instruction. |
| GET /runs/{runId}/intents | Filters by externalId or amountState. Lists use limit (default 25, maximum 100) and cursor from nextCursor. |
| GET /runs/{runId}/intents/{id} | Order amounts, review flags, operations and audit history. A foreign order returns 404. |
| GET /runs/{runId}/intents/{id}/evidence | Downloads evidence v1 as a JSON attachment. |
| GET /runs/{runId}/summary | Expected, received, outstanding and excess amounts for the run, with coverage and asOf. |
| GET /runs/{runId}/exceptions | Review queue filtered by status, code or externalId. ACTIVE includes open and acknowledged cases. Lists accept limit and cursor. |
| GET /runs/{runId}/exceptions/{id} | Case status, current version, evidence, linked order and audit history. |
| POST /runs/{runId}/exceptions/{id}/actions | Accepts action (ACK or RESOLVE), reason and expectedVersion. Returns 200 or 409 VERSION_CONFLICT for a stale version. Uses the same write authorization as order creation. |
| POST /runs/{runId}/intents/{id}/verify | Queues a Testnet hash for a live order. The JSON body contains only txHash. Returns 202 and the check URL. |
| GET /runs/{runId}/checks/{checkId} | Reads the scoped check state and disposition. Submit the same hash again to retry a check that needs review. |
| POST /replay/import | Creates an isolated RECORDED_TESTNET run from the bundled capture `sale-1042-v1`. Accepts only captureId and requires local CLI authorization. Returns 201. |
| POST /runs/{runId}/replay/next | Advances one recorded step. Requires an empty JSON object and Idempotency-Key. Returns 200 or 409 REPLAY_COMPLETE for a fresh key after the last step. |
| GET /health | Returns 200 when PostgreSQL and a fresh worker heartbeat are ready. An absent, unhealthy or stale worker returns 503. |

Use a fresh authorization token for each CLI write, including retries. The local launcher signs each request with a short-lived nonce. Browser writes require the configured origin, session cookie and X-SSA-CSRF header issued by GET /runs. Browser bootstrap is disabled. The API accepts up to 4096 bytes of JSON per write and rejects unknown fields. The local API allows up to 120 authorized write attempts per rolling minute. Run IDs scope the demo data. Keep this single-process profile on loopback.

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
pnpm verify --run <run-id> --api http://127.0.0.1:<port>
```

Use the run ID and loopback origin printed by `pnpm replay:demo --serve` for the second command. The first command only reads the provided file. The Compose verify service accepts the same flags and uses its internal API for `--run`.

The verifier prints `LOCAL_MATCH` after checking the digest, decoding the available envelopes, and recomputing amounts and review flags. It exits with status 1 and prints `LOCAL_MISMATCH` when these checks disagree. Local verification covers consistency of the supplied document. Network inclusion, coverage completeness and order authenticity require separate evidence.

## Limits

- SYNTHETIC domain fixtures use symbolic addresses and hashes. Synthetic XDR tests use envelopes built by the Stellar SDK and carry no live payment evidence.
- RECORDED_TESTNET replays a past observation. A reset or expired RPC history can make live verification unavailable. A local match cannot establish current network inclusion or complete history.
- The domain operates on one immutable intent and an explicit time in UTC seconds. Amounts use bigint at scale 7. A conflicting delivery for one hash preserves the first envelope and disables the suggestion pending resynchronization.
- The replay catalog contains one bundled capture. A fresh Testnet run saves a separate capture for offline use.
- Local writes use one API process. Replay idempotency and settlement data persist in PostgreSQL. Write limits and used signing nonces are held in memory. An API restart rotates the signing key and resets the limits.
- A delayed or unavailable Testnet provider can defer live settlement and suppress the fulfillment suggestion. The worker reports its state through health and coverage.
- Local verification checks the supplied snapshot and public envelopes. Online verification in the evidence CLI is deferred.
