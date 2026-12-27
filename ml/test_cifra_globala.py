"""
CIFRA GLOBALA LIVE: daca alegem meciul dupa ce se petrece in teren, nimerim mai rar un 0-0 decat alegand dupa λ? DOAR citeste baza.
Fiecare meci inca 0-0, fara rosu, e privit la minutele 10, 15 ... 60 (ultima citire din live_stats). λ v2, forma, meciurile directe si 0-0 in liga
sunt calculate DOAR din meciurile de dinainte. Greutatile se invata pe trecut si se verifica pe meciurile urmatoare (4 pasi in timp). Fara cupe.
Rulare: cd /root/scannerv2 && set -a && . ./.env && set +a && python3 <cale>/ml/test_cifra_globala.py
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

    # 6. acoperire
    def full(f): return f in S and any(v[2] + v[3] + v[5] > 0 for v in S[f].values())
    def fxg(f): return f in S and any(v[4] > 0 for v in S[f].values())
    late = max(r[0].timestamp() for r in fin) - 60 * 86400
    print(f"Date live din {day(start)}. Memorie {resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024} MB\n\n=== 6. LA CATE MECIURI AVEM STATISTICI (ultimele 60 de zile, fara cupe) ===")
    for nm, c in (("toate meciurile", lambda f: True), ("λ peste 2,9", lambda f: f in P and P[f][0] >= 2.9), ("pe Polymarket", lambda f: f in poly), ("Polymarket + λ 2,9", lambda f: f in poly and f in P and P[f][0] >= 2.9)):
        q = [r for r in fin if r[0].timestamp() >= late and r[2] not in cups and c(r[1])]; n = max(len(q), 1)
        print(f"{nm:20s} {len(q):5d} meciuri; suturi {pct(sum(full(r[1]) for r in q) / n):3.0f}%, xG {pct(sum(fxg(r[1]) for r in q) / n):3.0f}%")
    lgq = defaultdict(list)
    for r in fin:
        if r[0].timestamp() >= late and r[1] in poly and r[2] not in cups: lgq[r[2]].append(full(r[1]))
    big = {k: v for k, v in lgq.items() if len(v) >= 3}
    print(f"ligi pe Polymarket (min. 3 meciuri): {len(big)}; cu statistici la peste 80%: {sum(np.mean(v) >= .8 for v in big.values())}; fara: " + (", ".join(str(k) for k in sorted(big) if np.mean(big[k]) < .2) or "niciuna"))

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

    # 1. cat conteaza fiecare
    allr = np.arange(n); pr = Prep(d, allr); Lz, Pz = pr.live(d, allr), pr.pre(d, allr); base = np.column_stack([dum, ll - 1]); fr = lambda k: np.array([True] * 12 + [False] * k)
    pred = {}
    def oos(tag, cols):
        p = np.full(n, np.nan)
        for k in range(1, 5):
            tr, te = np.where(fold < k)[0], np.where(fold == k)[0]; q = Prep(d, tr); C = lambda i: np.column_stack([dum[i], ll[i] - 1, np.column_stack([q.live(d, i), q.pre(d, i)])[:, cols]])
            w = fit(C(tr), y[tr], fr(len(cols))); p[te] = 1 - np.exp(-np.exp(np.clip(C(te) @ w, -8, 3)))
        pred[tag] = np.clip(p, 1e-6, 1 - 1e-6)
    te = np.where(fold > 0)[0]; W = boots(fid[te]); nll = lambda p: -(y[te] * np.log(p[te]) + (1 - y[te]) * np.log(1 - p[te]))
    oos("0", [])
    print("\n=== 1. CAT CONTEAZA FIECARE, peste λ si minut ===\nEfect = cu cat se schimba sansa de 0-0 cand valoarea e sus fata de normal (minus = mai putine 0-0). Castig = pe meciuri nevazute, la mie; conteaza doar daca trece de marja.")
    for j, nm in enumerate(LIVE + PRE):
        x = (Lz if j < 6 else Pz)[:, j % 6 if j < 6 else j - 6]; w, se = fit(np.column_stack([base, x]), y, fr(1), gid); p0 = 1 - y.mean(); e = p0 ** math.exp(w[-1]) - p0; oos(nm, [j]); g = nll(pred["0"]) - nll(pred[nm]); bs = [np.average(g, weights=q) for q in W]
        print(f"{nm:36s} efect {pct(e):+5.1f} puncte (t {w[-1] / se[-1]:+4.1f}); castig {1000 * g.mean():+5.2f} [{1000 * np.quantile(bs, .025):+.2f} .. {1000 * np.quantile(bs, .975):+.2f}]")
    for nm, c in (("TOATE din teren", list(range(6))), ("TOATE dinainte de meci", list(range(6, 10))), ("TOATE", list(range(10)))):
        oos(nm, c); g = nll(pred["0"]) - nll(pred[nm]); bs = [np.average(g, weights=q) for q in W]; print(f"{nm:36s} {'':29s} castig {1000 * g.mean():+5.2f} [{1000 * np.quantile(bs, .025):+.2f} .. {1000 * np.quantile(bs, .975):+.2f}]")
    print(f"(media: {pct(p0):.0f} din 100 raman 0-0)")

    # cifra: cele doua feluri + referinta cu minutul
    sB, sC, liv, pre_s, tm, p5 = (np.full(n, np.nan) for _ in range(6))
    for k in range(1, 5):
        tr, t = np.where(fold < k)[0], np.where(fold == k)[0]; q = Prep(d, tr); C = lambda i: np.column_stack([dum[i], ll[i] - 1, q.live(d, i), q.pre(d, i)]); w = fit(C(tr), y[tr], fr(10), ridge=20.0)
        pre_s[t] = w[11] * (ll[t] - 1) + q.pre(d, t) @ w[18:]; liv[t] = q.live(d, t) @ w[12:18]; sC[t] = pre_s[t] + liv[t]; tm[t] = sC[t] + w[:11][d["b"][t]]
        c = [0, 1, 2, 3]; raw = np.where(d["has"][t], d["raw"][t], 0)[:, c]; raw[:, 2] = np.where(d["has"][t][:, 2], raw[:, 2] - math.log(.1), 0); sB[t] = pre_s[t] + (raw / q.sd[c]) @ np.maximum(w[12:16], 0)
        w0 = fit(base[tr], y[tr], fr(0)); p5[t] = base[t] @ w0
    pm = 1 - np.exp(-np.exp(p5)); ME = [("λ (cum e acum)", ll), ("cifra care nu scade", sB), ("cifra care scade la meci mort", sC), ("λ + minutul", p5), ("cifra + minutul", tm)]
    bot = (fold > 0) & (lam >= 2.9)
    print("\n=== 2, 3 si 5. DIN N MECIURI, CEL ALES SE TERMINA 0-0 (la suta; in paranteza diferenta fata de λ, interval 95%) ===")
    for tit, m in (("λ peste 2,9, orice pret", bot), (f"λ peste 2,9, pret estimat sub {100 * BUY:.0f}¢ (din λ si minut, nu pret real)", bot & (pm <= BUY)), ("toate meciurile", fold > 0)):
        i = np.where(m)[0]
        if len(i) < 200: print(f"{tit}: prea putine ({len(i)})"); continue
        WW = boots(fid[i]); o1 = np.ones(len(i)); print(f"-- {tit}: {len(np.unique(fid[i]))} meciuri; la intamplare {pct(1 - y[i].mean()):.1f}")
        O = {nm: np.argsort(s[i] + 1e-9 * RNG.random(len(i)), kind="stable") for nm, s in ME}; B0 = {N: [top(None, y[i], q, N, O[ME[0][0]]) for q in WW] for N in (2, 3, 5, 10)}
        for nm, _ in ME:
            c = []
            for N in (2, 3, 5, 10):
                v = pct(top(None, y[i], o1, N, O[nm]))
                if nm == ME[0][0]: c.append(f"{N}: {v:4.1f}")
                else: df = [100 * (top(None, y[i], q, N, O[nm]) - z) for q, z in zip(WW, B0[N])]; c.append(f"{N}: {v:4.1f} ({np.quantile(df, .025):+.1f}..{np.quantile(df, .975):+.1f})")
            print(f"{nm:30s} " + " | ".join(c))

    print("\n=== 2 bis. MECIURI CARE CHIAR S-AU JUCAT DEODATA (o alegere la 30 de minute, minim 2 meciuri) ===")
    slot = (A[:, 5] // 1800).astype(int)
    for tit, m in (("λ peste 2,9, orice pret", bot), (f"λ peste 2,9, pret estimat sub {100 * BUY:.0f}¢", bot & (pm <= BUY))):
        G = defaultdict(dict)
        for i in np.where(m)[0]:
            z = G[slot[i]]
            if fid[i] not in z or A[i, 5] > A[z[fid[i]], 5]: z[fid[i]] = i
        G = [np.array(list(z.values())) for z in G.values() if len(z) >= 2]
        if len(G) < 50: print(f"{tit}: prea putine momente ({len(G)})"); continue
        dy = np.array([int(A[g[0], 5] // 86400) for g in G]); WW = boots(dy); Z = {nm: np.array([1 - y[g[np.argmax(s[g])]] for g in G]) for nm, s in ME}
        print(f"-- {tit}: {len(G)} momente, in medie {np.mean([len(g) for g in G]):.1f} meciuri; la intamplare {pct(np.mean([1 - y[g].mean() for g in G])):.1f}")
        for nm, _ in ME:
            df = [100 * np.average(Z[nm] - Z[ME[0][0]], weights=q) for q in WW]; print(f"{nm:30s} {pct(Z[nm].mean()):5.1f}" + ("" if nm == ME[0][0] else f" ({np.quantile(df, .025):+.1f}..{np.quantile(df, .975):+.1f})"))

    print("\n=== 4. UN SINGUR MECI: cumpara doar daca cifra a crescut fata de start (λ peste 2,9) ===")
    for tit, m in (("orice pret", bot), (f"pret estimat sub {100 * BUY:.0f}¢", bot & (pm <= BUY))):
        i = np.where(m)[0]
        if len(i) < 200: print(f"{tit}: prea putine"); continue
        z = 1 - y[i]; WW = boots(fid[i])
        for nm, up in (("cifra care nu scade", sB[i] > pre_s[i] + 1e-9), ("cifra care scade la meci mort", liv[i] > 0)):
            if up.sum() < 50 or (~up).sum() < 50: print(f"{tit}, {nm}: opreste {pct((~up).mean()):.1f}% din cumparari, prea putine de comparat"); continue
            df = [100 * (np.average(z[~up], weights=q[~up] + 1e-12) - np.average(z[up], weights=q[up] + 1e-12)) for q in WW]
            print(f"{tit}, {nm}: opreste {pct((~up).mean()):.0f}% din cumparari; 0-0 la cele lasate {pct(z[up].mean()):.1f}%, la cele oprite {pct(z[~up].mean()):.1f}% (dif. {np.quantile(df, .025):+.1f}..{np.quantile(df, .975):+.1f}); meciuri bune pierdute la un 0-0 oprit: {(1 - z[~up]).sum() / max(z[~up].sum(), 1):.1f}")

    print("\n=== PE MINUTE (λ peste 2,9): raman 0-0, la suta ===\nmin   meciuri   toate   ritm slab   ritm mediu   ritm bun")
    for b, k in enumerate(BK):
        i = np.where(bot & (d["b"] == b))[0]
        if len(i) < 90: continue
        o = np.array_split(i[np.argsort(liv[i], kind="stable")], 3); print(f"{k:3d} {len(i):8d} {pct(1 - y[i].mean()):8.1f}" + "".join(f"{pct(1 - y[x].mean()):11.1f}" for x in o))
    print(f"\nDurata {time.time() - t0:.0f}s, memorie {resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024} MB")


if __name__ == "__main__":
    main()
