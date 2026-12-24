#!/usr/bin/env bash
# ssh-key-only.sh — oprește autentificarea SSH cu parolă. Refuză dacă sesiunea curentă NU a intrat cu cheie,
# deci nu te poate lăsa pe dinafară. Rulare:  cd /root/scannerv2 && bash scripts/ssh-key-only.sh
# Revenire (din această sesiune sau din consola Vultr):  bash scripts/ssh-key-only.sh --undo
set -u
CONF="${CONF:-/etc/ssh/sshd_config.d/00-alohascan-key-only.conf}"
say() { echo "[ssh] $*"; }
die() { echo "[ssh] EROARE: $*" >&2; exit 1; }
reload() { sshd -t && { systemctl reload ssh 2>/dev/null || systemctl reload sshd; }; }
[ "$(id -u)" = 0 ] || die "rulează ca root."
if [ "${1:-}" = --undo ]; then rm -f "$CONF"; reload && say "revenit: setările dinainte sunt active."; exit; fi
[ -n "${SSH_CONNECTION:-}" ] || die "rulează dintr-o sesiune SSH."
read -r IP PORT _ <<< "$SSH_CONNECTION"
journalctl -q --no-pager --since '-2 days' _COMM=sshd _COMM=sshd-session 2>/dev/null \
  | grep -qF "Accepted publickey for root from $IP port $PORT " \
  || die "sesiunea aceasta nu a intrat cu cheie. Conectează-te întâi cu cheia din Termius. Nu am schimbat nimic."
printf '%s\n' '# Generat de scripts/ssh-key-only.sh' 'PubkeyAuthentication yes' 'PasswordAuthentication no' \
  'KbdInteractiveAuthentication no' 'PermitRootLogin prohibit-password' > "$CONF" || die "nu pot scrie $CONF"
STATE=$(sshd -T 2>/dev/null)
if ! grep -qx 'passwordauthentication no' <<< "$STATE" || ! grep -qx 'pubkeyauthentication yes' <<< "$STATE" || ! reload; then
  rm -f "$CONF"; reload; die "configurația nu a fost acceptată. Am revenit la cea dinainte."
fi
say "OK: serverul acceptă doar cheia. Parola SSH este oprită."
say "NU închide sesiunea: deschide o a doua conexiune din Termius și verifică. Dacă nu merge: bash scripts/ssh-key-only.sh --undo"
