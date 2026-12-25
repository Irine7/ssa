#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
work=$(mktemp -d)
export COMPOSE_PROJECT_NAME="ssa-woo-$(openssl rand -hex 6)"
export SHOP_PASSWORD="$(openssl rand -hex 24)"
export SHOP_PLUGIN="$work/woocommerce"
export COMPOSE_FILE="$PWD/tools/woocommerce/compose.yaml"
if [ "${2:-}" = "--recovery" ]; then
  # A disposable volume survives the database restart. Cleanup removes it with this project.
  cat > "$work/recovery.yaml" <<'YAML'
services:
  db:
    tmpfs: !reset []
    volumes: [rehearsal:/var/lib/mysql]
volumes:
  rehearsal: {}
YAML
  export COMPOSE_FILE="$COMPOSE_FILE:$work/recovery.yaml"
fi
if [ "${2:-}" = "--direct" ]; then
  cat > "$work/direct.yaml" <<'YAML'
services:
  shop:
    networks: [horizon]
    environment:
      SSA_DIRECT_HORIZON: "1"
networks:
  horizon: {}
YAML
  export COMPOSE_FILE="$COMPOSE_FILE:$work/direct.yaml"
fi
cleanup() {
  docker compose down --volumes >/dev/null || echo "Check temporary stack $COMPOSE_PROJECT_NAME" >&2
  rm -rf "$work"
}
trap cleanup EXIT
curl -fsSL --retry 2 --max-time 120 https://downloads.wordpress.org/plugin/woocommerce.11.4.1.zip -o "$work/plugin.zip"
unzip -q "$work/plugin.zip" -d "$work"
test -f "$SHOP_PLUGIN/woocommerce.php"
docker compose up -d --wait --wait-timeout 120
docker compose exec -T shop sh -ec '
  for i in $(seq 1 60); do
    if test -s wp-config.php; then
      cp -r /opt/ssa/woocommerce wp-content/plugins/
      exit 0
    fi
    sleep 1
  done
  exit 1'
sh tools/woocommerce/package.sh
docker compose cp output/playwright/ssa26/ssa-settlement.zip shop:/tmp/ssa-settlement.zip
docker compose exec -T shop php -r '$zip = new ZipArchive(); if ($zip->open("/tmp/ssa-settlement.zip") !== true || !$zip->extractTo("wp-content/plugins")) exit(1);'
docker compose exec -T shop php -l wp-content/plugins/ssa-settlement/ssa-settlement.php
if [ "${2:-}" = "--guard24" ]; then
  node tools/woocommerce/guard24.mjs "${3:-}"
elif [ "${2:-}" = "--recovery" ]; then
  node tools/woocommerce/guard25.mjs "$1" --recovery
elif [ "${2:-}" = "--guard25" ]; then
  node tools/woocommerce/guard25.mjs "$1"
elif [ "${2:-}" = "--merchant" ]; then
  SSA_CAPTURE_DIR="$1" node tools/testnet-demo/src/probe.ts --merchant
  if [ "${SSA_SHOP25:-}" = 1 ]; then node tools/woocommerce/guard25.mjs "$1" --live; fi
elif [ "${2:-}" = "--bell" ]; then
  SSA_CAPTURE_DIR="$1" node tools/testnet-demo/src/probe.ts --woo-bell
else
  node tools/woocommerce/run.ts "$@"
fi
