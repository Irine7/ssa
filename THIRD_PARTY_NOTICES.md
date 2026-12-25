# Third-party notices and credits

Package names, versions, and SPDX identifiers come from the installed dependencies and the [pinned lockfile](pnpm-lock.yaml). Third-party components are governed by their applicable license terms.

## Direct production dependencies

| Component | Version | Declared license | Upstream project |
|---|---|---|---|
| @stellar/freighter-api | 6.0.2 | Apache-2.0 | [Freighter](https://github.com/stellar/freighter) |
| @stellar/stellar-sdk | 17.4.0 | Apache-2.0 | [Stellar JavaScript SDK](https://github.com/stellar/js-stellar-sdk) |
| next | 16.5.3 | MIT | [Next.js](https://github.com/vercel/next.js) |
| react, react-dom | 19.3.1 | MIT | [React](https://github.com/react/react) |
| @prisma/client, @prisma/adapter-pg | 7.10.1 | Apache-2.0 | [Prisma ORM](https://github.com/prisma/prisma) |
| pg | 8.23.1 | MIT | [node-postgres](https://github.com/brianc/node-postgres) |
| zod | 4.6.7 | MIT | [Zod](https://github.com/colinhacks/zod) |
| canonicalize | 5.1.0 | Apache-2.0 | [canonicalize](https://github.com/erdtman/canonicalize) |

## Development and infrastructure

| Component | Version | Declared license or runtime terms | Upstream project |
|---|---|---|---|
| esbuild | 0.28.2 | MIT | [esbuild](https://github.com/evanw/esbuild) |
| TypeScript | 7.0.2 | Apache-2.0 | [TypeScript](https://github.com/microsoft/TypeScript) |
| @types/node, @types/react, @types/react-dom | 24.19.5, 19.3.4, 19.3.0 | MIT | [DefinitelyTyped](https://github.com/DefinitelyTyped/DefinitelyTyped) |
| Vitest | 5.1.2 | MIT | [Vitest](https://github.com/vitest-dev/vitest) |
| fast-check | 5.0.1 | MIT | [fast-check](https://github.com/dubzzz/fast-check) |
| @playwright/test | 1.66.0 | Apache-2.0 | [Playwright](https://github.com/microsoft/playwright) |
| prisma CLI | 7.10.1 | Apache-2.0 | [Prisma ORM](https://github.com/prisma/prisma) |
| pnpm | 10.12.4 | MIT | [pnpm](https://github.com/pnpm/pnpm/tree/v10.12.4) |
| actions/checkout, actions/setup-node, pnpm/action-setup | v6, v6, v4 | MIT | [checkout](https://github.com/actions/checkout/tree/v6), [setup-node](https://github.com/actions/setup-node/tree/v6), [action-setup](https://github.com/pnpm/action-setup/tree/v4) |
| Node.js base image | `node:24.19.0-bookworm-slim` | Node.js and included components have their own notices | [Node.js license](https://github.com/nodejs/node/blob/v24.19.0/LICENSE), [Docker image](https://hub.docker.com/_/node/) |
| PostgreSQL image | `postgres:16` | PostgreSQL License and terms for included OS packages | [PostgreSQL license](https://www.postgresql.org/about/licence/), [Docker image](https://hub.docker.com/_/postgres) |

## Judge demo assets

[DM Sans](apps/web/public/full-orbit/design/dm.txt) and [Barlow](apps/web/public/full-orbit/design/barlow.txt) include their SIL Open Font License notices. The WooCommerce sandbox downloads WordPress, MariaDB and WooCommerce separately. The plugin ZIP contains only the SSA plugin and its instructions.

## Distribution notes

- For any distribution that includes third-party files or binaries, retain the applicable upstream license texts, copyright notices, and required notice files. The installed TypeScript and Playwright packages include `NOTICE` files. The Stellar SDK's `LICENSE` includes third-party notices. Review the exact files and target image before distribution. [Apache-2.0 terms](https://www.apache.org/licenses/LICENSE-2.0).
- Run `pnpm -r licenses list --json` for the installed inventory or `pnpm -r licenses list --prod --json` for production dependencies. The report includes linked workspace and peer dependencies. An OS, architecture, build, or bundle can select a different package set.
- The production inventory includes `@img/sharp-libvips-darwin-arm64` 1.3.5 (LGPL-3.0-or-later, optional via Next.js and sharp), `lightningcss` and its installed native package 1.33.0 (MPL-2.0), `elkjs` 0.11.1 (EPL-2.0, via Prisma Studio), and `caniuse-lite` 1.0.30001835 (CC-BY-4.0). Check the corresponding notices and any applicable source availability or attribution conditions for the actual files shipped. [LGPL](https://spdx.org/licenses/LGPL-3.0-or-later.html) · [MPL](https://www.mozilla.org/en-US/MPL/2.0/FAQ/) · [EPL](https://www.eclipse.org/legal/epl-2.0/) · [CC BY](https://creativecommons.org/licenses/by/4.0/).
- The Docker build also installs Debian system packages and uses bundled tools. Prepare the dependency and notice inventory from the image if distributing an image, including packages from the Node.js and PostgreSQL base images. [Node image license notes](https://hub.docker.com/_/node) · [PostgreSQL image](https://hub.docker.com/_/postgres).

## Data, standards, and AI assistance

- The bundled public Stellar Testnet receipts and replay snapshots were produced by SSA's demonstration runs. Their network, references, and reproduction commands are documented in the [README](README.md).
- Canonical JSON evidence uses [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785.html). Transaction verification uses the [Stellar RPC reference](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getTransaction) and [Horizon API](https://developers.stellar.org/docs/data/apis/horizon).
- OpenAI Codex assisted with project planning, implementation, automated tests, and documentation. [SCF Open Track](https://github.com/stellar/scf-handbook/blob/main/scf-awards/build-award/open-track.md).

## Installed dependency inventory

<details>
<summary>Declared licenses for the 248 installed package entries</summary>

### Apache-2.0

`@electric-sql/pglite@0.4.3`, `@electric-sql/pglite-socket@0.1.3`, `@electric-sql/pglite-tools@0.3.3`, `@img/sharp-darwin-arm64@0.35.6`, `@playwright/test@1.66.0`, `@prisma/adapter-pg@7.10.1`, `@prisma/client@7.10.1`, `@prisma/client-runtime-utils@7.10.1`, `@prisma/config@7.10.1`, `@prisma/debug@7.2.0, 7.10.1`, `@prisma/driver-adapter-utils@7.10.1`, `@prisma/engines@7.10.1`, `@prisma/engines-version@8.1.0-1.d1b3f377ca835d73fd50954a5e22128b9ebdd6b8`, `@prisma/fetch-engine@7.10.1`, `@prisma/get-platform@7.2.0, 7.10.1`, `@prisma/query-plan-executor@7.2.0`, `@prisma/streams-local@0.1.11`, `@prisma/studio-core@0.33.0`, `@stellar/js-xdr@5.0.0`, `@stellar/stellar-sdk@17.4.0`, `@swc/helpers@0.5.24`, `@typescript/typescript-darwin-arm64@7.0.2`, `baseline-browser-mapping@2.11.44`, `canonicalize@5.1.0`, `detect-libc@2.1.2`, `expect-type@1.4.0`, `long@5.3.2`, `playwright@1.66.0`, `playwright-core@1.66.0`, `prisma@7.10.1`, `sharp@0.35.6`, `typescript@7.0.2`

### BlueOak-1.0.0

`graceful-fs@4.2.12`

### BSD-2-Clause

`dotenv@17.4.2`

### BSD-3-Clause

`deepmerge-ts@8.0.2`, `fast-uri@3.1.9`, `smol-toml@1.9.1`, `source-map-js@1.3.0`

### CC-BY-4.0

`caniuse-lite@1.0.30001835`

### EPL-2.0

`elkjs@0.11.1`

### ISC

`@prisma/dev@0.24.17`, `d3-array@3.2.1, 3.2.4`, `d3-color@3.1.0`, `d3-delaunay@6.0.2`, `d3-format@3.1.0`, `d3-geo@3.1.0`, `d3-interpolate@3.0.1`, `d3-path@3.1.0, 3.1.1`, `d3-scale@4.0.2`, `d3-shape@3.2.0`, `d3-time@3.1.0`, `d3-time-format@4.1.0`, `delaunator@5.1.0`, `foreground-child@3.3.1`, `internmap@2.0.3`, `isexe@2.0.0`, `pg-int8@1.0.1`, `picocolors@1.1.1`, `semver@7.8.6`, `signal-exit@3.0.7, 4.1.0`, `split2@4.2.0`, `which@2.0.2`

### LGPL-3.0-or-later

`@img/sharp-libvips-darwin-arm64@1.3.5`

### MIT

`@exodus/bytes@1.16.0`, `@img/colour@1.1.0`, `@jridgewell/resolve-uri@3.1.3`, `@jridgewell/sourcemap-codec@1.6.0`, `@jridgewell/trace-mapping@0.3.31`, `@next/env@16.5.3`, `@next/safe-image-optimization@0.0.5`, `@next/safe-image-optimization-darwin-arm64@0.0.5`, `@next/swc-darwin-arm64@16.5.3`, `@noble/ed25519@3.3.0`, `@noble/hashes@2.5.0`, `@oxc-project/types@0.163.0`, `@radix-ui/primitive@1.1.3`, `@radix-ui/react-compose-refs@1.1.2`, `@radix-ui/react-primitive@2.1.3`, `@radix-ui/react-slot@1.2.3`, `@radix-ui/react-toggle@1.1.10`, `@radix-ui/react-use-controllable-state@1.2.2`, `@radix-ui/react-use-effect-event@0.0.2`, `@radix-ui/react-use-layout-effect@1.1.1`, `@rolldown/binding-darwin-arm64@1.5.1`, `@rolldown/pluginutils@1.1.2`, `@standard-schema/spec@1.1.0`, `@types/chai@5.2.3`, `@types/d3-array@3.0.3`, `@types/d3-color@3.1.0`, `@types/d3-delaunay@6.0.1`, `@types/d3-format@3.0.1`, `@types/d3-geo@3.1.0`, `@types/d3-interpolate@3.0.1`, `@types/d3-path@3.1.1`, `@types/d3-scale@4.0.2`, `@types/d3-shape@3.1.7`, `@types/d3-time@3.0.0`, `@types/d3-time-format@2.1.0`, `@types/deep-eql@4.0.2`, `@types/estree@1.0.11`, `@types/geojson@7946.0.16`, `@types/json-schema@7.0.15`, `@types/lodash@4.17.28`, `@types/node@24.19.5`, `@types/pg@8.23.1`, `@types/react@19.3.4`, `@types/react-dom@19.3.0`, `@visx/curve@4.0.1-alpha.0`, `@visx/event@4.0.1-alpha.0`, `@visx/grid@4.0.1-alpha.0`, `@visx/group@4.0.1-alpha.0`, `@visx/point@4.0.1-alpha.0`, `@visx/responsive@4.0.1-alpha.0`, `@visx/scale@4.0.1-alpha.0`, `@visx/shape@4.0.1-alpha.0`, `@vitest/mocker@5.1.2`, `@vitest/spy@5.1.2`, `agent-base@6.0.2`, `ajv@8.20.0`, `assertion-error@2.0.1`, `asynckit@0.4.0`, `aws-ssl-profiles@1.1.2`, `axios@1.20.0`, `better-result@2.10.0`, `bignumber.js@11.1.5`, `c12@3.3.4`, `call-bind-apply-helpers@1.0.2`, `chai@6.3.0`, `chokidar@5.0.0`, `classnames@2.5.1`, `client-only@0.0.1`, `combined-stream@1.0.8`, `commander@14.0.3`, `confbox@0.2.4, 0.3.2`, `cross-spawn@7.1.2`, `csstype@3.2.4`, `debug@4.4.3`, `defu@6.1.7`, `delayed-stream@1.0.0`, `destr@2.0.5`, `dunder-proto@1.0.1`, `effect@3.20.0`, `empathic@2.0.0`, `env-paths@3.0.0`, `es-define-property@1.0.1`, `es-errors@1.3.0`, `es-module-lexer@2.3.2`, `es-object-atoms@1.1.2`, `es-set-tostringtag@2.1.0`, `estree-walker@3.0.3`, `eventsource@4.1.1`, `eventsource-parser@3.1.1`, `exsolve@1.3.1`, `fast-check@3.23.2, 5.0.1`, `fast-decode-uri-component@1.0.1`, `fast-deep-equal@3.1.3`, `fast-querystring@1.1.2`, `fdir@6.5.0`, `feaxios@0.0.23`, `find-my-way@9.7.0`, `follow-redirects@1.16.3`, `form-data@4.0.7`, `fsevents@2.3.3`, `function-bind@1.1.2`, `generate-function@2.3.1`, `get-intrinsic@1.3.0`, `get-port-please@3.2.0`, `get-proto@1.0.1`, `giget@3.3.2`, `gopd@1.2.0`, `grammex@3.1.13`, `graphmatch@1.1.1`, `has-symbols@1.1.0`, `has-tostringtag@1.0.2`, `hasown@2.0.4`, `https-proxy-agent@5.0.1`, `iconv-lite@0.7.3`, `is-property@1.0.2`, `is-retry-allowed@3.0.0`, `jiti@2.7.0`, `json-schema-traverse@1.0.0`, `lodash@4.18.1`, `lru.min@1.1.5`, `magic-string@1.5.1`, `math-intrinsics@1.1.0`, `mime-db@1.52.0`, `mime-types@2.1.35`, `ms@2.1.3`, `mysql2@3.24.4`, `named-placeholders@1.1.6`, `nanoid@3.3.20`, `next@16.5.3`, `obug@3.0.0`, `ohash@2.0.12`, `path-key@3.1.1`, `pathe@2.0.3`, `perfect-debounce@2.1.0`, `pg@8.23.1`, `pg-cloudflare@1.4.1`, `pg-connection-string@2.14.1`, `pg-pool@3.14.0`, `pg-protocol@1.16.1`, `pg-types@2.2.0`, `pgpass@1.0.5`, `picomatch@4.0.7`, `pkg-types@2.4.0`, `postcss@8.5.23, 8.5.35`, `postgres-array@2.0.0, 3.0.4`, `postgres-bytea@1.0.1`, `postgres-date@1.0.7`, `postgres-interval@1.2.0`, `proper-lockfile@4.1.2`, `proxy-from-env@2.1.0`, `pure-rand@6.1.0, 8.4.2`, `rc9@3.1.0`, `react@19.3.1`, `react-dom@19.3.1`, `readdirp@5.1.1`, `remeda@2.33.4`, `require-from-string@2.0.2`, `ret@0.5.1`, `retry@0.12.0`, `rolldown@1.5.1`, `safe-regex2@5.1.2`, `safer-buffer@2.1.2`, `scheduler@0.28.0`, `shebang-command@2.0.0`, `shebang-regex@3.0.0`, `sql-escaper@1.10.5`, `std-env@3.10.0, 4.3.0`, `styled-jsx@5.1.6`, `tinybench@6.2.5`, `tinyexec@1.5.1`, `tinyglobby@0.2.17`, `uint8array-extras@1.6.0`, `undici-types@7.24.6`, `valibot@1.4.2`, `vite@8.4.4`, `vitest@5.1.2`, `why-is-node-running@3.2.1`, `xtend@4.0.2`, `zeptomatch@2.1.0`, `zod@4.6.7`

### MIT and ISC

`@visx/vendor@4.0.0-alpha.0`

### MPL-2.0

`lightningcss@1.33.0`, `lightningcss-darwin-arm64@1.33.0`

### Unlicense

`postgres@3.4.7`, `robust-predicates@3.0.3`

</details>

## qrcode-generator 2.0.4

Copyright (c) 2009 Kazuhiko Arase

MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
