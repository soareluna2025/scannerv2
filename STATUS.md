# AlohaScan — raport de stare

Generat: 2026-12-26 18:10:01 UTC · commit: 8543993

## 1. Stare aplicatie

- PM2 alohascan: **online** · uptime 0.8 h · restarturi 203 · memorie 107 MB (limita 1200)
- Disc: 49G folosit din 61G (85%)
- RAM: 492 MB folosit din 1957 MB; liber 304 MB
- Baza de date: 8546 MB

**Cron-uri (ultima rulare din cron_logs)**

| job | ultima rulare (UTC) | varsta | status | erori 24h |
|---|---|---|---|---|
| auto-predict | 2026-12-26 07:59 | 10.2 h | ok | 0 |
| backfill-players | 2026-12-26 08:14 | 9.9 h | ok | 0 |
| build-elo | 2026-12-26 04:00 | 14.2 h | ok | 0 |
| build-ml-features | 2026-12-26 07:20 | 10.8 h | ok | 0 |
| calibrate-live | 2026-12-26 07:59 | 10.2 h | ok | 0 |
| cazarma-router | 2026-12-26 03:40 | 14.5 h | ok | 0 |
| cleanup-settings | 2026-12-01 02:00 | 616.2 h | ok | 0 |
| coach-stats | 2026-12-26 07:20 | 10.8 h | ok | 0 |
| collect-coaches | 2026-12-26 07:18 | 10.9 h | ok | 0 |
| collect-daily | 2026-12-26 07:19 | 10.8 h | ok | 0 |
| collect-finished | 2026-12-26 07:16 | 10.9 h | ok | 0 |
| collect-injuries | 2026-12-26 15:30 | 2.7 h | ok | 0 |
| collect-national-history | 2026-12-21 02:00 | 136.2 h | ok | 0 |
| collect-players-season | 2026-12-26 00:34 | 17.6 h | ok | 0 |
| collect-squads | 2026-12-26 07:18 | 10.9 h | ok | 0 |
| collect-teams-stats | 2026-12-25 06:00 | 36.2 h | ok | 0 |
| collect-top-scorers | 2026-12-26 00:02 | 18.1 h | ok | 0 |
| collect-venues | 2026-12-26 07:18 | 10.9 h | ok | 0 |
| collect-wc-qualifiers | 2026-12-25 04:15 | 37.9 h | ok | 0 |
| extract-team | 2026-12-26 02:38 | 15.5 h | ok | 0 |
| league-stats | 2026-12-26 07:19 | 10.8 h | ok | 0 |
| learning-analysis | 2026-12-26 07:58 | 10.2 h | ok | 0 |
| optimize-db | 2026-12-26 03:45 | 14.4 h | ok | 0 |
| prematch-enrichment | 2026-12-26 18:10 | 0.0 h | ok | 22 |
| recalibrate-tables | 2026-12-26 07:58 | 10.2 h | ok | 0 |
| referee-extended | 2026-12-26 07:19 | 10.8 h | ok | 0 |
| referee-stats | 2026-12-26 07:19 | 10.8 h | ok | 0 |
| train-live | 2026-12-26 07:58 | 10.2 h | ok | 0 |
| train-model | 2026-12-26 07:22 | 10.8 h | ok | 0 |
| update-results | 2026-12-26 07:20 | 10.8 h | success | 0 |

_Doar job-urile care scriu in cron_logs apar aici. Cele Python/node din crontab (lambda_v2, daily_picks, polymarket-sync) se vad in loguri, mai jos._

**Ultimele erori din cron_logs (24h)**

- 12-26 18:00 · prematch-enrichment · 2 din 17 cereri API au eșuat — endpoint: The Coaches endpoint does not exist.
- 12-26 17:30 · prematch-enrichment · 2 din 21 cereri API au eșuat — endpoint: The Coaches endpoint does not exist.
- 12-26 17:15 · prematch-enrichment · 2 din 21 cereri API au eșuat — endpoint: The Coaches endpoint does not exist.
- 12-26 17:00 · prematch-enrichment · 14 din 68 cereri API au eșuat — endpoint: The Coaches endpoint does not exist.
- 12-26 16:30 · prematch-enrichment · 2 din 26 cereri API au eșuat — endpoint: The Coaches endpoint does not exist.
- 12-26 15:30 · prematch-enrichment · 2 din 22 cereri API au eșuat — endpoint: The Coaches endpoint does not exist.
- 12-26 15:15 · prematch-enrichment · 2 din 12 cereri API au eșuat — endpoint: The Coaches endpoint does not exist.
- 12-26 15:00 · prematch-enrichment · 8 din 58 cereri API au eșuat — endpoint: The Coaches endpoint does not exist.
- 12-26 14:33 · prematch-enrichment · 8 din 481 cereri API au eșuat — endpoint: The Coaches endpoint does not exist.
- 12-26 14:01 · prematch-enrichment · 20 din 136 cereri API au eșuat — endpoint: The Coaches endpoint does not exist.

**Loguri (ultimele linii cu eroare, per fisier)**

- `lambda-v2.log` (modificat 0.8 h in urma, 57 KB): 
  - Traceback (most recent call last):
  - psycopg2.errors.DeadlockDetected: deadlock detected
- `daily-picks.log` (modificat 0.2 h in urma, 18468 KB): 
  - Traceback (most recent call last):
  - psycopg2.errors.DeadlockDetected: deadlock detected
  - Traceback (most recent call last):
  - psycopg2.errors.DeadlockDetected: deadlock detected
- `polymarket-sync.log` (modificat 0.2 h in urma, 12792 KB): fara erori in ultimele 400 linii
- `cron.log` (modificat 0.0 h in urma, 9508 KB): fara erori in ultimele 400 linii
- `calibrate.log` (modificat 12.2 h in urma, 3830 KB): fara erori in ultimele 400 linii
- `uefa-coef.log` (modificat 36.2 h in urma, 10 KB): 
  -     Error: connect ECONNREFUSED ::1:5432
  -         at createConnectionError (node:net:1652:14)
  -     Error: connect ECONNREFUSED 127.0.0.1:5432
  -         at createConnectionError (node:net:1652:14)

## 2. Date si API

- Apeluri API de backfill azi: 67550 (limita backfill setata: 300000; plan total 300.000/zi). _Consumul total (scanner + cron) nu e masurat in DB._
- Meciuri in urmatoarele 48h (fara amicale): **147**
  - fara λ in predictions: 0
  - cu λ NOU (lambda_v2): 146 (99%) · restul merg pe fallback λ curat
- Meciuri "blocate" in ultimele 7 zile (NS dar ora de start trecuta de >3h, rezultat neactualizat): 571 · NS mai vechi de 7 zile (istoric nefinalizat): 16744
- ANOMALIE date: meciuri FT cu data in viitor in fixtures: 0
- Total in tabela fixtures: 18093
- fixtures_history: 515696 meciuri FT, ultimul din 2027-05-22
- ANOMALIE date: meciuri FT cu data in viitor in fixtures_history: 2
- lambda_v2: 3348 randuri, ultima actualizare 2026-12-26 17:20 UTC, versiune poisson-elo-2026-12-01
- Alerte salvate in ultimele 24h: 287 _(starea Telegram nu e urmarita in DB)_

## 3. Calitatea modelelor (meciuri terminate, fara amicale)

Brier: mai mic = mai bine. Goluri independente Poisson. Bias = λ total prezis − goluri reale medii (pozitiv = λ prea mare).
**NOU** exista doar pentru meciurile pentru care lambda_v2 a fost scris inainte de start (de la lansare incolo) — comparatia NOU e facuta pe ACELEASI meciuri ca ORIG/CURAT.

Meciuri terminate cu λ pre-meci inghetat (30 zile): **3305** · dintre ele cu λ NOU: **2454**

**Ultimele 7 zile** — toate meciurile (ORIG vs CURAT)

| model | n | Brier Over 0.5 | Brier Over 1.5 | Brier Over 2.5 | Brier BTTS | bias λ total |
|---|---|---|---|---|---|---|
| ORIG | 374 | 0.0690 | 0.1901 | 0.2346 | 0.2586 | -0.023 |
| CURAT | 374 | 0.0693 | 0.1927 | 0.2372 | 0.2512 | -0.018 |

**Ultimele 7 zile** — doar meciurile cu λ NOU (aceleasi meciuri pentru toate 3)

| model | n | Brier Over 0.5 | Brier Over 1.5 | Brier Over 2.5 | Brier BTTS | bias λ total |
|---|---|---|---|---|---|---|
| ORIG | 364 | 0.0709 | 0.1920 | 0.2351 | 0.2554 | -0.007 |
| CURAT | 364 | 0.0711 | 0.1950 | 0.2379 | 0.2492 | 0.010 |
| NOU | 364 | 0.0694 | 0.1865 | 0.2262 | 0.2405 | -0.081 |

**Ultimele 30 zile** — toate meciurile (ORIG vs CURAT)

| model | n | Brier Over 0.5 | Brier Over 1.5 | Brier Over 2.5 | Brier BTTS | bias λ total |
|---|---|---|---|---|---|---|
| ORIG | 3305 | 0.0643 | 0.1835 | 0.2430 | 0.2554 | 0.085 |
| CURAT | 3305 | 0.0634 | 0.1801 | 0.2398 | 0.2484 | -0.010 |

**Ultimele 30 zile** — doar meciurile cu λ NOU (aceleasi meciuri pentru toate 3)

| model | n | Brier Over 0.5 | Brier Over 1.5 | Brier Over 2.5 | Brier BTTS | bias λ total |
|---|---|---|---|---|---|---|
| ORIG | 2454 | 0.0654 | 0.1847 | 0.2427 | 0.2559 | 0.083 |
| CURAT | 2454 | 0.0643 | 0.1821 | 0.2400 | 0.2488 | 0.006 |
| NOU | 2454 | 0.0640 | 0.1793 | 0.2337 | 0.2477 | -0.074 |

**Pe zi (ultimele 14 zile) — Brier Over 0.5 / 1.5 si bias λ total, ORIG vs CURAT**

| zi | n | O0.5 orig | O0.5 curat | O1.5 orig | O1.5 curat | bias orig | bias curat | goluri/meci real |
|---|---|---|---|---|---|---|---|---|
| 2026-12-12 | 29 | 0.0080 | 0.0040 | 0.1828 | 0.1675 | -0.05 | -0.17 | 3.03 |
| 2026-12-13 | 221 | 0.0532 | 0.0513 | 0.1652 | 0.1658 | 0.07 | -0.04 | 2.90 |
| 2026-12-14 | 46 | 0.1161 | 0.1171 | 0.1965 | 0.1918 | -0.17 | -0.10 | 2.85 |
| 2026-12-15 | 43 | 0.0241 | 0.0230 | 0.1629 | 0.1436 | -0.10 | -0.08 | 2.81 |
| 2026-12-16 | 52 | 0.0728 | 0.0706 | 0.2293 | 0.2236 | 0.17 | 0.04 | 2.81 |
| 2026-12-17 | 54 | 0.0561 | 0.0533 | 0.1765 | 0.1824 | -0.11 | -0.14 | 2.94 |
| 2026-12-18 | 75 | 0.0498 | 0.0493 | 0.1279 | 0.1340 | -0.12 | -0.26 | 3.12 |
| 2026-12-19 | 202 | 0.0638 | 0.0609 | 0.1899 | 0.1794 | -0.09 | -0.09 | 2.88 |
| 2026-12-20 | 169 | 0.0663 | 0.0657 | 0.1752 | 0.1816 | 0.01 | -0.02 | 2.83 |
| 2026-12-21 | 33 | 0.0371 | 0.0317 | 0.2304 | 0.2089 | -0.51 | -0.49 | 3.24 |
| 2026-12-22 | 23 | 0.0788 | 0.0791 | 0.1880 | 0.1754 | -0.21 | -0.15 | 2.91 |
| 2026-12-23 | 34 | 0.1110 | 0.1066 | 0.2286 | 0.2492 | 0.27 | 0.36 | 2.35 |
| 2026-12-24 | 38 | 0.0465 | 0.0480 | 0.1599 | 0.1685 | -0.16 | -0.18 | 2.97 |
| 2026-12-25 | 61 | 0.0823 | 0.0907 | 0.2009 | 0.2041 | 0.14 | 0.24 | 2.44 |

**Calibrare Over 0.5 (30 zile): probabilitate prezisa vs frecventa reala**

| interval P(Over 0.5) | ORIG n | prezis → real | CURAT n | prezis → real | NOU n | prezis → real |
|---|---|---|---|---|---|---|
| 0–85% | 230 | 79.3% → 89.1% | 5 | 77.1% → 80.0% | 133 | 82.2% → 86.5% |
| 85–92% | 804 | 89.3% → 89.6% | 505 | 90.4% → 90.5% | 763 | 89.4% → 91.2% |
| 92–95% | 778 | 93.6% → 94.1% | 1762 | 93.7% → 92.7% | 795 | 93.6% → 91.6% |
| 95–97% | 807 | 96.0% → 94.7% | 972 | 95.8% → 95.0% | 533 | 96.0% → 97.4% |
| 97–100% | 686 | 98.1% → 95.8% | 61 | 97.4% → 100.0% | 230 | 97.8% → 97.8% |

_Intervalele de sus au putine meciuri pe 30 zile: o singura nereusita misca mult procentul. NOU e pe un esantion mai mic (doar de la lansare)._

---
_Raport generat automat de scripts/status-report.js (read-only). Nu contine cote, chei sau parole._
