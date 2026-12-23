#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p ../../output/playwright/full15
out="$PWD/../../output/playwright/full15/ssa-settlement.zip"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/ssa-settlement"
cp ssa-settlement/ssa-settlement.php ssa-settlement/automatic.php ssa-settlement/journal.php ssa-settlement/readme.txt "$work/ssa-settlement/"
cd "$work"
export TZ=UTC
touch -t 202612230000 ssa-settlement/*
zip -q -X package.zip ssa-settlement/automatic.php ssa-settlement/journal.php ssa-settlement/readme.txt ssa-settlement/ssa-settlement.php
cp package.zip "$out"
