#!/bin/sh
set -eu
umask 077
secret_file=$(mktemp /run/ssa-auth/secret.XXXXXX)
node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))' > "$secret_file"
mv "$secret_file" /run/ssa-auth/secret
SSA_LOCAL_SECRET=$(cat /run/ssa-auth/secret)
export SSA_LOCAL_SECRET
exec sh tools/compose/with-db.sh node apps/web/node_modules/next/dist/bin/next start -H 0.0.0.0 -p 3000 apps/web
