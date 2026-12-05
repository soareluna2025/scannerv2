# TODO VIITOR — lucruri de urmărit și decis (AlohaScan V2)

> Ultima actualizare: 05.12.2026 (seara). Fișierul e cu pointer din `CLAUDE.md`. Se actualizează la fiecare bifare/decizie.
> Regulă: nimic de aici nu se aplică în producție fără „da, push" de la Vlad și fără discuție prealabilă.

---

## ⭐ PRIORITĂȚI — în ordine cronologică (bifează când e făcut)

1. [ ] **Duminică 06.12.2026, după 07:00 — `teams_stats`** (cron zilnic nou): `cd /root/scannerv2 && bash scripts/table-freshness.sh | grep -E "teams_stats|REZUMAT"` → vârstă sub ~2h. Dacă nu: `pm2 logs alohascan --lines 2000 --nostream | grep -i teams-stats`.
2. [ ] **06.12.2026, după 07:30 — `injuries`** (cron nou 07:30 și 16:30): comanda din secțiunea 3 → `ultima` de după 07:30, câteva sute de rânduri noi.
3. [ ] **06.12.2026 — prima rulare zilnică a comparației NGP** (comanda din secțiunea 1); apoi zilnic până pe ~19.12.2026.
4. [ ] **~19.12.2026 — decizia NGP** (≥200–300 de meciuri): criteriile din secțiunea 1; fără ele aplicația rămâne neschimbată.
5. [ ] **~19–26.12.2026 (la 2–3 săptămâni) — testul pe viitor pentru λ v2:** `cd /root/scannerv2 && git pull -q && python3 ml/lambda_v2_forward.py` (refuză singur sub 300 de meciuri). Rezultatele de pornire sunt în secțiunea 2b. Doar după el discutăm λ v2 în backend/scoring.
6. [ ] **~02.01.2027 — măsurătoarea `injuries`** (3–4 săptămâni de date): secțiunea 2.

Mai târziu, fără dată: dispecerul cron → `items_processed` (secțiunea 4), cele 2 rânduri false din `fixtures_history` (doar dacă se repetă), probabilitățile 1X2 din aplicație (λ clasic brut le bate — de investigat), verificatorul de tabele zilnic din cron.

---

## 1. NGP — verificare ZILNICĂ 1–2 săptămâni, apoi decizie de promovare
**Ce e:** cardul NEXT GOAL (formula veche cu decădere în timp) vs tabelul empiric (`api/data/ngp-table.json`, `ngpFromTable()`),
comparate în jurnalul `ngp_shadow` (flag `FEATURE_NGP_TABLE_LOG=true`, scris în `.env` la fiecare deploy).
**Perioadă:** zilnic de la 06.12.2026 până pe ~19.12.2026 (sau până la ~300 de meciuri evaluate), apoi decizia.

**Comanda zilnică (VPS, citește doar):**
`sudo -u postgres psql -X -P pager=off -d elefant -c "WITH s AS (SELECT n.fixture_id, n.minute, n.ng_prod/100.0 AS p, n.ng_table/100.0 AS t, (CASE WHEN h.home_goals+h.away_goals > n.goals_total THEN 1 ELSE 0 END) AS r FROM ngp_shadow n JOIN fixtures_history h ON h.fixture_id=n.fixture_id WHERE h.status_short IN ('FT','AET','PEN') AND n.ng_table IS NOT NULL AND n.ng_prod IS NOT NULL AND n.goals_total IS NOT NULL) SELECT CASE WHEN minute<30 THEN '1) 0-29' WHEN minute<60 THEN '2) 30-59' WHEN minute<75 THEN '3) 60-74' WHEN minute<=85 THEN '4) 75-85' ELSE '5) 86+' END AS faza, count(DISTINCT fixture_id) AS meciuri, count(*) AS n, round(avg(r)*100,1) AS real_pct, round(avg(p)*100,1) AS card_pct, round(avg(t)*100,1) AS tabel_pct, round(avg((p-r)^2)::numeric,4) AS brier_card, round(avg((t-r)^2)::numeric,4) AS brier_tabel FROM s GROUP BY ROLLUP(1) ORDER BY 1"`
(real = scor final > goluri la momentul observației; verificat 05.12 cu `match_events`: diferă doar 0,9%.)

**Situația de pornire (05.12.2026, 136 meciuri, 10.923 observații):**
| Fază | Real | Card | Tabel | Brier card | Brier tabel |
|---|---|---|---|---|---|
| 0–29 | 86,1% | 54,3% | 90,8% | 0,3908 | 0,1196 |
| 30–59 | 74,0% | 78,2% | 79,4% | 0,1950 | 0,1895 |
| 60–74 | 54,9% | 60,9% | 59,6% | 0,2596 | 0,2474 |
| 75–85 | 33,6% | 34,0% | 40,0% | 0,2335 | 0,2283 |
| Total | 69,4% | 61,2% | 74,5% | 0,2778 | 0,1812 |
Concluzie provizorie: tabelul câștigă clar la 0–29 (cardul subestimează masiv), puțin în rest; tabelul supraestimează ~5 puncte peste tot.

**Criterii de promovare (toate):**
1. ≥ 200–300 de meciuri evaluate, tabelul mai bun la Brier și în fazele 30–85, nu doar la 0–29.
2. Supraestimarea de ~5 puncte corectată (calibrare fitată pe jumătate din date, verificată pe cealaltă jumătate — out-of-sample temporal).
3. **Pragul alertei Telegram (70) regândit pe faze** — tabelul dă ~90% la început și ar declanșa alerte la aproape fiecare meci.
4. Minutele 86–90: tabelul nu le acoperă (null) — se decide separat ce afișează cardul acolo.
5. Promovare în pas separat, cu flag (rollback ușor), după „da, push". Până atunci aplicația rămâne neschimbată.

---

## 2. Jucători indisponibili (`injuries`) — colectare în curs, măsurătoare peste 3–4 săptămâni
**Stare:** reactivat 05.12.2026. Cron `collect-injuries` la 07:30 și 16:30 (meciurile din următoarele 24h, 1 apel/meci, throttle 6h);
și la deschiderea analizei unui meci (`enrich.js`). Prima rulare: 311 meciuri, 318 jucători, 45 de meciuri cu indisponibili.
**Doar colectare** — scoringul principal NU o folosește (`getInjuries` direct din API, cache 30 min). `generator.js`/`simulate.js` o citesc pentru numărul de accidentați.

**De făcut:**
- Zilnic (câteva zile): `injuries` primește rânduri noi după 07:30/16:30 (vezi comanda de la „Verificări rapide").
- **~02.01.2027** (3–4 săptămâni de date): măsurăm — la meciurile cu mulți indisponibili la o echipă, scad golurile / Over 1.5 / GG? Comparat pe același tip de meci fără indisponibili, pe ligi comparabile.
- Dacă efectul e real: discuție dacă intră ca factor (nu înainte de măsurătoare). Dacă nu: rămâne doar informativ.
- Înainte de orice intrare în scoring: citit exact ce fac `generator.js:109` și `simulate.js:155` cu numărul.

---

## 2b. λ v2 în backend și scoring — DE DISCUTAT (nu implementat)
**Stare 05.12.2026:** toate cartonașele (Ponturi, Live, Polymarket, Pre-meci, Favorite) afișează EXCLUSIV λ v2 (`lambda_v2`, via `/api/pre-lambda` câmpul `v2`);
fără v2 nu se afișează nimic. Backend-ul și scoring-ul folosesc în continuare λ clasic (`predictions.lambda_*`, `calcPoisson6x6`, confidence).
**Rezultate 05.12.2026 (backtest, doar citire):** `ml/lambda_static_v2.py` (2910 meciuri test): v2 deviance 1,1745 vs clasic 1,2967 / curat 1,2334; Brier v2 vs clasic:
Over 1.5 −3,2%, Over 2.5 −4,5%, GG −4,4%, 1X2 −3,2%, Over 0.5 ~0; λ clasic supraestimează cu +0,31 goluri/meci. `ml/lambda_v2_vs_shipped.py` (2721 meciuri): v2 calibrat vs probabilitățile
AFIȘATE de aplicație: Over 1.5 −1,6% (IC95 abia peste 0), Over 2.5 −3,3%, GG −2,4%, 1X2 −3,7% — toate semnificative; media aplicație+v2 câștigă aproape la fel, cu IC mai îngust.
Observație de investigat separat: pe 1X2, λ clasic BRUT bate probabilitățile afișate de aplicație (cu 0,0066) — ceva din calculul 1X2 din aplicație le înrăutățește.
**Pasul următor (test pe viitor, fără modificări în aplicație):** `ml/lambda_v2_forward.py` folosește λ v2 ÎNGHEȚAT din `lambda_v2` (colectat din 01.12.2026) pe meciuri terminate ulterior;
rulează-l la ~2–3 săptămâni (când are ≥ ~1000–3000 de meciuri): `cd /root/scannerv2 && git pull -q && python3 ml/lambda_v2_forward.py`. Se uită la IC95 și la stabilitatea pe săptămâni.
Doar după asta: ce intră în backend (înlocuire / medie / doar anumite piețe), recalibrarea pragurilor, atingerea codului intangibil.

**De discutat înainte de orice schimbare:** ar îmbunătăți λ v2 scoring-ul/piețele, sau nu? Măsurat before/after pe Brier, out-of-sample temporal (regula ML din `CLAUDE.md`);
`lambda_v2` e înghețat la startul meciului, acoperă 100% din meciurile următoarelor 3 zile (verificat 05.12). Formulele lambda Poisson sunt cod INTANGIBIL (`CLAUDE.md`) —
orice atingere doar după decizie explicită. Rămase pe λ clasic (nu cartonașe): fereastra de detaliu a meciului (λ total/gazdă/oaspete, „λ calibrat") și calculele interne.

---

## 3. Verificări rapide (VPS)
- `teams_stats` zilnic automat (cron 07:00): `cd /root/scannerv2 && bash scripts/table-freshness.sh | grep -E "teams_stats|REZUMAT"` — vârstă sub ~2h după 07:00. De confirmat prima dată pe 06.12.
- `injuries`: `sudo -u postgres psql -X -P pager=off -d elefant -c "SELECT count(*) AS randuri, count(DISTINCT fixture_id) AS meciuri, max(created_at)::timestamp(0) AS ultima FROM injuries WHERE created_at > now() - interval '24 hours'"` — `ultima` de după 07:30. De confirmat pe 06.12.
- Erori de scriere: `pm2 logs alohascan --lines 2000 --nostream | grep WRITE-FAIL | tail -30` (05.12: zero linii).
- Toate tabelele: Admin → cardul „Tabele" → VERIFICĂ ACUM (05.12: 24 OK, 0 probleme).

---

## 4. Alte puncte deschise (fără urgență)
- **fixtures_history — 2 rânduri false** (FT cu dată în viitor): 1565656 (Shakhtar–Livyi Bereh, API: NS 22.05.2027) și 1646489 (Fortuna Mfou–Bamboutos, API: SUSP). Cauză probabilă: furnizorul trimite uneori FT fals în ligi mici, apoi îl retrage; codul nu verifică data. Vlad a decis să le lase deocamdată. Dacă se repetă: protecție în `scanner.js` (`saveFormStats`) și `referee-stats.js` (FT doar dacă data ≤ acum) + alertă în cardul Tabele + DELETE pe fixture_id + recalculat `form_stats` pentru cele 4 echipe.
- Verificatorul de tabele rulat zilnic din cron + alertă (după ce pragurile se stabilizează).
- `AET`/`PEN` lipsesc din `fixtures_history` (se salvează doar FT).
- ID-uri de ligă duplicate (Serbia 287/393, 380/499, Hong Kong); MLS Next Pro fără niciun 0–0.
- `scripts/create-tables.sql` rămas în urmă față de baza reală (ex. `match_snapshots` fără `updated_at`); `scripts/status-report.js:148` folosește `match_snapshots.updated_at`.
- Excluderea ligilor cu risc 0–0 din Ponturi: rămâne OFF (`enabled:false` în `public/over05_exclusions.json`) până decide Vlad.
- **Numărul de elemente procesate în `cron_logs` (decis „altădată", 05.12.2026):** `items_processed` e gol la toate joburile, pentru că
  `logCron` din joburile de colectare e un schelet gol (`Promise.resolve(/* cron_logs → dispecer */)`), iar dispecerul din `server.js` scrie doar
  `ok`/`error` după codul HTTP. Propunere: o singură schimbare în dispecer — citește numărul principal din răspunsul JSON al jobului
  (`upserted`, `inserted`, `saved`, `scorers`, `teams`, `fetched` etc.) și îl scrie în `items_processed`; statusul rămâne ok/error. Se aplică tuturor
  joburilor fără să le modificăm logica. De testat cu răspunsuri simulate; după deploy, verificat o rulare. Atinge dispecerul tuturor cron-urilor.
- **Loturi (`collect-squads`):** `LIMIT 300` fără ORDER BY pe echipele cu meci în 30 de zile (doar 6.12 sunt ~550 de echipe) → multe echipe nu primesc niciodată lot;
  loturile nu sunt citite în aplicație (impact mic). Un rând din `cron_logs` a lipsit pe 04.12 deși jobul a rulat (scrierea în log e fire-and-forget cu `catch` gol).
- **Cele 12 `catch`-uri goale din golgheteri/jucători/loturi/antrenori/arbitru/backfill/formații:** testate 05.12, fără dovadă de pierdere de date; `warnOnce` pe ele — prioritate mică.
  (`collect-coaches` ia doar echipele FĂRĂ antrenor, nu reîmprospătează; formațiile se salvează doar când cineva deschide meciul — așa sunt construite.)
