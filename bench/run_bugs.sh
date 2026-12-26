#!/bin/sh
# One test for every bug that was fixed, so it cannot come back: bench/bugs/bug-12.js (plain Node) or bug-12.steps.js (in the real window).
cd "$(dirname "$0")/.." || exit 1; bad=0
for f in bench/bugs/bug-*.js; do
  [ -e "$f" ] || continue; echo "== $f"
  case "$f" in *.steps.js) out=$(sh bench/run_ui.sh "$f" 24 2>&1); echo "$out" | tail -25; echo "$out" | grep -q '^STEPS OK' || bad=1 ;; *) node "$f" 2>&1 || bad=1 ;; esac
done
[ $bad = 0 ] && echo "NEW TESTS: OK" || { echo "NEW TESTS: FAILED"; exit 1; }
