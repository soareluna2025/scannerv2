"""
Ajuta notele jucatorilor de pe teren, PE LANGA λ v2, la goluri si la Over 0.5? DOAR citeste baza, nu scrie nimic. Meciuri 2024-2026.
Pentru fiecare echipa: cei 11 cu cele mai multe minute, judecati DOAR dupa meciurile lor de dinainte, fata de 11-le obisnuit al echipei.
Se invata pe trecut si se verifica pe anul urmator, fata de λ reglat la fel dar fara jucatori.
Rulare: cd /root/scannerv2 && set -a && . ./.env && set +a && python3 <cale>/ml/test_players_over05.py
"""
import json, math, os, resource
from array import array
from collections import defaultdict
import numpy as np
import lambda_v2_daily as lv2
from test_lambda_since import replay, D

PRIOR = {"G": 0.0, "D": .08, "M": .20, "F": .45}      # goluri + 0.7 × pase de gol pe 90 de minute, pentru un jucator nou
K_GA, K_RT, DEC = 6.0, 5.0, .97                        # cat tragem spre medie; cat scade un meci vechi la fiecare meci nou


def mem(): return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024


def load_players(conn, idx):
    """fid -> randuri (echipa, jucator, minute, nota, goluri+pase, pozitie), compact"""
    cols = [array("i"), array("i"), array("i"), array("f"), array("f"), array("f"), array("b")]
    cur = conn.cursor(name="ps"); cur.itersize = 50000
    cur.execute("""SELECT p.fixture_id, p.team_id, p.player_id, COALESCE(p.minutes_played, 0), COALESCE(p.rating, 0), COALESCE(p.goals, 0), COALESCE(p.assists, 0), COALESCE(p.position, '')
                     FROM player_stats p JOIN fixtures_history h ON h.fixture_id = p.fixture_id
                    WHERE h.match_date >= '2024-01-01' AND h.status_short = 'FT' AND p.team_id IS NOT NULL AND p.minutes_played > 0""")
    pos = {"G": 0, "D": 1, "M": 2, "F": 3}
    for f, t, p, mi, r, g, a, ps in cur:
        i = idx.get(f)
        if i is None: continue
        for c, v in zip(cols, (i, t, p, mi, float(r), g + .7 * a, pos.get((ps or "M")[:1].upper(), 2))): c.append(v)
    cur.close(); A = [np.frombuffer(c, dtype=c.typecode) for c in cols]; o = np.argsort(A[0], kind="stable")
    return [a[o] for a in A]


def features(T, P):
    """Merge cronologic. Intoarce pe meci: [atac gazda, atac oaspeti, nota gazda, nota oaspeti (fata de obisnuit), nota gazda - nota oaspeti]"""
    F = np.full((len(T), 6), np.nan); fi, tm, pl, mi, rt, ga, ps = P; pri = np.array([PRIOR[c] for c in "GDMF"])
    S = {}; U = {}; seen = defaultdict(int); n = len(fi); s = 0
    while s < n:
        e = s
        while e < n and fi[e] == fi[s]: e += 1
        i = int(fi[s]); res = {}
        for side, t in ((0, T[i][3]), (1, T[i][4])):
            r = [k for k in range(s, e) if tm[k] == t]
            if len(r) < 11: continue
            r11 = sorted(r, key=lambda k: -mi[k])[:11]; v = q = 0.0
            for k in r11:
                x = S.get(int(pl[k])); p0 = pri[ps[k]]
                v += p0 if x is None else (x[0] + K_GA * p0) / (x[1] + K_GA)
                q += 6.8 if x is None else (x[2] + K_RT * 6.8) / (x[3] + K_RT)
            q /= 11; u = U.get(t)
            if u is not None and seen[t] >= 5: res[side] = (v - u[0], q - u[1], q, u[1])
            U[t] = (v, q) if u is None else (u[0] + .15 * (v - u[0]), u[1] + .15 * (q - u[1])); seen[t] += 1
        if len(res) == 2: h, a = res[0], res[1]; F[i] = (h[0], a[0], h[1], a[1], h[2] - a[2], h[3] - a[3])
        for k in range(s, e):
            j = int(pl[k]); x = S.get(j) or [0.0, 0.0, 0.0, 0.0]; hr = rt[k] > 0
            S[j] = [x[0] * DEC + ga[k], x[1] * DEC + mi[k] / 90, x[2] * DEC + (rt[k] if hr else 0), x[3] * DEC + (1 if hr else 0)]
        s = e
    return F


def design(l, F, full):
    lh, la = np.log(l[:, 0]), np.log(l[:, 1]); o = np.ones(len(l)); z = np.zeros(len(l))
    H, A = [o, z, lh - .3], [z, o, la - .1]
    if full == "inainte": H += [F[:, 5]]; A += [-F[:, 5]]
    elif full: H += [F[:, 0], F[:, 2], F[:, 3], F[:, 4]]; A += [F[:, 1], F[:, 3], F[:, 2], -F[:, 4]]
    return np.vstack([np.column_stack(H), np.column_stack(A)]), np.concatenate([lh, la])


def poisson_fit(X, off, y):
    b = np.zeros(X.shape[1])
    for _ in range(30):
        m = np.exp(off + X @ b); d = np.linalg.solve((X * m[:, None]).T @ X + 1e-6 * np.eye(len(b)), X.T @ (y - m)); b += d
        if abs(d).max() < 1e-9: break
    return b, np.sqrt(np.diag(np.linalg.inv((X * m[:, None]).T @ X)))


def main():
    import test_accuracy as ta
    here = os.path.dirname(os.path.abspath(__file__)); allowed = set(json.load(open(os.path.join(here, "allowed_leagues.json"))))
    conn = ta.get_conn(); rows = lv2.load_history(conn, "2021-01-01", allowed); first = D(2024)
    lam = replay(rows, D(2021), lv2.ETA_MIN, lv2.ETA_B, first); T = [r for r in rows if r[0] >= first]; del rows
    # fara cupe: la 0-0 dupa 90 de minute se merge in prelungiri (AET/PEN), deci 0-0-urile lor lipsesc dintre „FT”
    cups = set(json.load(open(os.path.join(here, "..", "public", "over05_exclusions.json")))["cups"]); cur = conn.cursor()
    cur.execute("SELECT league_id FROM fixtures_history WHERE match_date >= '2024-01-01' AND status_short IN ('FT','AET','PEN') AND league_id IS NOT NULL GROUP BY 1 HAVING count(*) FILTER (WHERE status_short <> 'FT') >= 0.02 * count(*)")
    cups |= {int(r[0]) for r in cur.fetchall()}; cur.close()
    P = load_players(conn, {r[1]: i for i, r in enumerate(T)}); conn.close()
    print(f"Meciuri 2024-2026: {len(T)}; randuri de jucatori: {len(P[0])}; memorie {mem()} MB")
    F = features(T, P); yr = np.array([r[0].year for r in T]); yh = np.array([r[5] for r in T], float); ya = np.array([r[6] for r in T], float)
    ok = ~np.isnan(F).any(1) & ~np.isnan(lam).any(1); cup = np.array([r[2] in cups for r in T]); print(f"Scoase din verificare, cupe: {int((ok & cup).sum())} meciuri"); ok &= ~cup; print("Meciuri cu λ si jucatori cunoscuti:", ", ".join(f"{y}: {int((ok & (yr == y)).sum())}" for y in (2024, 2025, 2026)))
    names = ["atacul celor 11 (goluri+pase)", "nota celor 11 fata de obisnuit", "nota adversarului fata de obisnuit", "nota celor 11 minus adversarul"]
    for y in (2025, 2026):
        tr, te = ok & (yr < y), ok & (yr == y); R = {}
        for nm, full in (("λ", False), ("λ + jucatori", True), ("λ + 11 obisnuit", "inainte")):
            X, off = design(lam[tr], F[tr], full); b, se = poisson_fit(X, off, np.concatenate([yh[tr], ya[tr]])); X, off = design(lam[te], F[te], full); m = np.exp(off + X @ b); k = int(te.sum()); R[nm] = (m[:k], m[k:], b, se)
        h, a = yh[te], ya[te]; g = h + a
        nll = lambda v: v[0] - h * np.log(v[0]) + v[1] - a * np.log(v[1])
        def o5(v): p = np.exp(-(v[0] + v[1])); return -np.where(g == 0, np.log(p), np.log(1 - p))
        def o15(v): t = v[0] + v[1]; return (1 - np.exp(-t) * (1 + t) - (g > 1)) ** 2
        print(f"\n=== {y}: invatat pe {int(tr.sum())} meciuri, verificat pe {int(te.sum())} ===")
        for lab, key in (("cei de pe teren", "λ + jucatori"), ("11-le obisnuit, stiut INAINTE de meci", "λ + 11 obisnuit")): print(f"Castig din {lab}, la mie (plus = mai bun): " + "; ".join(f"{n} {1000 * d.mean():+.2f} ±{1960 * d.std() / math.sqrt(len(d)):.2f}" for n, f in (("goluri", nll), ("Over 0.5", o5), ("Over 1.5", o15)) for d in [f(R["λ"]) - f(R[key])]))
        b, se = R["λ + jucatori"][2:]; print("Greutati (|t| peste 2 = conteaza): " + "; ".join(f"{n} {b[3 + i]:+.3f} (t {b[3 + i] / se[3 + i]:+.1f})" for i, n in enumerate(names)))
        t0, t1, t2 = (R[n][0] + R[n][1] for n in ("λ", "λ + jucatori", "λ + 11 obisnuit")); raw = lam[te].sum(1)
        for t in (2.9, 3.1, 3.3):
            k = int((raw >= t).sum()); z = lambda v: 100 * np.mean(g[np.argsort(-v, kind="stable")[:k]] == 0)
            se = 100 * math.sqrt(2 * np.mean(g[raw >= t] == 0) / max(k, 1)); print(f"  cat λ>={t}: {k:5d} meciuri; 0-0 alese dupa λ {z(t0):.2f}%, cei de pe teren {z(t1):.2f}%, 11-le obisnuit {z(t2):.2f}% (sub ±{se:.1f} diferenta poate fi noroc)")
        # Cat se schimba λ si cine iese / intra la pragul 3.1
        d = t2 - t0; print(f"  Cu 11-le obisnuit λ se muta in medie cu {np.abs(d).mean():.2f}; 0-0 la meciurile urcate cel mai mult (10%) {100 * np.mean(g[d >= np.quantile(d, .9)] == 0):.1f}% (λ dadea {100 * np.exp(-t0[d >= np.quantile(d, .9)]).mean():.1f}%), coborate cel mai mult (10%) {100 * np.mean(g[d <= np.quantile(d, .1)] == 0):.1f}% (λ dadea {100 * np.exp(-t0[d <= np.quantile(d, .1)]).mean():.1f}%)")


if __name__ == "__main__":
    main()
