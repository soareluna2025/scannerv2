# AlohaScan — raport de stare

Generat: 2026-12-12 06:10:02 UTC · commit: b18fc68

## 1. Stare aplicatie

- PM2 alohascan: **online** · uptime 22.4 h · restarturi 105 · memorie 79 MB (limita 1200)
- Disc: 42G folosit din 61G (73%)
- RAM: 496 MB folosit din 1957 MB; liber 746 MB
- Baza de date: 7915 MB

**Cron-uri (ultima rulare din cron_logs)**

| job | ultima rulare (UTC) | varsta | status | erori 24h |
|---|---|---|---|---|
| auto-predict | 2026-12-11 23:32 | 6.6 h | ok | 0 |
| backfill-players | 2026-12-11 13:57 | 16.2 h | ok | 0 |
| build-elo | 2026-12-12 04:00 | 2.2 h | ok | 0 |
| build-ml-features | 2026-12-12 04:00 | 2.2 h | ok | 0 |
| calibrate-live | 2026-12-08 00:38 | 101.5 h | ok | 0 |
| cazarma-router | 2026-12-12 06:10 | 0.0 h | ok | 0 |
| cleanup-settings | 2026-12-01 02:00 | 268.2 h | ok | 0 |
| coach-stats | 2026-12-12 03:00 | 3.2 h | ok | 0 |
| collect-coaches | 2026-12-12 02:45 | 3.4 h | ok | 0 |
| collect-daily | 2026-12-12 05:00 | 1.2 h | ok | 0 |
| collect-finished | 2026-12-11 22:02 | 8.1 h | ok | 0 |
| collect-injuries | 2026-12-11 15:30 | 14.7 h | ok | 0 |
| collect-national-history | 2026-12-07 02:00 | 124.2 h | ok | 0 |
| collect-players-season | 2026-12-12 00:35 | 5.6 h | ok | 0 |
| collect-squads | 2026-12-12 01:06 | 5.1 h | ok | 0 |
| collect-teams-stats | 2026-12-12 06:03 | 0.1 h | ok | 0 |
| collect-top-scorers | 2026-12-12 00:02 | 6.1 h | ok | 0 |
| collect-venues | 2026-12-12 02:30 | 3.7 h | ok | 0 |
| collect-wc-qualifiers | 2026-12-12 04:15 | 1.9 h | ok | 0 |
| extract-team | 2026-12-11 13:57 | 16.2 h | ok | 0 |
| league-stats | 2026-12-12 03:00 | 3.2 h | ok | 0 |
| learning-analysis | 2026-12-12 02:30 | 3.7 h | ok | 0 |
| optimize-db | 2026-12-12 03:45 | 2.4 h | ok | 0 |
| prematch-enrichment | 2026-12-12 06:05 | 0.1 h | ok | 0 |
| recalibrate-tables | 2026-12-08 00:38 | 101.5 h | ok | 0 |
| referee-extended | 2026-12-12 03:45 | 2.4 h | ok | 0 |
| referee-stats | 2026-12-12 03:30 | 2.7 h | ok | 0 |
| train-live | 2026-12-08 00:38 | 101.5 h | ok | 0 |
| train-model | 2026-12-08 00:31 | 101.6 h | ok | 0 |
| update-results | 2026-12-12 01:01 | 5.1 h | success | 0 |

_Doar job-urile care scriu in cron_logs apar aici. Cele Python/node din crontab (lambda_v2, daily_picks, polymarket-sync) se vad in loguri, mai jos._

**Ultimele erori din cron_logs (24h)**

- niciuna

**Loguri (ultimele linii cu eroare, per fisier)**

- `lambda-v2.log` (modificat 0.8 h in urma, 24 KB): fara erori in ultimele 400 linii
- `daily-picks.log` (modificat 0.2 h in urma, 17487 KB): fara erori in ultimele 400 linii
- `polymarket-sync.log` (modificat 0.2 h in urma, 8557 KB): 
  - tag Soccer eroare: HTTP 422
  - tag Soccer eroare: HTTP 422
  - tag Soccer eroare: HTTP 422
  - tag Soccer eroare: HTTP 422
- `cron.log` (modificat 0.0 h in urma, 8645 KB): fara erori in ultimele 400 linii
- `calibrate.log` (modificat 0.2 h in urma, 3462 KB): fara erori in ultimele 400 linii
- `uefa-coef.log` (modificat 24.2 h in urma, 10 KB): 
  -     Error: connect ECONNREFUSED ::1:5432
  -         at createConnectionError (node:net:1652:14)
  -     Error: connect ECONNREFUSED 127.0.0.1:5432
  -         at createConnectionError (node:net:1652:14)

## 2. Date si API

- Apeluri API de backfill azi: 101951 (limita backfill setata: 300000; plan total 300.000/zi). _Consumul total (scanner + cron) nu e masurat in DB._
- Meciuri in urmatoarele 48h (fara amicale): **471**
  - fara λ in predictions: 2
  - cu λ NOU (lambda_v2): 471 (100%) · restul merg pe fallback λ curat
- Meciuri "blocate" in ultimele 7 zile (NS dar ora de start trecuta de >3h, rezultat neactualizat): 902 · NS mai vechi de 7 zile (istoric nefinalizat): 14877
- ANOMALIE date: meciuri FT cu data in viitor in fixtures: 0
- Total in tabela fixtures: 16931
- fixtures_history: 441125 meciuri FT, ultimul din 2027-05-22
- ANOMALIE date: meciuri FT cu data in viitor in fixtures_history: 1
- lambda_v2: 2199 randuri, ultima actualizare 2026-12-12 05:20 UTC, versiune poisson-elo-2026-12-01
- Alerte salvate in ultimele 24h: 206 _(starea Telegram nu e urmarita in DB)_

## 3. Calitatea modelelor (meciuri terminate, fara amicale)

Brier: mai mic = mai bine. Goluri independente Poisson. Bias = λ total prezis − goluri reale medii (pozitiv = λ prea mare).
**NOU** exista doar pentru meciurile pentru care lambda_v2 a fost scris inainte de start (de la lansare incolo) — comparatia NOU e facuta pe ACELEASI meciuri ca ORIG/CURAT.

Meciuri terminate cu λ pre-meci inghetat (30 zile): **3435** · dintre ele cu λ NOU: **1169**

**Ultimele 7 zile** — toate meciurile (ORIG vs CURAT)

| model | n | Brier Over 0.5 | Brier Over 1.5 | Brier Over 2.5 | Brier BTTS | bias λ total |
|---|---|---|---|---|---|---|
| ORIG | 845 | 0.0688 | 0.1899 | 0.2533 | 0.2595 | 0.115 |
| CURAT | 845 | 0.0679 | 0.1842 | 0.2448 | 0.2503 | 0.006 |

**Ultimele 7 zile** — doar meciurile cu λ NOU (aceleasi meciuri pentru toate 3)

| model | n | Brier Over 0.5 | Brier Over 1.5 | Brier Over 2.5 | Brier BTTS | bias λ total |
|---|---|---|---|---|---|---|
| ORIG | 845 | 0.0688 | 0.1899 | 0.2533 | 0.2595 | 0.115 |
| CURAT | 845 | 0.0679 | 0.1842 | 0.2448 | 0.2503 | 0.006 |
| NOU | 845 | 0.0675 | 0.1829 | 0.2423 | 0.2515 | -0.109 |

**Ultimele 30 zile** — toate meciurile (ORIG vs CURAT)

| model | n | Brier Over 0.5 | Brier Over 1.5 | Brier Over 2.5 | Brier BTTS | bias λ total |
|---|---|---|---|---|---|---|
| ORIG | 3435 | 0.0651 | 0.1893 | 0.2501 | 0.2599 | 0.262 |
| CURAT | 3435 | 0.0650 | 0.1845 | 0.2432 | 0.2515 | 0.095 |

**Ultimele 30 zile** — doar meciurile cu λ NOU (aceleasi meciuri pentru toate 3)

| model | n | Brier Over 0.5 | Brier Over 1.5 | Brier Over 2.5 | Brier BTTS | bias λ total |
|---|---|---|---|---|---|---|
| ORIG | 1169 | 0.0691 | 0.1874 | 0.2469 | 0.2560 | 0.177 |
| CURAT | 1169 | 0.0686 | 0.1837 | 0.2414 | 0.2489 | 0.040 |
| NOU | 1169 | 0.0684 | 0.1829 | 0.2380 | 0.2492 | -0.054 |

**Pe zi (ultimele 14 zile) — Brier Over 0.5 / 1.5 si bias λ total, ORIG vs CURAT**

| zi | n | O0.5 orig | O0.5 curat | O1.5 orig | O1.5 curat | bias orig | bias curat | goluri/meci real |
|---|---|---|---|---|---|---|---|---|
| 2026-11-28 | 343 | 0.0503 | 0.0495 | 0.1742 | 0.1716 | 0.11 | -0.07 | 2.97 |
| 2026-11-29 | 285 | 0.0695 | 0.0681 | 0.1875 | 0.1781 | -0.01 | -0.06 | 2.87 |
| 2026-11-30 | 47 | 0.1206 | 0.1283 | 0.1956 | 0.1861 | 0.40 | 0.35 | 2.45 |
| 2026-12-01 | 59 | 0.0483 | 0.0476 | 0.1856 | 0.1845 | 0.27 | -0.08 | 3.08 |
| 2026-12-02 | 81 | 0.0418 | 0.0447 | 0.1274 | 0.1347 | 0.44 | 0.13 | 2.86 |
| 2026-12-03 | 62 | 0.0350 | 0.0327 | 0.1697 | 0.1598 | 0.31 | 0.05 | 2.90 |
| 2026-12-04 | 110 | 0.1147 | 0.1146 | 0.2156 | 0.2163 | 0.31 | 0.22 | 2.63 |
| 2026-12-05 | 290 | 0.0869 | 0.0876 | 0.1995 | 0.1945 | 0.23 | 0.14 | 2.72 |
| 2026-12-06 | 255 | 0.0745 | 0.0725 | 0.2069 | 0.1973 | 0.07 | 0.00 | 2.82 |
| 2026-12-07 | 47 | 0.0236 | 0.0225 | 0.1076 | 0.0999 | -0.50 | -0.71 | 3.66 |
| 2026-12-08 | 60 | 0.0610 | 0.0610 | 0.2102 | 0.1982 | 0.08 | 0.01 | 2.80 |
| 2026-12-09 | 48 | 0.0946 | 0.0951 | 0.1803 | 0.1832 | 0.24 | 0.12 | 2.77 |
| 2026-12-10 | 69 | 0.0407 | 0.0409 | 0.1683 | 0.1768 | -0.05 | -0.11 | 2.94 |
| 2026-12-11 | 94 | 0.0365 | 0.0330 | 0.1760 | 0.1741 | 0.28 | 0.08 | 2.84 |
| 2026-12-12 | 1 | 0.0002 | 0.0011 | 0.0046 | 0.0221 | 1.37 | 0.38 | 3.00 |

**Calibrare Over 0.5 (30 zile): probabilitate prezisa vs frecventa reala**

| interval P(Over 0.5) | ORIG n | prezis → real | CURAT n | prezis → real | NOU n | prezis → real |
|---|---|---|---|---|---|---|
| 0–85% | 236 | 80.3% → 85.2% | 3 | 83.9% → 100.0% | 51 | 82.2% → 90.2% |
| 85–92% | 760 | 89.4% → 89.1% | 490 | 90.5% → 87.1% | 348 | 89.5% → 90.5% |
| 92–95% | 807 | 93.6% → 94.1% | 1725 | 93.7% → 92.9% | 390 | 93.6% → 89.5% |
| 95–97% | 784 | 96.0% → 94.8% | 1126 | 95.8% → 94.9% | 262 | 96.0% → 97.7% |
| 97–100% | 848 | 98.1% → 95.8% | 91 | 97.9% → 100.0% | 118 | 97.8% → 98.3% |

_Intervalele de sus au putine meciuri pe 30 zile: o singura nereusita misca mult procentul. NOU e pe un esantion mai mic (doar de la lansare)._

---
_Raport generat automat de scripts/status-report.js (read-only). Nu contine cote, chei sau parole._
