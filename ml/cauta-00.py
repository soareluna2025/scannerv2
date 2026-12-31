"""Ce au in comun meciurile cu lambda v2 >= 3 care s-au terminat 0-0 (Vlad, 01.01.2027). DOAR citeste baza.
Totul se stie INAINTE de start: lambda v2 recalculat cronologic (daily_picks.replay_v2_prematch), forma, odihna, liga pana atunci.
Cautam in 2024-2025, verificam in 2026: conteaza doar ce iese in amandoua, peste ce spune deja lambda.
Rulare, din /root/scannerv2: python3 ml/cauta-00.py"""
import collections
import json
import math
import os
import sys

ROOT = os.environ.get("SCANNER_DIR", "/root/scannerv2")
sys.path.insert(0, os.path.join(ROOT, "ml"))
import numpy as np
import test_accuracy as ta
import lambda_v2_daily as lv2
import daily_picks as dp

MIN_L = 3.0
conn = ta.get_conn()
conn.set_session(readonly=True)
rows = lv2.load_history(conn, dp.V2_SINCE, dp._allowed_leagues())
cur = conn.cursor()
cur.execute("""SELECT DISTINCT COALESCE(f.league_id, h.league_id) FROM polymarket_links l LEFT JOIN fixtures f ON f.fixture_id = l.fixture_id
               LEFT JOIN fixtures_history h ON h.fixture_id = l.fixture_id WHERE COALESCE(f.league_id, h.league_id) IS NOT NULL""")
poly = {r[0] for r in cur.fetchall()}
conn.close()
excl = json.load(open(os.path.join(ROOT, "public", "over05_exclusions.json")))
cups = set(excl.get("cups") or [])
lam = dp.replay_v2_prematch(rows)

team, lg, h2h = {}, {}, {}
D = []
for r, x in zip(rows, lam):
    md, fid, L, h, a, yh, ya = r
    lh, la, g = x[5], x[6], yh + ya
    th, ta_ = team.setdefault(h, collections.deque(maxlen=10)), team.setdefault(a, collections.deque(maxlen=10))
    lz = lg.setdefault(L, collections.deque(maxlen=400))
    pair = h2h.setdefault((min(h, a), max(h, a)), collections.deque(maxlen=5))
    if md.year >= 2024 and lh == lh and lh + la >= 2.5 and L in poly and len(th) >= 5 and len(ta_) >= 5:
        rest = [(md - t[-1][0]).total_seconds() / 86400 for t in (th, ta_)]
        f5 = [z for t in (th, ta_) for z in list(t)[-5:]]
        D.append(dict(
            y=int(g == 0), yr=md.year, l=lh + la, cup=float(L in cups),
            weak=min(lh, la), gap=abs(lh - la), away=la - lh,
            lz=(sum(lz) + 0.075 * 60) / (len(lz) + 60),
            zero=sum(z[1] == 0 for t in (th, ta_) for z in t),
            form=sum(z[1] for z in f5) / len(f5) - (lh + la),
            blank=sum(z[2] == 0 for z in f5), clean=sum(z[3] == 0 for z in f5),
            rest=min(rest), long=max(rest), h2h=(sum(pair) / len(pair)) if len(pair) >= 2 else float("nan"),
            hour=md.hour, wknd=float(md.weekday() >= 5), mon=md.month))
    th.append((md, g, yh, ya)); ta_.append((md, g, ya, yh)); lz.append(int(g == 0)); pair.append(g)
F = {k: np.array([d[k] for d in D], dtype=float) for k in (D[0] if D else [])}
y, yr, l = F["y"], F["yr"], F["l"]


def logit(X, t, ridge=1.0):
    X = np.column_stack([np.ones(len(X)), X])
    w = np.zeros(X.shape[1])
    R = np.eye(X.shape[1]) * ridge; R[0, 0] = 0
    for _ in range(30):
        p = 1 / (1 + np.exp(-X @ w))
        s = np.linalg.solve(X.T @ (X * (p * (1 - p))[:, None]) + R, X.T @ (t - p) - R @ w)
        w += s
        if np.abs(s).max() < 1e-8:
            break
    return w


def prob(w, X):
    return 1 / (1 + np.exp(-(np.column_stack([np.ones(len(X)), X]) @ w)))


early, late = yr <= 2025, yr >= 2026
base = prob(logit(l[early][:, None], y[early]), l[:, None])     # cate 0-0 spune lambda singur
hot = l >= MIN_L
print(f"CAUTA 0-0 | ligi de pe Polymarket {len(poly)} | lambda {MIN_L:g}+: 2024-2025 {int((hot & early).sum())} meciuri, {int(y[hot & early].sum())} cu 0-0 | 2026 {int((hot & late).sum())} meciuri, {int(y[hot & late].sum())} cu 0-0")
print("\n1. LAMBDA SINGUR (0-0 %)            2024-2025            2026")


def cell(m):
    n, z = int(m.sum()), int(y[m].sum())
    return f"{z:4d}/{n:<6d}{100 * z / n:5.1f}%" if n else "   -"


for lo, hi in [(2.5, 2.75), (2.75, 3), (3, 3.2), (3.2, 3.5), (3.5, 4), (4, 99)]:
    m = (l >= lo) & (l < hi)
    print(f"{lo:g}-{hi:g}".ljust(28) if hi < 99 else f"{lo:g}+".ljust(28), cell(m & early), "  ", cell(m & late))

T = [("liga: 0-0 pana atunci", "lz", None), ("echipele: 0-0 in ultimele 10", "zero", [1, 2]), ("goluri recente fata de lambda", "form", None),
     ("echipa mai slaba (lambda)", "weak", None), ("diferenta intre echipe", "gap", None), ("oaspetii mai tari", "away", None),
     ("meciuri fara gol dat (ult. 5)", "blank", None), ("meciuri fara gol primit", "clean", None), ("odihna minima, zile", "rest", [4, 6.5]),
     ("pauza lunga, zile", "long", [8, 15]), ("golurile din directe", "h2h", None), ("ora (UTC)", "hour", [14, 18]), ("weekend", "wknd", [.5]), ("cupa", "cup", [.5]), ("luna", "mon", [4, 9])]
print("\n2. PESTE CE SPUNE LAMBDA, lambda 3+: 100 = cat trebuia, 130 = cu 30% mai multe 0-0\n" + "".ljust(32) + "grupa            2024-2025           2026")
index = lambda m: (100 * y[m].sum() / base[m].sum(), 100 * math.sqrt(max(base[m].sum(), 1e-9)) / base[m].sum()) if m.sum() else (float("nan"), 0)
keep = []
for name, k, cut in T:
    v = F[k]; ok = hot & np.isfinite(v)
    if (ok & early).sum() < 100:
        continue
    cut = cut or [float(q) for q in np.quantile(v[ok & early], [1 / 3, 2 / 3])]
    edges = [-1e9, *cut, 1e9]; first = True
    for lo, hi in zip(edges, edges[1:]):
        m = ok & (v >= lo) & (v < hi)
        if (m & early).sum() < 30:
            continue
        (i1, s1), (i2, s2) = index(m & early), index(m & late)
        z1, z2 = (i1 - 100) / s1 if s1 else 0, (i2 - 100) / s2 if s2 else 0
        mark = " <== in amandoua" if z1 * z2 > 0 and abs(z1) >= 1.6 and abs(z2) >= 1.3 else ""
        lab = f"sub {hi:.3g}" if lo < -1e8 else f"{lo:.3g}+" if hi > 1e8 else f"{lo:.3g}-{hi:.3g}"
        print((name if first else "").ljust(32) + lab.ljust(14) + f"{i1:5.0f} (±{1.96 * s1:.0f}, {int((m & early).sum())})".ljust(20) + f"{i2:5.0f} (±{1.96 * s2:.0f}, {int((m & late).sum())})" + mark)
        first = False

# 3. Toate la un loc, invatate in 2024-2025, incercate in 2026: scoatem cele mai riscante meciuri. Bate scoaterea dupa lambda?
names = [t[1] for t in T if t[1] not in ("mon", "hour")]
X = np.column_stack([l] + [np.where(np.isfinite(F[k]), F[k], np.nanmean(F[k][early])) for k in names])
mu, sd = X[early].mean(0), X[early].std(0) + 1e-9
Z = (X - mu) / sd
al = prob(logit(Z[early & hot], y[early & hot], 30.0), Z)
print("\n3. PROBA PE 2026, lambda 3+: scoatem partea cea mai riscanta, raman (0-0 / meciuri)\n" + "".ljust(16) + "dupa lambda       dupa toate semnele     la intamplare")
I = np.where(late & hot)[0]
if len(I) > 50:
    for q in (0, .1, .2, .3, .5):
        n = int(round(len(I) * (1 - q)))
        A, B = I[np.argsort(-l[I], kind="stable")[:n]], I[np.argsort(al[I], kind="stable")[:n]]
        f = lambda J: f"{int(y[J].sum()):3d}/{n:<5d}{100 * y[J].mean():5.1f}%"
        print(f"scoatem {round(100 * q)}%".ljust(16) + f(A) + "    " + f(B) + f"          {100 * y[I].mean():5.1f}%")
print("\nGATA, nu s-a scris nimic.")
