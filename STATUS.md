# AlohaScan — raport de stare

Generat: 2026-12-19 18:10:04 UTC · commit: be01338

## 1. Stare aplicatie

- PM2 alohascan: **online** · uptime 93.4 h · restarturi 126 · memorie 107 MB (limita 1200)
- Disc: 46G folosit din 61G (79%)
- RAM: 563 MB folosit din 1957 MB; liber 92 MB
- Baza de date: 8253 MB

**Cron-uri (ultima rulare din cron_logs)**

| job | ultima rulare (UTC) | varsta | status | erori 24h |
|---|---|---|---|---|
| auto-predict | 2026-12-19 11:56 | 6.2 h | ok | 0 |
| backfill-players | 2026-12-19 16:10 | 2.0 h | ok | 0 |
| build-elo | 2026-12-19 04:00 | 14.2 h | ok | 0 |
| build-ml-features | 2026-12-19 11:47 | 6.4 h | ok | 0 |
| calibrate-live | 2026-12-19 11:55 | 6.2 h | ok | 0 |
| cazarma-router | 2026-12-19 18:10 | 0.0 h | ok | 0 |
| cleanup-settings | 2026-12-01 02:00 | 448.2 h | ok | 0 |
| coach-stats | 2026-12-19 11:47 | 6.4 h | ok | 0 |
| collect-coaches | 2026-12-19 11:45 | 6.4 h | ok | 0 |
| collect-daily | 2026-12-19 11:46 | 6.4 h | ok | 0 |
| collect-finished | 2026-12-19 11:43 | 6.4 h | ok | 0 |
| collect-injuries | 2026-12-19 15:30 | 2.7 h | ok | 0 |
| collect-national-history | 2026-12-14 02:00 | 136.2 h | ok | 0 |
| collect-players-season | 2026-12-19 00:34 | 17.6 h | ok | 0 |
| collect-squads | 2026-12-19 11:45 | 6.4 h | ok | 0 |
| collect-teams-stats | 2026-12-19 06:01 | 12.1 h | ok | 0 |
| collect-top-scorers | 2026-12-19 00:02 | 18.1 h | ok | 0 |
| collect-venues | 2026-12-19 11:45 | 6.4 h | ok | 0 |
| collect-wc-qualifiers | 2026-12-19 04:15 | 13.9 h | ok | 0 |
| extract-team | 2026-12-19 16:10 | 2.0 h | ok | 0 |
| league-stats | 2026-12-19 11:46 | 6.4 h | ok | 0 |
| learning-analysis | 2026-12-19 11:55 | 6.2 h | ok | 0 |
| optimize-db | 2026-12-19 03:45 | 14.4 h | ok | 0 |
| prematch-enrichment | 2026-12-19 18:05 | 0.1 h | ok | 0 |
| recalibrate-tables | 2026-12-19 11:55 | 6.2 h | ok | 0 |
| referee-extended | 2026-12-19 11:46 | 6.4 h | ok | 0 |
| referee-stats | 2026-12-19 11:46 | 6.4 h | ok | 0 |
| train-live | 2026-12-19 11:55 | 6.2 h | ok | 0 |
| train-model | 2026-12-19 11:48 | 6.4 h | ok | 0 |
| update-results | 2026-12-19 11:47 | 6.4 h | success | 0 |

_Doar job-urile care scriu in cron_logs apar aici. Cele Python/node din crontab (lambda_v2, daily_picks, polymarket-sync) se vad in loguri, mai jos._

**Ultimele erori din cron_logs (24h)**

- niciuna

**Loguri (ultimele linii cu eroare, per fisier)**

- `lambda-v2.log` (modificat 0.8 h in urma, 41 KB): fara erori in ultimele 400 linii
- `daily-picks.log` (modificat 0.2 h in urma, 17993 KB): fara erori in ultimele 400 linii
- `polymarket-sync.log` (modificat 0.2 h in urma, 11037 KB): fara erori in ultimele 400 linii
- `cron.log` (modificat 0.0 h in urma, 9140 KB): fara erori in ultimele 400 linii
- `calibrate.log` (modificat 12.2 h in urma, 3646 KB): fara erori in ultimele 400 linii
- `uefa-coef.log` (modificat 36.2 h in urma, 10 KB): 
  -     Error: connect ECONNREFUSED ::1:5432
  -         at createConnectionError (node:net:1652:14)
  -     Error: connect ECONNREFUSED 127.0.0.1:5432
  -         at createConnectionError (node:net:1652:14)

## 2. Date si API

- Apeluri API de backfill azi: 25237 (limita backfill setata: 300000; plan total 300.000/zi). _Consumul total (scanner + cron) nu e masurat in DB._
- Meciuri in urmatoarele 48h (fara amicale): **232**
  - fara λ in predictions: 1
  - cu λ NOU (lambda_v2): 223 (96%) · restul merg pe fallback λ curat
- Meciuri "blocate" in ultimele 7 zile (NS dar ora de start trecuta de >3h, rezultat neactualizat): 718 · NS mai vechi de 7 zile (istoric nefinalizat): 15992
- ANOMALIE date: meciuri FT cu data in viitor in fixtures: 0
- Total in tabela fixtures: 17369
- fixtures_history: 443526 meciuri FT, ultimul din 2027-05-22
- ANOMALIE date: meciuri FT cu data in viitor in fixtures_history: 1
- lambda_v2: 2628 randuri, ultima actualizare 2026-12-19 17:20 UTC, versiune poisson-elo-2026-12-01
- Alerte salvate in ultimele 24h: 410 _(starea Telegram nu e urmarita in DB)_

## 3. Calitatea modelelor (meciuri terminate, fara amicale)

Brier: mai mic = mai bine. Goluri independente Poisson. Bias = λ total prezis − goluri reale medii (pozitiv = λ prea mare).
**NOU** exista doar pentru meciurile pentru care lambda_v2 a fost scris inainte de start (de la lansare incolo) — comparatia NOU e facuta pe ACELEASI meciuri ca ORIG/CURAT.

Meciuri terminate cu λ pre-meci inghetat (30 zile): **3728** · dintre ele cu λ NOU: **1903**

**Ultimele 7 zile** — toate meciurile (ORIG vs CURAT)

| model | n | Brier Over 0.5 | Brier Over 1.5 | Brier Over 2.5 | Brier BTTS | bias λ total |
|---|---|---|---|---|---|---|
| ORIG | 524 | 0.0599 | 0.1730 | 0.2393 | 0.2607 | 0.004 |
| CURAT | 524 | 0.0586 | 0.1696 | 0.2385 | 0.2519 | -0.087 |

**Ultimele 7 zile** — doar meciurile cu λ NOU (aceleasi meciuri pentru toate 3)

| model | n | Brier Over 0.5 | Brier Over 1.5 | Brier Over 2.5 | Brier BTTS | bias λ total |
|---|---|---|---|---|---|---|
| ORIG | 515 | 0.0610 | 0.1755 | 0.2396 | 0.2611 | 0.041 |
| CURAT | 515 | 0.0596 | 0.1720 | 0.2389 | 0.2523 | -0.039 |
| NOU | 515 | 0.0591 | 0.1694 | 0.2315 | 0.2536 | -0.092 |

**Ultimele 30 zile** — toate meciurile (ORIG vs CURAT)

| model | n | Brier Over 0.5 | Brier Over 1.5 | Brier Over 2.5 | Brier BTTS | bias λ total |
|---|---|---|---|---|---|---|
| ORIG | 3728 | 0.0643 | 0.1872 | 0.2468 | 0.2564 | 0.160 |
| CURAT | 3728 | 0.0638 | 0.1824 | 0.2416 | 0.2492 | 0.039 |

**Ultimele 30 zile** — doar meciurile cu λ NOU (aceleasi meciuri pentru toate 3)

| model | n | Brier Over 0.5 | Brier Over 1.5 | Brier Over 2.5 | Brier BTTS | bias λ total |
|---|---|---|---|---|---|---|
| ORIG | 1903 | 0.0657 | 0.1834 | 0.2433 | 0.2570 | 0.121 |
| CURAT | 1903 | 0.0647 | 0.1800 | 0.2401 | 0.2494 | 0.011 |
| NOU | 1903 | 0.0645 | 0.1785 | 0.2352 | 0.2503 | -0.068 |

**Pe zi (ultimele 14 zile) — Brier Over 0.5 / 1.5 si bias λ total, ORIG vs CURAT**

| zi | n | O0.5 orig | O0.5 curat | O1.5 orig | O1.5 curat | bias orig | bias curat | goluri/meci real |
|---|---|---|---|---|---|---|---|---|
| 2026-12-05 | 38 | 0.1497 | 0.1457 | 0.2909 | 0.2674 | 0.96 | 0.72 | 2.24 |
| 2026-12-06 | 256 | 0.0742 | 0.0722 | 0.2064 | 0.1967 | 0.07 | 0.00 | 2.82 |
| 2026-12-07 | 47 | 0.0236 | 0.0225 | 0.1076 | 0.0999 | -0.50 | -0.71 | 3.66 |
| 2026-12-08 | 60 | 0.0610 | 0.0610 | 0.2102 | 0.1982 | 0.08 | 0.01 | 2.80 |
| 2026-12-09 | 48 | 0.0946 | 0.0951 | 0.1803 | 0.1832 | 0.24 | 0.12 | 2.77 |
| 2026-12-10 | 69 | 0.0407 | 0.0409 | 0.1683 | 0.1768 | -0.05 | -0.11 | 2.94 |
| 2026-12-11 | 98 | 0.0354 | 0.0318 | 0.1767 | 0.1744 | 0.30 | 0.09 | 2.83 |
| 2026-12-12 | 238 | 0.0540 | 0.0520 | 0.1793 | 0.1767 | -0.01 | -0.05 | 2.87 |
| 2026-12-13 | 212 | 0.0545 | 0.0531 | 0.1640 | 0.1625 | 0.06 | -0.07 | 2.94 |
| 2026-12-14 | 46 | 0.1161 | 0.1171 | 0.1965 | 0.1918 | -0.17 | -0.10 | 2.85 |
| 2026-12-15 | 43 | 0.0241 | 0.0230 | 0.1629 | 0.1436 | -0.10 | -0.08 | 2.81 |
| 2026-12-16 | 52 | 0.0728 | 0.0706 | 0.2293 | 0.2236 | 0.17 | 0.04 | 2.81 |
| 2026-12-17 | 52 | 0.0580 | 0.0552 | 0.1702 | 0.1767 | -0.15 | -0.19 | 3.00 |
| 2026-12-18 | 73 | 0.0508 | 0.0505 | 0.1256 | 0.1301 | -0.09 | -0.24 | 3.11 |
| 2026-12-19 | 17 | 0.1612 | 0.1588 | 0.2701 | 0.2513 | 0.49 | 0.47 | 2.35 |

**Calibrare Over 0.5 (30 zile): probabilitate prezisa vs frecventa reala**

| interval P(Over 0.5) | ORIG n | prezis → real | CURAT n | prezis → real | NOU n | prezis → real |
|---|---|---|---|---|---|---|
| 0–85% | 243 | 79.9% → 86.0% | 4 | 84.1% → 100.0% | 84 | 82.3% → 90.5% |
| 85–92% | 846 | 89.4% → 89.8% | 518 | 90.4% → 88.4% | 582 | 89.5% → 91.1% |
| 92–95% | 881 | 93.6% → 94.0% | 1936 | 93.8% → 92.8% | 625 | 93.6% → 90.6% |
| 95–97% | 893 | 96.0% → 94.5% | 1194 | 95.8% → 95.1% | 422 | 96.0% → 97.2% |
| 97–100% | 865 | 98.1% → 95.8% | 76 | 97.4% → 100.0% | 190 | 97.8% → 98.9% |

_Intervalele de sus au putine meciuri pe 30 zile: o singura nereusita misca mult procentul. NOU e pe un esantion mai mic (doar de la lansare)._

---
_Raport generat automat de scripts/status-report.js (read-only). Nu contine cote, chei sau parole._
