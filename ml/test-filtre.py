"""Filtrele din „Verifica lista”, puse pe meciuri vechi (Vlad, 01.01.2027). DOAR citeste baza.
Verde / galben / rosu se hotaraste doar cu ce se stia inainte de start. Comparam cu lambda singur, la acelasi numar de meciuri.
Rulare: cd /root/scannerv2 && git show FETCH_HEAD:ml/test-filtre.py | python3 -"""
import collections, math, os, sys

ROOT = os.environ.get("SCANNER_DIR", "/root/scannerv2")
sys.path.insert(0, os.path.join(ROOT, "ml"))
import numpy as np
import test_accuracy as ta
import lambda_v2_daily as lv2
import daily_picks as dp

conn = ta.get_conn()
conn.set_session(readonly=True)
rows = lv2.load_history(conn, dp.V2_SINCE, dp._allowed_leagues())
cur = conn.cursor()
cur.execute("""SELECT DISTINCT COALESCE(f.league_id, h.league_id) FROM polymarket_links l LEFT JOIN fixtures f ON f.fixture_id = l.fixture_id
               LEFT JOIN fixtures_history h ON h.fixture_id = l.fixture_id WHERE COALESCE(f.league_id, h.league_id) IS NOT NULL""")
poly = {r[0] for r in cur.fetchall()}
conn.close()
lam = dp.replay_v2_prematch(rows)

R = [("o echipa n-a marcat in ult. 3", "rosu"), ("o echipa cu doua 0-0 in ult. 3", "rosu"), ("o echipa a marcat o data in 3", "galben"),
     ("un 0-0 in ult. 3, la oricare", "galben"), ("gazde: 0-0 in ult. 2 acasa", "galben"), ("oaspeti: 0 goluri ult. 2 depl.", "galben"), ("direct 0-0 sub un an (ult. 2)", "galben")]
team, home, away, h2h, D = {}, {}, {}, {}, []
dq = lambda d, k, n: d.setdefault(k, collections.deque(maxlen=n))
for r, x in zip(rows, lam):
    md, fid, L, h, a, yh, ya = r
    lh, la, g = x[5], x[6], yh + ya
    th, tw, hh, aw = dq(team, h, 3), dq(team, a, 3), dq(home, h, 2), dq(away, a, 2)
    pr = dq(h2h, (min(h, a), max(h, a)), 2)
    if md.year >= 2024 and lh == lh and lh + la >= 2.75 and L in poly and len(th) == 3 and len(tw) == 3:
        sc = [sum(z[0] > 0 for z in t) for t in (th, tw)]
        nn = [sum(z[0] + z[1] == 0 for z in t) for t in (th, tw)]
        f = [min(sc) == 0, max(nn) >= 2, min(sc) == 1, max(nn) >= 1, any(z == 0 for z in hh),
             len(aw) == 2 and sum(aw) == 0, any(z == 0 and (md - t).days <= 365 for t, z in pr)]
        col = 2 if f[0] or f[1] else 1 if any(f[2:]) else 0
        D.append((md.year, lh + la, int(g == 0), col, *f))
    th.append((yh, ya)); tw.append((ya, yh)); hh.append(g); aw.append(ya); pr.append((md, g))
A = np.array(D, dtype=float).reshape(-1, 4 + len(R))
yr, l, y, col = A[:, 0], A[:, 1], A[:, 2], A[:, 3]
P = [("2024-25", yr <= 2025), ("2026", yr >= 2026)]


def base(t):                                # cat 0-0 spune lambda singur, invatat pe 2024-25
    X = np.column_stack([np.ones(len(l)), l]); w = np.zeros(2); e = yr <= 2025
    for _ in range(30):
        p = 1 / (1 + np.exp(-X[e] @ w))
        w += np.linalg.solve(X[e].T @ (X[e] * (p * (1 - p))[:, None]) + 1e-6 * np.eye(2), X[e].T @ (t[e] - p))
    return 1 / (1 + np.exp(-X @ w))


b = base(y)
pc = lambda m: f"{int(y[m].sum()):4d}/{int(m.sum()):<5d}{100 * y[m].mean():5.1f}%" if m.sum() else "   -          "
ix = lambda m: f"{100 * y[m].sum() / b[m].sum():4.0f} (±{196 / math.sqrt(max(b[m].sum(), 1e-9)):.0f})" if m.sum() else "  -"
print(f"TEST FILTRE | {len(A)} meciuri, ligi de pe Polymarket, 2024-2026 | procent = 0-0")
for lo in (2.75, 3.0):
    print(f"\nLAMBDA {lo:g}+\n" + "".ljust(10) + "".join(n.ljust(20) for n, _ in P))
    for c, n in enumerate(("VERDE", "GALBEN", "ROSU")):
        print(n.ljust(10) + "".join(pc((col == c) & (l >= lo) & m).ljust(20) for _, m in P))
    print("TOATE".ljust(10) + "".join(pc((l >= lo) & m).ljust(20) for _, m in P))
    s = ""
    for _, m in P:
        I = np.where((l >= lo) & m)[0]; n = int((col[I] == 0).sum()); k = np.zeros(len(l), bool)
        k[I[np.argsort(-l[I], kind="stable")[:n]]] = True
        s += pc(k).ljust(20)
    print("LAMBDA*".ljust(10) + s)
print("LAMBDA* = acelasi numar de meciuri ca VERDE, dar alese doar dupa lambda cel mai mare")
print("\nFIECARE REGULA, lambda 2.75+: 100 = cat spune lambda; 130 = cu 30% mai multe 0-0, deci regula ajuta\n" + "".ljust(33) + "".join(n.ljust(18) for n, _ in P) + "meciuri 2026")
for i, (n, _) in enumerate(R):
    f = A[:, 4 + i] == 1
    print(n.ljust(33) + "".join(ix(f & m).ljust(18) for _, m in P) + str(int((f & P[1][1]).sum())))
for c, n in enumerate(("toate VERZI", "toate GALBENE", "toate ROSII")):
    print(n.ljust(33) + "".join(ix((col == c) & m).ljust(18) for _, m in P) + str(int(((col == c) & P[1][1]).sum())))
print("\nGATA, nu s-a scris nimic.")
