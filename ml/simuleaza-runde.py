"""Planul pe runde (Vlad, 01.01.2027): trei runde pe zi; in fiecare, botii A, B, C pornesc cu 100$, fac cel mult 2 pariuri cu tot soldul si se
opresc; ce e peste 100$ se scoate. Meciurile: cele mai mari lambda din runda. Tot anul 2026. DOAR citeste baza.
Rulare, din /root/scannerv2: python3 ml/simuleaza-runde.py"""
import collections
import json
import math
import os
import random
import sys
from datetime import datetime
from zoneinfo import ZoneInfo

ROOT = os.environ.get("SCANNER_DIR", "/root/scannerv2")
sys.path.insert(0, os.path.join(ROOT, "ml"))
import numpy as np
import test_accuracy as ta
import lambda_v2_daily as lv2
import daily_picks as dp

BUY, SELL, FIRST, LAST, MONEY, STAKE, SLIP, YEAR = .92, .997, 10, 55, 100.0, 100.0, .01, 2026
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
min_l, no_cups, no_risk = (max(3.0, float(sett[0][0])), sett[0][1], sett[0][2]) if sett else (3.0, True, True)
ex = json.load(open(os.path.join(ROOT, "public", "over05_exclusions.json")))
out = (set(ex["cups"]) if no_cups else set()) | (set(ex["risk_leagues"]) if no_risk else set())
M = {}
for r, x in zip(rows, dp.replay_v2_prematch(rows)):
    if r[0].year == YEAR and x[5] == x[5] and r[2] in poly:
        M[r[1]] = dict(id=r[1], ko=r[0].timestamp(), day=r[0].date().isoformat(), lg=r[2], l=x[5] + x[6], g=r[5] + r[6], goal=None, red=999, ht=None)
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
            obs += [(k, math.log(m["l"]), math.log(-math.log(1 - p))) for k, p in at.items()]
obs = np.array(obs)
X = np.column_stack([np.ones(len(obs)), (obs[:, 0] - 30) / 20, ((obs[:, 0] - 30) / 20) ** 2, obs[:, 1] - math.log(3)])
ok = np.ones(len(obs), bool)
for _ in range(4):                                   # preturile false (oferte putine) nu trag de formula
    w, *_ = np.linalg.lstsq(X[ok], obs[ok, 2], rcond=None)
    res = obs[:, 2] - X @ w
    ok = np.abs(res) < 3 * 1.4826 * np.median(np.abs(res[ok] - np.median(res[ok])))


def guess(l, k):
    u = (k - 30) / 20
    return 1 - math.exp(-math.exp(w[0] + w[1] * u + w[2] * u * u + w[3] * (math.log(l) - math.log(3))))


def days_of(price_of, only=None, shift=0.0):
    """zi -> minut real -> meciurile pe care le-ar putea cumpara botul atunci"""
    D = collections.defaultdict(lambda: collections.defaultdict(list))
    for m in M.values():
        if m["l"] < min_l or m["lg"] in out or (only and m["id"] not in only):
            continue
        for k in KS:
            if (m["goal"] is not None and m["goal"] <= k) or m["red"] <= k:
                break
            p = price_of(m, k)
            if p is not None and p + shift + SLIP <= BUY + 1e-9:
                D[m["day"]][int((m["ko"] + clock(k)) // 60)].append((m, k, p + shift + SLIP))
    return D


TZ = ZoneInfo("Europe/Stockholm")                    # ora de pe telefonul lui Vlad
ROUNDS = [(16 * 60, 17 * 60 + 30), (18 * 60 + 30, 19 * 60 + 45), (20 * 60, 22 * 60)]
pool = collections.defaultdict(list)                 # (zi, runda) -> meciuri, cele mai mari lambda primele
for m in M.values():
    if m["l"] < min_l or m["lg"] in out:
        continue
    t = datetime.fromtimestamp(m["ko"], TZ)
    for r, (a, b) in enumerate(ROUNDS):
        if a <= t.hour * 60 + t.minute < b:
            pool[(t.date().isoformat(), r)].append(m)
for v in pool.values():
    v.sort(key=lambda m: (-m["l"], m["id"]))
year_days = sorted({d for d, _ in pool})


def plan(price_of, n, bets=2, least=2, stop=None, drop=None, days=None):
    """least = cate meciuri bune trebuie sa fie odata; stop = la al catelea 0-0 din zi se opresc toti; drop = 0-0-uri ocolite de selectie"""
    res, full, count, zeros, pays = {}, 0, 0, 0, []
    for d in days or year_days:
        total, z, ends, free = 0.0, 0, [], dict.fromkeys("ABC", -1)
        for r in range(len(ROUNDS)):
            ms = [m for m in pool.get((d, r), ()) if not (drop and m["id"] in drop)][:n]
            slot = collections.defaultdict(list)
            for m in ms:
                for k in KS:
                    if (m["goal"] is not None and m["goal"] <= k) or m["red"] <= k:
                        break
                    p = price_of(m, k)
                    if p is not None and p + SLIP <= BUY + 1e-9:
                        slot[int((m["ko"] + clock(k)) // 60)].append((m, k, p + SLIP))
            money, left, last, used, start = dict.fromkeys("ABC", MONEY), dict.fromkeys("ABC", bets), dict.fromkeys("ABC", 0), set(), set()
            for x in sorted(slot):
                if stop and sum(e <= x for e in ends) >= stop:
                    break                            # 0-0-ul se stie abia la finalul meciului
                c = [y for y in slot[x] if y[0]["id"] not in used]
                idle = [b for b in "ABC" if free[b] <= x and left[b] and money[b] > 0]
                if len(c) < least or not idle:
                    continue
                b = min(idle, key=lambda q: (last[q], q))
                m, k, p = min(c, key=lambda y: (y[1], -y[0]["l"], y[0]["id"]))
                cost = p + .05 * p * (1 - p)
                win = m["goal"] is not None
                end = int((m["ko"] + (clock(min(m["goal"], 90)) + 180 if win else clock(97))) // 60)
                used.add(m["id"]); start.add(b)
                free[b], last[b], left[b] = end, x, left[b] - 1
                money[b] = money[b] * SELL / cost if win else 0.0
                count += 1; pays.append(cost)
                if not win:
                    z += 1; ends.append(end)
            total += sum(money[b] - MONEY for b in start)
            full += sum(left[b] == 0 for b in start)
        if z or total:
            res[d] = (total, z)
        zeros += z
    v = np.array([x[0] for x in res.values()]) if res else np.zeros(1)
    return dict(sum=v.sum(), days=len(res), n=count, z=zeros, up=int((v > 0).sum()), best=v.max(), worst=v.min(), res=res, full=full,
                ok=100 * (1 - sum(pays) / max(1, len(pays)) / SELL))


def show(t, q):
    print(f"{t.ljust(27)}{q['n']:6d}{q['z']:5d}{100 * q['z'] / max(1, q['n']):7.1f}%{q['ok']:7.1f}%{q['sum']:+9.0f}${q['days']:7d}{q['up']:8d}   {q['worst']:+.0f}$ / {q['best']:+.0f}$")


est, rl = (lambda m, k: guess(m["l"], k)), (lambda m, k: real.get(m["id"], {}).get(k))
HEAD = f"{''.ljust(27)}pariuri 0-0   0-0%  permis  rezultat   zile  pe plus   cea mai rea / buna zi"
sz = [len(v) for v in pool.values()]
print(f"PLANUL PE RUNDE, {YEAR} | A, B, C cu cate 100$ la fiecare runda, cel mult 2 pariuri, tot soldul | BUY {100 * BUY:g}c SELL {100 * SELL:g}c, minutele {FIRST}-{LAST}, lambda {min_l:g}+")
print("rundele (ora telefonului): " + ", ".join(f"{a // 60}:{a % 60:02d}-{b // 60}:{b % 60:02d}" for a, b in ROUNDS))
print(f"meciuri pe runda: in medie {sum(sz) / max(1, 3 * len(year_days)):.1f}, runde cu 6+: {sum(x >= 6 for x in sz)}, cu 20+: {sum(x >= 20 for x in sz)}, din {3 * len(year_days)}")
picked = [m for v in pool.values() for m in v]
zero = [m["id"] for m in picked if not m["g"]]
print(f"in rundele astea: {len(picked)} meciuri, {len(zero)} cu 0-0 ({100 * len(zero) / max(1, len(picked)):.1f}%)")

print(f"\n1. CU LAMBDA, TOT ANUL (pret estimat)\n{HEAD}")
main = plan(est, 20)
show("20 meciuri pe runda", main)
show("6 meciuri pe runda", plan(est, 6))
show("20, stop la al doilea 0-0", plan(est, 20, stop=2))
show("20, fara regula de 2 meciuri", plan(est, 20, least=1))
show("20, un singur pariu", plan(est, 20, bets=1))
by = collections.defaultdict(list)
for t, z in main["res"].values():
    by[min(z, 3)].append(t)
print("  zilele dupa cate 0-0 au prins botii: " + " | ".join(f"{'3+' if k == 3 else k}: {len(by[k])} zile, in medie {np.mean(by[k]):+.0f}$" for k in sorted(by)))

busy = [d for d in year_days if sum(len(pool.get((d, r), ())) for r in range(3)) >= 25]
if busy:
    print(f"\n2. DOAR ZILELE PLINE (25+ meciuri in cele trei runde): {len(busy)} zile\n{HEAD}")
    show("20 meciuri pe runda", plan(est, 20, days=busy))
    show("6 meciuri pe runda", plan(est, 6, days=busy))

print(f"\n3. CU PRET REAL (doar lunile in care il avem)\n{HEAD}")
show("20 meciuri pe runda", plan(rl, 20))

print(f"\n4. DACA SELECTIA TA AR OCOLI O PARTE DIN 0-0 (20 pe runda, pret estimat, media a 40 de incercari)\n{'0-0 in selectie'.ljust(22)}0-0 la pariuri    rezultat pe an    intre")
base = 100 * len(zero) / max(1, len(picked))
for want in (3, 2, 1):
    if want >= base:
        continue
    keep = want / 100 * (len(picked) - len(zero)) / (1 - want / 100)
    got = [plan(est, 20, drop=set(rnd.sample(zero, max(0, round(len(zero) - keep))))) for _ in range(40)]
    q = sorted(g["sum"] for g in got)
    print(f"{f'{want} din 100':22}{100 * np.mean([g['z'] / max(1, g['n']) for g in got]):8.1f}%{np.mean(q):+17.0f}$     {q[1]:+.0f}$ si {q[-2]:+.0f}$")
print("\nGATA, nu s-a scris nimic.")
