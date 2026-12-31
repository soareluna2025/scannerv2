# ALOHA TIPS — planul lui Vlad (31.12.2026), de discutat

> Stare: IDEE. Nimic construit. Schițele de ecrane (6 poze) au fost trimise lui Vlad în chat pe 31.12.2026.
> Partea 1 = propunerile și întrebările lui Claude, neaprobate. Partea 2 = planul lui Vlad, cuvânt cu cuvânt.

## Partea 0 — unde am rămas (31.12.2026, seara). PLAN DE VIITOR, nu se construiește acum (Vlad)

**Hotărât de Vlad**
- Logo: A-ul cu bifă violet (`docs/aloha-tips/0-logo.png`). Stilul ales (22:18): lumină violet, valuri, bilete ca de hârtie, sigiliu de ceară care luminează, cu bifa pe el
  (`docs/aloha-tips/ales/`, 11 ecrane). Varianta sobră, fără neon (`docs/aloha-tips/1..7`), a căzut. Fără mascote.
- Contul: email + cod de 6 cifre, fără parolă.
- Plata: 1 USDC pe bilet câștigat, din seif (escrow, USDC pe Polygon); pierdut sau anulat = înapoi. Clientul își încarcă singur seiful: trimite USDC
  sau apasă „Am card” și i se deschide site-ul unei firme (Ramp / Transak / MoonPay, de verificat). Noi nu vindem crypto și nu ne legăm de carduri.
- Înainte de deschidere se văd cota, câte meciuri are biletul și ora primului meci; biletul se închide la primul meci.
- 14 bilete pe zi, la 06:00. Datele vin din AlohaScan pe același drum ca la bot; Tips nu calculează nimic.
- Cât pune clientul pe bilet nu ne privește.

**Propus de Claude, neconfirmat**
- Scorul live și „ce mai lipsește” pe bilet; „Deschide toate 14”; cât iese de obicei scris pe fiecare treaptă; cod nou pe email la retragere.
- Biletele alese după cotă, nu după λ v2 (vezi mai jos). Registru public, cu toate rezultatele, plin câteva săptămâni înainte de lansare.
- Reclamă: un cont pe limbă (română, engleză), fără VPN; TikTok și Telegram restricționează reclamele la ponturi; Italia se ocolește.

**Schițe** (cifre inventate): `docs/aloha-tips/`. Bune sunt cele din `ales/`. Mai lipsesc în stilul ales: emailul și codul, și varianta de laptop.

**Măsurat pe 13.319 meciuri, 162 de zile (16.05–26.12.2026), cote Bet365**
- Toate cele 14 bilete se pot face în 148–156 de zile din 162; ies în medie 7,1–7,4 pe zi.
- Alese după cotă ies: 1,15 = 82%, 1,30 = 78%, 1,50 = 66%, 2,00 = 49%, 2–3 = 40%, 3–5 = 30%, 5+ = 20%. Șansa scrisă a fost corectă (53% estimat, 52% ieșit).
- Alese după λ v2: 70% estimat, 52% ieșit. λ v2 nu știe pe aceste piețe aproape nimic peste cotă (`scripts/measure_value.py`: −0,43 la miza 10, marja 0,42).
- Clientul pierde în medie cam 5,8% din ce joacă la varianta după cotă. Deci: nu se promite câștig, se arată toate rezultatele.

**Înainte să pornim**
1. Cote noi: de la 27.12.2026 nu mai vin (API-Football pe plan gratuit), iar colectarea de acum le ia doar după meci; trebuie luate dimineața.
2. Avocat: seiful cu banii clienților (licență crypto?), unde avem voie să promovăm ponturi. Serverul în Emirate nu ajută.
3. Marca: de verificat dacă logo-ul cu bifă nu seamănă cu unul înregistrat. Domeniu.
4. Concurență găsită: TIPR (Australia, 1 $ pe pont, bani înapoi la pierdere), Betvisors (SUA), Tipshot (contract pe Polygon).

## Partea 1 — de discutat

**Ideea adăugată în schițe: sigiliul.** La publicare, amprenta (hash) biletului ascuns se afișează public. După meci biletul se dezvăluie, iar oricine poate verifica
că nu a fost schimbat. Rezolvă principiul „ponturile nu pot fi modificate retroactiv” fără ca cineva să trebuiască să ne creadă pe cuvânt.

**Ordinea propusă:**
0. Dovada: biletele se generează și se decontează singure, fără clienți și fără bani, cu registru public (și cele pierdute). Aici aflăm dacă șansa estimată se confirmă.
1. Marketplace cu credite de probă (fără valoare).
2. Telegram.
3. Bani reali, doar după ce 0 și 1 merg curat și după un răspuns de la un avocat.

**Întrebări deschise:**
1. Cât de bune sunt biletele combinate? De măsurat pe istoric: 3 selecții, cotă minimum 2,00, șansa estimată față de ce a ieșit. Fără asta nu știm dacă produsul merită.
2. De unde vin cotele? Pe planul gratuit API-Football luăm doar calendarul; cotele cer reînnoirea sau alt furnizor.
3. A doua sursă de rezultate: Polymarket și GOAL API există deja în AlohaScan; de ales perechea pentru decontare.
4. Legal: vânzarea de ponturi, păstrarea banilor clienților și plățile în USDC pot cere autorizații, diferite de la țară la țară. De întrebat un avocat înainte de Faza 4.
5. Bilet combinat cu un meci anulat: tot biletul se anulează (propunerea din schiță, cea mai simplă) sau selecția iese din calcul?
6. Costul e același la orice cotă sau crește cu ea?
7. Un client deschide biletul și îl dă mai departe: acceptăm sau limităm?
8. Server separat: AlohaScan are 2 GB de memorie; ALOHA TIPS nu ar trebui să stea pe el.

**Hotărât de Vlad (31.12.2026, 20:21): 14 bilete pe zi**, publicate la 06:00, valabile până a doua zi la 06:00, câte 2 pe fiecare treaptă de cotă:
aproximativ 1,15 / 1,30 / 1,50 / 2,00 / 2–3 / 3–5 / peste 5. Numărul de selecții nu contează (1 sau 20); contează șansa de câștig. 1 USDC pe bilet câștigător.
Măsurat cu `scripts/measure_tickets.py` (doar citește).

**Hotărât de Vlad (31.12.2026, 20:30), banii:** 1 USDC la orice bilet, indiferent de cotă (miza clientului nu ne privește). Clientul își încarcă contul
o dată (de exemplu 10 USDC), iar suma stă direct în escrow, nu la noi. La ruperea sigiliului se blochează 1 USDC: bilet câștigător = la Aloha, pierdut sau anulat =
înapoi în soldul lui. Ce e liber își retrage oricând.

## Partea 2 — planul lui Vlad

PROIECT: ALOHA TIPS
Platformă automatizată de comercializare a ponturilor sportive – PAY PER WIN
1. IDEEA PRINCIPALĂ
ALOHA TIPS va fi o aplicație independentă, conectată direct la ALOHA SCAN, care permite publicarea, distribuirea și comercializarea automată a ponturilor sportive.
Sistemul va funcționa pe principiul PAY PER WIN:
* ALOHA publică ponturile sportive.
* Clienții descoperă ponturile disponibile.
* Clientul selectează și deblochează pontul dorit.
* Sistemul înregistrează automat selecția clientului și condițiile existente la momentul deblocării.
* ALOHA urmărește rezultatele meciurilor.
* Dacă pontul este câștigător, clientul achită costul stabilit.
* Dacă pontul este pierzător, clientul nu plătește.
* Dacă pontul este anulat sau nu poate fi verificat, se aplică regulile de rambursare.
Principiul fundamental: clientul plătește pentru performanța pontului, nu doar pentru accesul la informație.
2. ARHITECTURA ECOSISTEMULUI
Proiectul va avea următoarele componente:
A. ALOHA SCAN – GENERATORUL DE PONTURI
Aplicația existentă ALOHA SCAN rămâne sursa principală de analiză.
Responsabilități:
* Analizarea automată a meciurilor.
* Calcularea probabilităților prin Lambda V2.
* Identificarea piețelor disponibile.
* Selectarea meciurilor potrivite.
* Generarea selecțiilor individuale.
* Generarea biletelor combinate.
* Transmiterea automată a ponturilor către ALOHA TIPS.
Nu se vor introduce manual meciurile în ALOHA TIPS.
B. ALOHA TIPS – MARKETPLACE
Aplicație web independentă care gestionează:
* Catalogul de ponturi.
* Conturile clienților.
* Deblocarea ponturilor.
* Istoricul ponturilor preluate.
* Soldurile și creditele clienților.
* Performanța fiecărui pont.
* Istoricul financiar.
* Clasamentul și statisticile platformei.
C. ALOHA SETTLEMENT – MOTORUL DE REZOLVARE
Componentă automată responsabilă pentru:
* Preluarea rezultatelor meciurilor.
* Verificarea scorurilor.
* Evaluarea fiecărei selecții.
* Stabilirea rezultatului biletelor.
* Calcularea sumelor datorate.
* Rambursarea creditelor pentru ponturile pierzătoare.
* Înregistrarea comisioanelor pentru ponturile câștigătoare.
D. ALOHA GUARDIAN – MONITORIZARE
Supraveghează funcționarea componentelor:
* Verifică dacă ALOHA SCAN transmite date.
* Detectează ponturi duplicate.
* Verifică întârzierile rezultatelor.
* Detectează neconcordanțe între sursele de rezultate.
* Monitorizează tranzacțiile.
* Oprește automat decontările în cazul unei erori.
* Încearcă remedierea problemelor și raportează situațiile care necesită intervenție.
3. FLUXUL COMPLET DE FUNCȚIONARE
ETAPA 1 – GENERAREA PONTURILOR
ALOHA SCAN identifică automat meciurile disponibile și generează selecțiile.
ALOHA TIPS primește prin API:
* ID-ul meciului.
* Echipele participante.
* Data și ora.
* Piața selectată.
* Cota de referință.
* Probabilitatea estimată.
* ID-ul analizei.
* Versiunea modelului.
ETAPA 2 – PUBLICAREA AUTOMATĂ
ALOHA TIPS verifică dacă pontul respectă criteriile configurate.
Exemplu de criterii:
* Minimum 3 selecții pentru un bilet combinat.
* Cotă combinată minimum 2.00.
* Meciurile trebuie să fie încă disponibile.
* Datele statistice trebuie să respecte pragurile minime.
* Selecțiile trebuie să fie valide și să nu fie duplicate.
Dacă toate condițiile sunt îndeplinite, biletul este publicat automat.
ETAPA 3 – CLIENTUL PREIA BILETUL
Clientul intră pe platformă și vede:
* ID-ul biletului.
* Numărul de selecții.
* Cota combinată.
* Ora publicării.
* Costul potențial.
* Statistica generală a platformei.
Selecțiile exacte sunt ascunse până la deblocare.
Clientul apasă UNLOCK.
Sistemul înregistrează:
* ID-ul clientului.
* ID-ul biletului.
* Data și ora deblocării.
* Cota fiecărei selecții la momentul respectiv.
* Costul stabilit.
* Identificatorul tranzacției.
ETAPA 4 – PAY PER WIN
Clientul nu achită definitiv pontul în momentul deblocării.
Suma corespunzătoare este rezervată în sistem.
După rezolvarea tuturor selecțiilor:
* Dacă toate selecțiile sunt câștigătoare, suma este consumată și comisionul ALOHA este înregistrat.
* Dacă cel puțin o selecție este pierzătoare, suma rezervată este eliberată clientului.
* Dacă există selecții anulate, se aplică regulile predefinite pentru biletele combinate.
* Dacă rezultatul este neclar, tranzacția rămâne în așteptare.
Un bilet combinat este evaluat ca un singur produs: toate selecțiile trebuie să îndeplinească regulile pentru ca biletul să fie câștigător.
ETAPA 5 – VERIFICAREA AUTOMATĂ A REZULTATELOR
ALOHA SETTLEMENT preia rezultatele din ALOHA SCAN și dintr-o sursă externă independentă.
Pentru fiecare selecție verifică piața corespunzătoare.
Exemple:
* GG: ambele echipe trebuie să marcheze.
* Over 1.5: trebuie să existe minimum două goluri.
* Over 2.5: trebuie să existe minimum trei goluri.
* Victorie gazde: echipa gazdă trebuie să câștige.
* Victorie oaspeți: echipa oaspete trebuie să câștige.
Rezultatul fiecărei selecții va fi:
* WON
* LOST
* VOID
* PENDING
Biletul va avea propriul rezultat final:
* WON
* LOST
* VOID
* PENDING
Nicio tranzacție nu va fi decontată până când rezultatele necesare nu sunt confirmate.
4. SISTEMUL FINANCIAR
Platforma va utiliza USDC pe rețeaua Polygon.
Componente:
* Portofelul clientului.
* Evidența creditelor.
* Tranzacțiile de depunere.
* Rezervarea sumelor pentru ponturi.
* Consumul creditelor pentru ponturile câștigătoare.
* Rambursarea creditelor pentru ponturile pierzătoare.
* Evidența comisioanelor ALOHA.
* Istoricul retragerilor.
Exemplu ilustrativ:
Cost de deblocare: 1 USDC.
* Pont câștigător: 1 USDC este consumat.
* Pont pierzător: 1 USDC este returnat.
* Pont anulat: se aplică regula de rambursare.
* Pont în așteptare: suma rămâne rezervată.
Sistemul va avea un registru financiar intern în care fiecare operațiune este înregistrată permanent.
5. COMPONENTA BLOCKCHAIN
Integrarea Polygon va permite:
* Identificarea depunerilor USDC.
* Asocierea tranzacțiilor cu utilizatorii.
* Evidența soldurilor.
* Rezervarea sumelor.
* Executarea transferurilor.
* Rambursarea sumelor.
* Înregistrarea tranzacțiilor pe blockchain.
Se va analiza utilizarea unui contract inteligent de tip escrow, astfel încât fondurile rezervate să nu poată fi transferate înainte de îndeplinirea condițiilor de decontare.
Motorul de rezultate va comunica verdictul către mecanismul de decontare.
6. DASHBOARD-UL ALOHA TIPS
Dashboard administrativ cu următoarele secțiuni:
OVERVIEW
* Număr total de clienți.
* Număr de ponturi publicate.
* Ponturi câștigătoare.
* Ponturi pierzătoare.
* Rata de reușită.
* Volum total al tranzacțiilor.
* Comisioane acumulate.
TIPS MANAGEMENT
* Ponturi active.
* Ponturi în așteptare.
* Ponturi rezolvate.
* Istoricul publicărilor.
* Performanța fiecărui bilet.
CLIENTS
* Utilizatori înregistrați.
* Solduri.
* Istoricul deblocărilor.
* Istoricul tranzacțiilor.
* Performanța ponturilor accesate.
SETTLEMENT
* Decontări în așteptare.
* Decontări finalizate.
* Rambursări.
* Comisioane.
* Erori și tranzacții blocate.
SETTINGS
* Costul de deblocare.
* Regulile Pay Per Win.
* Cota minimă.
* Numărul minim de selecții.
* Pragurile statistice.
* Sursele de rezultate.
* Configurația Polygon.
* Regulile de rambursare.
7. AUTOMATIZAREA TELEGRAM
ALOHA TIPS va avea un bot Telegram conectat la platformă.
Funcții:
* Publicarea automată a noilor bilete.
* Trimiterea anunțurilor către canal.
* Trimiterea linkului către pagina biletului.
* Notificarea clienților despre rezultatele finale.
* Notificarea privind creditele returnate sau consumate.
* Trimiterea istoricului personal al clientului.
* Redirecționarea către dashboard.
Telegram va fi principalul canal de atragere și comunicare cu clienții.
Deblocarea și gestionarea tranzacțiilor vor fi realizate de platforma ALOHA TIPS.
8. AUTOMATIZAREA INTEGRALĂ
Obiectivul este ca sistemul să funcționeze fără intervenția zilnică a administratorului.
Circuitul automat:
1. ALOHA SCAN identifică meciurile.
2. ALOHA SCAN generează ponturile.
3. ALOHA TIPS primește ponturile.
4. ALOHA TIPS verifică regulile de publicare.
5. Biletele sunt publicate automat.
6. Telegram anunță publicarea.
7. Clienții deblochează biletele.
8. Sistemul înregistrează fiecare deblocare.
9. ALOHA SETTLEMENT urmărește meciurile.
10. Rezultatele sunt verificate.
11. Sistemul calculează performanța.
12. Creditele sunt consumate sau returnate.
13. Comisioanele sunt înregistrate.
14. Telegram transmite rezultatele.
15. ALOHA GUARDIAN monitorizează întregul circuit.
Administratorul primește notificări numai când apare o problemă care nu poate fi rezolvată automat.
9. STRUCTURA TEHNICĂ PROPUSĂ
Aplicația va avea:
* Backend Python/FastAPI.
* PostgreSQL.
* API securizat între ALOHA SCAN și ALOHA TIPS.
* Worker asincron pentru publicarea ponturilor.
* Worker separat pentru verificarea rezultatelor.
* Motor de decontare.
* Integrare Polygon USDC.
* Bot Telegram.
* Dashboard web.
* Sistem centralizat de loguri și monitorizare.
Module backend:
* tips_ingestion
* tips_generator
* tips_marketplace
* customer_accounts
* credits_wallet
* polygon_payments
* results_provider
* results_verification
* settlement_engine
* telegram_bot
* guardian_monitoring
10. PRINCIPII OBLIGATORII
* ALOHA SCAN rămâne sursa principală a ponturilor.
* ALOHA TIPS nu recalculează modelele statistice.
* Ponturile publicate nu pot fi modificate retroactiv.
* Cotele și selecțiile se arhivează la publicare și la deblocare.
* Niciun administrator nu poate modifica manual rezultatul unei tranzacții fără o urmă de audit.
* Rezultatele contradictorii blochează decontarea.
* Tranzacțiile trebuie să fie idempotente.
* Nu se efectuează plăți duplicate.
* Fiecare client are un istoric complet.
* Fiecare pont are un istoric complet.
* Sistemul trebuie să poată fi auditat integral.
11. ETAPELE DE DEZVOLTARE
FAZA 1 – BAZA APLICAȚIEI
* Crearea proiectului ALOHA TIPS.
* Baza de date.
* API-ul de integrare cu ALOHA SCAN.
* Importul automat al ponturilor.
FAZA 2 – MARKETPLACE
* Dashboard.
* Conturi de utilizatori.
* Catalogul de ponturi.
* Deblocarea ponturilor.
* Istoricul clienților.
FAZA 3 – SETTLEMENT
* Integrarea furnizorilor de rezultate.
* Verificarea piețelor.
* Rezolvarea biletelor combinate.
* Simularea rambursărilor și comisioanelor.
FAZA 4 – SISTEM FINANCIAR
* Integrarea USDC Polygon.
* Evidența creditelor.
* Rezervarea și eliberarea sumelor.
* Testarea contractului de decontare.
FAZA 5 – TELEGRAM
* Bot automat.
* Publicarea ponturilor.
* Notificări.
* Linkuri către marketplace.
FAZA 6 – GUARDIAN ȘI AUTOMATIZARE
* Monitorizarea serviciilor.
* Detectarea erorilor.
* Recuperarea automată.
* Rapoarte.
* Intervenție umană doar la excepții.
OBIECTIVUL FINAL
ALOHA TIPS trebuie să devină o platformă autonomă de comercializare a ponturilor sportive, alimentată direct de ALOHA SCAN.
ALOHA generează ponturile, le publică, atrage clienți, înregistrează deblocările, urmărește rezultatele și calculează automat remunerația.
Administratorul nu trebuie să transfere manual ponturi, să urmărească meciuri sau să calculeze plăți.
ALOHA SCAN ANALIZEAZĂ. ALOHA TIPS COMERCIALIZEAZĂ. ALOHA SETTLEMENT VERIFICĂ ȘI DECONTEAZĂ. ALOHA GUARDIAN SUPRAVEGHEAZĂ.
Acesta este conceptul de bază pentru dezvoltarea unei platforme ALOHA TIPS PAY PER WIN.
