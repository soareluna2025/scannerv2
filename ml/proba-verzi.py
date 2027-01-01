"""Botul doar pe meciurile VERZI (prima treime dupa lambda + cote), la preturile adevarate Polymarket (Vlad, 01.01.2027).
Pragul de verde e luat din meciurile de DINAINTE de 15.11.2026, deci nu stie nimic din perioada probata. DOAR citeste baza; cotele NU intra in lambda/ML.
Rulare: cd /root/scannerv2 && git show FETCH_HEAD:ml/proba-verzi.py | python3 -"""
import collections, json, math, os, random, re, sys
from datetime import datetime, timezone

ROOT = os.environ.get("SCANNER_DIR", "/root/scannerv2")
sys.path.insert(0, os.path.join(ROOT, "ml"))
import numpy as np
import test_accuracy as ta
import lambda_v2_daily as lv2
import daily_picks as dp

BUY, SELL, FIRST, LAST, STAKE, SLIP = .92, .997, 10, 55, 100.0, .01
SINCE, CUT = datetime(2026, 5, 15, tzinfo=timezone.utc), datetime(2026, 11, 15, tzinfo=timezone.utc).timestamp()
conn = ta.get_conn()
conn.set_session(readonly=True)
cur = conn.cursor()


def ask(sql, p=None):
    cur.execute(sql, p)
    return cur.fetchall()


rows = lv2.load_history(conn, dp.V2_SINCE, dp._allowed_leagues())
poly = {r[0] for r in ask("""SELECT DISTINCT COALESCE(f.league_id, h.league_id) FROM polymarket_links l LEFT JOIN fixtures f ON f.fixture_id = l.fixture_id
    LEFT JOIN fixtures_history h ON h.fixture_id = l.fixture_id WHERE COALESCE(f.league_id, h.league_id) IS NOT NULL""")}
sett = ask("SELECT min_lambda, no_cups, no_risk FROM transmit_settings WHERE id=1")
no_cups, no_risk = (sett[0][1], sett[0][2]) if sett else (True, True)
ex = json.load(open(os.path.join(ROOT, "public", "over05_exclusions.json")))
out = (set(ex["cups"]) if no_cups else set()) | (set(ex["risk_leagues"]) if no_risk else set())
M = {}
for r, x in zip(rows, dp.replay_v2_prematch(rows)):
    if r[0] >= SINCE and x[5] + x[6] >= 2.75 and x[5] == x[5] and r[2] in poly:
        M[r[1]] = dict(id=r[1], ko=r[0].timestamp(), at=r[0], day=r[0].date().isoformat(), lg=r[2], l=x[5] + x[6], g=r[5] + r[6], goal=None, red=999, ht=None)
del rows
ids = list(M)
for i in range(0, len(ids), 1000):
    part = ids[i:i + 1000]
    for f, goal, red in ask("""SELECT fixture_id, min(elapsed) FILTER (WHERE type = 'Goal' AND COALESCE(detail, '') NOT ILIKE '%%miss%%'),
            min(elapsed) FILTER (WHERE type = 'Card' AND (detail ILIKE '%%red%%' OR detail ILIKE 'second yellow%%'))
            FROM match_events WHERE fixture_id = ANY(%s) GROUP BY 1""", (part,)):
        M[f]["goal"], M[f]["red"] = goal, 999 if red is None else red
    for f, a, b in ask("SELECT fixture_id, home_ht, away_ht FROM fixtures_history WHERE fixture_id = ANY(%s)", (part,)):
        M[f]["ht"] = None if a is None or b is None else a + b
OU = re.compile(r"^(Over|Under) ([0-4]\.5)$")
ou, cs = collections.defaultdict(dict), collections.defaultdict(dict)


def put(fid, book, bet, val, odd):
    try:
        odd = float(odd)
    except (TypeError, ValueError):
        return
    val = str(val).strip()
    if odd <= 1:
        return
    m = OU.match(val)
    if bet == 5 and m:
        ou[fid].setdefault((book, m[2]), {})[m[1]] = odd
    elif bet == 10:
        cs[fid].setdefault(book, {})[val.replace("-", ":")] = odd


ids = sorted(M)
for i in range(0, len(ids), 3000):          # cotele stranse dupa meci = ultimele cote DINAINTE de start (/odds e doar pre-meci)
    cur.execute("SELECT fixture_id, bookmaker_id, bet_id, value_name, value_odd FROM odds WHERE bet_id IN (5, 10) AND fixture_id = ANY(%s)", (ids[i:i + 3000],))
    for f, b, t, v, o in cur.fetchall():
        put(f, b, t, v, o)
miss = [f for f in ids if f not in ou]
for i in range(0, len(miss), 20):           # restul: ultimele cote salvate inainte de start, cate 20 (raspunsurile sunt mari)
    cur.execute("""SELECT DISTINCT ON (p.fixture_id) p.fixture_id, p.collected_at, p.payload FROM prematch_data p
                     JOIN unnest(%s::int[], %s::timestamptz[]) k(id, ko) ON k.id = p.fixture_id
                    WHERE p.data_type = 'odds' AND p.collected_at <= k.ko ORDER BY p.fixture_id, p.collected_at DESC""",
                (miss[i:i + 20], [M[f]["at"] for f in miss[i:i + 20]]))
    for f, at, p in cur.fetchall():
        p = json.loads(p) if isinstance(p, str) else p
        p = p.get("response", p) if isinstance(p, dict) else p
        for z in (p if isinstance(p, list) else [p]):
            for bk in (z or {}).get("bookmakers") or []:
                for bt in bk.get("bets") or []:
                    for v in bt.get("values") or []:
                        put(f, bk.get("id"), bt.get("id"), v.get("value"), v.get("odd"))
med = lambda a: float(np.median(a)) if a else float("nan")


def mu_from_under(p, line):                  # cate goluri asteapta piata, din sansa de sub `line` goluri
    lo, hi, k = 0.05, 9.0, int(line)
    for _ in range(40):
        mid = (lo + hi) / 2
        u = math.exp(-mid) * sum(mid ** j / math.factorial(j) for j in range(k + 1))
        lo, hi = (mid, hi) if u > p else (lo, mid)
    return (lo + hi) / 2


for f, m in M.items():
    by = []
    for (b, ln), q in ou.get(f, {}).items():
        if ln == "2.5" and "Over" in q and "Under" in q:
            pu = (1 / q["Under"]) / (1 / q["Under"] + 1 / q["Over"])
            if 0 < pu < 1:
                by.append(mu_from_under(pu, 2.5))
    m["mu"] = med(by)
M = {f: m for f, m in M.items() if m["mu"] == m["mu"]}      # doar meciurile cu cote, ca sa comparam la fel
prices = ask("SELECT fixture_id, bucket_s, secs, prices FROM polymarket_price_history WHERE cardinality(secs) > 0")
conn.close()

# Meci cu gol, dar fara minutul lui: ia minutul unui alt meci cu la fel de multe goluri si la fel la pauza. Scos, ar lipsi doar castiguri.
rnd = random.Random(7)
deck = collections.defaultdict(list)
kind = lambda m, ht=True: (min(m["g"], 5), None if m["ht"] is None or not ht else m["ht"] > 0)
for m in M.values():
    if m["g"] and m["goal"] is not None:
        deck[kind(m)].append(m["goal"]); deck[kind(m, False)].append(m["goal"])
lost = 0
for m in M.values():
    if not m["g"]:
        m["goal"] = None
    elif m["goal"] is None:
        lost += 1
        m["goal"] = rnd.choice(deck.get(kind(m)) or deck.get(kind(m, False)) or [30])

# Ora unui minut de joc, in secunde de la start (pauza = 18 minute cu prelungiri, startul intarzie putin).
clock = lambda k: 90 + 60 * k + (1080 if k > 45 else 0)
KS = list(range(FIRST, LAST))
# Pretul real: -ln(1 - pret) = golurile pe care le mai asteapta piata = exp(c[minut]) * lambda^b
obs, real = [], {}
for f, bucket, secs, pr in prices:
    m = M.get(f)
    if not m:
        continue
    at = {}
    def price(t):
        i = np.searchsorted(secs, t, side="right") - 1
        return float(pr[i]) if i >= 0 and t - secs[i] <= 2 * bucket else None
    start = [p for p in (price(t) for t in (-300, -120, 0, 60, 120, 180)) if p is not None and p < .995]
    if not start or max(start) < .8:
        continue                                     # piata fara bani adevarati
    for k in KS:
        if (m["goal"] is not None and m["goal"] <= k) or m["red"] <= k:
            break
        end = clock(m["goal"]) - bucket if m["goal"] is not None else 1e9
        v = [p for p in (price(t) for t in range(clock(k), clock(k) + 301, 60) if t < end or t == clock(k)) if p is not None]
        if v and .3 < max(v) < .985:
            at[k] = max(v)
    if at:
        real[f] = at
        if m["l"] >= 2.5:
            obs += [(k, math.log(m["l"]), math.log(-math.log(1 - p)), math.log(m["mu"])) for k, p in at.items()]
obs = np.array(obs)
X = np.column_stack([np.ones(len(obs)), (obs[:, 0] - 30) / 20, ((obs[:, 0] - 30) / 20) ** 2, obs[:, 1] - math.log(3), obs[:, 3] - math.log(3)])
ok = np.ones(len(obs), bool)
for _ in range(4):                                   # preturile false (oferte putine) nu trag de formula
    w, *_ = np.linalg.lstsq(X[ok], obs[ok, 2], rcond=None)
    res = obs[:, 2] - X @ w
    ok = np.abs(res) < 3 * 1.4826 * np.median(np.abs(res[ok] - np.median(res[ok])))

def guess(m, k):
    u = (k - 30) / 20
    return 1 - math.exp(-math.exp(w[0] + w[1] * u + w[2] * u * u + w[3] * math.log(m["l"] / 3) + w[4] * math.log(m["mu"] / 3)))


old = [m for m in M.values() if m["ko"] < CUT]
if len(old) < 300 or not real:
    print("Prea putine meciuri cu cote si preturi, nu se poate trage o concluzie."); sys.exit()
L0, U0 = np.array([m["l"] for m in old]), np.array([m["mu"] for m in old])
score = lambda m: (m["l"] - L0.mean()) / L0.std() + (m["mu"] - U0.mean()) / U0.std()
top, topl = np.quantile([score(m) for m in old], .7), np.quantile(L0, .7)
for m in M.values():
    m["green"], m["big"], m["mine"] = score(m) >= top, m["l"] >= topl, m["lg"] not in out
rl, est = (lambda m, k: real.get(m["id"], {}).get(k)), guess


def first_buy(m, price_of, buy):
    """primul minut in care botul l-ar lua: 0-0, fara rosu, pretul coborat la BUY"""
    for k in KS:
        if (m["goal"] is not None and m["goal"] <= k) or m["red"] <= k:
            return None
        p = price_of(m, k)
        if p is not None and .3 < p and p + SLIP <= buy + 1e-9:
            return k, p + SLIP
    return None


cost = lambda p: p + .05 * p * (1 - p)
rb = np.random.default_rng(5)


def line(name, pool, price_of, buy=BUY):
    B = [(m, *x) for m in pool if (x := first_buy(m, price_of, buy))]
    z0 = sum(not m["g"] for m in pool)
    a = f"{name.ljust(25)}{len(pool):5d}{z0:5d}{100 * z0 / max(1, len(pool)):6.1f}% |"
    if not B:
        print(a + "  niciun pariu"); return
    v = np.array([STAKE * (SELL / cost(p) - 1) if m["g"] else -STAKE for m, k, p in B])
    z = sum(not m["g"] for m, _, _ in B)
    q = np.quantile(rb.choice(v, (4000, len(v))).sum(1), [.025, .975])
    ok = 100 * (1 - np.mean([cost(p) for _, _, p in B]) / SELL)
    print(a + f"{len(B):5d}{z:4d}{100 * z / len(B):6.1f}%{ok:7.1f}%{v.sum():+8.0f}$   {q[0]:+.0f}$ .. {q[1]:+.0f}$")


HEAD = "".ljust(25) + "meci  0-0     %  | pari 0-0     %  permis  rezultat  cu noroc / ghinion (95%)"


def groups(ms, price_of):
    print(HEAD)
    line("toate, lambda 2.75+", ms, price_of)
    line("lambda 3+", [m for m in ms if m["l"] >= 3], price_of)
    line("treimea dupa lambda", [m for m in ms if m["big"]], price_of)
    line("VERZI (lambda + cote)", [m for m in ms if m["green"]], price_of)
    line("VERZI, filtrele tale", [m for m in ms if m["green"] and m["mine"]], price_of)
    line("galbene (restul)", [m for m in ms if not m["green"]], price_of)


def bots(ms, price_of):
    """A, B, C cu cate 100$ pe pariu, pe rand; cumpara doar cand sunt cel putin 2 meciuri bune odata"""
    slot = collections.defaultdict(list)
    for m in ms:
        for k in KS:
            if (m["goal"] is not None and m["goal"] <= k) or m["red"] <= k:
                break
            p = price_of(m, k)
            if p is not None and .3 < p and p + SLIP <= BUY + 1e-9:
                slot[int((m["ko"] + clock(k)) // 60)].append((m, k, p + SLIP))
    free, last, used, n, z, s = dict.fromkeys("ABC", -1), dict.fromkeys("ABC", 0), set(), 0, 0, 0.0
    for x in sorted(slot):
        c = [y for y in slot[x] if y[0]["id"] not in used]
        idle = [b for b in "ABC" if free[b] <= x]
        if len(c) < 2 or not idle:
            continue
        b = min(idle, key=lambda q: (last[q], q))
        m, k, p = min(c, key=lambda y: (y[1], -y[0]["l"], y[0]["id"]))
        win = m["goal"] is not None
        free[b] = int((m["ko"] + (clock(min(m["goal"], 90)) + 180 if win else clock(97))) // 60)
        last[b] = x; used.add(m["id"]); n += 1; z += not win
        s += STAKE * (SELL / cost(p) - 1) if win else -STAKE
    return f"{n:4d} pariuri, {z:2d} cu 0-0 ({100 * z / max(1, n):.1f}%), rezultat {s:+.0f}$"


now = [m for m in M.values() if m["ko"] >= CUT and m["id"] in real]
day = lambda t: datetime.fromtimestamp(t, timezone.utc).strftime("%d.%m")
print(f"PROBA PE MECIURI VERZI | BUY {100 * BUY:g}c SELL {100 * SELL:g}c, minutele {FIRST}-{LAST}, {STAKE:g}$ pe pariu")
print(f"verde = prima treime dupa lambda + cote | prag luat din {len(old)} meciuri de dinainte de 15.11 | 'permis' = cate 0-0 la suta de pariuri suporta pretul")
print(f"\n1. PRET REAL POLYMARKET, {day(min((m['ko'] for m in now), default=CUT))} - {day(max((m['ko'] for m in now), default=CUT))} (fiecare meci cumparat o data)")
groups(now, rl)
print("\n2. VERZI, PRET REAL, alt pret de cumparare\n" + HEAD)
for b in (.86, .88, .90, .92, .94):
    line(f"BUY {100 * b:g}c", [m for m in now if m["green"]], rl, b)
print("\n3. CEI TREI BOTI, pe rand, doar cand sunt 2 meciuri bune odata, pret real")
print("  toate:  " + bots(now, rl)); print("  VERZI:  " + bots([m for m in now if m["green"]], rl))
print("\n4. MAI MULTE MECIURI, mai - decembrie, PRET ESTIMAT din cele reale")
groups(list(M.values()), est)
print("\nGATA, nu s-a scris nimic.")
