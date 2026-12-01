#!/bin/bash
# =============================================================================
# publish-report.sh — genereaza raportul de stare (scripts/status-report.js, READ-ONLY) si il publica pe
# branch-ul GitHub `reports` (NU main => NU declanseaza deploy). Fisierul: STATUS.md.
# Ruleaza din cron (setup-crontab.sh) sau manual:  cd /root/scannerv2 && bash scripts/publish-report.sh
# Checkout separat in /root/reports-repo (nu atinge /root/scannerv2). Un singur commit orfan, force-push pe `reports`
# (istoricul nu creste). Daca push-ul esueaza (lipsa drept de scriere pe GitHub) => mesaj clar, nimic altceva nu se strica.
# =============================================================================
set -u
APP_DIR="/root/scannerv2"
R="/root/reports-repo"
exec 9>/tmp/publish-report.lock
flock -n 9 || { echo "[publish-report] ruleaza deja — sar peste"; exit 0; }

URL=$(git -C "$APP_DIR" remote get-url origin 2>/dev/null)
[ -n "$URL" ] || { echo "[publish-report] EROARE: nu gasesc remote-ul origin in $APP_DIR"; exit 1; }
# Fara prompt de parola (in cron ar bloca). Daca exista cheia de deploy, push-ul merge pe SSH (doar pt acest repo).
export GIT_TERMINAL_PROMPT=0
KEY="/root/.ssh/reports_deploy"
if [ -f "$KEY" ]; then
  REPO=$(echo "$URL" | sed -E 's#^(https://github.com/|git@github.com:)##; s#\.git$##')
  URL="git@github.com:${REPO}.git"
  export GIT_SSH_COMMAND="ssh -i $KEY -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o BatchMode=yes"
fi

rm -rf "$R" && mkdir -p "$R" && cd "$R" || exit 1
git init -q && git remote add origin "$URL" || exit 1

cd "$APP_DIR" && /snap/bin/node --env-file="$APP_DIR/.env" scripts/status-report.js --out "$R/STATUS.md" || { echo "[publish-report] EROARE la generarea raportului"; exit 1; }

cd "$R" || exit 1
git checkout -q --orphan reports && git add STATUS.md || exit 1
git -c user.name="AlohaScan report" -c user.email="report@alohascan.local" commit -q -m "raport de stare $(date -u '+%Y-%m-%d %H:%M') UTC" || exit 1
if git push -q -f origin reports 2>/tmp/publish-report.err; then
  echo "[publish-report] OK: $(date -u '+%F %T') UTC publicat pe branch reports"
else
  echo "[publish-report] PUSH ESUAT (drept de scriere pe GitHub?): $(sed 's#//[^@]*@#//***@#' /tmp/publish-report.err | tail -2)"
  exit 2
fi
