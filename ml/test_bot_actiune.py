"""
BOTUL PE ACTIUNE (regulile lui Vlad): live, 0-0, fara rosu, sub minutul 50, λ v2 peste 3; apoi alege dupa actiunea de pe teren. DOAR citeste baza.
Puncte: sut pe poarta 3, alt sut 0,5, corner 1, fiecare 0,10 xG 1 (fara xG: 0,10 de sut). Totul ca in realitate: botul vede numai ce era salvat in clipa aceea.
Rulare: cd /root/scannerv2 && set -a && . ./.env && set +a && python3 <cale>/ml/test_bot_actiune.py
"""
import json, os, sys, time
from bisect import bisect_right
from collections import defaultdict
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lambda_v2_daily as lv2
from test_cifra_globala import prematch

LMIN, MAXM = 3.0, 50; RNG = np.random.default_rng(3); pct = lambda v: 100 * float(v)


def main():
    import test_accuracy as ta
    t0 = time.time(); here = os.path.dirname(os.path.abspath(__file__)); conn = ta.get_conn(); cur = conn.cursor()
    for s in ("SET default_transaction_read_only = on", "SET statement_timeout = '600s'", "SET max_parallel_workers_per_gather = 0"): cur.execute(s)
    cups = set(json.load(open(os.path.join(here, "..", "public", "over05_exclusions.json")))["cups"])
    cur.execute("SELECT league_id FROM fixtures_history WHERE match_date >= '2024-01-01' AND status_short IN ('FT','AET','PEN') AND league_id IS NOT NULL GROUP BY 1 HAVING count(*) FILTER (WHERE status_short <> 'FT') >= 0.02 * count(*)"); cups |= {int(r[0]) for r in cur.fetchall()}
    cur.execute("SELECT fixture_id, min(elapsed) FILTER (WHERE type = 'Goal' AND COALESCE(detail,'') NOT ILIKE '%miss%'), min(elapsed) FILTER (WHERE type = 'Card' AND detail ~* 'red|second yellow') FROM match_events WHERE type IN ('Goal','Card') GROUP BY 1"); ev = {int(a): (b, c) for a, b, c in cur.fetchall()}
    rows = lv2.load_history(conn, "2021-01-01", set(json.load(open(os.path.join(here, "allowed_leagues.json"))))); y26 = [r for r in rows if r[0].year == 2026]; P = prematch(rows, {r[1] for r in y26}); del rows
    M = {r[1]: (r[0].timestamp(), r[5] + r[6], P[r[1]][0]) for r in y26 if r[1] in P and P[r[1]][0] > LMIN and r[2] not in cups}
    cur.execute("SELECT fixture_id, extract(epoch FROM recorded_at)::float8, elapsed, COALESCE(home_goals,0) + COALESCE(away_goals,0), COALESCE(home_sot,0) + COALESCE(away_sot,0), COALESCE(home_shots,0) + COALESCE(away_shots,0), COALESCE(home_corners,0) + COALESCE(away_corners,0), (COALESCE(home_xg,0) + COALESCE(away_xg,0))::float8 FROM live_stats WHERE elapsed BETWEEN 1 AND 90 AND fixture_id = ANY(%s::int[]) ORDER BY fixture_id, recorded_at" % ("'{" + ",".join(str(i) for i in M) + "}'"))
    L = defaultdict(list)
    for f, t, e, g, sot, sh, co, xg in cur.fetchall(): L[int(f)].append((float(t), int(e), int(g), int(sot), 3 * sot + .5 * max(sh - sot, 0) + co + 10 * (float(xg) if xg > 0 else .1 * sh), sh + co > 0 or xg > 0))
    conn.close(); L = {f: v for f, v in L.items() if any(r[5] for r in v)}; mon = lambda t: time.strftime("%m", time.gmtime(t)); z = lambda q: pct(np.mean([M[f][1] == 0 for f in q])) if len(q) else 0
    first = min(v[0][0] for v in L.values()); print(f"Meciuri 2026 cu λ peste 3, fara cupe: {len(M)}, terminate 0-0: {z(list(M)):.1f}%\nCu statistici live: {len(L)} (0-0: {z(list(L)):.1f}%), incep din {time.strftime('%d.%m.%Y', time.gmtime(first))}. Inainte de data asta nu avem actiunea salvata pe minute.")
    since = [f for f in M if M[f][0] >= first]; print(f"De atunci incoace: {len(since)} meciuri, dintre care cu statistici {pct(len([f for f in since if f in L]) / max(len(since), 1)):.0f}%")
    # Ce vede botul la clipa t: ultima citire, nu mai veche de 4 minute
    T = {f: [r[0] for r in v] for f, v in L.items()}
    def see(f, t):
        v = L[f]; i = bisect_right(T[f], t) - 1
        if i < 0 or t - v[i][0] > 240: return None
        _, e, g, sot, p, _ = v[i]
        if g > 0 or e >= MAXM or (ev.get(f, (None, None))[1] or 999) <= e: return None
        old, first_e = 0., v[0][1]
        if e > 15:
            if first_e > e - 13: return None          # nu stim cum era acum 15 minute
            for r in v[:i + 1]:
                if r[1] <= e - 15: old = r[4]
                else: break
        last = p - old; avg = p / max(e, 15) * 15; return dict(f=f, e=e, sot=sot, lam=M[f][2], tot=p, last=last, avg=avg, mix=(last + avg) / 2)
    by = defaultdict(list)
    for f in L:
        a = T[f][0]
        for k in range(int(a // 60) + 1, int(a // 60) + 80): by[k].append(f)
    C = {}
    for k, fs in by.items():
        c = [x for x in (see(f, k * 60.) for f in fs) if x]
        if c: C[k] = c
    # Normalul fiecarui minut: cate puncte au de obicei meciurile inca 0-0 la minutul acela (fara sa ne uitam la rezultat)
    SM = defaultdict(lambda: ([], []))
    for c in C.values():
        for x in c: SM[x["e"]][0].append(x["tot"]); SM[x["e"]][1].append(x["last"])
    def norm(e, j): q = [v for m in range(e - 2, e + 3) if m in SM for v in SM[m][j]]; return np.mean(q), max(np.std(q), .5)
    NO = {e: (norm(e, 0), norm(e, 1)) for e in list(SM)}
    for c in C.values():
        for x in c: a, b = NO[x["e"]]; x["zt"] = (x["tot"] - a[0]) / a[1]; x["zl"] = (x["last"] - b[0]) / b[1]
    print("Normalul la 0-0 (puncte stranse / din ultimele 15 min): " + "; ".join(f"min {e}: {NO[e][0][0]:.1f} / {NO[e][1][0]:.1f}" for e in (5, 10, 15, 25, 35, 45) if e in NO))
    ME = [("λ fix (ca acum)", 0, lambda x: x["lam"]), ("total strans (nedrept)", 0, lambda x: x["tot"]), ("ultimele 15 min", 0, lambda x: x["last"]), ("tot meciul fata de normal", 0, lambda x: x["zt"]), ("ultimele 15 fata de normal", 0, lambda x: x["zl"]),
          ("sut pe poarta + ultimele 15 min", 1, lambda x: x["last"]), ("sut pe poarta + 15 fata de normal", 1, lambda x: x["zl"]), ("sut pe poarta + λ", 1, lambda x: x["lam"]), ("actiune peste normal + λ", 2, lambda x: x["lam"])]
    yz = lambda x: M[x["f"]][1] == 0
    def pick(c, gate, s): c = [x for x in c if not gate or (x["sot"] >= 1 if gate == 1 else x["zl"] > 0)]; return max(c, key=lambda x: (s(x), x["lam"])) if c else None
    print("\n=== 1. CAND ARE DIN CE ALEGE: minim 2 meciuri deodata, o alegere la 5 minute (0-0 la suta; in paranteza fata de λ, interval 95%) ===")
    for tit, lo, same in (("toate", 2, 0), ("4 sau mai multe meciuri", 4, 0), ("minute diferite (peste 10 min intre ele)", 2, 1)):
        ks = [k for k in sorted(C) if k % 5 == 0 and len(C[k]) >= lo and (not same or max(x["e"] for x in C[k]) - min(x["e"] for x in C[k]) > 10)]; ks = [k for k in ks if any(x["sot"] >= 1 for x in C[k]) and any(x["zl"] > 0 for x in C[k])]
        if len(ks) < 60: print(f"{tit}: prea putine momente ({len(ks)})"); continue
        dy = np.unique([k // 1440 for k in ks], return_inverse=True)[1]; W = [np.bincount(RNG.integers(0, dy.max() + 1, dy.max() + 1), minlength=dy.max() + 1)[dy].astype(float) for _ in range(500)]; b0 = None
        print(f"-- {tit}: {len(ks)} momente, {dy.max() + 1} zile; la intamplare {pct(np.mean([np.mean([yz(x) for x in C[k]]) for k in ks])):.1f}")
        for nm, gate, s in ME:
            p = [pick(C[k], gate, s) for k in ks]; v = np.array([1. * yz(x) for x in p]); b0 = v if b0 is None else b0; d = [100 * np.average(v - b0, weights=w) for w in W]
            print(f"   {nm:34s} {pct(v.mean()):5.1f}" + ("" if v is b0 else f" ({np.quantile(d, .025):+.1f}..{np.quantile(d, .975):+.1f})") + f"   minut mediu {np.mean([x['e'] for x in p]):.0f}")
    print("\n=== 2. BOTUL JUCAT ADEVARAT: un meci o data, tine pana la gol sau final, apoi cauta altul ===\nregula                              cumparari   0-0   la suta [95%]    minut mediu   pe zi")
    zile = len({k // 1440 for k in C})
    for nm, gate, s in ME:
        free, B = 0, []
        for k in sorted(C):
            if k < free: continue
            x = pick(C[k], gate, s)
            if not x: continue
            f = x["f"]; B.append(x); g = ev.get(f, (None, None))[0]; m = g if M[f][1] and g else 90; free = max(k + 1, int(k + (m - x["e"]) + (17 if m > 45 and x["e"] <= 45 else 0) + 3))
        v = np.array([1. * yz(x) for x in B]); bs = [v[RNG.integers(0, len(v), len(v))].mean() for _ in range(500)]; print(f"{nm:34s} {len(B):8d} {int(v.sum()):6d}   {pct(v.mean()):5.1f} [{pct(np.quantile(bs, .025)):.1f}..{pct(np.quantile(bs, .975)):.1f}]   {np.mean([x['e'] for x in B]):8.0f} {len(B) / zile:10.1f}")
    print("\n=== 3. SPUNE ACTIUNEA CEVA? cate raman 0-0, dupa punctele din ultimele 15 minute (o citire la 10 minute de meci) ===\nminut      0-2 pct        2-5          5-9          9+        | fara sut pe poarta   cu sut pe poarta")
    R = defaultdict(dict)
    for k in C:
        for x in C[k]:
            m = x["e"] // 10 * 10
            if m >= 10 and x["f"] not in R[m]: R[m][x["f"]] = x
    for m in sorted(R):
        q = list(R[m].values()); c = lambda w: f"{pct(np.mean([yz(x) for x in w])):5.1f} ({len(w):4d})" if len(w) >= 20 else f"    - ({len(w):4d})"
        print(f"{m}-{m + 9}  " + " ".join(c([x for x in q if a <= x["last"] < b]) for a, b in ((-99, 2), (2, 5), (5, 9), (9, 999))) + " | " + c([x for x in q if x["sot"] == 0]) + "      " + c([x for x in q if x["sot"] >= 1]))
    print(f"\nDurata {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()
