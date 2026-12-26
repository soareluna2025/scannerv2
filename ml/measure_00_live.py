"""
AlohaScan — measure_00_live.py — MASURATOARE (doar citire): un meci care e 0-0 in minutul M, cat de des se termina 0-0, pe praguri de λ v2?

λ v2 e recalculat pentru FIECARE meci doar din meciurile de dinaintea lui (aceleasi formule si parametri ca ml/lambda_v2_daily.py).
Minutul primului gol vine din match_events. Meciurile cu goluri dar cu evenimente incomplete nu se ignora (altfel 0-0-urile ar iesi prea multe):
cele complete cantaresc si pentru ele, pe (treapta de λ x goluri la final).
Nu scrie in baza. Fara cote.
Rulare (o linie): vezi raspunsul (git show … > /tmp/m00.py && python3 /tmp/m00.py).
"""
import os
import sys
import math
import json
import argparse
from collections import defaultdict

APP = os.environ.get("APP_DIR", "/root/scannerv2")
sys.path.insert(0, os.path.join(APP, "ml"))
import lambda_v2_daily as v2  # noqa: E402

MINUTES = [0, 5, 10, 15, 20, 25, 30, 35, 45, 60]
THR = [0, 2.5, 2.9, 3.0, 3.1, 3.3, 3.5, 3.8]
BINS = [(0, 2.5), (2.5, 2.9), (2.9, 3.1), (3.1, 3.3), (3.3, 3.5), (3.5, 3.8), (3.8, 99)]
SELL = 99.0


def walk(rows, start):
    """λ v2 inainte de fiecare meci, apoi actualizarea ratingului — aceeasi logica ca v2.fit_ratings/predict."""
    n = max(len(rows), 1)
    b0h = math.log(max(sum(r[5] for r in rows) / n, 0.3))
    b0a = math.log(max(sum(r[6] for r in rows) / n, 0.3))
    bh, ba, att, dfn, gms, out, exp = {}, {}, {}, {}, {}, [], math.exp
    for d, fid, L, h, a, yh, ya in rows:
        known = L in bh and gms.get(h, 0) >= v2.MIN_GAMES and gms.get(a, 0) >= v2.MIN_GAMES
        if L not in bh:
            bh[L], ba[L] = b0h, b0a
        for t in (h, a):
            if t not in att:
                att[t], dfn[t], gms[t] = 0.0, 0.0, 0
        mh, ma = exp(bh[L] + att[h] + dfn[a]), exp(ba[L] + att[a] + dfn[h])
        if known and d.year >= start:
            c = lambda x: min(max(x, v2.MU_MIN), v2.MU_MAX)
            out.append((fid, L, d.year, c(mh) + c(ma), yh + ya))
        eh, ea = min(yh, v2.CLIP) - mh, min(ya, v2.CLIP) - ma
        eh_, ea_ = max(v2.ETA_MIN, v2.ETA0 / (1 + gms[h] / v2.N0)), max(v2.ETA_MIN, v2.ETA0 / (1 + gms[a] / v2.N0))
        att[h] += eh_ * eh; dfn[a] += ea_ * eh; att[a] += ea_ * ea; dfn[h] += eh_ * ea
        bh[L] += v2.ETA_B * eh; ba[L] += v2.ETA_B * ea
        gms[h] += 1; gms[a] += 1
    return out


def rate(ms, first, m):
    """→ (meciuri 0-0 in minutul m, din care 0-0 la final, procent, marja jos, marja sus)"""
    tot, ok, still, zero = defaultdict(int), defaultdict(int), defaultdict(int), 0
    for fid, _, _, lam, g in ms:
        if g == 0:
            zero += 1
            continue
        k = (next(i for i, b in enumerate(BINS) if b[0] <= lam < b[1]), min(g, 7))
        tot[k] += 1
        f = first.get(fid)
        if f and f[0] == g and f[1] >= 0:
            ok[k] += 1
            still[k] += m == 0 or f[1] > m
    w = sum(still[k] * tot[k] / ok[k] for k in still)
    n = w + zero
    if not n:
        return 0, 0, 0, 0, 0
    p, z = zero / n, 1.96
    c, q = (p + z * z / (2 * n)) / (1 + z * z / n), z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / (1 + z * z / n)
    return round(n), zero, p * 100, (c - q) * 100, (c + q) * 100


def table(title, ms, first, groups, minutes=MINUTES):
    print(f"\n{title}\n" + "λ".ljust(9) + "meciuri" + "".join(f"{'min ' + str(m) if m else 'start':>8s}" for m in minutes))
    for name, f in groups:
        s = [x for x in ms if f(x)]
        if len(s) >= 100:
            print(name.ljust(9) + f"{len(s):7d}" + "".join(f"{rate(s, first, m)[2]:7.1f}%" for m in minutes))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--start", type=int, default=2024)
    a = ap.parse_args()
    import test_accuracy as ta
    allowed = set(json.load(open(os.path.join(APP, "ml", "allowed_leagues.json"))))
    risk = set(json.load(open(os.path.join(APP, "public", "over05_exclusions.json"))).get("risk_leagues", []))
    conn = ta.get_conn()
    conn.set_session(readonly=True)
    cur = conn.cursor()
    cur.execute("SET statement_timeout = '600s'")
    rows = v2.load_history(conn, "2021-01-01", allowed)
    ms = walk(rows, a.start)
    del rows
    cur.execute("""SELECT e.fixture_id, COUNT(*), MIN(COALESCE(e.elapsed, -1)) FROM match_events e
                    WHERE e.type = 'Goal' AND COALESCE(e.detail, '') NOT ILIKE '%%miss%%'
                      AND e.fixture_id IN (SELECT fixture_id FROM fixtures_history WHERE match_date >= %s
                                           UNION SELECT fixture_id FROM fixtures WHERE match_date >= %s)
                    GROUP BY e.fixture_id""", (f"{a.start}-01-01", f"{a.start}-01-01"))
    first = {r[0]: (int(r[1]), int(r[2])) for r in cur.fetchall()}
    try:
        cur.execute("SELECT DISTINCT f.league_id FROM polymarket_links l JOIN fixtures f ON f.fixture_id = l.fixture_id")
        poly = {r[0] for r in cur.fetchall()}
    except Exception as e:
        poly = set()
        print("ligi Polymarket indisponibile:", e)
    conn.close()

    g = [x for x in ms if x[4]]
    okn = sum(1 for x in g if first.get(x[0], (0, -1))[0] == x[4] and first[x[0]][1] >= 0)
    if not g:
        print("niciun meci")
        return
    print(f"[mem] {v2.mem()}MB | {len(ms)} meciuri din {a.start} incoace, λ calculat doar din trecut | minutul primului gol cunoscut la {okn / len(g) * 100:.0f}% din cele cu gol")
    thr = [("toate" if t == 0 else f"≥ {t}", lambda x, t=t: x[3] >= t) for t in THR]
    bins = [(f"{lo}-{hi}" if hi < 99 else f"{lo}+", lambda x, lo=lo, hi=hi: lo <= x[3] < hi) for lo, hi in BINS]
    sel = [x for x in ms if x[1] in poly and x[1] not in risk]
    table("1) Cat % se termina 0-0, daca e 0-0 in minutul … (praguri, toate ligile)", ms, first, thr)
    table("2) La fel, pe trepte de λ", ms, first, bins)
    table(f"3) Doar ligile cu Polymarket ({len(poly)}), fara cele cu risc 0-0", sel, first, thr)
    use, lab = (sel, "ligile din 3") if len(sel) >= 2000 else (ms, "toate ligile")
    print(f"\n4) Pretul de cumparare la care iesi pe ZERO (vanzare 99c), {lab}\n" + "λ".ljust(9) + "".join(f"{'min ' + str(m):>8s}" for m in MINUTES[1:]))
    for n, f in thr:
        s = [x for x in use if f(x)]
        if len(s) >= 100:
            print(n.ljust(9) + "".join(f"{(1 - rate(s, first, m)[2] / 100) * SELL:7.1f}c" for m in MINUTES[1:]))
    print(f"\n5) Minutul 15, cu marja de 95% ({lab})")
    for n, f in thr:
        k, z, p, lo, hi = rate([x for x in use if f(x)], first, 15)
        if k >= 100:
            print(f"{n:9s} {k:6d} meciuri 0-0 in min 15 | {z:5d} raman 0-0 | {p:4.1f}%  (intre {lo:.1f} si {hi:.1f})")
    print(f"\n6) Minutul 15, pe ani ({lab})")
    for y in range(a.start, 2027):
        print(y, " ".join(f"| {n} {rate([x for x in use if f(x) and x[2] == y], first, 15)[2]:4.1f}%" for n, f in thr if n in ("≥ 2.9", "≥ 3.0", "≥ 3.3", "≥ 3.5")))


if __name__ == "__main__":
    main()
