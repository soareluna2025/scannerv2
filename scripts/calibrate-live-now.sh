#!/bin/bash
# Recalculează „Meciuri asemănătoare” (tabela calibration_live_exact), ca și cron-ul de duminică 05:30.
# Usage: bash scripts/calibrate-live-now.sh
SECRET=$(grep '^CRON_SECRET=' "${ALOHASCAN_ENV:-/root/scannerv2/.env}" | tail -1 | cut -d= -f2-)
curl -s --max-time 300 -H "x-cron-secret: ${SECRET}" http://localhost:3000/api/cron/calibrate-live; echo
