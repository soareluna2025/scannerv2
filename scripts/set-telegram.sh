#!/bin/bash
# Leagă AlohaScan de un bot Telegram al tău, pentru alerte. Cheia nu apare pe ecran.
# Înainte: în Telegram, la @BotFather, /newbot; apoi deschide botul nou și scrie-i orice.
# Rulare: bash /root/scannerv2/scripts/set-telegram.sh
ENV_FILE="${ENV_FILE:-/root/scannerv2/.env}"; API="${TELEGRAM_API:-https://api.telegram.org}"
[ -f "$ENV_FILE" ] || { echo "Nu găsesc $ENV_FILE"; exit 1; }
read -rsp "Lipește cheia primită de la BotFather și apasă Enter (nu se vede): " K; echo
K="$(printf '%s' "$K" | tr -d '[:space:]')"
[[ "$K" =~ ^[0-9]+:[A-Za-z0-9_-]{30,}$ ]] || { echo "Nu arată ca o cheie de bot Telegram. Nu am schimbat nimic."; exit 1; }
tg() { local m="$1"; shift; printf 'url = "%s/bot%s/%s"\n' "$API" "$K" "$m" | curl -s -m 15 -K - "$@"; }
C="$(tg getUpdates | python3 -c '
import json, sys
try: d = json.load(sys.stdin)
except Exception: d = {}
if not d.get("ok"): print("X"); sys.exit()
c = [u["message"]["chat"] for u in d["result"] if u.get("message", {}).get("chat", {}).get("type") == "private"]
if c: print(c[-1]["id"], " ".join(str(c[-1].get("first_name", "")).split()))')"
[ "$C" != "X" ] || { echo "Telegram nu recunoaște cheia. Nu am schimbat nimic."; exit 1; }
[ -n "$C" ] || { echo "Cheia e bună, dar botul nu are niciun mesaj de la tine. Deschide-l în Telegram, scrie-i orice și rulează din nou."; exit 1; }
ID="${C%% *}"
read -rp "Trimit alertele la: ${C#* }. Apasă Enter pentru da, n pentru nu: " A
[ -z "$A" ] || { echo "Nu am schimbat nimic."; exit 1; }
tg sendMessage --data-urlencode "chat_id=$ID" --data-urlencode "text=🟢 AlohaScan: de aici te anunț când se oprește ceva și când își revine." | grep -q '"ok":true' || { echo "Mesajul de probă nu a plecat. Nu am schimbat nimic."; exit 1; }
TMP="$(mktemp "${ENV_FILE}.XXXXXX")" || exit 1
chmod 600 "$TMP"
{ grep -v '^ALERT_TELEGRAM_' "$ENV_FILE"; printf 'ALERT_TELEGRAM_TOKEN=%s\nALERT_TELEGRAM_CHAT=%s\n' "$K" "$ID"; } > "$TMP" && mv "$TMP" "$ENV_FILE" || { rm -f "$TMP"; echo "Nu am putut scrie. Nu am schimbat nimic."; exit 1; }
echo "Gata. Ai mesajul de probă în Telegram; verificarea merge singură, la 5 minute."
