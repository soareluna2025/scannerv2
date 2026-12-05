# AlohaScan — raport de stare

Generat: 2026-12-05 18:10:01 UTC · commit: f5d462e

## 1. Stare aplicatie

- PM2 alohascan: **online** · uptime 2.8 h · restarturi 98 · memorie 106 MB (limita 1200)
- Disc: 38G folosit din 61G (65%)
- RAM: 506 MB folosit din 1957 MB; liber 332 MB
- Baza de date: 7581 MB

**Cron-uri (ultima rulare din cron_logs)**

| job | ultima rulare (UTC) | varsta | status | erori 24h |
|---|---|---|---|---|
| auto-predict | 2026-12-05 11:02 | 7.1 h | ok | 0 |
| backfill-players | 2026-12-05 11:02 | 7.1 h | ok | 0 |
| build-elo | 2026-12-05 04:00 | 14.2 h | ok | 0 |
| build-ml-features | 2026-12-05 11:01 | 7.1 h | ok | 0 |
| calibrate-live | 2026-11-29 04:30 | 157.7 h | ok | 0 |
| cazarma-router | 2026-12-05 18:10 | 0.0 h | ok | 0 |
| cleanup-settings | 2026-12-01 02:00 | 112.2 h | ok | 0 |
| coach-stats | 2026-12-05 03:00 | 15.2 h | ok | 0 |
| collect-coaches | 2026-12-05 02:45 | 15.4 h | ok | 0 |
| collect-daily | 2026-12-05 11:00 | 7.2 h | ok | 0 |
| collect-finished | 2026-12-05 10:59 | 7.2 h | ok | 0 |
| collect-injuries | 2026-12-05 15:30 | 2.7 h | ok | 0 |
| collect-national-history | 2026-11-30 02:00 | 136.2 h | ok | 0 |
| collect-players-season | 2026-12-05 00:35 | 17.6 h | ok | 0 |
| collect-squads | 2026-12-05 01:06 | 17.1 h | ok | 0 |
| collect-teams-stats | 2026-12-05 10:05 | 8.1 h | ok | 0 |
| collect-top-scorers | 2026-12-05 00:02 | 18.1 h | ok | 0 |
| collect-venues | 2026-12-05 02:30 | 15.7 h | ok | 0 |
| collect-wc-qualifiers | 2026-12-05 04:15 | 13.9 h | ok | 0 |
| extract-team | 2026-12-05 11:02 | 7.1 h | ok | 0 |
| league-stats | 2026-12-05 11:00 | 7.2 h | ok | 0 |
| learning-analysis | 2026-12-05 11:01 | 7.1 h | ok | 0 |
| optimize-db | 2026-12-05 03:45 | 14.4 h | ok | 0 |
| prematch-enrichment | 2026-12-05 18:05 | 0.1 h | ok | 0 |
| recalibrate-tables | 2026-11-29 04:00 | 158.2 h | ok | 0 |
| referee-extended | 2026-12-05 03:45 | 14.4 h | ok | 0 |
| referee-stats | 2026-12-05 11:01 | 7.1 h | ok | 0 |
| train-live | 2026-11-12 10:02 | 560.1 h | ok | 0 |
| train-model | 2026-11-12 09:55 | 560.2 h | ok | 0 |
| update-results | 2026-12-05 11:01 | 7.1 h | success | 0 |

_Doar job-urile care scriu in cron_logs apar aici. Cele Python/node din crontab (lambda_v2, daily_picks, polymarket-sync) se vad in loguri, mai jos._

**Ultimele erori din cron_logs (24h)**

- niciuna

**Loguri (ultimele linii cu eroare, per fisier)**

- `lambda-v2.log` (modificat 0.8 h in urma, 10 KB): fara erori in ultimele 400 linii
- `daily-picks.log` (modificat 0.0 h in urma, 16905 KB): fara erori in ultimele 400 linii
- `polymarket-sync.log` (modificat 0.2 h in urma, 6492 KB): 
  - tag Soccer eroare: HTTP 422
  - tag Soccer eroare: HTTP 422
  - tag Soccer eroare: HTTP 422
  - tag Soccer eroare: HTTP 422
- `cron.log` (modificat 0.0 h in urma, 8239 KB): fara erori in ultimele 400 linii
- `calibrate.log` (modificat 12.2 h in urma, 3279 KB): fara erori in ultimele 400 linii
- `uefa-coef.log` (modificat 36.2 h in urma, 10 KB): 
  -     Error: connect ECONNREFUSED ::1:5432
  -         at createConnectionError (node:net:1652:14)
  -     Error: connect ECONNREFUSED 127.0.0.1:5432
  -         at createConnectionError (node:net:1652:14)

## 2. Date si API

- Apeluri API de backfill azi: 886 (limita backfill setata: 300000; plan total 300.000/zi). _Consumul total (scanner + cron) nu e masurat in DB._
- Meciuri in urmatoarele 48h (fara amicale): **357**
  - fara λ in predictions: 0
  - cu λ NOU (lambda_v2): 357 (100%) · restul merg pe fallback λ curat
- Meciuri "blocate" in ultimele 7 zile (NS dar ora de start trecuta de >3h, rezultat neactualizat): 947 · NS mai vechi de 7 zile (istoric nefinalizat): 14131
- ANOMALIE date: meciuri FT cu data in viitor in fixtures: 0
- Total in tabela fixtures: 16187
- fixtures_history: 438507 meciuri FT, ultimul din 2027-05-22
- ANOMALIE date: meciuri FT cu data in viitor in fixtures_history: 1
- lambda_v2: 1463 randuri, ultima actualizare 2026-12-05 17:20 UTC, versiune poisson-elo-2026-12-01
- Alerte salvate in ultimele 24h: 522 _(starea Telegram nu e urmarita in DB)_

## 3. Calitatea modelelor (meciuri terminate, fara amicale)

Brier: mai mic = mai bine. Goluri independente Poisson. Bias = λ total prezis − goluri reale medii (pozitiv = λ prea mare).
**NOU** exista doar pentru meciurile pentru care lambda_v2 a fost scris inainte de start (de la lansare incolo) — comparatia NOU e facuta pe ACELEASI meciuri ca ORIG/CURAT.

Meciuri terminate cu λ pre-meci inghetat (30 zile): **3541** · dintre ele cu λ NOU: **329**

**Ultimele 7 zile** — toate meciurile (ORIG vs CURAT)

| model | n | Brier Over 0.5 | Brier Over 1.5 | Brier Over 2.5 | Brier BTTS | bias λ total |
|---|---|---|---|---|---|---|
| ORIG | 714 | 0.0723 | 0.1863 | 0.2385 | 0.2475 | 0.212 |
| CURAT | 714 | 0.0727 | 0.1828 | 0.2373 | 0.2441 | 0.073 |

**Ultimele 7 zile** — doar meciurile cu λ NOU (aceleasi meciuri pentru toate 3)

| model | n | Brier Over 0.5 | Brier Over 1.5 | Brier Over 2.5 | Brier BTTS | bias λ total |
|---|---|---|---|---|---|---|
| ORIG | 329 | 0.0682 | 0.1845 | 0.2331 | 0.2480 | 0.367 |
| CURAT | 329 | 0.0690 | 0.1854 | 0.2341 | 0.2460 | 0.154 |
| NOU | 329 | 0.0694 | 0.1855 | 0.2292 | 0.2433 | 0.107 |

**Ultimele 30 zile** — toate meciurile (ORIG vs CURAT)

| model | n | Brier Over 0.5 | Brier Over 1.5 | Brier Over 2.5 | Brier BTTS | bias λ total |
|---|---|---|---|---|---|---|
| ORIG | 3541 | 0.0624 | 0.1887 | 0.2502 | 0.2602 | 0.271 |
| CURAT | 3541 | 0.0623 | 0.1839 | 0.2434 | 0.2513 | 0.110 |

**Ultimele 30 zile** — doar meciurile cu λ NOU (aceleasi meciuri pentru toate 3)

| model | n | Brier Over 0.5 | Brier Over 1.5 | Brier Over 2.5 | Brier BTTS | bias λ total |
|---|---|---|---|---|---|---|
| ORIG | 329 | 0.0682 | 0.1845 | 0.2331 | 0.2480 | 0.367 |
| CURAT | 329 | 0.0690 | 0.1854 | 0.2341 | 0.2460 | 0.154 |
| NOU | 329 | 0.0694 | 0.1855 | 0.2292 | 0.2433 | 0.107 |

**Pe zi (ultimele 14 zile) — Brier Over 0.5 / 1.5 si bias λ total, ORIG vs CURAT**

| zi | n | O0.5 orig | O0.5 curat | O1.5 orig | O1.5 curat | bias orig | bias curat | goluri/meci real |
|---|---|---|---|---|---|---|---|---|
| 2026-11-21 | 56 | 0.0718 | 0.0780 | 0.2007 | 0.2131 | 0.39 | 0.41 | 2.36 |
| 2026-11-22 | 236 | 0.0679 | 0.0693 | 0.2128 | 0.2093 | 0.31 | 0.15 | 2.74 |
| 2026-11-23 | 57 | 0.0643 | 0.0642 | 0.1791 | 0.1668 | 0.35 | 0.23 | 2.63 |
| 2026-11-24 | 67 | 0.0311 | 0.0293 | 0.2089 | 0.1900 | 0.37 | 0.16 | 2.76 |
| 2026-11-25 | 87 | 0.0744 | 0.0741 | 0.1880 | 0.1902 | 0.48 | 0.36 | 2.52 |
| 2026-11-26 | 67 | 0.0576 | 0.0564 | 0.1379 | 0.1318 | -0.16 | -0.31 | 3.19 |
| 2026-11-27 | 101 | 0.0625 | 0.0632 | 0.1865 | 0.1842 | 0.49 | 0.24 | 2.69 |
| 2026-11-28 | 353 | 0.0511 | 0.0506 | 0.1766 | 0.1726 | 0.11 | -0.07 | 2.97 |
| 2026-11-29 | 273 | 0.0669 | 0.0649 | 0.1863 | 0.1777 | -0.00 | -0.07 | 2.90 |
| 2026-11-30 | 47 | 0.1206 | 0.1283 | 0.1956 | 0.1861 | 0.40 | 0.35 | 2.45 |
| 2026-12-01 | 59 | 0.0483 | 0.0476 | 0.1856 | 0.1845 | 0.27 | -0.08 | 3.08 |
| 2026-12-02 | 79 | 0.0428 | 0.0457 | 0.1290 | 0.1367 | 0.45 | 0.12 | 2.87 |
| 2026-12-03 | 62 | 0.0350 | 0.0327 | 0.1697 | 0.1598 | 0.31 | 0.05 | 2.90 |
| 2026-12-04 | 105 | 0.1110 | 0.1112 | 0.2170 | 0.2185 | 0.36 | 0.27 | 2.57 |
| 2026-12-05 | 31 | 0.0771 | 0.0841 | 0.2501 | 0.2550 | 0.42 | 0.39 | 2.42 |

**Calibrare Over 0.5 (30 zile): probabilitate prezisa vs frecventa reala**

| interval P(Over 0.5) | ORIG n | prezis → real | CURAT n | prezis → real | NOU n | prezis → real |
|---|---|---|---|---|---|---|
| 0–85% | 238 | 80.2% → 84.9% | 5 | 83.6% → 100.0% | 14 | 82.3% → 85.7% |
| 85–92% | 803 | 89.3% → 90.3% | 506 | 90.5% → 87.0% | 87 | 89.8% → 92.0% |
| 92–95% | 835 | 93.6% → 93.3% | 1790 | 93.7% → 93.0% | 103 | 93.7% → 85.4% |
| 95–97% | 821 | 96.1% → 95.0% | 1144 | 95.8% → 95.7% | 82 | 96.0% → 100.0% |
| 97–100% | 844 | 98.1% → 96.6% | 96 | 97.8% → 100.0% | 43 | 97.9% → 97.7% |

_Intervalele de sus au putine meciuri pe 30 zile: o singura nereusita misca mult procentul. NOU e pe un esantion mai mic (doar de la lansare)._

---
_Raport generat automat de scripts/status-report.js (read-only). Nu contine cote, chei sau parole._
