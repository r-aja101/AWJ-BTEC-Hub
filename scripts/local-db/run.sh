#!/usr/bin/env bash
# Replays every migration on a throwaway local Postgres (never touches Supabase).
#   bash scripts/local-db/run.sh            # fresh DB + all migrations
#   bash scripts/local-db/run.sh --seed test.sql   # ... + demo school (seed-demo.ts) + extra SQL files
# The server lives only while this script runs (the sandbox stops it afterwards).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
MIG="$HERE/../../supabase/migrations"
DATA=/tmp/awj-localdb/data
SOCK=/tmp/awj-localdb
PSQL=(psql -X -q -v ON_ERROR_STOP=1 -h "$SOCK" -p 5499)

if [ -f "$DATA/postmaster.pid" ]; then pg_ctl -D "$DATA" -m immediate stop >/dev/null 2>&1 || true; fi
rm -rf "$DATA"; mkdir -p "$DATA"
initdb -D "$DATA" -U postgres --auth=trust -E UTF8 --locale=C.UTF-8 >/dev/null
pg_ctl -D "$DATA" -o "-k $SOCK -p 5499 -c listen_addresses=''" -l "$SOCK/log" -w start >/dev/null
"${PSQL[@]}" -U postgres -d postgres -c "create database awj"
"${PSQL[@]}" -U postgres -d awj -f "$HERE/supabase-stubs.sql"

for f in "$MIG"/[0-9][0-9][0-9]_*.sql; do
  # pg_cron / pg_net are stubbed in supabase-stubs.sql
  sed -E '/create extension if not exists (pg_cron|pg_net)/d' "$f" > /tmp/awj-localdb/m.sql
  if ! "${PSQL[@]}" -U postgres -d awj -1 -f /tmp/awj-localdb/m.sql; then
    echo "FAILED: $(basename "$f")"; exit 1
  fi
  echo "ok  $(basename "$f")"
done
for t in "$@"; do
  if [ "$t" = "--seed" ]; then (cd "$HERE/.." && pnpm exec tsx local-db/seed-demo.ts)
  else psql -X -v ON_ERROR_STOP=1 -h "$SOCK" -p 5499 -U postgres -d awj -f "$t"; fi
done
