# AlohaScan — raport de stare

Generat: 2027-01-02 06:10:02 UTC · commit: dff7606

## 1. Stare aplicatie

- PM2 alohascan: **online** · uptime 0.9 h · restarturi 273 · memorie 65 MB (limita 1200)
- Disc: 32G folosit din 61G (56%)
- RAM: 469 MB folosit din 1957 MB; liber 858 MB
- Baza de date: 8593 MB

**Cron-uri (ultima rulare din cron_logs)**

| job | ultima rulare (UTC) | varsta | status | erori 24h |
|---|---|---|---|---|
| auto-predict | 2027-01-01 23:30 | 6.7 h | ok | 0 |
| backfill-players | 2026-12-31 15:51 | 38.3 h | ok | 0 |
| build-elo | 2027-01-02 04:00 | 2.2 h | ok | 0 |
| build-ml-features | 2027-01-02 04:00 | 2.2 h | ok | 0 |
| calibrate-live | 2026-12-27 04:30 | 145.7 h | ok | 0 |
| cazarma-router | 2026-12-26 03:40 | 170.5 h | ok | 0 |
| cleanup-settings | 2027-01-01 02:00 | 28.2 h | ok | 0 |
| coach-stats | 2027-01-02 03:00 | 3.2 h | ok | 0 |
| collect-coaches | 2027-01-02 02:45 | 3.4 h | error | 1 |
| collect-daily | 2027-01-02 05:00 | 1.2 h | ok | 0 |
| collect-finished | 2027-01-01 22:00 | 8.2 h | error | 1 |
| collect-injuries | 2027-01-01 15:30 | 14.7 h | error | 2 |
| collect-national-history | 2026-12-21 02:00 | 292.2 h | ok | 0 |
| collect-players-season | 2027-01-02 00:33 | 5.6 h | error | 1 |
| collect-squads | 2027-01-02 01:06 | 5.1 h | error | 1 |
| collect-teams-stats | 2027-01-02 06:00 | 0.2 h | error | 1 |
| collect-top-scorers | 2027-01-02 00:01 | 6.1 h | error | 1 |
| collect-venues | 2027-01-02 02:30 | 3.7 h | ok | 0 |
| collect-wc-qualifiers | 2026-12-25 04:15 | 193.9 h | ok | 0 |
| extract-team | 2026-12-26 02:38 | 171.5 h | ok | 0 |
| league-stats | 2027-01-02 03:00 | 3.2 h | ok | 0 |
| learning-analysis | 2027-01-02 02:30 | 3.7 h | ok | 0 |
| optimize-db | 2027-01-02 03:45 | 2.4 h | ok | 0 |
| prematch-enrichment | 2027-01-02 06:05 | 0.1 h | error | 287 |
| recalibrate-tables | 2026-12-27 04:00 | 146.2 h | ok | 0 |
| referee-extended | 2027-01-02 03:45 | 2.4 h | ok | 0 |
| referee-stats | 2027-01-02 03:30 | 2.7 h | ok | 0 |
| train-live | 2026-12-26 07:58 | 166.2 h | ok | 0 |
| train-model | 2026-12-26 07:22 | 166.8 h | ok | 0 |
| update-results | 2027-01-02 01:00 | 5.2 h | success | 0 |

_Doar job-urile care scriu in cron_logs apar aici. Cele Python/node din crontab (lambda_v2, daily_picks, polymarket-sync) se vad in loguri, mai jos._

**Ultimele erori din cron_logs (24h)**

- 01-02 06:05 · prematch-enrichment · API-Football refuză cererile — API-Football stă cât merge GOAL API
- 01-02 06:00 · collect-teams-stats · API-Football refuză cererile — API-Football stă cât merge GOAL API
- 01-02 06:00 · prematch-enrichment · API-Football refuză cererile — API-Football stă cât merge GOAL API
- 01-02 05:55 · prematch-enrichment · API-Football refuză cererile — API-Football stă cât merge GOAL API
- 01-02 05:50 · prematch-enrichment · API-Football refuză cererile — API-Football stă cât merge GOAL API
- 01-02 05:45 · prematch-enrichment · API-Football refuză cererile — API-Football stă cât merge GOAL API
- 01-02 05:40 · prematch-enrichment · API-Football refuză cererile — API-Football stă cât merge GOAL API
- 01-02 05:35 · prematch-enrichment · API-Football refuză cererile — API-Football stă cât merge GOAL API
- 01-02 05:30 · prematch-enrichment · API-Football refuză cererile — API-Football stă cât merge GOAL API
- 01-02 05:25 · prematch-enrichment · API-Football refuză cererile — API-Football stă cât merge GOAL API

**Loguri (ultimele linii cu eroare, per fisier)**

- `lambda-v2.log` (modificat 0.8 h in urma, 72 KB): 
  - Traceback (most recent call last):
  - psycopg2.errors.DeadlockDetected: deadlock detected
- `daily-picks.log` (modificat 0.2 h in urma, 18908 KB): fara erori in ultimele 400 linii
- `polymarket-sync.log` (modificat 0.2 h in urma, 18005 KB): 
  - sigle: {"checked":0,"fake":0,"found":0,"failed":0}
  - sigle: {"checked":0,"fake":0,"found":0,"failed":0}
- `cron.log` (modificat 0.1 h in urma, 10883 KB): fara erori in ultimele 400 linii
- `calibrate.log` (modificat 0.2 h in urma, 4015 KB): fara erori in ultimele 400 linii
- `uefa-coef.log` (modificat 192.2 h in urma, 10 KB): 
  -     Error: connect ECONNREFUSED ::1:5432
  -         at createConnectionError (node:net:1652:14)
  -     Error: connect ECONNREFUSED 127.0.0.1:5432
  -         at createConnectionError (node:net:1652:14)

## 2. Date si API

- Apeluri API de backfill azi: 67550 (limita backfill setata: 300000; plan total 300.000/zi). _Consumul total (scanner + cron) nu e masurat in DB._
- Meciuri in urmatoarele 48h (fara amicale): **241**
  - fara λ in predictions: 2
  - cu λ NOU (lambda_v2): 238 (99%) · restul merg pe fallback λ curat
- Meciuri "blocate" in ultimele 7 zile (NS dar ora de start trecuta de >3h, rezultat neactualizat): 375 · NS mai vechi de 7 zile (istoric nefinalizat): 17153
- ANOMALIE date: meciuri FT cu data in viitor in fixtures: 0
- Total in tabela fixtures: 18150
- fixtures_history: 516159 meciuri FT, ultimul din 2027-05-22
- ANOMALIE date: meciuri FT cu data in viitor in fixtures_history: 2
- lambda_v2: 3403 randuri, ultima actualizare 2027-01-02 05:20 UTC, versiune poisson-elo-2026-12-01
- Alerte salvate in ultimele 24h: 66 _(starea Telegram nu e urmarita in DB)_

## 3. Calitatea modelelor (meciuri terminate, fara amicale)

Brier: mai mic = mai bine. Goluri independente Poisson. Bias = λ total prezis − goluri reale medii (pozitiv = λ prea mare).
**NOU** exista doar pentru meciurile pentru care lambda_v2 a fost scris inainte de start (de la lansare incolo) — comparatia NOU e facuta pe ACELEASI meciuri ca ORIG/CURAT.

Meciuri terminate cu λ pre-meci inghetat (30 zile): **2631** · dintre ele cu λ NOU: **2606**

**Ultimele 7 zile** — toate meciurile (ORIG vs CURAT)

| model | n | Brier Over 0.5 | Brier Over 1.5 | Brier Over 2.5 | Brier BTTS | bias λ total |
|---|---|---|---|---|---|---|
| ORIG | 305 | 0.0632 | 0.1762 | 0.2498 | 0.2681 | 0.376 |
| CURAT | 305 | 0.0637 | 0.1705 | 0.2445 | 0.2563 | 0.169 |

**Ultimele 7 zile** — doar meciurile cu λ NOU (aceleasi meciuri pentru toate 3)

| model | n | Brier Over 0.5 | Brier Over 1.5 | Brier Over 2.5 | Brier BTTS | bias λ total |
|---|---|---|---|---|---|---|
| ORIG | 305 | 0.0632 | 0.1762 | 0.2498 | 0.2681 | 0.376 |
| CURAT | 305 | 0.0637 | 0.1705 | 0.2445 | 0.2563 | 0.169 |
| NOU | 305 | 0.0646 | 0.1719 | 0.2357 | 0.2485 | 0.065 |

**Ultimele 30 zile** — toate meciurile (ORIG vs CURAT)

| model | n | Brier Over 0.5 | Brier Over 1.5 | Brier Over 2.5 | Brier BTTS | bias λ total |
|---|---|---|---|---|---|---|
| ORIG | 2631 | 0.0656 | 0.1848 | 0.2447 | 0.2588 | 0.089 |
| CURAT | 2631 | 0.0646 | 0.1815 | 0.2412 | 0.2504 | 0.006 |

**Ultimele 30 zile** — doar meciurile cu λ NOU (aceleasi meciuri pentru toate 3)

| model | n | Brier Over 0.5 | Brier Over 1.5 | Brier Over 2.5 | Brier BTTS | bias λ total |
|---|---|---|---|---|---|---|
| ORIG | 2606 | 0.0662 | 0.1855 | 0.2450 | 0.2584 | 0.101 |
| CURAT | 2606 | 0.0652 | 0.1822 | 0.2415 | 0.2502 | 0.022 |
| NOU | 2606 | 0.0649 | 0.1797 | 0.2349 | 0.2485 | -0.062 |

**Pe zi (ultimele 14 zile) — Brier Over 0.5 / 1.5 si bias λ total, ORIG vs CURAT**

| zi | n | O0.5 orig | O0.5 curat | O1.5 orig | O1.5 curat | bias orig | bias curat | goluri/meci real |
|---|---|---|---|---|---|---|---|---|
| 2026-12-19 | 191 | 0.0627 | 0.0597 | 0.1866 | 0.1774 | -0.09 | -0.10 | 2.89 |
| 2026-12-20 | 169 | 0.0663 | 0.0657 | 0.1752 | 0.1816 | 0.01 | -0.02 | 2.83 |
| 2026-12-21 | 33 | 0.0371 | 0.0317 | 0.2304 | 0.2089 | -0.51 | -0.49 | 3.24 |
| 2026-12-22 | 23 | 0.0788 | 0.0791 | 0.1880 | 0.1754 | -0.21 | -0.15 | 2.91 |
| 2026-12-23 | 34 | 0.1110 | 0.1066 | 0.2286 | 0.2492 | 0.27 | 0.36 | 2.35 |
| 2026-12-24 | 38 | 0.0465 | 0.0480 | 0.1599 | 0.1685 | -0.16 | -0.18 | 2.97 |
| 2026-12-25 | 61 | 0.0823 | 0.0907 | 0.2009 | 0.2041 | 0.14 | 0.24 | 2.44 |
| 2026-12-26 | 111 | 0.0560 | 0.0578 | 0.1622 | 0.1558 | 0.33 | 0.11 | 2.85 |
| 2026-12-27 | 36 | 0.1258 | 0.1255 | 0.2385 | 0.2244 | 0.84 | 0.73 | 2.14 |
| 2026-12-28 | 31 | 0.0322 | 0.0318 | 0.1522 | 0.1529 | 0.68 | 0.33 | 2.71 |
| 2026-12-29 | 59 | 0.0957 | 0.0940 | 0.2203 | 0.2070 | 0.22 | 0.10 | 2.80 |
| 2026-12-30 | 27 | 0.0661 | 0.0682 | 0.1331 | 0.1423 | 0.40 | 0.10 | 2.89 |
| 2026-12-31 | 5 | 0.0037 | 0.0032 | 0.0471 | 0.0467 | -1.09 | -1.27 | 4.20 |
| 2027-01-01 | 35 | 0.0028 | 0.0030 | 0.1597 | 0.1595 | 0.28 | 0.09 | 2.86 |
| 2027-01-02 | 1 | 0.0009 | 0.0021 | 0.0188 | 0.0355 | -1.51 | -1.93 | 5.00 |

**Calibrare Over 0.5 (30 zile): probabilitate prezisa vs frecventa reala**

| interval P(Over 0.5) | ORIG n | prezis → real | CURAT n | prezis → real | NOU n | prezis → real |
|---|---|---|---|---|---|---|
| 0–85% | 174 | 79.0% → 89.1% | 5 | 77.1% → 80.0% | 131 | 82.2% → 87.0% |
| 85–92% | 655 | 89.3% → 89.6% | 390 | 90.4% → 91.0% | 796 | 89.4% → 91.3% |
| 92–95% | 617 | 93.6% → 94.8% | 1440 | 93.7% → 92.7% | 874 | 93.6% → 91.5% |
| 95–97% | 663 | 96.0% → 94.0% | 756 | 95.8% → 94.4% | 582 | 96.0% → 96.6% |
| 97–100% | 522 | 98.0% → 95.2% | 40 | 97.4% → 97.5% | 223 | 97.8% → 98.2% |

_Intervalele de sus au putine meciuri pe 30 zile: o singura nereusita misca mult procentul. NOU e pe un esantion mai mic (doar de la lansare)._

---
_Raport generat automat de scripts/status-report.js (read-only). Nu contine cote, chei sau parole._
