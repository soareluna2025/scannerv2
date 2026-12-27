#!/bin/bash
# Pune cheia MoviOdds (statistici live de rezerva) in .env, fara sa apara pe ecran, si reporneste aplicatia.
# Rulare: bash /root/scannerv2/scripts/set-moviodds-key.sh
ENV_FILE="${ENV_FILE:-/root/scannerv2/.env}"
[ -f "$ENV_FILE" ] || { echo "Nu gasesc $ENV_FILE"; exit 1; }
read -rsp "Lipeste cheia MoviOdds si apasa Enter (nu se vede): " K; echo
K="$(printf '%s' "$K" | tr -d '[:space:]')"
[[ "$K" =~ ^mo_[A-Za-z0-9_-]+$ ]] || { echo "Cheia trebuie sa inceapa cu mo_. Nu am schimbat nimic."; exit 1; }
CODE="$(printf 'header = "X-API-Key: %s"\n' "$K" | curl -s -o /dev/null -m 15 -w '%{http_code}' --compressed -K - 'https://moviodds.com/odds?sport=soccer&in_play=1&groups=1777&stats=1')"
[ "$CODE" = "200" ] || { echo "MoviOdds a raspuns HTTP $CODE. Nu am schimbat nimic."; exit 1; }
TMP="$(mktemp "${ENV_FILE}.XXXXXX")" || exit 1
chmod 600 "$TMP"
{ grep -v '^MOVIODDS_KEY=' "$ENV_FILE"; printf 'MOVIODDS_KEY=%s\n' "$K"; } > "$TMP" && mv "$TMP" "$ENV_FILE" || { rm -f "$TMP"; echo "Nu am putut scrie. Nu am schimbat nimic."; exit 1; }
echo "Cheia e buna si salvata."
pm2 restart alohascan >/dev/null && echo "AlohaScan repornit."
