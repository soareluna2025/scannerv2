# db-env.sh — se încarcă cu `.` din alte scripturi: exportă PGPASSWORD din POSTGRES_URL (.env).
# Parola bazei NU se scrie niciodată în repo. Fără `set`, ca să nu schimbe scriptul care îl încarcă.
PGPASSWORD=$(grep '^POSTGRES_URL=' "${ALOHASCAN_ENV:-/root/scannerv2/.env}" 2>/dev/null | tail -1 | sed -n 's|^[^:]*://[^:/]*:\([^@]*\)@.*|\1|p')
[ -n "$PGPASSWORD" ] || { echo "EROARE: POSTGRES_URL lipsește din .env" >&2; exit 1; }
export PGPASSWORD
