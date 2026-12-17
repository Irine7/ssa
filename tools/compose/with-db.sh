#!/bin/sh
set -eu
password=$(cat /run/ssa-db/password)
export DATABASE_URL="postgresql://ssa:$password@db:5432/ssa"
unset password
exec "$@"
