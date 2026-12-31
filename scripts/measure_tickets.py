"""ALOHA TIPS: cele 14 bilete zilnice ale lui Vlad (31.12.2026), pe istoric. DOAR citeste baza, nu scrie nimic.

In fiecare zi, de la 06:00 la 06:00 (ora Germaniei), cate 2 bilete pe fiecare treapta de cota: 1,15 / 1,30 / 1,50 / 2,00 / 2-3 / 3-5 / 5+.
Pe fiecare treapta se cauta combinatia cu cea mai mare sansa care ajunge la cota ceruta, din meciuri diferite. Un meci sta in cel mult
2 bilete pe zi si niciodata in ambele bilete ale aceleiasi trepte. Sansa vine din λ v2, din piata (cota fara marja casei) sau din amandoua.
Rulare: cd /root/scannerv2 && set -a && . ./.env && set +a && python3 scripts/measure_tickets.py
"""
import json, math, sys, time
from collections import Counter, defaultdict
from datetime import timedelta
from zoneinfo import ZoneInfo

import numpy as np
import measure_tips as T
from measure_tips import APP, L2, MARKETS, ta

TIERS = [("1,15", 1.12, 1.20), ("1,30", 1.25, 1.38), ("1,50", 1.42, 1.60), ("2,00", 1.85, 2.15), ("2-3", 2.15, 3.0), ("3-5", 3.0, 5.0), ("5+", 5.0, 10.0)]
BIN, NB, MAXK, PER_DAY = 0.01, 232, 6, 60
BERLIN = ZoneInfo("Europe/Berlin")


def group(bet, v):
    """Variantele care se exclud intre ele (din ele se scoate marja casei) si cate dintre ele ies deodata."""
    if bet in (5, 16, 17):
        return (bet, v.split()[1]), 1
    if bet == 25:
        return (bet, v.split()[1]), 1
    return (bet, ""), 2 if bet == 12 else 1


SIZE = {1: 3, 12: 3, 2: 2, 5: 2, 8: 2, 16: 2, 17: 2, 27: 2, 28: 2, 24: 6, 25: 6}


def best(day, lo, hi, kmin, used, ban):
    """Combinatia cu cea mai mare sansa, cu cota intre lo si hi. day = [(meci, [(log cota, log sansa, pariu)])]."""
    ms = [m for m in day if used[m[0]] < 2 and m[0] not in ban]
    S = np.full((MAXK + 1, NB), -np.inf); S[0, 0] = 0.0
    back = []
    for _, opts in ms:
        N = S.copy(); C = np.full((MAXK + 1, NB), -1, dtype=np.int16)
        for i, (lo_, lp, _b) in enumerate(opts):
            s = int(round(lo_ / BIN))
            if s >= NB or s < 1: continue
            t = S[:-1, :NB - s] + lp
            view, cv = N[1:, s:], C[1:, s:]
            w = t > view
            view[w] = t[w]; cv[w] = i
        S = N; back.append(C)
    a, b = int(math.ceil(math.log(lo) / BIN)), min(int(math.log(hi) / BIN), NB - 1)
    part = S[kmin:, a:b + 1]
    if not part.size or not np.isfinite(part.max()): return None
    k, s = np.unravel_index(int(part.argmax()), part.shape); k += kmin; s += a
    out = []
    for (fid, opts), C in zip(reversed(ms), reversed(back)):
        i = C[k, s]
        if i >= 0:
            out.append(opts[i][2]); s -= int(round(opts[i][0] / BIN)); k -= 1
    return out


def build(days, kmin=1):
    out = []
    for d in sorted(days):
        used = Counter()
        for ti, (_, lo, hi) in enumerate(TIERS):
            ban = set()
            for _ in range(2):
                t = best(days[d], lo, hi, kmin, used, ban)
                if not t: break
                for b in t: used[b["f"]] += 1; ban.add(b["f"])
                out.append((d, ti, t))
    return out


def settle(t):
    p = o = pay = 1.0
    for b in t:
        p *= b["p"]; o *= b["o"]; pay *= b["o"] if b["r"] else 1.0 if b["r"] is None else 0.0
    return p, o, pay


def show(name, X, days):
    print(f"\n{name}\ntreapta  bilete  noi%  iesit%  cota  selectii  client la 10$  cu 1$ taxa  Aloha pe bilet")
    tot = []
    for ti, (n, _, _) in enumerate(TIERS + [("TOATE", 0, 0)]):
        x = [settle(t) + (len(t),) for d, i, t in X if i == ti or n == "TOATE"]
        if len(x) < 20: print(f"{n:<7}{len(x):>7}   prea putine"); continue
        won = [v[2] > 1 for v in x]
        m, s = T.stats([10 * (v[2] - 1) for v in x])
        w = sum(won) / len(x)
        print(f"{n:<7}{len(x):>7}  {100 * sum(v[0] for v in x) / len(x):5.1f}  {100 * w:5.1f}  {sum(v[1] for v in x) / len(x):5.2f}  {sum(v[3] for v in x) / len(x):6.1f}   {m:>+7.2f} ({s:.2f})  {m - w:>+7.2f}   {w:>7.2f}")
    per = Counter(d for d, _, _ in X); wins = Counter(d for d, _, t in X if settle(t)[2] > 1)
    full = [d for d in per if per[d] == 14]
    print(f"zile {len(per)}, cu toate cele 14 bilete {len(full)} | bilete castigatoare pe zi (zilele pline): {sum(wins[d] for d in full) / max(len(full), 1):.1f} din 14")


def load():
    conn = ta.get_conn(); conn.set_session(readonly=True)
    allowed = set(json.load(open(APP + "/ml/allowed_leagues.json")))
    with conn.cursor() as c: c.execute("SET statement_timeout='300s'")
    rows = L2.load_history(conn, "2021-01-01", allowed)
    odds = defaultdict(list); rules = {}
    with conn.cursor("cote") as c:
        c.itersize = 50000
        c.execute("SELECT fixture_id, bet_id, value_name, value_odd FROM odds WHERE bookmaker_id = 8 AND bet_id = ANY(%s) AND value_odd BETWEEN 1.01 AND 60", (list(MARKETS),))
        for fid, bet, v, odd in c:
            k = (bet, v)
            if k not in rules: rules[k] = T.rule(bet, v)
            if rules[k]: odds[fid].append((k, float(odd)))
    conn.close()
    return T.causal_lambdas(rows, odds), odds, rules


def main():
    t0 = time.time()
    lam, odds, rules = load()
    print(f"[mem] {L2.mem()}MB | meciuri cu λ v2 si cote: {len(lam)}", flush=True)
    grid = [(h, a) for h in range(11) for a in range(11)]
    base = defaultdict(list)
    for fid, (mh, ma, gh, ga, at) in lam.items():
        ph, pa = T.pois(mh), T.pois(ma); cells = [(h, a, ph[h] * pa[a]) for h, a in grid]
        vs = odds.pop(fid); inv, cnt = defaultdict(float), Counter()
        for (bet, v), o in vs:
            g, _ = group(bet, v); inv[g] += 1 / o; cnt[g] += 1
        L = []
        for (bet, v), o in vs:
            g, k = group(bet, v)
            if not 1.04 <= o <= 8 or cnt[g] != SIZE[bet] or not k <= inv[g] <= k * 1.35: continue
            f = rules[(bet, v)]; w = l = 0.0
            for h, a, p in cells:
                r = f(h, a)
                if r is True: w += p
                elif r is False: l += p
            if w + l > 0: L.append((bet, v, o, w / (w + l), k / o / inv[g], f(gh, ga)))
        if L: base[(at.astimezone(BERLIN) - timedelta(hours=6)).date()].append((fid, L))
    ds = sorted(base); half = ds[len(ds) // 2]
    print(f"perioada {ds[0]} -> {ds[-1]} | zile {len(ds)} | meciuri pe zi, median: {sorted(len(v) for v in base.values())[len(ds) // 2]}", flush=True)

    def days(mix):
        out = {}
        for d, ms in base.items():
            day = []
            for fid, L in ms:
                o = [dict(f=fid, o=o, p=min(mix(p, q), .995), r=r, b=(bet, v)) for bet, v, o, p, q, r in L]
                o.sort(key=lambda b: (-b["o"], -b["p"])); keep, top = [], 0
                for b in o:                                     # doar variantele pe care nimeni nu le bate si la cota, si la sansa
                    if b["p"] > top: keep.append((math.log(b["o"]), math.log(b["p"]), b)); top = b["p"]
                if keep: day.append((fid, keep))
            day.sort(key=lambda m: -max(x[0] + x[1] for x in m[1]))
            out[d] = day[:PER_DAY]
        return out

    WAYS = [("A. SANSA DIN λ v2", lambda p, q: p), ("B. SANSA DIN PIATA (cota fara marja casei)", lambda p, q: q), ("C. JUMATATE λ v2, JUMATATE PIATA", lambda p, q: (p + q) / 2)]
    for n, mix in WAYS:
        D = days(mix); X = build(D); show(n, X, D)
        for h, f in (("prima jumatate", lambda d: d < half), ("a doua jumatate", lambda d: d >= half)):
            x = [settle(t)[2] for d, _, t in X if f(d)]
            if len(x) > 20: m, s = T.stats([10 * (v - 1) for v in x]); print(f"  {h}: client la 10$ {m:+.2f} ({s:.2f})")
        sys.stdout.flush()
    show("D. CA LA C, DAR MINIMUM 3 SELECTII PE BILET", build(days(WAYS[2][1]), 3), None)
    print(f"\nclient la 10$ = castigul mediu pe bilet la miza 10$; in paranteza marja. Aloha pe bilet = USDC de la un client. {time.time() - t0:.0f} s. GATA, nu s-a scris nimic.")


if __name__ == "__main__":
    main()
