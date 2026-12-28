#!/bin/sh
set -eu

exec node /app/node_modules/firebase-tools/lib/bin/firebase.js emulators:exec \
  --config /app/packages/firestore/firebase.test.json --project demo-map-trace \
  'cd /app && node_modules/.bin/vitest run --project rules'
