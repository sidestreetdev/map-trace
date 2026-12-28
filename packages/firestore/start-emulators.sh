#!/bin/sh
set -eu

export_dir=/data/export
set -- --export-on-exit="$export_dir"
# An import from a folder without an export stops the start.
if [ -f "$export_dir/firebase-export-metadata.json" ]; then
  set -- "$@" --import="$export_dir"
fi

# exec, and no npx: Node.js must get the stop signal itself to export the data.
exec node /app/node_modules/firebase-tools/lib/bin/firebase.js emulators:start \
  --config /app/packages/firestore/firebase.json --project demo-map-trace "$@"
