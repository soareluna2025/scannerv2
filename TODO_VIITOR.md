# TODO VIITOR — ce avem de făcut (AlohaScan + Aloha-Bot)

> Ultima actualizare: 02.01.2027, 06:20. Pointer în `CLAUDE.md`.
> **Reguli (Vlad, 27.12.2026):** (1) la începutul fiecărei sesiuni Claude citește fișierul și îi amintește lui Vlad ce e scadent sau întârziat;
> (2) ce propunem și rămâne de făcut se notează aici; (3) ce s-a făcut SE ȘTERGE de aici (istoricul rămâne în `SESSION_CONTEXT.txt`).
> Nimic de aici nu intră în producție fără acordul lui Vlad.

---

## 🧭 Rămase din noaptea 01→02.01.2027 (Vlad: „vedem mai târziu cum facem cu ele”)

Gata și instalat: paza banilor (pasul 1) și tranzacțiile anulate (pasul 2); serverul botului e pe `2a2814e`. Primul pariu de după pasul 1 a mers curat (02.01, 05:16–05:19).

1. **Ramura principală a botului:** `main` e la `6197b81`, serverul la `2a2814e` (ramura `claude/pasul-2-tranzactii`, conține și pasul 1). De adus `main` la zi ÎNAINTE de pasul 3.
2. **Memoria botului pornit, de măsurat:** vârf de 732 MB pe 02.01, cu motorul pornit circa 45 de minute (oprit: circa 100 MB; serverul are 2 GB). De citit după 1–2 ore de mers; dacă tot crește, de căutat cauza.
3. **Ceasul meciurilor în AlohaScan (așteaptă „da”-ul lui Vlad):** cu GOAL API minutul rămâne uneori în urmă cu circa 2 (Wellington – Newcastle Jets, 02.01), fiindcă veștile vin neregulat și `minuteOf()` din `api/utils/goal-feed.js` mișcă minutul abia după 150 s. Propunere: minutul merge singur între vești, se corectează la fiecare veste, stă la pauză și la final, nu trece de 45 și 90; scorul nu se ghicește. De aflat și dacă Polymarket completează câmpul `elapsed` în timpul meciului.
4. **Audit, pasul 3, ecranele:** M1 lista Ponturi nu derulează în Chrome 144+ (`public/css/layout.css`, `*{overscroll-behavior:none}`); M8 inelele botului nu spun de ce nu urcă (miza e întreagă sau nu mai sunt bani neîmpărțiți); M9 Ponturi fără legătură la server arată „Niciun pont nu trece de filtre” și „Manual”.
5. **Audit, pasul 4:** M7 `install.sh` nu înnoiește copia `/usr/local/lib/aloha-mcp/aloha_mcp.py` (acum se copiază de mână, în comanda de instalare); M10 `full_audit.py` verifică reguli vechi; mesajul roșu „ORDIN RESPINS · SELL” imediat după cumpărare să plece doar dacă nu reușesc nici următoarele încercări (pe 02.01 a doua a mers, după 3 s).
6. **Audit, cele mici:** λ rotunjită diferit la margine (3,295 și 3,695); Cursa arată λ cu o zecimală; `inel.css` fără versiune nouă; la revenirea la o versiune de dinaintea treptelor botul folosește prețul unic vechi; fără script de revenire de mână; textele AlohaScan fără internet; „a trecut în Nealese” deși fereastra cu cheia a fost închisă; cod nefolosit; documente depășite (README, ALOHA_MASTER_STATE, STATUS_PROIECT, aloha-integration, CLAUDE.md).
7. **Simularea pe Polymarket (05.05.2026–01.01.2027, 14.058 meciuri, 10 $ pe pariu):** ramura `claude/an-polymarket`, date în `/tmp/an-polymarket` pe serverul AlohaScan (se pot pierde la o repornire). λ 2,5–3,3 a ieșit pe minus la prețurile încercate; niciun câștig nu trece clar de marja de noroc. Netestat ca o combinație: sub 2,0 82¢, 2,0–2,5 82¢, 2,5–3,3 50¢ (practic oprit), 3,3–3,7 90¢, de la 3,7 95¢. Se rulează doar dacă vrea Vlad.

## ⭐ ACUM — în ordinea datei

- **REGULA DUPĂ λ (INSTALATĂ 01.01.2027 în ambele aplicații, primul pariu confirmat 02.01, mai sunt de urmărit următoarele):** bot `2a2814e`; AlohaScan trimite toate meciurile live din Alese. Prețuri de pornire 70/70/70/92/94/96 (Vlad, 01.01.2027): pe decembrie λ 2,5–3 a pierdut la orice preț, 53 din 646 terminate 0–0.
- **Numele prescurtate (MK Dons, QPR, PSG…):** ramura `claude/nume-prescurtate`, așteaptă „da”-ul lui Vlad.
- **PASUL 3 (INSTALAT 31.12, de confirmat la primul pariu):** trei boți (A, B, C) în același cont, fiecare cu banii, miza și butonul lui.
- **Simulare pe decembrie** (trei boți, miză fixă 10 $, regulile de acum), pariuri/pierdute/total: λ 2,75+: 69/11/+1,56 $; 2,9+: 41/5/+14,50 $; 3,0+: 27/1/+36,04 $; 3,1+: 17/1/+24,96 $; 3,3+: 10/1/+5,08 $; orice λ: 192/44/−160,23 $.
  Vlad folosește λ minim 3,0. „Tot soldul” a dus toți trei boții la 0 $, deci miză fixă.
- **28.12 — reînnoirea API-Football (Vlad):** din 27.12, 21:00 contul e pe planul Free. După reînnoire: MoviOdds pornit la loc din admin, apoi poze cu Live și Pre-meci (fără „0 analizate”).
- **GOAL API, provizoriu până la reînnoirea API-Football (plan fix, Vlad, 28.12.2026), doar pentru meciurile Polymarket:**
  pasul 1 = GOAL + MoviOdds în AlohaScan și Pre-meci din baza noastră (pe `main` și pornit din 28.12, verificat pe National League și South: medii și scoruri bune);
  pasul 2 = scorul de la Polymarket (`wss://sports-api.polymarket.com/ws`) și rezultatele finale în AlohaScan (pe `main` din 28.12, de verificat pe meciurile de la 16:00);
  pasul 3 = botul ascultă golul direct de la Polymarket (instalat 28.12, `a7bcad5`); meciurile fără scor la ei merg pe GOAL; cu GOAL datele pot avea 90 s, doar cât canalul Polymarket e viu. AlohaScan trimite `live_source` (`goal-api` / `goal-api-no-cards`). De verificat pe meciurile de la 16:00, apoi Vlad poate porni botul.
  Fără meciuri noi de la GOAL. După reînnoire: GOAL oprit din admin, revine logica veche.
- **Calendarul din planul gratuit (31.12):** cât merge GOAL API, din cele 100 de cereri API-Football pe zi pleacă 5: azi și mâine (06:00 și 18:00) și rezultatele de ieri (04:30). De verificat: duminică, 03.01, după 06:00, să apară meciurile de luni.
- **Alt furnizor de date (deschis):** Vlad vrea ceva mai bun și, dacă se poate, mai ieftin decât API-Football (~60 $). Candidat de testat: BetsAPI (30 $/lună, probă 2 $/zi). 
- **~31.01.2027 — „măsoară regulile”, a doua oară** (`scripts/measure-rules.mjs`, doar citește). Prima, 31.12, pe decembrie (1.634 de meciuri, BUY 88¢, SELL 99¢, comision inclus), pariuri/pierdute/pierderi permise: orice λ 625/99/79; λ 2,75+ 278/42/35; λ 3,0+ 153/16/19,9; λ 3,0+ doar minutele 15–45: 104/7/13,6 (pe plus în ambele jumătăți ale lunii). Nu ajută: preț minim, minimum de puncte de acțiune, așteptarea pauzei. Boți pe rând, BUY 88¢, λ 3,0+, minutele 15–45, miză 10 $ (`--cati`), pariuri/pierdute/permise/total: 1 bot 70/4/8,9/+62 $; 3 boți 101/6/12,9/+89 $; oricâți 104/7/13,6/+87 $, deci trei ajung și în zilele pline (53 din 55). La 94¢, 3 boți: 235/16/14,9/−4 $. De confirmat pe ianuarie că prima repriză e mai bună: a fost aleasă după ce am văzut cifrele.
- **Înainte de alimentarea botului (Vlad), setările discutate:** Bot A miză fixă 10 $, BUY 87¢, ultimul minut 75. La 31.12 erau: tot soldul, 91¢, 55, de la minutul 12 (hotărât 31.12: de la 15). Primul pariu doar cu Bot A, apoi verificare prin conectorul Aloha-Bot.
- **DE INSTALAT: λ v2 în calculele interne (decizia lui Vlad, 28.12.2026, după testul câștigat, secțiunea 2b).** Azi e doar pe cartonașe și în ecranul meciului; scorul de încredere și probabilitățile din `predictions` merg încă pe λ clasic. Pași: (1) plan cu locurile exacte care folosesc λ clasic, arătat lui Vlad; (2) pe ramură, câte o schimbare pe rând, măsurată înainte/după; (3) pe `main` doar cu acordul lui. Formulele intangibile din `CLAUDE.md` nu se ating fără acordul lui pe fiecare.
- **`fixtures` rămâne „NS” după final:** 2.760 de meciuri jucate, legate de Polymarket, sunt NS în `fixtures` și FT în `fixtures_history` (27.12). `freshenFixtureFinal` din `scanner.js` ar trebui să scrie finalul: de aflat ce îl oprește sau îl suprascrie.
- **De confirmat cu o poză de la Vlad:** sigla Amal Tiznit, steagul Irlandei de Nord (Pre-meci), cartonașele botului pe laptop.
- **Nehotărât, doar dacă vrea Vlad:** potrivirea numelor pe care MoviOdds le scrie altfel.
- **ALOHA TIPS (idee, Vlad, 31.12.2026), de discutat:** platformă de ponturi, clientul plătește doar biletele câștigătoare. Planul și întrebările: `docs/ALOHA_TIPS_PLAN.md`.
- **~02.01.2027 — măsurătoarea `injuries`** (secțiunea 2).
- **~31.01.2027 — de repetat simularea și de remăsurat încrederea față de 0-0**, pe meciurile cu λ v2 ≥ 2,9, din 01.12.2026. Rezultat 31.12, meciuri/0-0: sub 55: 5/0; 55-64: 140/4; 65-74: 701/32; 75+: 134/1; fără: 52/2.

## 🔎 Rămase din auditul din 31.12.2026 (verificate în cod, 31.12, 15:40)

Gata: G1 (provizoriu, calendarul gratuit), G2, G3 (disc 55%), M1 (netestat pe un caz real), M3, M4, M5, M2 (rămâne așa: pe STOP vânzarea rămâne în Polymarket), M6, M7, M8, S1, S2, B1, B2, B3, M9 (alertele merg din 31.12, 16:02).
- **MoviOdds, de urmărit:** planul gratuit are 5.000 de cereri pe lună, una pe minut pentru toate meciurile la un loc (circa 160 pe zi). De văzut în admin după câteva zile cu regula nouă.
- **G3, tabelele mari: rămân așa (Vlad, 31.12.2026), e loc: 55%, 27 GB liberi; alertă la 85%.** Când trebuie loc, doar cu „da”-ul lui: (1) `odds` (1,9 GB): întâi se scot din cod citirea (`match.js`, `simulate.js`) și scrierea (`collect-finished.js`), altfel ecranul meciului cere cotele de la API; (2) `prematch_data` (2,7 GB), meciurile mai vechi de 90 de zile. `prediction_log`, `player_stats`, `live_stats` rămân.
- **G2, rest:** ramurile vechi.
- **De aflat, fără grabă (același audit):** `update-results` a rulat 79 de minute, o dată în 7 zile; 174 GB de fișiere temporare PostgreSQL în 43 de zile (pg_stat_statements e instalat); `https://IP_SERVER` nu răspunde de pe serverul botului (botul nu are nevoie de ea).
- **Mici, pot aștepta:** bot B4–B12; AlohaScan S3, S6–S18; admin D2, D3; J1–J3 (cod mort, ramuri vechi, CLAUDE.md și README depășite). S17 (sezonul 2027 în `api/backfill.js`) înainte de primul backfill după reînnoirea API-Football.
- **Interfață, neaprobate:** Alese (schița alese-val) și Pre-meci, varianta simplă.

## Mai vechi, încă deschise

- **Decizia NGP — în curs:** de rulat pe VPS `cd /root/scannerv2 && git pull -q && python3 ml/ngp_raw_calibration.py` (calibrare izotonică brut→real, pe faze, test out-of-sample temporal cu IC95); apoi discuție. Fără „da, push” aplicația rămâne neschimbată.
- **1/X/2 în ML:** antrenarea primește 1/X/2 din bază (formula simplă), iar predicția live (`predictAllMarkets`) pe cel ajustat cu ELO. De măsurat Brier before/after, out-of-sample.
- **ISTORIC / calibrare** (cifre notate 25.12 la cererea lui Vlad).
   (c) Calibrare 24.12 (12.040 predicții), model → real: Over 1.5 (Brier 0,182): 60–70→71, 70–80→76, 80–90→81 = bun. Over 2.5 (0,246): 60–70→59, 70–80→65, 80–90→72 = exagerează. GG (0,253): 60–70→57, 70–80→58 = nu separă meciurile.
   Pe ligi, Over 1.5: goluri multe 0,136 / medii 0,182 / puține 0,240 (acolo 80–90 → 68).
   (d) λ v2 vs Over 0.5, meciuri din 01.12 (total/0–0): <2.0 202/22; 2.0–2.49 644/58; 2.5–2.89 696/58; 2.9–3.29 497/22; 3.3+ 402/8. Adică λ≥2.9: 899/30 (3,3%), sub 2.9: 1.542/138 (8,9%). Pragul 2.9 rămâne.
   (e) Intră în „măsoară regulile” de sus: șansa de gol când e încă 0–0 la minutul 15…60, pe λ (prag ~89% pentru cumpărat la 88c și vândut la 99c).

- **Autogolurile în modelele ML** (găsit 25.12.2026, `scripts/measure-live-history.mjs`): în `match_events`, autogolul e scris la echipa care PRIMEȘTE golul (5.342 meciuri din 5.342). `ml/train_live_v2.py` (`_goal_side`) și `ml/train_model.py` (golurile din repriza 1) îl trec la adversar, deci scorul la minut e greșit la meciurile cu autogol.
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
**Testul pe viitor, 28.12.2026** (`ml/lambda_v2_forward.py`, 2.498 de meciuri din 01.12, λ v2 înghețat înainte de meci): v2 bate probabilitățile din `predictions` pe toate piețele, IC95 fără 0.
Brier aplicație → v2: Over 1.5 0,1862 → 0,1828; Over 2.5 0,2426 → 0,2347; GG 0,2533 → 0,2475; 1X2 0,6280 → 0,6008. V2+cal e pozitiv în toate cele 4 săptămâni. Calibrarea și media nu aduc nimic clar peste v2 simplu, deci dacă se folosește, v2 simplu.
λ total mediu: clasic 2,89, v2 2,72, real 2,79. Nu măsoară Over 0.5.

**De discutat înainte de orice schimbare:** ar îmbunătăți λ v2 scoring-ul/piețele, sau nu? Măsurat before/after pe Brier, out-of-sample temporal (regula ML din `CLAUDE.md`);
`lambda_v2` e înghețat la startul meciului, acoperă 100% din meciurile următoarelor 3 zile (verificat 05.12). Formulele lambda Poisson sunt cod INTANGIBIL (`CLAUDE.md`) —
orice atingere doar după decizie explicită. Rămase pe λ clasic (nu cartonașe): fereastra de detaliu a meciului (λ total/gazdă/oaspete, „λ calibrat") și calculele interne.

---

## 3. Verificări rapide (VPS)
- `teams_stats` zilnic automat (cron 07:00): `cd /root/scannerv2 && bash scripts/table-freshness.sh | grep -E "teams_stats|REZUMAT"` — vârstă sub ~2h după 07:00.
- `injuries`: `sudo -u postgres psql -X -P pager=off -d elefant -c "SELECT count(*) AS randuri, count(DISTINCT fixture_id) AS meciuri, max(created_at)::timestamp(0) AS ultima FROM injuries WHERE created_at > now() - interval '24 hours'"` — `ultima` de după 07:30.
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

## 5. Aloha-Bot, mici, rămase
- Un ordin ieftin ține botul ocupat când piața sare mult peste BUY.
- Din auditul din 01.01.2027 (reparațiile principale: aloha-bot, ramura `claude/reparatii-audit`), rămase:
  - la întoarcerea la versiunea a8b3a40 sau mai veche programul boților nu se respectă: întâi STOP; de scris în mesajul `install.sh`;
  - `full_audit.py --live` ia refuzul fără parolă drept problemă;
  - curățenie: cod PAPER nefolosit, limita veche de 60 de minute din `live_trading.py`, pozele din rădăcină, `README.md` și `docs/dashboard-api.md` depășite;
  - poza `aloha-api.png` a interfeței vechi lipsește din git.

## 6. Din auditul AlohaScan din 01.01.2027 (P1–P15 reparate), rămase
- Meciurile cu prelungiri salvate greșit ca FT înainte de reparație: de numărat și de corectat doar cu „da”-ul lui Vlad.
- În Istoric, sus e λ v2, iar jos procente din λ clasic, fără notă (ține de trecerea calculelor interne pe λ v2).
- Fără alertă: λ lipsă la multe meciuri, un job care n-a rulat niciodată, limita lunară MoviOdds.
- Tabele scrise și necitite: adaptive_shadow_log, pre_match_snapshots, signal_observations, live_stats_backup, uefa_club_coefficients; cod mort: buildCardHtml, renderWR, toggleFavPMWithPick.
- Adresa serverului a rămas în istoricul git, în `scripts/setup-https.sh` și `deploy.yml` (acolo e folosită).
