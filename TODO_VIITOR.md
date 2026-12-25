# TODO VIITOR — lucruri de urmărit și decis (AlohaScan V2)

> Ultima actualizare: 06.12.2026 (după-amiază). Fișierul e cu pointer din `CLAUDE.md`. Se actualizează la fiecare bifare/decizie.
> Regulă: nimic de aici nu se aplică în producție fără „da, push" de la Vlad și fără discuție prealabilă.

---

## ⭐ PRIORITĂȚI — în ordine cronologică (bifează când e făcut)

1. [x] **06.12.2026 — `teams_stats`** (cron zilnic 07:00): verificat 06.12 la 15:11 — OK, vârstă 8,2h (= rulat la 07:00 CET), 283 rânduri în 24h, 24 tabele OK / 0 probleme. (Pragul „sub ~2h” era valabil doar imediat după 07:00.)
2. [x] **06.12.2026 — `injuries`** (cron 07:30 și 16:30 CET): verificat 06.12 — 321 rânduri, 42 meciuri în 24h, `ultima` 06:30:49 UTC = 07:30:49 CET (baza afișează UTC, serverul e pe CET). Atenție: fereastra de 24h include și rularea de 16:30 din ziua precedentă.
3. [x] **06.12.2026 — prima comparație NGP** (402 meciuri, 29.544 observații de la minutul 11): practic egalitate card vs tabel, vezi secțiunea 1. Comparația zilnică nu mai e necesară.
4. [ ] **Decizia NGP — în curs:** de rulat pe VPS `cd /root/scannerv2 && git pull -q && python3 ml/ngp_raw_calibration.py` (calibrare izotonică brut→real, pe faze, test out-of-sample temporal cu IC95); apoi discuție. Fără „da, push” aplicația rămâne neschimbată.
5. [x] **25.12.2026 — testul pe viitor pentru λ v2: TRECUT** (2.335 meciuri de la 01.12). Brier aplicație → λ v2: Over 1.5 0,1869→0,1833, Over 2.5 0,2430→0,2351, GG 0,2536→0,2483, 1X2 0,6284→0,5990; toate cu IC95 fără 0. Pe săptămâni (tabelul scriptului compară V2+cal) avantajul e pozitiv în toate cele 4. Corecția V2+cal nu aduce câștig real (doar GG 0,2464), deci nu o folosim. Afișarea din Pre-meci e deja pe λ v2 (0e6a5c7, 077ca41). Scorul de încredere, TOP PICK și ML rămân pe λ clasic — decizie separată.
6. [ ] **~02.01.2027 — măsurătoarea `injuries`** (3–4 săptămâni de date): secțiunea 2.

7. [x] **Rezolvat 25.12, instalat (0e6a5c7)** — baza de date e corectă (suma 99–101 la 10.403 meciuri: `collect-daily` salvează formula simplă, `enrich.js` nu salvează 1/X/2); λ v2 bate cartonașul (Brier 0,601 vs 0,621), deci cartonașul arată λ v2. Rămâne pentru ML: antrenarea primește 1/X/2 din bază, predicția live (`predictAllMarkets`) pe cel ajustat cu ELO. Nota inițială: **1/X/2 nu dă 100% pe server** (notat 25.12 la cererea lui Vlad). Cauza: `api/enrich.js` ajustează după Poisson doar `homeWin` (amestec ELO, arbitru), fără `draw`/`awayWin` → suma 103–104.
   Făcut 25.12: doar AFIȘAREA e corectată (`p1x2` în `app-state.js`: „1” rămâne, X și 2 împart restul). De decis: (a) corecția și pe server — schimbă intrările ML și datele salvate, deci întâi măsurătoare Brier before/after, out-of-sample;
   (b) cartonașul (formula veche + ELO) și detaliile meciului (λ v2) arată 1/X/2 diferite — alegem o singură sursă; (c) de verificat dacă asta explică observația din 2b, că λ clasic brut bate 1X2 din aplicație.
8. [ ] **26.12.2026 — ISTORIC / calibrare** (notat 25.12 la cererea lui Vlad, din capturile lui și ieșirile de pe server).
   (a) [x — instalat 25.12, 23f83cd] **`api/cron/calibrate-live.js` numără greșit 0–0**: un meci fără evenimente în `match_events` are 0 goluri la orice minut, deci intră la „0–0” chiar dacă s-a terminat 3–1. Semn: 0–0 la 61–75' → Over 1.5 „76%” (N=14.723 din max. 20.000), egal cu 0–15' (77%).
   Reparația: se sar meciurile la care numărul golurilor din evenimente ≠ scorul final; scorul la minut după `team_id`, nu împărțit proporțional; `ORDER BY match_date DESC` înainte de `LIMIT`; de adăugat over05.
   Unde se vede acum: ecranul meciului LIVE (`liveCalibrate`, `calcPatternAdjusted`) la scor 0–0. Doar afișare, NU scoring. De verificat și cine mai citește tabela (`api/ml-predict.js`, `ml/calibrate.py`).
   (b) [x — măsurat 25.12 pe 2.443 de meciuri: tabela copiată nu e folosită de nicio pagină, iar procentul afișat, din λ v2, e corect; nu schimbăm nimic] **Over 0.5 e copia lui Over 1.5** (`recalibrate-tables.js`: `goals_total_0.5` pe `over15_prob`/`over15`) → calibrare reală pe Over 0.5.
   (c) Calibrare 24.12 (12.040 predicții), model → real: Over 1.5 (Brier 0,182): 60–70→71, 70–80→76, 80–90→81 = bun. Over 2.5 (0,246): 60–70→59, 70–80→65, 80–90→72 = exagerează. GG (0,253): 60–70→57, 70–80→58 = nu separă meciurile.
   Pe ligi, Over 1.5: goluri multe 0,136 / medii 0,182 / puține 0,240 (acolo 80–90 → 68).
   (d) λ v2 vs Over 0.5, meciuri din 01.12 (total/0–0): <2.0 202/22; 2.0–2.49 644/58; 2.5–2.89 696/58; 2.9–3.29 497/22; 3.3+ 402/8. Adică λ≥2.9: 899/30 (3,3%), sub 2.9: 1.542/138 (8,9%). Pragul 2.9 rămâne.
   (e) De rulat: șansa de gol când e încă 0–0 la minutul 15…60, pe λ (prag ~89% pentru cumpărat la 88c și vândut la 99c).

9. [ ] **Autogolurile în modelele ML** (găsit 25.12.2026, `scripts/measure-live-history.mjs`): în `match_events`, autogolul e scris la echipa care PRIMEȘTE golul (5.342 meciuri din 5.342). `ml/train_live_v2.py` (`_goal_side`) și `ml/train_model.py` (golurile din repriza 1) îl trec la adversar, deci scorul la minut e greșit la meciurile cu autogol.
   De verificat și în `ml/build-ml-features` / alte scripturi. Întâi măsurătoare Brier before/after, out-of-sample, apoi acordul lui Vlad.

Mai târziu, fără dată: dispecerul cron → `items_processed` (secțiunea 4), cele 2 rânduri false din `fixtures_history` (doar dacă se repetă), probabilitățile 1X2 din aplicație (λ clasic brut le bate — de investigat), verificatorul de tabele zilnic din cron.

---

## 1. NGP — test card vs tabel încheiat 06.12 (egalitate); calibrare învățată în curs
**Ce e:** cardul NEXT GOAL (formula veche cu decădere în timp) vs tabelul empiric (`api/data/ngp-table.json`, `ngpFromTable()`),
comparate în jurnalul `ngp_shadow` (flag `FEATURE_NGP_TABLE_LOG=true`, scris în `.env` la fiecare deploy).
**Perioadă:** planificat zilnic până pe ~19.12.2026; la 06.12.2026 s-au atins 402 meciuri, comparația corectă (de la minutul 11) arată egalitate, deci testul zilnic nu mai e necesar (jurnalul continuă să colecteze).

**Comanda de comparație (VPS, citește doar) — atenție: adaugă `AND n.minute>=11` în WHERE, minutele 1–10 nu sunt comparabile (vezi corecția de mai jos):**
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
~~Concluzie provizorie (05.12): tabelul câștigă clar la 0–29.~~ **CORECTATĂ 06.12.2026** — comparația 0–29 era nedreaptă: cardul nu afișează nimic în minutele 1–9 (`f.mn < 10 → ng = 0`, dar jurnalul înregistra acel 0), iar la minutul 10 jurnalul prinde valoarea 5 (smoothing-ul ±5 pornește de la 0 și ajunge la valoarea reală în cel mult un minut, deoarece se aplică la fiecare scanare, nu la fiecare minut). Comparația corectă începe de la **minutul 11** (comanda de mai sus trebuie rulată cu `AND n.minute>=11`).

**Rezultate 06.12.2026 (402 meciuri, 29.544 observații, minutele 11–85):**
| Fază | Real | Card | Tabel | Brier card | Brier tabel |
|---|---|---|---|---|---|
| 11–19 | 86,0% | 82,3% | 90,5% | 0,1231 | 0,1223 |
| 20–29 | 83,6% | 82,1% | 88,1% | 0,1379 | 0,1386 |
| 30–59 | 72,7% | 77,8% | 78,7% | 0,1994 | 0,1977 |
| 60–74 | 54,4% | 59,6% | 58,8% | 0,2544 | 0,2471 |
| 75–85 | 36,0% | 33,1% | 39,4% | 0,2316 | 0,2293 |
| Total | 66,7% | 68,7% | 71,6% | 0,1978 | 0,1953 |
Egalitate practică (tabelul −0,0025 Brier total, în zona zgomotului; ~75 de observații corelate pe meci). Cardul e mai bine calibrat în total (+2,0 puncte vs +4,9 la tabel); ambele supraestimează ~5 puncte la minutele 30–74.

**Cardul are semnal real** (30–59, pe grupe de valori afișate): card 45,5 → real 58,6; 55,6 → 61,8; 65,3 → 65,2; 75,0 → 69,0; 82,1 → 75,9 (monoton). Tabelul stă între 67% și 81% în toate grupele, deci nu separă meciurile (nu folosește datele live ale meciului). **Nu înlocuim cardul cu tabelul.**

**Problema reală a cardului:** `calibrateNgp` (pass-through <80, compresie 80–90, plafon 83) aplatizează partea de sus. Pe valoarea BRUTĂ (30–59): <60 → real 60,2%; 60–69 → 65,2%; 70–79 → 69,0%; 80–89 → 72,7%; 90–94 → 78,7%; 95+ → 83,3% — dar toate de la 80 în sus se afișează 81–83. În plus, formula brută e supraîncrezătoare (brut 96 → real 83; brut 85 → real 73). Aproape două treimi din observațiile 30–59 (7578 din 11795) cad în grupa 80–83.

**Plan NGP (în ordine):**
1. Calibrare învățată brut→real, pe faze, monotonă, fără plafon (`ml/ngp_raw_calibration.py`, read-only); câștig estimat ~0,004 Brier la 30–59 (~2%) + separare vizibilă. Promovare doar cu flag, după „da, push”.
2. Model cu informație nouă (scor, cartonașe roșii, λ v2 pe echipe, rata ligii; țintă și „gol în următoarele 15 min”), antrenat pe istoric (match_events), validat temporal; în paralel salvăm vectorul complet pe minut (șuturi, pe poartă, xG, atacuri periculoase) ca să putem adăuga datele live.
3. Model combinat (valoare brută + informație nouă), comparat out-of-sample cu pasul 1.

**Alerta `HIGH_NGP` (nu există Telegram):** `api/telegram.js` nu există în repo, `telegram_ok` e mereu FALSE. Există însă alerta internă din `scanner.js` — dacă NGP > prag (`resolveThreshold('NGP', …, 70, …)`) se salvează în `alerts` și `signal_observations`, iar `resolveNGPOutcomes` stabilește WIN/LOSS. Orice schimbare de scară a NGP (mapare nouă) cere regândirea pragului 70 pe faze, ca să nu inunde `alerts` și să nu strice statisticile WIN/LOSS.

**Criterii pentru orice promovare:**
1. Maparea/modelul nou bate cardul actual pe jumătatea de test (out-of-sample temporal), cu IC95 care nu conține 0, în fazele 30–85 și nu doar în medie.
2. Pragul `HIGH_NGP` (70) regândit pe faze pentru noua scară.
3. Minutele 86–90 (tabelul nu le acoperă) — se decide separat ce afișează cardul acolo.
4. Promovare în pas separat, cu flag (rollback ușor), după „da, push”. Până atunci aplicația rămâne neschimbată.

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
