#!/bin/sh
set -eu

# Resolve only the loopback port and credentials of this Compose project.
# Never use the caller's DATABASE_URL or pass credentials as process arguments.
unset DATABASE_URL
action=$1
shift
if [ "$action" = sample ] && [ "${1:-}" = --temporary ]; then
  action=temporary-sample
  shift
fi
case "$action" in
  migrate|sample|worker|web)
    service=db
    database=ssa
    ;;
  test|shift-study|http|e2e|temporary-sample|live-restart|live-demo|pilot-checks|replay|replay-offline)
    service=db-test
    database=ssa_test
    export COMPOSE_PROJECT_NAME="ssa-test-$(node -p 'crypto.randomUUID()')"
    trap 'docker compose --profile test down' EXIT
    ;;
  *) exit 2 ;;
esac
if [ "$action" = replay-offline ] && ! command -v sandbox-exec >/dev/null 2>&1; then
  echo "The offline replay test requires macOS sandbox-exec" >&2
  exit 1
fi
docker compose up -d --wait "$service"
endpoint=$(docker compose port "$service" 5432)
case "$endpoint" in
  127.0.0.1:*) ;;
  *) echo "Refusing a non-local database" >&2; exit 1 ;;
esac
password=$(docker compose exec -T "$service" cat /var/lib/postgresql/data/local-password)
export DATABASE_URL="postgresql://ssa:$password@$endpoint/$database"
unset password
if [ "$action" = web ]; then
  port=${SSA_DEV_PORT:-43903}
  export SSA_ORIGIN="http://127.0.0.1:$port"
  SSA_LOCAL_SECRET=$(node -p "require('node:crypto').randomBytes(32).toString('hex')")
  export SSA_LOCAL_SECRET
  cd apps/web
  exec node node_modules/next/dist/bin/next dev -H 127.0.0.1 -p "$port" "$@"
fi
pnpm --filter @ssa/db migrate
pnpm db:generate
node packages/db/verify.ts
if [ "$action" = shift-study ]; then
  node packages/db/shift-study.mjs "$@"
elif [ "$action" = test ]; then
  pnpm exec vitest run --config packages/db/vitest.integration.ts --reporter=verbose "$@"
elif [ "$action" = worker ]; then
  exec node apps/worker/src/main.ts
elif [ "$action" = live-restart ]; then
  node tools/testnet-demo/src/probe.ts --worker-restart
elif [ "$action" != migrate ]; then
  export NEXT_TELEMETRY_DISABLED=1
  pnpm --filter @ssa/web build
  if [ "$action" = http ]; then
    pnpm exec vitest run --config apps/web/vitest.http.ts --reporter=verbose "$@"
  elif [ "$action" = e2e ]; then
    pnpm exec playwright test "$@"
  elif [ "$action" = replay-offline ]; then
    SSA_REPLAY_OFFLINE=1 sandbox-exec -f apps/web/tests/loopback-only.sb \
      pnpm exec vitest run --config apps/web/vitest.http.ts apps/web/tests/replay.http.ts --reporter=verbose "$@"
  elif [ "$action" = replay ]; then
    node tools/testnet-demo/src/replay.ts "$@"
  elif [ "$action" = live-demo ]; then
    node tools/testnet-demo/src/probe.ts --live-demo "$@"
  elif [ "$action" = pilot-checks ]; then
    SSA_CAPTURE_DIR="$PWD/output/testnet" node tools/testnet-demo/src/probe.ts --pilot-checks "$@"
  else
    node tools/testnet-demo/src/sample.ts "$@"
  fi
fi
