FROM node:24.19.0-bookworm-slim AS dependencies
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl \
    && apt-get clean && find /var/lib/apt/lists -type f -delete \
    && corepack enable && corepack prepare pnpm@10.12.4 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/
COPY packages/db/package.json packages/db/
COPY packages/domain/package.json packages/domain/
COPY packages/stellar/package.json packages/stellar/
COPY tools/testnet-demo/package.json tools/testnet-demo/
RUN pnpm install --frozen-lockfile

FROM dependencies AS runtime
COPY tsconfig.json vitest.config.ts THIRD_PARTY_NOTICES.md ./
COPY apps ./apps
COPY packages ./packages
COPY tools ./tools
COPY tests ./tests
COPY fixtures/recorded ./fixtures/recorded
COPY fixtures/synthetic/portfolio ./fixtures/synthetic/portfolio
RUN pnpm db:generate

FROM runtime AS web
RUN pnpm --filter @ssa/web build
CMD ["sh", "tools/compose/start-web.sh"]
