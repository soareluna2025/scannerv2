"""
SISTEMUL LUI VLAD, pe actiune, fara λ in alegere. DOAR citeste baza.
Meciuri: regula lui (λ v2 > 2,9, fara ligile cu risc 0-0, fara cupe), live, 0-0, fara rosu, sub minutul 50, cu statistici pe minute (din 17.05.2026).
Contor = 90 - minut + 2 min la fiecare sut pe poarta + 1 min la fiecare corner. Meciul mort nu se cumpara. Castiga contorul cel mai mare.
Botul vede numai ce era salvat in clipa aceea.
Rulare: cd /root/scannerv2 && set -a && . ./.env && set +a && python3 <cale>/ml/test_sistem_actiune.py
"""
import json, os, sys, time
from bisect import bisect_right
from collections import defaultdict
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lambda_v2_daily as lv2
from test_cifra_globala import prematch

LMIN, MAXM = 2.9, 50; RNG = np.random.default_rng(4); pct = lambda v: 100 * float(v)


def main():
    import test_accuracy as ta
    t0 = time.time(); here = os.path.dirname(os.path.abspath(__file__)); conn = ta.get_conn(); cur = conn.cursor()
    for s in ("SET default_transaction_read_only = on", "SET statement_timeout = '600s'", "SET max_parallel_workers_per_gather = 0"): cur.execute(s)
    ex = json.load(open(os.path.join(here, "..", "public", "over05_exclusions.json"))); out = set(ex["cups"]) | set(ex["risk_leagues"])
    cur.execute("SELECT league_id FROM fixtures_history WHERE match_date >= '2024-01-01' AND status_short IN ('FT','AET','PEN') AND league_id IS NOT NULL GROUP BY 1 HAVING count(*) FILTER (WHERE status_short <> 'FT') >= 0.02 * count(*)"); out |= {int(r[0]) for r in cur.fetchall()}
    cur.execute("SELECT fixture_id, min(elapsed) FILTER (WHERE type = 'Goal' AND COALESCE(detail,'') NOT ILIKE '%miss%'), min(elapsed) FILTER (WHERE type = 'Card' AND detail ~* 'red|second yellow') FROM match_events WHERE type IN ('Goal','Card') GROUP BY 1"); ev = {int(a): (b, c) for a, b, c in cur.fetchall()}
    rows = lv2.load_history(conn, "2021-01-01", set(json.load(open(os.path.join(here, "allowed_leagues.json"))))); y26 = [r for r in rows if r[0].year == 2026]; P = prematch(rows, {r[1] for r in y26}); del rows
    M = {r[1]: (r[5] + r[6] == 0, P[r[1]][0]) for r in y26 if r[1] in P and P[r[1]][0] > LMIN and r[2] not in out}
    cur.execute("SELECT fixture_id, extract(epoch FROM recorded_at)::float8, elapsed, COALESCE(home_goals,0) + COALESCE(away_goals,0), COALESCE(home_sot,0) + COALESCE(away_sot,0), COALESCE(home_shots,0) + COALESCE(away_shots,0), COALESCE(home_corners,0) + COALESCE(away_corners,0) FROM live_stats WHERE elapsed BETWEEN 1 AND 90 AND fixture_id = ANY(%s::int[]) ORDER BY fixture_id, recorded_at" % ("'{" + ",".join(str(i) for i in M) + "}'"))
    L = defaultdict(list)
    for f, t, e, g, sot, sh, co in cur.fetchall(): L[int(f)].append((float(t), int(e), int(g), int(sot), int(co), sot + sh + co > 0))
    conn.close(); L = {f: v for f, v in L.items() if any(r[5] for r in v)}; T = {f: [r[0] for r in v] for f, v in L.items()}
    print(f"Meciuri pe regula ta in 2026: {len(M)}. Cu statistici pe minute: {len(L)}, din care terminate 0-0: {sum(M[f][0] for f in L)} ({pct(np.mean([M[f][0] for f in L])):.1f}%)")

    def see(f, t):
        v = L[f]; i = bisect_right(T[f], t) - 1
        if i < 0 or t - v[i][0] > 240: return None
        _, e, g, sot, co, _ = v[i]
        if g > 0 or e >= MAXM or (ev.get(f, (None, None))[1] or 999) <= e: return None
        old = None                                                    # suturi pe poarta + cornere acum 15 minute (None = nu stim)
        if e <= 15: old = 0
        elif v[0][1] <= e - 13:
            old = 0
            for r in v[:i + 1]:
                if r[1] <= e - 15: old = r[3] + r[4]
                else: break
        return dict(f=f, e=e, sot=sot, co=co, z=M[f][0], lam=M[f][1], c=90 - e + 2 * sot + co, tacut=e >= 15 and old is not None and sot + co - old <= 0)
    by = defaultdict(list)
    for f in L:
        a = T[f][0]
        for k in range(int(a // 60) + 1, int(a // 60) + 80): by[k].append(f)
    C = {}
    for k in sorted(by):
        c = [x for x in (see(f, k * 60.) for f in by[k]) if x]
        if c: C[k] = c

    # Meci mort: trei feluri simple de a spune "fara actiune"
    DEAD = [("fara sut pe poarta", lambda x: x["sot"] == 0), ("fara sut pe poarta si fara corner", lambda x: x["sot"] + x["co"] == 0), ("nimic in ultimele 15 min", lambda x: x["tacut"])]
    print("\n=== 1. LA FIECARE MINUT: din 100 de meciuri inca 0-0, cate se termina 0-0 (in paranteza cate meciuri) ===\nminut    toate          " + "".join(f"{n:^38s}" for n, _ in DEAD) + "\n" + " " * 24 + "".join(f"{'mort':^19s}{'viu':^19s}" for _ in DEAD))
    at = defaultdict(dict)
    for c in C.values():
        for x in c:
            for m in (10, 15, 20, 25, 30, 35, 40, 45):
                if m <= x["e"] <= m + 2: at[m].setdefault(x["f"], x)
    r = lambda q: f"{pct(np.mean([x['z'] for x in q])):5.1f} ({len(q)})" if len(q) >= 20 else f"  -   ({len(q)})"
    for m in sorted(at):
        q = list(at[m].values()); print(f"{m:4d}   {r(q):16s} " + "".join(f"{r([x for x in q if d(x)]):^19s}{r([x for x in q if not d(x)]):^19s}" for _, d in DEAD))

    key = lambda x: (x["c"], x["sot"], x["co"], -x["f"])
    no = lambda x: False; d1, d2, d3 = (d for _, d in DEAD); frm = lambda d, m: (lambda x: x["e"] >= m and d(x))
    S = [("botul de acum", no, lambda x: (x["lam"],)), ("contor", no, key), ("contor, mort = fara sut pe poarta dupa 20", frm(d1, 20), key), ("contor, mort = fara sut pe poarta dupa 30", frm(d1, 30), key), ("contor, mort = nici sut nici corner dupa 20", frm(d2, 20), key), ("contor, mort = nimic in ultimele 15 min", d3, key)]
    def pick(c, dead, s): c = [x for x in c if not dead(x)]; return max(c, key=s) if c else None
    print("\n=== 2. CAND ARE DIN CE ALEGE (minim 2 meciuri, o alegere la 5 minute): cate 0-0 din 100 ===\nsistem                                        alege   asteapta   0-0   pe jumatati      botul de acum in aceleasi clipe [diferenta, 95%]")
    ks = [k for k in C if k % 5 == 0 and len(C[k]) >= 2]
    if len(ks) >= 60:
        print(f"{'la intamplare':44s} {len(ks):6d} {0:10d} {pct(np.mean([np.mean([x['z'] for x in C[k]]) for k in ks])):6.1f}")
        for nm, dead, s in S:
            p = [(k, pick(C[k], dead, s)) for k in ks]; p = [(k, x) for k, x in p if x]; v = np.array([1. * x["z"] for _, x in p]); b = np.array([1. * pick(C[k], no, S[0][2])["z"] for k, _ in p]); h = len(v) // 2
            dy = np.unique([k // 1440 for k, _ in p], return_inverse=True)[1]; n = dy.max() + 1; dd = [100 * np.average(v - b, weights=np.maximum(np.bincount(RNG.integers(0, n, n), minlength=n)[dy], 1e-9)) for _ in range(500)]
            print(f"{nm:44s} {len(p):6d} {len(ks) - len(p):10d} {pct(v.mean()):6.1f}   {pct(v[:h].mean()):4.1f} | {pct(v[h:].mean()):4.1f}" + ("" if nm == S[0][0] else f"      {pct(b.mean()):5.1f} [{np.quantile(dd, .025):+.1f}..{np.quantile(dd, .975):+.1f}]"))
    else: print(f"prea putine momente ({len(ks)})")
    for t, a in (("", 0), (" DACA INTRA ABIA DE LA MINUTUL 20", 20)):
        print(f"\n=== {'4' if a else '3'}. BOTUL JUCAT ADEVARAT, un meci o data pana la gol sau final{t} ===\nsistem                                      cumparari   0-0   din 100 [95%]      minut mediu")
        for nm, dead, s in S:
            free, B = 0, []
            for k in C:
                if k < free: continue
                x = pick([x for x in C[k] if x["e"] >= a], dead, s)
                if not x: continue
                f = x["f"]; B.append(x); g = ev.get(f, (None, None))[0]; m = 90 if x["z"] or not g else g; free = max(k + 1, int(k + (m - x["e"]) + (17 if m > 45 and x["e"] <= 45 else 0) + 3))
            if not B: print(f"{nm:44s}        0"); continue
            v = np.array([1. * x["z"] for x in B]); bs = [v[RNG.integers(0, len(v), len(v))].mean() for _ in range(500)]; print(f"{nm:44s} {len(B):8d} {int(v.sum()):5d}   {pct(v.mean()):5.1f} [{pct(np.quantile(bs, .025)):.1f}..{pct(np.quantile(bs, .975)):.1f}]   {np.mean([x['e'] for x in B]):8.0f}")
    print(f"\nDurata {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()
