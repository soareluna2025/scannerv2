"""
STRATURI DE SIGURANTA contra 0-0: din meciurile inca 0-0 la un minut, care raman 0-0 pana la final si ce strat le ocoleste? DOAR citeste baza.
Meciuri 2024-2026, fara cupe, λ v2 calculat inainte de fiecare meci. Straturile se invata pe 2024-2025 si se verifica pe 2026. Fara preturi.
Rulare: cd /root/scannerv2 && set -a && . ./.env && set +a && python3 <cale>/ml/test_straturi_00.py
"""
import json, math, os, resource, sys, time
from collections import defaultdict, deque
from datetime import datetime, timezone
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lambda_v2_daily as lv2
from test_cifra_globala import fit

MIN = [0, 10, 20, 30, 40, 50]; RNG = np.random.default_rng(5); FIRST = datetime(2024, 1, 1, tzinfo=timezone.utc); pct = lambda v: 100 * float(v)
EXTRA = ["0-0 in liga", "0-0 recente ale echipelor", "goluri recente ale echipelor", "goluri in directe", "λ dezechilibrat", "echipa slaba in atac (λ mic)", "echipe cu putine meciuri", "0-0 azi/ieri in liga"]


def replay(rows):
    N = len(rows); exp, clip = math.exp, lv2.CLIP; b0h, b0a = math.log(max(sum(r[5] for r in rows) / N, .3)), math.log(max(sum(r[6] for r in rows) / N, .3))
    bh, ba, att, dfn, gms, out, idx = {}, {}, {}, {}, {}, [], []; last, h2h, lg, rec = defaultdict(lambda: deque(maxlen=10)), defaultdict(lambda: deque(maxlen=5)), {}, defaultdict(lambda: deque(maxlen=30))
    for i, (d, f, L, h, a, yh, ya) in enumerate(rows):
        if L not in bh: bh[L], ba[L], lg[L] = b0h, b0a, [0.0, 0.0]
        for t in (h, a):
            if t not in att: att[t], dfn[t], gms[t] = 0.0, 0.0, 0
        mh, ma = exp(bh[L] + att[h] + dfn[a]), exp(ba[L] + att[a] + dfn[h]); k = (min(h, a), max(h, a)); ts = d.timestamp()
        if d >= FIRST and gms[h] >= lv2.MIN_GAMES and gms[a] >= lv2.MIN_GAMES:
            x, z = min(max(mh, lv2.MU_MIN), lv2.MU_MAX), min(max(ma, lv2.MU_MIN), lv2.MU_MAX); A, B, Q = list(last[h]), list(last[a]), h2h[k]; R = [g for t, g in rec[L] if ts - 43200 * 4 < t < ts - 7200]
            out.append((x + z, (lg[L][0] + 8) / (lg[L][1] + 100), (sum(g == 0 for g in A + B) + .8) / (len(A) + len(B) + 10), (sum(A[-5:]) + sum(B[-5:])) / (len(A[-5:]) + len(B[-5:])), (sum(Q) + 8.1) / (len(Q) + 3), abs(math.log(x / z)), math.log(min(x, z)), 1 / math.sqrt(min(gms[h], gms[a])), (sum(g == 0 for g in R) + .8) / (len(R) + 10))); idx.append(i)
        eh, ea = min(yh, clip) - mh, min(ya, clip) - ma; sh, sa = max(lv2.ETA_MIN, lv2.ETA0 / (1 + gms[h] / lv2.N0)), max(lv2.ETA_MIN, lv2.ETA0 / (1 + gms[a] / lv2.N0))
        att[h] += sh * eh; dfn[a] += sa * eh; att[a] += sa * ea; dfn[h] += sh * ea; bh[L] += lv2.ETA_B * eh; ba[L] += lv2.ETA_B * ea; gms[h] += 1; gms[a] += 1
        g = yh + ya; last[h].append(g); last[a].append(g); h2h[k].append(g); lg[L] = [lg[L][0] * .998 + (g == 0), lg[L][1] * .998 + 1]; rec[L].append((ts, g))
    return np.array(out), idx


def main():
    import test_accuracy as ta
    t0 = time.time(); here = os.path.dirname(os.path.abspath(__file__)); conn = ta.get_conn(); cur = conn.cursor(); cur.execute("SET default_transaction_read_only = on"); cur.execute("SET statement_timeout = '600s'"); cur.execute("SET max_parallel_workers_per_gather = 0")
    ex = json.load(open(os.path.join(here, "..", "public", "over05_exclusions.json"))); cups, risk = set(ex["cups"]), set(ex["risk_leagues"])
    cur.execute("SELECT league_id FROM fixtures_history WHERE match_date >= '2024-01-01' AND status_short IN ('FT','AET','PEN') AND league_id IS NOT NULL GROUP BY 1 HAVING count(*) FILTER (WHERE status_short <> 'FT') >= 0.02 * count(*)"); cups |= {int(r[0]) for r in cur.fetchall()}
    cur.execute("SELECT m FROM (SELECT unnest(real_pct)::float8 AS m FROM calibration_live_exact WHERE score_state = 'toate' AND market = 'rest') q"); rest = [r[0] / 100 for r in cur.fetchall()]; share = np.array([1.0] + [rest[m - 1] for m in MIN[1:]])
    cur.execute("SELECT e.fixture_id, min(e.elapsed) FILTER (WHERE e.type = 'Goal' AND COALESCE(e.detail,'') NOT ILIKE '%miss%'), min(e.elapsed) FILTER (WHERE e.type = 'Card' AND e.detail ~* 'red|second yellow') FROM match_events e JOIN fixtures_history h ON h.fixture_id = e.fixture_id WHERE h.match_date >= '2024-01-01' AND e.type IN ('Goal','Card') GROUP BY 1")
    ev = {int(a): (999 if b is None else int(b), 999 if c is None else int(c)) for a, b, c in cur.fetchall()}
    allowed = set(json.load(open(os.path.join(here, "allowed_leagues.json")))); rows = lv2.load_history(conn, "2021-01-01", allowed); conn.close(); F, idx = replay(rows)
    lgid = np.array([rows[i][2] for i in idx]); y0 = np.array([rows[i][5] + rows[i][6] == 0 for i in idx]); ts = np.array([rows[i][0].timestamp() for i in idx]); yr = np.array([rows[i][0].year for i in idx]); gm = np.array([ev.get(rows[i][1], (999, 999))[0] for i in idx]); rd = np.array([ev.get(rows[i][1], (999, 999))[1] for i in idx]); del rows, ev
    # meciurile cu goluri, dar fara minutul golului, sunt inlocuite prin greutate; ligile unde lipsesc la peste jumatate ies cu totul
    w = np.zeros(len(y0)); miss = ~y0 & (gm > 200); key = lgid * 10000 + yr; ku, inv = np.unique(key, return_inverse=True); ga = np.bincount(inv, ~y0); gk = np.bincount(inv, ~y0 & ~miss); cov = gk / np.maximum(ga, 1); okk = (cov >= .5) & (gk >= 20); w = np.where(y0, 1.0, np.where(miss, 0, (ga / np.maximum(gk, 1))[inv])) * okk[inv]
    keep = (w > 0) & ~np.isin(lgid, list(cups)); print(f"Meciuri 2024-2026 fara cupe: {int((~np.isin(lgid, list(cups))).sum())}; folosite: {int(keep.sum())} (restul: fara minutul golului). 0-0 la final: {pct(np.average(y0[keep], weights=w[keep])):.1f}%. Memorie {resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024} MB")
    F, lgid, y0, ts, yr, gm, rd, w = (v[keep] for v in (F, lgid, y0, ts, yr, gm, rd, w)); lam = F[:, 0]; M = len(lam); alive = np.array([(gm > m) & (rd > m) for m in MIN]).T; dyn = lam[:, None] * share[None, :]; Y = np.repeat(y0[:, None], len(MIN), 1); Wt = np.repeat(w[:, None], len(MIN), 1)
    def z(m, v=None): v = Wt if v is None else v; n = int(m.sum()); return (pct(np.average(Y[m], weights=v[m])) if n else float("nan")), n
    te = yr == 2026; T = te[:, None] & alive

    print("\n=== A. λ SI MINUTUL: cate raman 0-0 pana la final, la suta (toti anii; in paranteza meciuri) ===\nλ inainte   " + "".join(f"min {m:<10d}" for m in MIN))
    for a, b in ((0, 2), (2, 2.5), (2.5, 2.9), (2.9, 3.1), (3.1, 3.3), (3.3, 3.6), (3.6, 4), (4, 99)):
        s = ((lam >= a) & (lam < b))[:, None] & alive; print(f"{a:.1f}-{'sus' if b == 99 else format(b, '.1f'):6s}" + "".join((lambda r: f"{r[0]:5.1f} ({r[1]:5d}) " if r[1] >= 50 else "      -       ")(z(s & (np.arange(len(MIN)) == j)[None, :])) for j in range(len(MIN))))

    print("\n=== B. λ DINAMIC MINIM ca strat (minutele 10-50; doar 2026 | toti anii) ===\nprag     raman 0-0: 2026     toti     cat din meciurile λ>2,9 mai trec la min 10 / 20 / 30 / 40")
    live = alive.copy(); live[:, 0] = False; hi = lam >= 2.9
    for p in (0, 1.8, 2.0, 2.2, 2.4, 2.6, 2.8, 3.0, 3.2, 3.5): s = live & (dyn >= p); a, b = z(s & te[:, None]), z(s); print(f"{'fara' if not p else format(p, '.1f'):5s} {a[0]:15.1f}% {b[0]:8.1f}%     " + " / ".join(f"{pct((alive[hi, j] & (dyn[hi, j] >= p)).sum() / max(alive[hi, j].sum(), 1)):.0f}%" for j in (1, 2, 3, 4)))

    # C. ce mai ajuta, la acelasi λ dinamic
    X = F[:, 1:].copy(); tr = ~te; mu, sd = X[tr].mean(0), np.maximum(X[tr].std(0), 1e-9); X = (X - mu) / sd; pick = np.full(M, -1)
    for i in np.where(alive[:, 1:].any(1))[0]: c = np.where(alive[i, 1:])[0]; pick[i] = 1 + c[RNG.integers(len(c))]
    i_tr = np.where(tr & (pick > 0))[0]; i_tr = RNG.choice(i_tr, len(i_tr), p=w[i_tr] / w[i_tr].sum()); D = lambda i, j: np.column_stack([np.eye(len(MIN))[j][:, 1:], np.log(dyn[i, j]) - .8]); y = 1.0 * ~y0; free = lambda k: np.array([True] * 6 + [False] * k)
    i_te = np.where(te & (pick > 0))[0]; w_te = w[i_te]; B = [RNG.integers(0, len(i_te), len(i_te)) for _ in range(300)]
    def model(cols): u = fit(np.column_stack([D(i_tr, pick[i_tr]), X[i_tr][:, cols]]), y[i_tr], free(len(cols))); return u, lambda i, j: np.column_stack([D(i, j), X[i][:, cols]]) @ u
    def loss(f): p = np.clip(1 - np.exp(-np.exp(np.clip(f(i_te, pick[i_te]), -8, 3))), 1e-6, 1 - 1e-6); return -(y[i_te] * np.log(p) + (1 - y[i_te]) * np.log(1 - p))
    u0, f0 = model([]); L0 = loss(f0); e0 = f0(i_te, pick[i_te]); print(f"\n=== C. ALTE STRATURI, peste λ dinamic (invatat 2024-2025, verificat pe {len(i_te)} meciuri din 2026) ===\nLa acelasi λ dinamic: cate raman 0-0 cand semnul e bun / rau (cele mai bune si cele mai rele 20%). Castig la mie; conteaza daca tot intervalul e peste zero.")
    # straturile se ALEG invatand pe 2024 si verificand pe 2025; 2026 ramane doar pentru rezultat
    a24, a25 = np.where((yr == 2024) & (pick > 0))[0], np.where((yr == 2025) & (pick > 0))[0]; a24 = RNG.choice(a24, len(a24), p=w[a24] / w[a24].sum()); b25 = [RNG.integers(0, len(a25), len(a25)) for _ in range(300)]
    def l25(cols):
        A = lambda i: np.column_stack([D(i, pick[i]), X[i][:, cols]]); u = fit(A(a24), y[a24], free(len(cols))); p = np.clip(1 - np.exp(-np.exp(np.clip(A(a25) @ u, -8, 3))), 1e-6, 1 - 1e-6); return -(y[a25] * np.log(p) + (1 - y[a25]) * np.log(1 - p))
    z25 = l25([]); good = [c for c in range(len(EXTRA)) if (lambda g: np.quantile([np.average(g[b], weights=w[a25][b]) for b in b25], .025))(z25 - l25([c])) > 0]
    for c, nm in enumerate(EXTRA + ["TOATE"]):
        cols = [c] if c < len(EXTRA) else list(range(len(EXTRA))); u, f = model(cols); g = L0 - loss(f); bs = [np.average(g[b], weights=w_te[b]) for b in B]; d = f(i_te, pick[i_te]) - e0; lo, hi_ = np.quantile(d, .2), np.quantile(d, .8); exp0 = np.exp(-np.exp(e0)); q = lambda m: pct(np.average(y0[i_te][m], weights=w_te[m])) / max(pct(np.average(exp0[m], weights=w_te[m])), 1e-9)
        av = 1000 * np.average(g, weights=w_te); a, b = 1000 * np.quantile(bs, .025), 1000 * np.quantile(bs, .975); base = pct(np.average(y0[i_te], weights=w_te)); print(f"{nm:32s} bun {base * q(d >= hi_):5.1f} / rau {base * q(d <= lo):5.1f}   castig {av:+5.2f} [{a:+.2f}..{b:+.2f}]" + ("  <-- ajuta" if a > 0 else ""))
    fg = model(good)[1] if good else f0; print("Straturi pastrate (alese pe 2025): " + (", ".join(EXTRA[c] for c in good) or "niciunul"))
    isr = np.isin(lgid, list(risk)); s = live & te[:, None] & (lam >= 2.9)[:, None]; m1, m2 = z(s & isr[:, None]), z(s & ~isr[:, None]); print(f"Lista „risc 0-0” de acum, λ>2,9, 2026: in ligile din lista raman 0-0 {m1[0]:.1f}% ({m1[1]}), in celelalte {m2[0]:.1f}% ({m2[1]})")

    # D. straturile puse unul peste altul: acelasi numar de meciuri alese
    S = {"λ fix (ca acum)": np.repeat(lam[:, None], len(MIN), 1), "λ dinamic": dyn, "λ dinamic + straturi": np.column_stack([fg(np.arange(M), np.full(M, j)) for j in range(len(MIN))])}
    print("\n=== D. ALEGEREA dintre meciurile λ>2,9 care CHIAR se jucau deodata, inca 0-0, minutele 5-50 (2026, o alegere la 30 min) ===")
    G = defaultdict(list)
    for i in np.where(te & hi)[0]:
        for j in range(1, len(MIN)):
            if alive[i, j]: G[int((ts[i] + 60 * (MIN[j] + (0 if MIN[j] < 45 else 17))) // 1800)].append((i, j))
    H = {}
    for k, v in G.items(): d = {i: j for i, j in v}; H[k] = (np.array(list(d)), np.array(list(d.values())))
    for tit, a, b in (("2-3 meciuri", 2, 3), ("4-7 meciuri", 4, 7), ("8 sau mai multe", 8, 10**6), ("oricate, minim 2", 2, 10**6)):
        g = [v for v in H.values() if a <= len(v[0]) <= b]
        if len(g) < 60: print(f"{tit}: prea putine momente ({len(g)})"); continue
        dy = np.unique([int(ts[v[0][0]] // 86400) for v in g], return_inverse=True)[1]; bb = [np.bincount(RNG.integers(0, dy.max() + 1, dy.max() + 1), minlength=dy.max() + 1)[dy] for _ in range(400)]; r = {}
        for nm, sc in S.items(): r[nm] = np.array([1.0 * y0[i[np.argmax(sc[i, j])]] for i, j in g]); 
        print(f"{tit}: {len(g)} momente; la intamplare {pct(np.mean([np.average(y0[i], weights=w[i]) for i, j in g])):.1f}%; " + "; ".join(f"{nm} {pct(v.mean()):.1f}%" + ("" if nm.startswith("λ fix") else " (%+.1f..%+.1f)" % tuple(100 * np.quantile([np.average(v - r["λ fix (ca acum)"], weights=q) for q in bb], [.025, .975]))) for nm, v in r.items()))
    print("\n=== E. PRAGURI, 2026, λ>2,9, minutele 10-50: raman 0-0 daca lasam doar partea cea mai sigura ===\nlasam     " + "".join(f"{nm:>24s}" for nm in S))
    s = live & te[:, None] & hi[:, None]
    for q in (1, .7, .5, .3, .2, .1, .05): print(f"{pct(q):4.0f}%     " + "".join(f"{z(s & (v >= np.quantile(v[s], 1 - q)))[0]:23.1f}%" for v in S.values()))
    print(f"\nDurata {time.time() - t0:.0f}s, memorie {resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024} MB")


if __name__ == "__main__":
    main()
