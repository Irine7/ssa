#!/bin/sh
# Use a disposable Debian userspace. The accounting tool gets no host mount or network during the comparison.
set -eu
cd "$(dirname "$0")/../.."
case "${1:-}" in
  replay) ;;
  scale) test -n "${2:-}" && test ! -e "$2" || exit 2 ;;
  capture) test -n "${2:-}" && test ! -e "$2" || exit 2 ;;
  *) echo 'Usage: sh tools/woocommerce/accounting.sh replay | capture <new-folder>' >&2; exit 2 ;;
esac
export SSA_HLEDGER_CONTAINER="ssa-accounting-$(openssl rand -hex 6)"
container=$(docker run --name "$SSA_HLEDGER_CONTAINER" --rm -d debian:trixie-slim sleep 1800)
trap 'docker stop "$container" >/dev/null' EXIT
docker exec "$container" sh -ec 'apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends hledger'
docker network disconnect bridge "$container"
if [ "$1" = scale ]; then
  node --expose-gc tools/jury-demo/scale.mjs "$2"
elif [ "$1" = replay ]; then
  node tools/woocommerce/books.mjs replay fixtures/recorded/jury-shop/books.json
  node tools/woocommerce/books.mjs replay fixtures/recorded/jury-shop/books-second.json
  for index in 0 1; do
    node tools/woocommerce/books.mjs replay fixtures/recorded/jury-shop/store-comparison.json "$index"
  done
else
  pnpm test:woo-plugin "$2" --direct
fi
