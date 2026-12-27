"""
ACELASI MINUT: meciuri care pornesc odata. Acolo λ dinamic = λ fix, deci doar terenul le mai poate deosebi. Aceleasi date si aceeasi invatare ca in test_cifra_globala.py.
CIFRA GLOBALA LIVE: daca alegem meciul dupa ce se petrece in teren, nimerim mai rar un 0-0 decat alegand dupa λ? DOAR citeste baza.
Fiecare meci inca 0-0, fara rosu, e privit la minutele 10, 15 ... 60 (ultima citire din live_stats). λ v2, forma, meciurile directe si 0-0 in liga
sunt calculate DOAR din meciurile de dinainte. Greutatile se invata pe trecut si se verifica pe meciurile urmatoare (4 pasi in timp). Fara cupe.
Rulare: cd /root/scannerv2 && set -a && . ./.env && set +a && python3 <cale>/ml/test_acelasi_minut.py
"""
import json, math, os, resource, sys, time
from collections import defaultdict, deque
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lambda_v2_daily as lv2

BK = list(range(10, 65, 5)); NB = 300; RNG = np.random.default_rng(7); BUY = .90
LIVE = ["sut pe poarta", "suturi", "xG", "cornere", "posesie dezechilibrata", "ritm (ultimele 10 min)"]
PRE = ["goluri in ultimele 5 ale echipelor", "0-0 in ultimele 10 ale echipelor", "goluri in meciurile directe", "0-0 in liga"]
pct = lambda v: 100 * float(v)


def prematch(rows, want):
    """λ v2 (bucla din lambda_v2_daily.fit_ratings, notat inainte de meci) + forma, directe, 0-0 in liga, tot din trecut."""
    N = len(rows); exp, clip = math.exp, lv2.CLIP
    b0h, b0a = math.log(max(sum(r[5] for r in rows) / N, .3)), math.log(max(sum(r[6] for r in rows) / N, .3))
    bh, ba, att, dfn, gms, out = {}, {}, {}, {}, {}, {}
    last, h2h, lg = defaultdict(lambda: deque(maxlen=10)), defaultdict(lambda: deque(maxlen=5)), {}
    for d, f, L, h, a, yh, ya in rows:
        if L not in bh: bh[L], ba[L], lg[L] = b0h, b0a, [0.0, 0.0]
        for t in (h, a):
            if t not in att: att[t], dfn[t], gms[t] = 0.0, 0.0, 0
        mh, ma = exp(bh[L] + att[h] + dfn[a]), exp(ba[L] + att[a] + dfn[h]); k = (min(h, a), max(h, a))
        if f in want and gms[h] >= lv2.MIN_GAMES and gms[a] >= lv2.MIN_GAMES:
            l = min(max(mh, lv2.MU_MIN), lv2.MU_MAX) + min(max(ma, lv2.MU_MIN), lv2.MU_MAX); A, B, Q = list(last[h]), list(last[a]), h2h[k]
            out[f] = (l, (sum(A[-5:]) + sum(B[-5:])) / (len(A[-5:]) + len(B[-5:])) - 2.7, (sum(x == 0 for x in A + B) + .08 * 10) / (len(A) + len(B) + 10) - .08,
                      (sum(Q) + 2.7 * 3) / (len(Q) + 3) - 2.7, (lg[L][0] + .08 * 100) / (lg[L][1] + 100) - .08, L, d.timestamp(), int(yh + ya > 0))
        eh, ea = min(yh, clip) - mh, min(ya, clip) - ma
        sh, sa = max(lv2.ETA_MIN, lv2.ETA0 / (1 + gms[h] / lv2.N0)), max(lv2.ETA_MIN, lv2.ETA0 / (1 + gms[a] / lv2.N0))
        att[h] += sh * eh; dfn[a] += sa * eh; att[a] += sa * ea; dfn[h] += sh * ea; bh[L] += lv2.ETA_B * eh; ba[L] += lv2.ETA_B * ea; gms[h] += 1; gms[a] += 1
        g = yh + ya; last[h].append(g); last[a].append(g); h2h[k].append(g); lg[L][0] = lg[L][0] * .998 + (g == 0); lg[L][1] = lg[L][1] * .998 + 1
    return out


def fit(X, y, free, grp=None, ridge=1.0):
    """P(mai cade un gol) = 1 - exp(-exp(X·w)), legatura potrivita pentru „cel putin un gol”. free = coloane fara frana. Cu grp: si eroarea, pe meci."""
    w = np.zeros(X.shape[1]); R = np.where(free, 1e-6, ridge)
    def parts(w):
        m = np.exp(np.clip(X @ w, -8, 3)); p = np.clip(1 - np.exp(-m), 1e-9, 1 - 1e-9); dp = m * (1 - p); return p, dp / (p * (1 - p)), dp
    for _ in range(40):
        p, z, dp = parts(w); H = (X * (dp * z)[:, None]).T @ X + np.diag(R); s = np.clip(np.linalg.solve(H, X.T @ (z * (y - p)) - R * w), -1, 1); w += s
        if abs(s).max() < 1e-7: break
    if grp is None: return w
    p, z, dp = parts(w); Hi = np.linalg.inv((X * (dp * z)[:, None]).T @ X + np.diag(R)); U = np.zeros((grp.max() + 1, X.shape[1])); np.add.at(U, grp, X * (z * (y - p))[:, None])
    return w, np.sqrt(np.diag(Hi @ (U.T @ U) @ Hi))


class Prep:
    """Cat e „normal” la fiecare minut si cat variaza, invatat numai din trecut."""
    def __init__(s, d, tr):
        s.mu = np.zeros((len(BK), 6)); s.sd = np.ones(6); Z = np.zeros((len(tr), 6))
        for j in range(6):
            ok = d["has"][tr, j]
            for b in range(len(BK)):
                m = ok & (d["b"][tr] == b); s.mu[b, j] = d["raw"][tr, j][m].mean() if m.sum() > 20 else 0
            Z[:, j] = np.where(ok, d["raw"][tr, j] - s.mu[d["b"][tr], j], 0); s.sd[j] = max(Z[ok, j].std() if ok.any() else 1, 1e-6)
        s.pm = d["pre"][tr].mean(0); s.ps = np.maximum(d["pre"][tr].std(0), 1e-9)
    def live(s, d, i): return np.where(d["has"][i], d["raw"][i] - s.mu[d["b"][i]], 0) / s.sd
    def pre(s, d, i): return (d["pre"][i] - s.pm) / s.ps


def top(score, y, w, N, order=None):
    """Sansa exacta ca meciul ales (cifra cea mai mare din N trase la intamplare) sa fie 0-0."""
    o = np.argsort(score, kind="stable") if order is None else order; c = np.cumsum(w[o]); c = c / c[-1]; p = c ** N - np.concatenate([[0], c[:-1]]) ** N
    return float((p * (1 - y[o])).sum())


def boots(g):
    u, inv = np.unique(g, return_inverse=True); return [np.bincount(RNG.integers(0, len(u), len(u)), minlength=len(u))[inv].astype(float) for _ in range(NB)]


def main():
    import test_accuracy as ta
    t0 = time.time(); here = os.path.dirname(os.path.abspath(__file__)); conn = ta.get_conn(); cur = conn.cursor()
    cur.execute("SET default_transaction_read_only = on"); cur.execute("SET statement_timeout = '600s'"); cur.execute("SET max_parallel_workers_per_gather = 0")
    excl = json.load(open(os.path.join(here, "..", "public", "over05_exclusions.json"))); cups = set(excl["cups"])
    cur.execute("SELECT league_id FROM fixtures_history WHERE match_date >= '2024-01-01' AND status_short IN ('FT','AET','PEN') AND league_id IS NOT NULL GROUP BY 1 HAVING count(*) FILTER (WHERE status_short <> 'FT') >= 0.02 * count(*)")
    cups |= {int(r[0]) for r in cur.fetchall()}
    # ultima citire din fiecare 5 minute, cu statistici
    cur.execute("""SELECT DISTINCT ON (s.fixture_id, b.b) s.fixture_id, b.b, extract(epoch FROM s.recorded_at)::float8, COALESCE(s.home_goals,0) + COALESCE(s.away_goals,0),
                     COALESCE(s.home_sot,0) + COALESCE(s.away_sot,0), COALESCE(s.home_shots,0) + COALESCE(s.away_shots,0), (COALESCE(s.home_xg,0) + COALESCE(s.away_xg,0))::float8,
                     COALESCE(s.home_corners,0) + COALESCE(s.away_corners,0), abs(COALESCE(s.home_possession,50) - 50)
                   FROM live_stats s CROSS JOIN LATERAL (SELECT (ceil(greatest(s.elapsed,1) / 5.0) * 5)::int AS b) b
                   WHERE s.elapsed BETWEEN 1 AND 60 ORDER BY s.fixture_id, b.b, s.elapsed DESC, s.recorded_at DESC""")
    S = defaultdict(dict)
    for r in cur.fetchall(): S[int(r[0])][int(r[1])] = tuple(float(x) for x in r[2:])
    cur.execute("SELECT fixture_id, min(elapsed) FROM match_events WHERE type = 'Card' AND detail ~* 'red|second yellow' AND elapsed IS NOT NULL GROUP BY 1"); red = {int(a): int(b) for a, b in cur.fetchall()}
    cur.execute("SELECT fixture_id FROM polymarket_links"); poly = {int(r[0]) for r in cur.fetchall()}
    allowed = set(json.load(open(os.path.join(here, "allowed_leagues.json")))); rows = lv2.load_history(conn, "2021-01-01", allowed)
    start = min(v[b][0] for v in S.values() for b in v); fin = [r for r in rows if r[0].timestamp() >= start]
    P = prematch(rows, {r[1] for r in fin}); del rows
    conn.close(); day = lambda t: time.strftime("%d.%m.%Y", time.gmtime(t))

    def fxg(f): return f in S and any(v[4] > 0 for v in S[f].values())
    # randurile: meci x minut, inca 0-0, fara rosu
    F = []; seenx = defaultdict(lambda: [0, 0])
    for f, v in S.items():
        if f in P and P[f][5] not in cups: q = seenx[P[f][5]]; q[0] += fxg(f); q[1] += 1
    for f, v in S.items():
        if f not in P or P[f][5] in cups: continue
        p = P[f]; xl = seenx[p[5]][0] >= .5 * seenx[p[5]][1]
        for i, b in enumerate(BK):
            r = v.get(b)
            if r is None or r[1] > 0 or red.get(f, 999) <= b or r[2] + r[3] + r[5] == 0 and r[6] == 0: continue
            q = v.get(b - 10) or ((0, 0, 0, 0, 0, 0, 0) if b == 10 else None)
            F.append((p[6], f, i, p[7], p[0], r[0], *p[1:5], math.log1p(r[2]), math.log1p(r[3]), math.log(r[4] + .1), math.log1p(r[5]), r[6], math.log1p(max(0, 2 * (r[2] - q[2]) + r[3] - q[3] + .5 * (r[5] - q[5]))) if q else 0,
                      xl and r[4] > 0, q is not None))
    F.sort(); A = np.array(F, float); n = len(A); y = A[:, 3]; fid = A[:, 1].astype(int); lam = A[:, 4]; has = np.ones((n, 6), bool); has[:, 2] = A[:, 16] > 0; has[:, 5] = A[:, 17] > 0
    d = {"b": A[:, 2].astype(int), "pre": A[:, 6:10], "raw": A[:, 10:16], "has": has}; u, first = np.unique(fid, return_index=True); order = np.sort(first); M = len(u)
    fold = np.zeros(n, int); st = A[:, 0]; cuts = [st[order[int(M * k / 5)]] for k in range(1, 5)]
    for c in cuts: fold += st >= c
    print(f"\nMeciuri in test, inca 0-0 la vreun minut: {M}; s-au terminat 0-0: {pct(1 - y[order].mean()):.1f}%. Invatat pe trecut, verificat pe {len(np.unique(fid[fold > 0]))} meciuri din {day(cuts[0])} incoace.")
    dum = np.eye(len(BK))[d["b"]]; ll = np.log(lam); gid = np.unique(fid, return_inverse=True)[1]

    base = np.column_stack([dum, ll - 1]); fr = lambda k: np.array([True] * 12 + [False] * k)
    # cifra: cele doua feluri + referinta cu minutul
    sB, sC, liv, pre_s, tm, p5, pur, sot = (np.full(n, np.nan) for _ in range(8))
    for k in range(1, 5):
        tr, t = np.where(fold < k)[0], np.where(fold == k)[0]; q = Prep(d, tr); C = lambda i: np.column_stack([dum[i], ll[i] - 1, q.live(d, i), q.pre(d, i)]); w = fit(C(tr), y[tr], fr(10), ridge=20.0)
        pre_s[t] = w[11] * (ll[t] - 1) + q.pre(d, t) @ w[18:]; liv[t] = q.live(d, t) @ w[12:18]; sC[t] = pre_s[t] + liv[t]; pur[t] = w[11] * (ll[t] - 1) + liv[t]; tm[t] = sC[t] + w[:11][d["b"][t]]
        c = [0, 1, 2, 3]; raw = np.where(d["has"][t], d["raw"][t], 0)[:, c]; raw[:, 2] = np.where(d["has"][t][:, 2], raw[:, 2] - math.log(.1), 0); sB[t] = pre_s[t] + (raw / q.sd[c]) @ np.maximum(w[12:16], 0)
        C1 = lambda i: np.column_stack([dum[i], ll[i] - 1, q.live(d, i)[:, [0]]]); w1 = fit(C1(tr), y[tr], fr(1), ridge=5.0); sot[t] = w1[11] * (ll[t] - 1) + w1[12] * q.live(d, t)[:, 0]
        w0 = fit(base[tr], y[tr], fr(0)); p5[t] = base[t] @ w0
    ME = [("λ (fix = dinamic)", ll), ("λ + sut pe poarta", sot), ("λ + tot terenul", pur), ("scor global (si forma, directe, liga)", sC), ("doar terenul, fara λ", liv)]
    te = fold > 0
    def table(tit, m, Ns=(2, 3, 5, 10)):
        i = np.where(m)[0]; bs = [i[d["b"][i] == b] for b in range(len(BK))]; bs = [x for x in bs if len(x) >= 60]
        if not bs: print(f"-- {tit}: prea putine"); return
        u, g = np.unique(fid, return_inverse=True); O = {(k, nm): x[np.argsort(s[x] + 1e-9 * RNG.random(len(x)), kind="stable")] for k, x in enumerate(bs) for nm, s in ME}; tot = sum(len(x) for x in bs)
        def val(nm, N, q): return sum(len(x) * top(None, y, q, N, O[k, nm]) for k, x in enumerate(bs)) / tot
        one = np.ones(n); W = [np.bincount(RNG.integers(0, len(u), len(u)), minlength=len(u))[g] + 1e-9 for _ in range(NB)]; print(f"-- {tit}: {len(np.unique(fid[np.concatenate(bs)]))} meciuri; la intamplare {pct(1 - y[np.concatenate(bs)].mean()):.1f}")
        B0 = {N: [val(ME[0][0], N, q) for q in W] for N in Ns}
        for nm, _ in ME:
            c = []
            for N in Ns:
                v = pct(val(nm, N, one))
                if nm == ME[0][0]: c.append(f"{N}: {v:4.1f}")
                else: df = [100 * (val(nm, N, q) - z) for q, z in zip(W, B0[N])]; c.append(f"{N}: {v:4.1f} ({np.quantile(df, .025):+.1f}..{np.quantile(df, .975):+.1f})")
            print(f"{nm:38s} " + " | ".join(c))
    print("\n=== A. DIN N MECIURI AFLATE LA ACELASI MINUT, cel ales se termina 0-0 (la suta; in paranteza diferenta fata de λ, interval 95%) ===")
    bk = np.array(BK)[d["b"]]
    table("λ peste 2,9, minutele 10-50", te & (lam >= 2.9) & (bk <= 50)); table("λ peste 2,9, minutele 10-20", te & (lam >= 2.9) & (bk <= 20)); table("λ peste 2,9, minutele 25-50", te & (lam >= 2.9) & (bk >= 25) & (bk <= 50)); table("toate meciurile, minutele 10-50", te & (bk <= 50)); table("toate meciurile, minutele 25-50", te & (bk >= 25) & (bk <= 50))
    print("\n=== B. MECIURI CARE CHIAR AU PORNIT LA ACEEASI ORA (o alegere la fiecare 5 minute, 10-50; minim 2 meciuri inca 0-0) ===")
    for tit, lo in (("λ peste 2,9", 2.9), ("toate meciurile", 0)):
        G = defaultdict(list)
        for i in np.where(te & (lam >= lo) & (bk <= 50))[0]: G[(int(A[i, 0]), int(d["b"][i]))].append(i)
        G = [np.array(v) for v in G.values() if len(v) >= 2]
        if len(G) < 60: print(f"{tit}: prea putine momente ({len(G)})"); continue
        dy = np.unique([int(A[g[0], 0] // 86400) for g in G], return_inverse=True)[1]; W = [np.bincount(RNG.integers(0, dy.max() + 1, dy.max() + 1), minlength=dy.max() + 1)[dy].astype(float) for _ in range(NB)]; P = {nm: np.array([g[np.argmax(s[g])] for g in G]) for nm, s in ME}; b0 = P[ME[0][0]]
        print(f"-- {tit}: {len(G)} momente, in medie {np.mean([len(g) for g in G]):.1f} meciuri; la intamplare {pct(np.mean([1 - y[g].mean() for g in G])):.1f}")
        for nm, _ in ME:
            v = P[nm]; df = [100 * np.average(y[b0] - y[v], weights=q) for q in W]; dif = v != b0; print(f"{nm:38s} 0-0 {pct(1 - y[v].mean()):4.1f}" + ("" if nm == ME[0][0] else f" ({np.quantile(df, .025):+.1f}..{np.quantile(df, .975):+.1f}); alege alt meci in {pct(dif.mean()):.0f}% din cazuri; acolo 0-0: λ {pct(1 - y[b0[dif]].mean()) if dif.any() else 0:.1f}, el {pct(1 - y[v[dif]].mean()) if dif.any() else 0:.1f}"))
    print(f"\nDurata {time.time() - t0:.0f}s, memorie {resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024} MB")


if __name__ == "__main__":
    main()
