#!/usr/bin/env bash
# speed-check.sh — măsoară viteza aplicației și starea conexiunilor. DOAR CITIRE, fără chei în output.
# Rulare:  cd /root/scannerv2 && bash scripts/speed-check.sh
cd "$(dirname "$0")/.." || exit 1
. scripts/db-env.sh
export PGCONNECT_TIMEOUT=5
Q() { psql -w -X -tA -F ' | ' -h 127.0.0.1 -U alohascan -d elefant -c "$1" 2>&1 | head -"${2:-12}"; }
B=http://localhost:3000
echo "== versiune: $(git log -1 --format='%h %cd' --date=format:'%d.%m %H:%M')"
echo "== endpoint | cod | prima cerere | a doua | trimis | necomprimat"
FID=$(Q "SELECT fixture_id FROM fixtures WHERE status_short='NS' AND match_date>now() ORDER BY match_date LIMIT 1" 1)
for u in / /js/app-ui.js /api/football /api/today /api/polymarket-links /daily_picks.json /api/calibration '/api/model-accuracy?days=30' /api/learning-leagues /api/generator '/api/transmit' "/api/match?id=$FID" "/api/pre-lambda?ids=$FID"; do
  a=$(curl -s -o /dev/null -m 30 -H 'Accept-Encoding: gzip' -w '%{http_code} | %{time_total}s' "$B$u")
  b=$(curl -s -o /dev/null -m 30 -H 'Accept-Encoding: gzip' -w '%{time_total}s | %{size_download}' "$B$u")
  c=$(curl -s -o /dev/null -m 30 -w '%{size_download}' "$B$u")
  echo "${u%%\?*} | $a | $b | $c"
done
echo "== sistem: $(uptime | sed 's/.*load/load/') | $(nproc) CPU | $(free -m | awk '/Mem/{print "RAM "$7" MB libera din "$2} /Swap/{print "swap folosit "$3" MB"}' | paste -sd' ')"
echo "== baza: $(Q "SELECT pg_size_pretty(pg_database_size(current_database()))" 1), conexiuni: $(Q "SELECT string_agg(s,', ') FROM (SELECT coalesce(state,'-')||' '||count(*) s FROM pg_stat_activity WHERE usename=current_user GROUP BY state) x" 1)"
Q "SELECT name, setting, unit FROM pg_settings WHERE name IN ('shared_buffers','effective_cache_size','work_mem','random_page_cost','max_connections','jit')"
echo "== din memorie: $(Q "SELECT round(100.0*sum(blks_hit)/nullif(sum(blks_hit+blks_read),0),1)||'%' FROM pg_stat_database WHERE datname=current_database()" 1)"
echo "== tabele citite integral (tabel | citiri integrale | randuri/citire | citiri cu index | randuri)"
Q "SELECT relname, seq_scan, seq_tup_read/greatest(seq_scan,1), idx_scan, n_live_tup FROM pg_stat_user_tables WHERE n_live_tup>5000 ORDER BY seq_tup_read DESC LIMIT 12"
echo "== spre exterior (conectare | TLS | total)"
for h in https://v3.football.api-sports.io/status https://clob.polymarket.com/time https://gamma-api.polymarket.com/status; do
  echo "$(echo "$h" | cut -d/ -f3) | $(curl -s -o /dev/null -m 10 -w '%{time_connect}s | %{time_appconnect}s | %{time_total}s' "$h")"; done
echo "== server web: nginx $(systemctl is-active nginx 2>/dev/null) $(nginx -v 2>&1 | grep -o 'nginx/[0-9.]*') | certbot $(command -v certbot >/dev/null && certbot --version 2>&1 | grep -o '[0-9.]*$' || echo nu) | tailscale $(command -v tailscale >/dev/null && tailscale ip -4 2>/dev/null | head -1 || echo nu) | $(. /etc/os-release; echo "$PRETTY_NAME")"
echo "== porturi deschise in afara: $(ss -ltnH | awk '{print $4}' | grep -vE '^(127\.|\[::1\]|100\.)' | sed 's/.*://' | sort -nu | paste -sd' ')"
echo "== firewall:"; ufw status 2>/dev/null | head -20
echo "== SSH: $(sshd -T 2>/dev/null | grep -E '^(passwordauthentication|permitrootlogin|pubkeyauthentication)' | paste -sd', ') | chei autorizate: $(grep -cE '^(ssh|ecdsa|sk)-' /root/.ssh/authorized_keys 2>/dev/null)"
