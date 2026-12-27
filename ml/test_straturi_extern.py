"""
CAUTAREA LARGA contra 0-0: tot ce are Aloha si inca n-am incercat, plus ce spun studiile, peste λ dinamic. DOAR citeste baza.
Nou: puterea echipelor din suturi / sut pe poarta / xG / cornere / suturi din careu (nu doar din goluri), cand marcheaza echipele, arbitrul, gazonul, odihna,
„0-0 peste asteptari”, plus un model care combina totul. Se alege pe 2025, se verifica pe 2026. Fara preturi si fara cote.
Rulare: cd /root/scannerv2 && set -a && . ./.env && set +a && python3 <cale>/ml/test_straturi_extern.py
"""
import json, math, os, resource, sys, time
from array import array
from collections import defaultdict
from datetime import datetime, timezone
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lambda_v2_daily as lv2

MIN = [0, 10, 20, 30, 40, 50]; NM = len(MIN); RNG = np.random.default_rng(5); FIRST = datetime(2024, 1, 1, tzinfo=timezone.utc); pct = lambda v: 100 * float(v)
ST = ["sut pe poarta", "suturi", "xG", "cornere", "suturi din careu"]; BASE0 = [4.3, 12.0, 1.35, 4.9, 7.5]
NAMES = [f"puterea din {s}" for s in ST] + ["0-0 in liga", "0-0 peste asteptari (echipe)", "goluri fata de λ (liga, recent)", "goluri fata de λ (echipe, recent)", "arbitrul", "prima repriza saraca (echipe)", "zile de odihna", "gazon artificial", "λ la patrat"]


def features(rows, stat, half, ref, surf):
    """Bucla λ v2, plus ratinguri la fel pentru fiecare statistica, toate notate INAINTE de meci."""
    N = len(rows); exp, clip, log = math.exp, lv2.CLIP, math.log; b0h, b0a = log(max(sum(r[5] for r in rows) / N, .3)), log(max(sum(r[6] for r in rows) / N, .3))
    bh, ba, att, dfn, gms = {}, {}, {}, {}, {}; K = len(ST); LB = [dict() for _ in ST]; A = [defaultdict(float) for _ in ST]; Df = [defaultdict(float) for _ in ST]; C = [defaultdict(int) for _ in ST]
    lg, tz, lt, tt, rf, h1, prev = {}, defaultdict(lambda: [0., 0.]), defaultdict(lambda: [0., 0.]), defaultdict(lambda: [0., 0.]), defaultdict(lambda: [0., 0.]), defaultdict(lambda: [0., 0.]), {}; out, idx = [], []
    for i, (d, f, L, h, a, yh, ya) in enumerate(rows):
        if L not in bh: bh[L], ba[L], lg[L] = b0h, b0a, [0., 0.]
        for t in (h, a):
            if t not in att: att[t], dfn[t], gms[t] = 0., 0., 0
        mh, ma = exp(bh[L] + att[h] + dfn[a]), exp(ba[L] + att[a] + dfn[h]); l = min(max(mh, lv2.MU_MIN), lv2.MU_MAX) + min(max(ma, lv2.MU_MIN), lv2.MU_MAX); g = yh + ya; p0 = exp(-l); ts = d.timestamp(); R = ref.get(f); H = half.get(f)
        if d >= FIRST and gms[h] >= lv2.MIN_GAMES and gms[a] >= lv2.MIN_GAMES:
            v = [l]
            for k in range(K):
                if C[k][h] >= 5 and C[k][a] >= 5 and L in LB[k]: x, z = LB[k][L] + .06 + A[k][h] + Df[k][a], LB[k][L] - .06 + A[k][a] + Df[k][h]; v.append(log(exp(x) + exp(z)) - log(2 * BASE0[k]))
                else: v.append(np.nan)
            sh = lambda D, n: D[0] / (D[1] + n); r1 = [(h1[t][0] + 12) / (h1[t][1] + 10) for t in (h, a)]
            v += [(lg[L][0] + 8) / (lg[L][1] + 100), sh(tz[h], 25) + sh(tz[a], 25), sh(lt[L], 40), sh(tt[h], 10) + sh(tt[a], 10), sh(rf[R], 30) if R else np.nan, r1[0] + r1[1], min(10, min((ts - prev.get(t, ts - 864000)) / 86400 for t in (h, a))), surf.get(f, np.nan), (log(l) - 1) ** 2]
            out.append(v); idx.append(i)
        eh, ea = min(yh, clip) - mh, min(ya, clip) - ma; sh_, sa = max(lv2.ETA_MIN, lv2.ETA0 / (1 + gms[h] / lv2.N0)), max(lv2.ETA_MIN, lv2.ETA0 / (1 + gms[a] / lv2.N0))
        att[h] += sh_ * eh; dfn[a] += sa * eh; att[a] += sa * ea; dfn[h] += sh_ * ea; bh[L] += lv2.ETA_B * eh; ba[L] += lv2.ETA_B * ea; gms[h] += 1; gms[a] += 1
        s = stat.get(f)
        if s:
            for k in range(K):
                x, z = s[k], s[k + K]
                if x < 0 or z < 0 or x + z <= 0: continue
                LB[k].setdefault(L, log(BASE0[k])); c = BASE0[k]; ex, ez = (min(x, 3 * c) - exp(LB[k][L] + .06 + A[k][h] + Df[k][a])) / c, (min(z, 3 * c) - exp(LB[k][L] - .06 + A[k][a] + Df[k][h])) / c
                qh, qa = max(.03, .12 / (1 + C[k][h] / 12)), max(.03, .12 / (1 + C[k][a] / 12)); A[k][h] += qh * ex; Df[k][a] += qa * ex; A[k][a] += qa * ez; Df[k][h] += qh * ez; LB[k][L] += .01 * (ex + ez) / 2; C[k][h] += 1; C[k][a] += 1
        def up(D, val, dec): D[0] = D[0] * dec + val; D[1] = D[1] * dec + 1
        up(lg[L], g == 0, .998); up(lt[L], g - l, .98)
        for t in (h, a):
            up(tz[t], (g == 0) - p0, .98); up(tt[t], g - l, .9); prev[t] = ts
            if H is not None: up(h1[t], H, .95)
        if R: up(rf[R], g - l, .99)
    return np.array(out, dtype=float), idx


def main():
    import test_accuracy as ta
    try:   # daca serverul ramane fara memorie, sa fie oprit testul, nu aplicatia sau baza
        open("/proc/self/oom_score_adj", "w").write("1000"); av = next(int(l.split()[1]) // 1024 for l in open("/proc/meminfo") if l.startswith("MemAvailable")); print(f"Memorie libera: {av} MB")
        if av < 750: print("Prea putina memorie libera acum (trebuie 750 MB). Nu pornesc, mai incearca peste cateva minute."); return
    except OSError: pass
    t0 = time.time(); here = os.path.dirname(os.path.abspath(__file__)); conn = ta.get_conn(); cur = conn.cursor(); mem = lambda: resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024
    for s in ("SET default_transaction_read_only = on", "SET statement_timeout = '600s'", "SET max_parallel_workers_per_gather = 0"): cur.execute(s)
    ex = json.load(open(os.path.join(here, "..", "public", "over05_exclusions.json"))); cups, risk = set(ex["cups"]), set(ex["risk_leagues"])
    cur.execute("SELECT league_id FROM fixtures_history WHERE match_date >= '2024-01-01' AND status_short IN ('FT','AET','PEN') AND league_id IS NOT NULL GROUP BY 1 HAVING count(*) FILTER (WHERE status_short <> 'FT') >= 0.02 * count(*)"); cups |= {int(r[0]) for r in cur.fetchall()}
    cur.execute("SELECT m FROM (SELECT unnest(real_pct)::float8 AS m FROM calibration_live_exact WHERE score_state = 'toate' AND market = 'rest') q"); rest = [r[0] / 100 for r in cur.fetchall()]; share = np.array([1.] + [rest[m - 1] for m in MIN[1:]])
    cur.execute("SELECT e.fixture_id, min(e.elapsed) FILTER (WHERE e.type = 'Goal' AND COALESCE(e.detail,'') NOT ILIKE '%miss%'), min(e.elapsed) FILTER (WHERE e.type = 'Card' AND e.detail ~* 'red|second yellow') FROM match_events e JOIN fixtures_history h ON h.fixture_id = e.fixture_id WHERE h.match_date >= '2024-01-01' AND e.type IN ('Goal','Card') GROUP BY 1")
    ev = {int(a): (999 if b is None else int(b), 999 if c is None else int(c)) for a, b, c in cur.fetchall()}
    cols = ["shots_on_goal", "shots_total", "expected_goals", "corner_kicks", "shots_insidebox"]; g1 = lambda s: ", ".join(f"COALESCE(max({c}) FILTER (WHERE m.team_id = h.{s}_team_id), -1)::float8" for c in cols)
    cur.execute(f"SELECT m.fixture_id, {g1('home')}, {g1('away')} FROM match_stats m JOIN fixtures_history h ON h.fixture_id = m.fixture_id WHERE h.match_date >= '2021-01-01' AND h.status_short = 'FT' GROUP BY 1"); stat = {int(r[0]): array('f', r[1:]) for r in cur}
    cur.execute("SELECT fixture_id, home_ht + away_ht FROM fixtures_history WHERE match_date >= '2021-01-01' AND home_ht IS NOT NULL AND away_ht IS NOT NULL"); half = {int(a): int(b) for a, b in cur}
    cur.execute("SELECT f.fixture_id, lower(split_part(f.referee, ',', 1)), CASE WHEN v.surface IS NULL THEN NULL WHEN v.surface ILIKE '%artificial%' THEN 1 ELSE 0 END FROM fixtures f LEFT JOIN venues v ON v.venue_id = f.venue_id"); ref, surf = {}, {}
    for a, b, c in cur.fetchall():
        if b and len(b) > 3: ref[int(a)] = sys.intern(str(b))
        if c is not None: surf[int(a)] = float(c)
    allowed = set(json.load(open(os.path.join(here, "allowed_leagues.json")))); rows = lv2.load_history(conn, "2021-01-01", allowed); conn.close(); F, idx = features(rows, stat, half, ref, surf)
    print(f"Statistici de meci: {len(stat)}; arbitru: {len(ref)}; gazon: {len(surf)}; memorie {mem()} MB"); del stat, half, ref, surf
    lgid = np.array([rows[i][2] for i in idx]); y0 = np.array([rows[i][5] + rows[i][6] == 0 for i in idx]); ts = np.array([rows[i][0].timestamp() for i in idx]); yr = np.array([rows[i][0].year for i in idx]); gm = np.array([ev.get(rows[i][1], (999, 999))[0] for i in idx]); rd = np.array([ev.get(rows[i][1], (999, 999))[1] for i in idx]); del rows, ev
    miss = ~y0 & (gm > 200); ku, inv = np.unique(lgid * 10000 + yr, return_inverse=True); ga, gk = np.bincount(inv, ~y0), np.bincount(inv, ~y0 & ~miss); ok = (gk >= .5 * ga) & (gk >= 20); w = np.where(y0, 1., np.where(miss, 0, (ga / np.maximum(gk, 1))[inv])) * ok[inv]
    k = (w > 0) & ~np.isin(lgid, list(cups)); F, lgid, y0, ts, yr, gm, rd, w = (v[k] for v in (F, lgid, y0, ts, yr, gm, rd, w)); M = len(y0); lam = F[:, 0]; X = F[:, 1:]; has = ~np.isnan(X)
    print(f"Meciuri: {M}; au date din 2026: " + ", ".join(f"{n} {pct(has[yr == 2026, c].mean()):.0f}%" for c, n in enumerate(NAMES) if has[yr == 2026, c].mean() < .97))
    # fiecare semn al puterii din statistici intra ca diferenta fata de λ (altfel ar repeta λ)
    tr0 = yr == 2024; X = np.where(has, X, np.nan); nn = has[tr0].sum(0) > 50; mu = np.array([np.nanmean(X[tr0, c]) if nn[c] else 0 for c in range(X.shape[1])]); sd = np.array([max(np.nanstd(X[tr0, c]), 1e-9) if nn[c] else 1 for c in range(X.shape[1])]); X = np.where(has, (X - mu) / sd, 0).clip(-5, 5)
    alive = np.array([(gm > m) & (rd > m) for m in MIN]).T; y = 1. * ~y0; MV = np.array(MIN, float); SH = np.array([1.] + rest)   # partea din goluri ramasa la orice minut
    use = [c for c in range(len(NAMES)) if has[yr >= 2025, c].mean() > .05]; print("Fara date destule, sarite: " + (", ".join(NAMES[c] for c in range(len(NAMES)) if c not in use) or "niciunul"))
    # toate minutele 10-50 la care meciul era inca 0-0; m = minutul exact
    ri, rj = np.where(alive[:, 1:]); rm = MV[rj + 1]; yy = yr[ri]
    DM = lambda i, m: np.column_stack([np.ones(len(i)), m / 30 - 1, (m / 30 - 1) ** 2, np.log(lam[i] * SH[np.round(m).astype(int)]) - .8])
    D = lambda i, m, cs: np.column_stack([DM(i, m), X[i][:, cs]]); P = lambda e: np.clip(1 - np.exp(-np.exp(np.clip(e, -8, 3))), 1e-6, 1 - 1e-6)
    def wfit(A, t, v, n, ridge=20.):
        u = np.zeros(A.shape[1]); u[3] = 1.; R = np.array([1e-6] * 4 + [ridge] * n)
        for _ in range(40):
            m = np.exp(np.clip(A @ u, -8, 3)); q = np.clip(1 - np.exp(-m), 1e-9, 1 - 1e-9); dp = m * (1 - q); z = dp / (q * (1 - q)); st = np.clip(np.linalg.solve((A * (dp * z * v)[:, None]).T @ A + np.diag(R), A.T @ (z * v * (t - q)) - R * u), -1, 1); u += st
            if abs(st).max() < 1e-7: break
        return u
    def train(msk, cs): i, m = ri[msk], rm[msk]; u = wfit(D(i, m, cs), y[i], w[i], len(cs)); return lambda q, m2: D(q, m2, cs) @ u
    t24, t45 = yy == 2024, yy <= 2025; a0, b0 = train(t24, []), train(t45, [])
    def ctx(t):
        msk = yy == t; i, m = ri[msk], rm[msk]; g = np.unique(i, return_inverse=True)[1]; n = g.max() + 1; return i, m, [(g, n, 1000 + b) for b in range(300)]
    CX = {t: ctx(t) for t in (2025, 2026)}
    def gain(t, f, f0):
        i, m, B = CX[t]; l = lambda h: -(y[i] * np.log(P(h(i, m))) + (1 - y[i]) * np.log(1 - P(h(i, m)))); g = l(f0) - l(f); gw = np.bincount(B[0][0], g * w[i]); ww = np.bincount(B[0][0], w[i]); bs = []
        for _, n, sd in B: q = np.bincount(np.random.default_rng(sd).integers(0, n, n), minlength=n); bs.append((gw * q).sum() / (ww * q).sum())
        return 1000 * np.average(g, weights=w[i]), *(1000 * np.quantile(bs, [.05, .025, .975]))
    print("\n=== 1. FIECARE STRAT NOU, peste λ dinamic ===\nCastig la mie pe meciuri nevazute (2025 = alegerea, 2026 = verificarea). La acelasi λ dinamic, 2026: 0-0 la cele mai bune / cele mai rele 20% din meciuri"); good = []; i6, m6, _ = CX[2026]; e0 = b0(i6, m6); m0 = pct(np.average(y0[i6], weights=w[i6]))
    for c in use:
        g5 = gain(2025, train(t24, [c]), a0); f = train(t45, [c]); g6 = gain(2026, f, b0); dd = f(i6, m6) - e0; q = lambda m: m0 * np.average(y0[i6][m], weights=w[i6][m]) / np.average(1 - P(e0)[m], weights=w[i6][m]); lo, hi = np.quantile(dd, .2), np.quantile(dd, .8)
        if g5[1] > 0: good.append(c)
        print(f"{NAMES[c]:34s} 2025 {g5[0]:+5.2f} [{g5[2]:+.2f}..{g5[3]:+.2f}]  2026 {g6[0]:+5.2f} [{g6[2]:+.2f}..{g6[3]:+.2f}]  bune {q(dd >= hi):4.1f} / rele {q(dd <= lo):4.1f}" + ("  <-- ales" if g5[1] > 0 else ""))
    fs = {"λ dinamic": lambda i, m: np.log(lam[i] * SH[np.round(m).astype(int)])}; li = NAMES.index("0-0 in liga"); fs["λ din. + liga"] = train(t45, [li]); fs["λ din. + alese"] = train(t45, good) if good else b0; fs["λ din. + toate"] = train(t45, use)
    try:
        from sklearn.ensemble import HistGradientBoostingClassifier as HG
        Z = lambda i, m: np.column_stack([np.log(lam[i] * SH[np.round(m).astype(int)]), np.log(lam[i]), m, np.where(has[i], X[i], np.nan)[:, use]]).astype(np.float32); i, m = ri[t45], rm[t45]
        md = HG(max_iter=250, learning_rate=.03, max_leaf_nodes=12, min_samples_leaf=600, l2_regularization=50., early_stopping=False, random_state=1).fit(Z(i, m), y[i], sample_weight=w[i]); fs["model combinat (arbori)"] = lambda i, m: np.log(-np.log(np.clip(1 - md.predict_proba(Z(i, m))[:, 1], 1e-6, 1 - 1e-6)))
    except Exception as e: print("model cu arbori: indisponibil", type(e).__name__, str(e)[:80])
    print("\n=== 2. PUSE IMPREUNA, 2026 (castig la mie fata de λ dinamic) ===")
    for nm, f in list(fs.items())[1:]: g = gain(2026, f, b0); print(f"{nm:26s} {g[0]:+5.2f} [{g[2]:+.2f}..{g[3]:+.2f}]")

    # 3. La fiecare 10 minute din ceas botul vede meciurile inca 0-0 DIN CLIPA ACEEA si alege unul. Nimic din viitor nu intra in alegere.
    isr = np.isin(lgid, list(risk)); Q = np.where((yr == 2026) & (lam >= 2.9))[0]; ko = (ts[Q] // 60).astype(np.int64); I, MM, KK = [], [], []
    for off in range(0, 80, 1):
        m = off if off <= 47 else (45 if off <= 64 else off - 17)
        if m < 5 or m > 50: continue
        c = ko + off; h = (c % 10 == 0) & (gm[Q] > m) & (rd[Q] > m); I.append(Q[h]); MM.append(np.full(h.sum(), float(m))); KK.append(c[h] // 10)
    I, MM, KK = map(np.concatenate, (I, MM, KK)); S = {"λ fix (ca acum)": lam[I]}; S.update({nm: f(I, MM) for nm, f in fs.items()}); dn = lam[I] * SH[np.round(MM).astype(int)]; W = w[I]
    print("\n=== 3. BOTUL, 2026, λ>2,9, alege la fiecare 10 minute din ceas dintre meciurile inca 0-0 (minutele 5-50) ===")
    def pickmax(sc, msk):
        a = np.where(msk)[0]; o = a[np.lexsort((sc[a], KK[a]))]; last = np.r_[KK[o][1:] != KK[o][:-1], True]; return o[last]
    for tit, rk, lo, hi in (("2-3 meciuri deodata", 0, 2, 3), ("4-7 meciuri", 0, 4, 7), ("8 sau mai multe", 0, 8, 10**6), ("minim 2", 0, 2, 10**6), ("toate momentele, si cu un singur meci", 0, 1, 10**6), ("toate momentele, fara ligile „risc 0-0”", 1, 1, 10**6)):
        base = ~isr[I] if rk else np.ones(len(I), bool); u, inv, ct = np.unique(KK[base], return_inverse=True, return_counts=True); n = np.zeros(len(I), int); n[base] = ct[inv]; msk = base & (n >= lo) & (n <= hi); z0 = None
        if not msk.any(): continue
        for nm, sc in S.items():
            o = pickmax(sc, msk); v = 1. * y0[I[o]]; vw = W[o]
            if z0 is None:
                z0, w0 = v, vw; dy = np.unique(KK[o] // 144, return_inverse=True)[1]; nd = dy.max() + 1; bb = [np.bincount(RNG.integers(0, nd, nd), minlength=nd)[dy].astype(float) for _ in range(400)]; print(f"-- {tit}: {len(o)} momente, {nd} zile; la intamplare {pct(np.average(y0[I[msk]], weights=W[msk])):.1f}%")
            r = lambda q, a, b: np.average(a, weights=b * q); d = 100 * np.quantile([r(q, v, vw) - r(q, z0, w0) for q in bb], [.025, .975]); print(f"   {nm:26s} 0-0 {pct(np.average(v, weights=vw)):4.1f}%" + ("" if nm.startswith("λ fix") else f" ({d[0]:+.1f}..{d[1]:+.1f})"), end="")
            if nm == "λ dinamic": cnt = [int((dn[o] >= p).sum()) for p in (2.2, 2.4, 2.6, 2.8, 3.0)]
            if lo == 1: 
                q = np.argsort(-sc[o], kind="stable")
                if nm != "λ fix (ca acum)": print("  cu prag 2.2/2.4/2.6/2.8/3.0: " + " / ".join(f"{pct(np.average(v[q[:c]], weights=vw[q[:c]])):.1f}" if c > 100 else "-" for c in cnt), end="")
            print()
        if lo == 1: print("   din momente raman cumparari: " + " / ".join(f"{pct(c / len(o)):.0f}%" for c in cnt))
    print(f"\nDurata {time.time() - t0:.0f}s, memorie {mem()} MB")


if __name__ == "__main__":
    main()
