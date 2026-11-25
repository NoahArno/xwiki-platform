#!/bin/bash
# Run N A/B rounds for one bundle (baseline|fixed) with 5 users x TOKENS words.
# Usage: ./run-rounds.sh <baseline|fixed> <rounds> [tokens]
set -u
MODE="$1"
ROUNDS="${2:-3}"
TOKENS="${3:-32}"
export PATH=/Users/noaharno/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin:$PATH
cd /tmp/ab || exit 1

for i in $(seq 1 "$ROUNDS"); do
  REF="Sandbox/AB-${MODE}-${i}"
  LOG="/tmp/ab/round-${MODE}-${i}.log"
  echo "=== $(date +%H:%M:%S) prepare $REF ==="
  node prepare.mjs --ref "$REF" --cookie "$(cat cookie.txt)" 2>&1 | tail -1
  echo "=== $(date +%H:%M:%S) run $MODE round $i ($TOKENS tokens/user) ==="
  node run.mjs \
    --label "${MODE}-r${i}" \
    --url "http://localhost:8080/xwiki/bin/edit/${REF}?editor=wysiwyg" \
    --ref "$REF" \
    --cookie "$(cat cookie.txt)" \
    --users 5 --tokens "$TOKENS" --save-every 4 \
    --out "/tmp/ab/result-${MODE}-r${i}.json" 2>&1 | tee "$LOG" | tail -8
done
echo "=== ALL $MODE ROUNDS DONE ==="
