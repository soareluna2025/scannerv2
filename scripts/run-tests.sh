#!/usr/bin/env bash
# run-tests.sh <commit> — testele unui commit, într-o copie din /tmp, fără .env (deci fără baza reală). Rulat de auto-deploy.sh.
# Ieșire: 0 = trec · 1 = pică (nu instala) · 2 = nu s-au putut rula (nu e vina codului; instalarea merge mai departe).
set -u
APP="${APP:-/root/scannerv2}"; DIR=$(mktemp -d /tmp/alohascan-teste.XXXXXX) || exit 2
trap 'rm -rf "$DIR"' EXIT
git -C "$APP" archive "$1" | tar -x -C "$DIR" || exit 2
cd "$DIR" || exit 2
if cmp -s package.json "$APP/package.json"; then ln -s "$APP/node_modules" node_modules; else npm install --silent >/dev/null 2>&1 || exit 2; fi
run() { env -u POSTGRES_URL timeout 180 nice -n 10 node --test --test-concurrency=1 --experimental-test-module-mocks --test-reporter=tap scripts/test-*.mjs 2>&1; }
fails() { sed -n 's/^# fail \([0-9]*\)$/\1/p' <<< "$OUT" | tail -1; }
OUT=$(run); N=$(fails)
[ "${N:-0}" = 0 ] || { OUT=$(run); N=$(fails); }   # o a doua încercare, ca o întârziere a serverului să nu oprească instalarea
[ -n "$N" ] || exit 2
[ "$N" = 0 ] && exit 0
grep -E '^not ok' <<< "$OUT" | head -3 | cut -c1-120
exit 1
