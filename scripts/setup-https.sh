#!/usr/bin/env bash
# setup-https.sh — HTTPS direct pe adresa IP (certificat Let's Encrypt de 6 zile, reînnoit automat).
# Nu atinge site-ul existent (portul 80) și nici portul 3000; adaugă un fișier Nginx separat.
# Rulare:    cd /root/scannerv2 && bash scripts/setup-https.sh
# Anulare:   bash scripts/setup-https.sh --undo
set -u
IP="${SITE_IP:-192.248.183.230}"
CONF="${CONF:-/etc/nginx/conf.d/alohascan-https.conf}"
ROOT="${ACME_ROOT:-/var/www/acme}"
LIVE="${LE_LIVE:-/etc/letsencrypt/live}/$IP"
LOGS="${LOGS:-/tmp}"
export PATH="$PATH:/snap/bin"
say() { echo "[https] $*"; }
[ "$(id -u)" = 0 ] || { say "rulează ca root."; exit 1; }
reload() { nginx -t -q 2>"$LOGS/https-nginx.err" && systemctl reload nginx; }
# Fișierul propriu este dezactivat prin redenumire, nu șters (Nginx încarcă doar *.conf).
undo() { [ -f "$CONF" ] && mv -f "$CONF" "$CONF.oprit"; [ -f "$CONF.vechi" ] && mv -f "$CONF.vechi" "$CONF"; reload; }
die() { say "EROARE: $*"; [ -s "$LOGS/https-nginx.err" ] && tail -3 "$LOGS/https-nginx.err"; undo; say "am revenit la configurația dinainte."; exit 1; }
if [ "${1:-}" = --undo ]; then
  [ -f "$CONF" ] && mv -f "$CONF" "$CONF.oprit"; reload; ufw delete allow 443/tcp >/dev/null 2>&1; say "oprit. Portul 3000 merge ca înainte."; exit 0
fi

proxy='        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $alohascan_connection;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 1h;'
write_conf() {   # $1 = da, dacă certificatul există deja
  { echo "# Generat de scripts/setup-https.sh"
    printf 'map $http_upgrade $alohascan_connection { default upgrade; "" ""; }\n'
    printf 'server {\n    listen 80;\n    server_name %s;\n    location /.well-known/acme-challenge/ { root %s; }\n    location / {\n%s\n    }\n}\n' "$IP" "$ROOT" "$proxy"
    [ "$1" = da ] && printf 'server {\n    listen 443 ssl http2 default_server;\n    server_name %s;\n    ssl_certificate %s/fullchain.pem;\n    ssl_certificate_key %s/privkey.pem;\n    ssl_protocols TLSv1.2 TLSv1.3;\n    ssl_session_cache shared:alohascan:5m;\n    ssl_session_timeout 1d;\n    client_max_body_size 10m;\n    location / {\n%s\n    }\n}\n' "$IP" "$LIVE" "$LIVE" "$proxy"
  } > "$CONF"
}

[ -f "$CONF" ] && cp -p "$CONF" "$CONF.vechi"
if ! command -v certbot >/dev/null; then say "instalez certbot (snap)"; snap install --classic certbot || die "certbot nu s-a instalat."; fi
mkdir -p "$ROOT/.well-known/acme-challenge" && chmod -R a+rX "$ROOT"
HAVE=nu; [ -s "$LIVE/fullchain.pem" ] && HAVE=da
write_conf "$HAVE"; reload || die "Nginx a refuzat configurația."
sleep 1
echo ok > "$ROOT/.well-known/acme-challenge/test"
[ "$(curl -s -m 10 "http://$IP/.well-known/acme-challenge/test")" = ok ] || die "verificarea pe portul 80 nu răspunde."
if [ "$HAVE" = nu ]; then
  say "cer certificatul pentru $IP"
  certbot certonly --non-interactive --agree-tos --register-unsafely-without-email --preferred-profile shortlived \
    --webroot --webroot-path "$ROOT" --ip-address "$IP" --cert-name "$IP" --deploy-hook 'systemctl reload nginx' \
    >"$LOGS/https-certbot.log" 2>&1 || { tail -8 "$LOGS/https-certbot.log"; die "certificatul nu a fost emis."; }
fi
write_conf da; reload || die "Nginx a refuzat certificatul."
ufw status 2>/dev/null | grep -q '^Status: active' && ufw allow 443/tcp >/dev/null
sleep 2
CODE=$(curl -s -o /dev/null -m 10 -w '%{http_code} HTTP/%{http_version}' "https://$IP/health")   # fără -k: certificatul trebuie să fie valid
[ "${CODE%% *}" = 200 ] || die "https://$IP nu răspunde corect ($CODE)."
WS=$(curl -s -o /dev/null -m 4 --http1.1 -w '%{http_code}' -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGVzdC10ZXN0LXRlc3QtMQ==' "https://$IP/")
[ "$WS" = 101 ] || die "conexiunea live (WebSocket) nu trece prin HTTPS ($WS)."
say "OK: https://$IP funcționează ($CODE), conexiunea live merge."
say "expiră: $(openssl x509 -enddate -noout -in "$LIVE/cert.pem" 2>/dev/null | cut -d= -f2) | reînnoire automată: $(systemctl list-timers --no-pager 2>/dev/null | grep -q certbot && echo pornită || echo 'NU, verifică')"
