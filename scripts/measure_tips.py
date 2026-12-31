"""ALOHA TIPS (Vlad, 31.12.2026): merita biletele? DOAR citeste baza, nu scrie nimic.

λ v2 se reface meci cu meci, numai din meciurile de dinainte (ca in ml/lambda_v2_daily.py), si se compara cu cotele Bet365 salvate.
1. cat de corecta e sansa noastra pe fiecare piata   2. pariuri simple, dupa cat de buna pare cota
3. bilete de 3 selectii din 3 meciuri, cota peste 2,00: cat ies si cat castiga clientul care le joaca pe toate.
Cotele se folosesc doar la masurat, niciodata in λ (zidul anti-cote).
Rulare: cd /root/scannerv2 && set -a && . ./.env && set +a && python3 scripts/measure_tips.py
"""
import json, math, os, re, sys
from collections import defaultdict
from itertools import groupby

APP = os.environ.get("APP_DIR", "/root/scannerv2")
sys.path.insert(0, APP + "/ml")
import lambda_v2_daily as L2
import test_accuracy as ta

MARKETS = {1: "1X2", 12: "sansa dubla", 2: "egal=banii inapoi", 5: "Over/Under", 8: "GG", 16: "goluri gazde", 17: "goluri oaspeti",
           27: "gazdele nu primesc", 28: "oaspetii nu primesc", 24: "rezultat+GG", 25: "rezultat+goluri"}
LINE = re.compile(r"^(Over|Under) (\d\.5)$")
MIX = re.compile(r"^(Home|Draw|Away)/(Over|Under) (\d\.5)$")
SIDE = {"Home": lambda h, a: h > a, "Draw": lambda h, a: h == a, "Away": lambda h, a: h < a}
DOUBLE = {"Home/Draw": lambda h, a: h >= a, "Draw/Home": lambda h, a: h >= a, "Home/Away": lambda h, a: h != a, "Draw/Away": lambda h, a: h <= a, "Away/Draw": lambda h, a: h <= a}


def rule(bet, v):
    """(h, a) -> True / False / None (banii inapoi); None in loc de functie = varianta nefolosita."""
    def line(total):
        m = LINE.match(v)
        if not m:
            return None
        x = float(m[2])
        return (lambda h, a: total(h, a) > x) if m[1] == "Over" else (lambda h, a: total(h, a) < x)
    if bet == 1:
        return SIDE.get(v)
    if bet == 12:
        return DOUBLE.get(v)
    if bet == 2:
        return {"Home": lambda h, a: None if h == a else h > a, "Away": lambda h, a: None if h == a else h < a}.get(v)
    if bet == 5:
        return line(lambda h, a: h + a)
    if bet == 16:
        return line(lambda h, a: h)
    if bet == 17:
        return line(lambda h, a: a)
    yes = {8: lambda h, a: h > 0 and a > 0, 27: lambda h, a: a == 0, 28: lambda h, a: h == 0}.get(bet)
    if yes:
        return yes if v == "Yes" else (lambda h, a: not yes(h, a)) if v == "No" else None
    if bet == 24:
        p = v.split("/")
        if len(p) != 2 or p[0] not in SIDE or p[1] not in ("Yes", "No"):
            return None
        return lambda h, a: SIDE[p[0]](h, a) and ((h > 0 and a > 0) == (p[1] == "Yes"))
    if bet == 25:
        m = MIX.match(v)
        return (lambda h, a: SIDE[m[1]](h, a) and ((h + a > float(m[3])) == (m[2] == "Over"))) if m else None


def pois(mu, n=11):
    out, p = [], math.exp(-mu)
    for k in range(n):
        out.append(p)
        p *= mu / (k + 1)
    return out


def causal_lambdas(rows, wanted):
    """λ v2 pentru fiecare meci cerut, din starea de dinainte de ora lui (meciurile cu aceeasi ora nu se vad intre ele)."""
    old = [r for r in rows if r[0].year < 2022] or rows[:5000]
    b0h, b0a = (math.log(max(sum(r[i] for r in old) / len(old), 0.3)) for i in (5, 6))
    S, out, exp = {"bh": {}, "ba": {}, "att": {}, "dfn": {}, "gms": {}}, {}, math.exp
    bh, ba, att, dfn, gms = (S[k] for k in ("bh", "ba", "att", "dfn", "gms"))
    for _, grp in groupby(rows, key=lambda r: r[0]):
        grp = list(grp)
        for r in grp:
            if r[1] in wanted:
                p = L2.predict(S, r[2], r[3], r[4])
                if p:
                    out[r[1]] = (p[0], p[1], r[5], r[6], r[0])
        for _, _, L, h, a, yh, ya in grp:
            if L not in bh:
                bh[L], ba[L] = b0h, b0a
            for t in (h, a):
                if t not in att:
                    att[t], dfn[t], gms[t] = 0.0, 0.0, 0
            eh = min(yh, L2.CLIP) - exp(bh[L] + att[h] + dfn[a])
            ea = min(ya, L2.CLIP) - exp(ba[L] + att[a] + dfn[h])
            eh_, ea_ = (max(L2.ETA_MIN, L2.ETA0 / (1.0 + gms[t] / L2.N0)) for t in (h, a))
            att[h] += eh_ * eh; dfn[a] += ea_ * eh; att[a] += ea_ * ea; dfn[h] += eh_ * ea
            bh[L] += L2.ETA_B * eh; ba[L] += L2.ETA_B * ea
            gms[h] += 1; gms[a] += 1
    return out


def stats(x):
    n = len(x); m = sum(x) / n
    return m, 1.96 * math.sqrt(sum((v - m) ** 2 for v in x) / max(n - 1, 1) / n)


def main():
    conn = ta.get_conn()
    conn.set_session(readonly=True)
    allowed = set(json.load(open(APP + "/ml/allowed_leagues.json")))
    with conn.cursor() as c:
        c.execute("SET statement_timeout='300s'")
    rows = L2.load_history(conn, "2021-01-01", allowed)
    print(f"[mem] {L2.mem()}MB | meciuri in istoric: {len(rows)}", flush=True)
    odds = defaultdict(list)
    with conn.cursor("cote") as c:
        c.itersize = 50000
        c.execute("SELECT fixture_id, bet_id, value_name, value_odd FROM odds WHERE bookmaker_id = 8 AND bet_id = ANY(%s) AND value_odd BETWEEN 1.05 AND 15", (list(MARKETS),))
        rules = {}
        for fid, bet, v, odd in c:
            k = (bet, v)
            if k not in rules:
                rules[k] = rule(bet, v)
            if rules[k]:
                odds[fid].append((k, float(odd)))
    lam = causal_lambdas(rows, odds)
    del rows
    print(f"[mem] {L2.mem()}MB | meciuri cu cote: {len(odds)} | cu λ v2 si cote: {len(lam)}", flush=True)
    grid = [(h, a) for h in range(11) for a in range(11)]
    B = []                     # (zi, ora, meci, piata, varianta, sansa, cota, rezultat, sansa pietei)
    for fid, (mh, ma, gh, ga, at) in lam.items():
        ph, pa = pois(mh), pois(ma)
        cells = [(h, a, ph[h] * pa[a]) for h, a in grid]
        total = sum(x[2] for x in cells)
        for (bet, v), odd in odds.pop(fid):
            f = rules[(bet, v)]; win = lost = 0.0
            for h, a, p in cells:
                r = f(h, a)
                if r is True: win += p
                elif r is False: lost += p
            if win + lost <= 0: continue
            B.append((at.date(), at, fid, bet, v, win / (win + lost), odd, f(gh, ga), win / total, 1 - (win + lost) / total))
    days = sorted({b[0] for b in B})
    print(f"perioada {days[0]} -> {days[-1]} | variante de pariu: {len(B)}")
    # Castigul unui pariu de 1: cota-1, -1 sau 0 (banii inapoi). ev = ce credem noi ca aduce.
    gain = lambda b: 0.0 if b[7] is None else b[6] - 1 if b[7] else -1.0
    ev = lambda b: b[8] * b[6] + b[9] - 1

    print("\n1. SANSA NOASTRA FATA DE REALITATE (toate variantele cu cota 1,20-5)\npiata                  pariuri  noi%  iesit%  | cand noi zicem 60%+: noi%  iesit%")
    for bet, name in MARKETS.items():
        x = [b for b in B if b[3] == bet and 1.2 <= b[6] <= 5 and b[7] is not None]
        if len(x) < 100: continue
        y = [b for b in x if b[5] >= 0.6]
        f = lambda z: f"{100 * sum(b[5] for b in z) / len(z):5.1f}  {100 * sum(b[7] for b in z) / len(z):5.1f}" if len(z) >= 50 else "    -      -"
        print(f"{name:<22}{len(x):>8} {f(x)}   | {len(y):>10}  {f(y)}")

    print("\n2. PARIURI SIMPLE, unul pe meci, cel mai bun dupa noi (cota 1,20-3)\navantaj crezut     pariuri  iesit%  cota   castig la 100$  (marja)")
    best = {}
    for b in B:
        if 1.2 <= b[6] <= 3 and (b[2] not in best or ev(b) > ev(best[b[2]])): best[b[2]] = b
    for lo, hi in ((-1, 0), (0, .05), (.05, .1), (.1, .2), (.2, 9)):
        x = [b for b in best.values() if lo <= ev(b) < hi]
        if len(x) < 30: continue
        m, s = stats([gain(b) for b in x])
        nm = "sub zero" if lo < 0 else f"{100 * lo:.0f}-{100 * hi:.0f}%" if hi < 1 else "peste 20%"
        print(f"{nm:<18}{len(x):>8}  {100 * sum(b[7] is True for b in x) / len(x):5.1f}  {sum(b[6] for b in x) / len(x):5.2f}  {100 * m:>10.1f}      ({100 * s:.1f})")

    # Biletul: 3 meciuri diferite din aceeasi zi, fiecare cota minimum 1,26 (deci peste 2,00). Cel mult 5 pe zi, fara meci repetat.
    def tickets(pick, score, per_day=5):
        by = defaultdict(dict)
        for b in B:
            if 1.26 <= b[6] <= 2.2 and pick(b):
                d = by[b[0]]
                if b[2] not in d or score(b) > score(d[b[2]]): d[b[2]] = b
        out = []
        for day in sorted(by):
            c = sorted(by[day].values(), key=score, reverse=True)
            out += [c[i:i + 3] for i in range(0, min(len(c) - 2, per_day * 3), 3) if len(c[i:i + 3]) == 3]
        return out

    def show(name, T):
        if len(T) < 20:
            print(f"{name:<25}{len(T):>6}   prea putine"); return
        est = won = 0; pay = []; odd = []; fee = []
        for t in T:
            p = o = 1.0
            for b in t:
                p *= b[5]; o *= b[6] if b[7] else 1.0 if b[7] is None else 0.0
            est += p; q = 1.0
            for b in t: q *= b[6]
            odd.append(q); pay.append(o - 1); won += o > 1
            fee.append(10 * (o - 1) - (1 if o > 1 else 0))      # miza 10, plateste 1 catre Aloha doar la castig
        m, s = stats(pay)
        print(f"{name:<25}{len(T):>6}  {100 * est / len(T):5.1f}  {100 * won / len(T):5.1f}  {sum(odd) / len(T):5.2f}  {100 * m:>8.1f} ({100 * s:4.1f})  {sum(fee) / len(T):>7.2f}")

    HEAD = "fel                      bilete   noi%  iesit%  cota   la 100$ (marja)  la 10$ cu taxa"
    half = days[len(days) // 2]
    KINDS = [("cele mai sigure", lambda b: True, lambda b: b[5]),
             ("sigure, 72%+", lambda b: b[5] >= .72, lambda b: b[5]),
             ("sigure si cota buna", lambda b: b[5] >= .6 and ev(b) >= .03, lambda b: b[5]),
             ("cel mai mare avantaj", lambda b: b[5] >= .5 and ev(b) >= .05, ev),
             ("doar goluri, cota buna", lambda b: b[3] in (5, 8, 16, 17) and b[5] >= .6 and ev(b) >= .03, lambda b: b[5]),
             ("doar 1X2/dubla, cota buna", lambda b: b[3] in (1, 2, 12) and b[5] >= .6 and ev(b) >= .03, lambda b: b[5]),
             ("la intamplare (control)", lambda b: True, lambda b: (b[2] * 7919 + (b[3] * 131 + sum(map(ord, b[4])) * 17) % 9973) % 10007)]
    print("\n3. BILETE DE 3 SELECTII, COTA PESTE 2,00\n" + HEAD)
    made = [(n, tickets(p, s)) for n, p, s in KINDS]
    for n, T in made: show(n, T)
    print("\n4. ACELEASI, PE JUMATATI DE PERIOADA (daca difera mult, a fost noroc)\n" + HEAD)
    for n, T in made[:-1]:
        show(n[:20] + " 1", [t for t in T if t[0][0] < half]); show(n[:20] + " 2", [t for t in T if t[0][0] >= half])
    print("\nla 100$ = castigul mediu al clientului la un bilet de 100$, fara taxa. GATA, nu s-a scris nimic.")
    conn.close()


if __name__ == "__main__":
    main()
