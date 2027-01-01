"""Cei trei boti pe tot anul 2026 (Vlad, 01.01.2027): fiecare are 100$, pune 100$ pe pariu, BUY cel mult 92c, SELL 99,7c, minutele 10-55, lambda 3+.
Rezultatele, minutul golurilor si lambda (calculat doar din trecut) sunt reale. Pretul minut cu minut exista doar din noiembrie, deci pentru
restul anului e estimat din lambda si minut, dupa preturile reale. DOAR citeste baza. Rulare, din /root/scannerv2: python3 ml/simuleaza-an.py"""
import collections
import json
import math
import os
import random
import sys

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


def play(D, strict):
    """strict: botul are doar cei 100$ ai lui si se opreste cand nu mai are miza. Altfel: pune mereu 100$, si dupa un 0-0."""
    B = [dict(n=n, money=MONEY, last=-1, bets=0, zero=0, stop=None, low=MONEY) for n in "ABC"]
    log = []
    for d in sorted(D):
        used, before = set(), -9
        for b in B:
            b["free"] = -1
        for x in sorted(D[d]):
            c = [y for y in D[d][x] if y[0]["id"] not in used]
            if len(c) < 2 or x - before < 1:
                continue
            idle = [b for b in B if b["free"] <= x and (not strict or b["money"] >= STAKE)]
            if not idle:
                continue
            b = min(idle, key=lambda b: b["last"])
            m, k, p = min(c, key=lambda y: (y[1], -y[0]["l"], y[0]["id"]))
            used.add(m["id"]); before = b["last"] = x
            cost = p + .05 * p * (1 - p)
            win = m["goal"] is not None
            gain = STAKE * (SELL / cost - 1) if win else -STAKE
            b["free"] = int((m["ko"] + (clock(min(m["goal"], 90)) + 180 if win else clock(97))) // 60)
            b["money"] += gain; b["bets"] += 1; b["zero"] += not win; b["low"] = min(b["low"], b["money"])
            if strict and b["money"] < STAKE and not b["stop"]:
                b["stop"] = d
            log.append((d, b["n"], k, p, win, gain, cost))
    return B, log


def line(t, log):
    n, z = len(log), sum(not x[4] for x in log)
    return f"{t.ljust(12)}{n:6d}{z:5d}{100 * z / n:7.1f}%{100 * (1 - sum(x[6] for x in log) / n / SELL):8.1f}%{100 * sum(x[3] for x in log) / n:7.1f}{sum(x[5] for x in log):+10.0f}$" if n else f"{t.ljust(12)}     0"


ok_m = [m for m in M.values() if m["l"] >= min_l and m["lg"] not in out]
D = days_of(lambda m, k: guess(m["l"], k))
print(f"TREI BOTI, ANUL {YEAR} | 100$ fiecare, miza 100$ | BUY cel mult {100 * BUY:g}c, SELL {100 * SELL:g}c, minutele {FIRST}-{LAST} | lambda {min_l:g}+, fara cupe {'da' if no_cups else 'nu'}, fara risc {'da' if no_risk else 'nu'}")
print(f"meciuri {len(ok_m)}, cu 0-0: {sum(not m['g'] for m in ok_m)} | minutul golului luat de la alt meci: {lost} din {len(M)} (toate lambda) | preturi reale: {len(real)} meciuri din {min((M[f]['day'] for f in real), default='-')}")
print("pretul estimat (centi), lambda 3 / 3,5 / 4: " + " | ".join(f"min {k}: " + " / ".join(f"{100 * guess(l, k):.0f}" for l in (3, 3.5, 4)) for k in (10, 20, 30, 40, 50)))

B, log = play(D, True)
print(f"\n1. CU 100$ IN FIECARE BOT SI ATAT: 300$ -> {sum(b['money'] for b in B):.0f}$")
for b in B:
    print(f"  Bot {b['n']}: {b['bets']} pariuri, {b['zero']} cu 0-0, final {b['money']:.0f}$" + (f", oprit {b['stop']} (sub 100$)" if b["stop"] else ""))

B, log = play(D, False)
HEAD = f"{''.ljust(12)}pariuri  0-0   0-0%  permis%   pret   rezultat"
print(f"\n2. PUNE MEREU 100$, TOT ANUL (si dupa un 0-0): {sum(x[5] for x in log):+.0f}$\n{HEAD}")
for mo in range(1, 13):
    print(line(f"{YEAR}-{mo:02d}", [x for x in log if int(x[0][5:7]) == mo]))
print(line("TOT ANUL", log))
for b in B:
    print(f"  Bot {b['n']}: {b['bets']} pariuri, {b['zero']} cu 0-0, {b['money'] - MONEY:+.0f}$, cel mai jos {b['low'] - MONEY:+.0f}$")
day = collections.defaultdict(float)
for x in log:
    day[x[0]] += x[5]
v = np.array([day[d] for d in D])
bs = np.random.default_rng(7).choice(v, (4000, len(v))).sum(1)
print(f"  norocul: 95% din anii trasi la sorti ies intre {np.quantile(bs, .025):+.0f}$ si {np.quantile(bs, .975):+.0f}$, pe plus {100 * (bs > 0).mean():.0f}%")
acc, low, top = 0.0, 0.0, 0.0
for x in log:
    acc += x[5]; top = max(top, acc); low = min(low, acc - top)
print(f"  cea mai mare cadere de la un varf: {low:.0f}$")

print(f"\n3. CAT DE BUNA E ESTIMAREA PRETULUI (aceleasi reguli, miza mereu 100$)\n{HEAD}")
both = {f for f in real}
print(line("pret real", play(days_of(lambda m, k: real[m["id"]].get(k), both), False)[1]), "  <- doar meciurile cu pret real")
print(line("estimat", play(days_of(lambda m, k: guess(m["l"], k), both), False)[1]), "  <- aceleasi meciuri")
for s in (-.01, .01):
    print(line(f"an, {100 * s:+.0f}c", play(days_of(lambda m, k: guess(m["l"], k), None, s), False)[1]), f"  <- daca piata era cu 1c mai {'ieftina' if s < 0 else 'scumpa'}")
print("\n0-0% sub permis% = pe plus. GATA, nu s-a scris nimic.")
