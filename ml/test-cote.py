"""Cotele la goluri dinainte de meci scot mai bine 0-0 decat lambda? (Vlad, 01.01.2027). DOAR citeste baza; cotele NU intra in lambda/ML.
Comparam, la acelasi numar de meciuri pastrate: lambda singur, cotele singure, media lor. Nimic nu e invatat pe rezultate.
Rulare: cd /root/scannerv2 && git show FETCH_HEAD:ml/test-cote.py | python3 -"""
import collections, json, math, os, re, sys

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
M = {}
for r, x in zip(rows, dp.replay_v2_prematch(rows)):
    if r[2] in poly and x[5] == x[5] and x[5] + x[6] >= 2.5:
        M[r[1]] = (r[0], x[5] + x[6], int(r[5] + r[6] == 0))

OU = re.compile(r"^(Over|Under) ([0-4]\.5)$")
ou, cs = collections.defaultdict(dict), collections.defaultdict(dict)


def put(fid, book, bet, val, odd):
    try:
        odd = float(odd)
    except (TypeError, ValueError):
        return
    val = str(val).strip()
    if odd <= 1:
        return
    m = OU.match(val)
    if bet == 5 and m:
        ou[fid].setdefault((book, m[2]), {})[m[1]] = odd
    elif bet == 10:
        cs[fid].setdefault(book, {})[val.replace("-", ":")] = odd


ids = sorted(M)
for i in range(0, len(ids), 3000):          # cotele stranse dupa meci = ultimele cote DINAINTE de start (/odds e doar pre-meci)
    cur.execute("SELECT fixture_id, bookmaker_id, bet_id, value_name, value_odd FROM odds WHERE bet_id IN (5, 10) AND fixture_id = ANY(%s)", (ids[i:i + 3000],))
    for f, b, t, v, o in cur.fetchall():
        put(f, b, t, v, o)
n_odds = len(set(ou) | set(cs))
miss = [f for f in ids if f not in ou]
for i in range(0, len(miss), 20):           # restul: ultimele cote salvate inainte de start, cate 20 (raspunsurile sunt mari)
    cur.execute("""SELECT DISTINCT ON (p.fixture_id) p.fixture_id, p.collected_at, p.payload FROM prematch_data p
                     JOIN unnest(%s::int[], %s::timestamptz[]) k(id, ko) ON k.id = p.fixture_id
                    WHERE p.data_type = 'odds' AND p.collected_at <= k.ko ORDER BY p.fixture_id, p.collected_at DESC""",
                (miss[i:i + 20], [M[f][0] for f in miss[i:i + 20]]))
    for f, at, p in cur.fetchall():
        p = json.loads(p) if isinstance(p, str) else p
        p = p.get("response", p) if isinstance(p, dict) else p
        for z in (p if isinstance(p, list) else [p]):
            for bk in (z or {}).get("bookmakers") or []:
                for bt in bk.get("bets") or []:
                    for v in bt.get("values") or []:
                        put(f, bk.get("id"), bt.get("id"), v.get("value"), v.get("odd"))
pm = {}
cur.execute("SELECT fixture_id, secs, prices FROM polymarket_price_history WHERE cardinality(secs) > 0")
for f, s, p in cur.fetchall():
    b = [q for t, q in zip(s, p) if -3600 <= t <= 0]
    if f in M and b and 0.5 < b[-1] < 1:
        pm[f] = b[-1]
conn.close()

med = lambda a: float(np.median(a)) if a else float("nan")


def mu_from_under(p, line):                  # cate goluri asteapta piata, din sansa de sub `line` goluri
    lo, hi, k = 0.05, 9.0, int(line)
    for _ in range(40):
        mid = (lo + hi) / 2
        u = math.exp(-mid) * sum(mid ** j / math.factorial(j) for j in range(k + 1))
        lo, hi = (mid, hi) if u > p else (lo, mid)
    return (lo + hi) / 2


D = []
for f, (md, l, y) in M.items():
    by = collections.defaultdict(list)
    for (b, ln), o in ou.get(f, {}).items():
        if "Over" in o and "Under" in o:
            pu = (1 / o["Under"]) / (1 / o["Under"] + 1 / o["Over"])
            if 0 < pu < 1:
                by[ln].append(mu_from_under(pu, float(ln)))
    mk = med(by.get("2.5") or [])
    z = [(1 / c["0:0"]) / sum(1 / v for v in c.values()) for c in cs.get(f, {}).values() if "0:0" in c and len(c) >= 12]
    if mk == mk:
        D.append((md.timestamp(), l, y, mk, med(z), pm.get(f, float("nan"))))
D.sort()
A = np.array(D, dtype=float).reshape(-1, 6)
print(f"TEST COTE | meciuri cu lambda 2.5+: {len(M)} | cu cote la goluri: {len(A)} (din tabela odds {n_odds}) | cu pret Polymarket la start: {int(np.isfinite(A[:, 5]).sum())}")
if len(A) < 200:
    print("Prea putine cote salvate, nu se poate trage o concluzie."); sys.exit()
import datetime as dt
day = lambda t: dt.datetime.fromtimestamp(t, dt.timezone.utc).strftime("%d.%m.%Y")
t, l, y, mk, z, px = A.T
cut = np.median(t)
H = [(f"pana la {day(cut)}", t <= cut), (f"dupa {day(cut)}", t > cut), ("toata perioada", t > 0)]
print(f"perioada: {day(t[0])} - {day(t[-1])}\n")
cell = lambda m: f"{int(y[m].sum()):3d}/{int(m.sum()):<5d}{100 * y[m].mean():5.1f}%" if m.sum() else "  -"
print("1. CE SPUN COTELE (goluri asteptate de piata)   0-0\n" + "".ljust(12) + "".join(n.ljust(24) for n, _ in H))
for lo, hi in [(0, 2.25), (2.25, 2.5), (2.5, 2.75), (2.75, 3), (3, 3.3), (3.3, 99)]:
    m = (mk >= lo) & (mk < hi)
    print((f"{lo:g}-{hi:g}" if 0 < lo and hi < 99 else f"sub {hi:g}" if not lo else f"{lo:g}+").ljust(12) + "".join(cell(m & h).ljust(24) for _, h in H))


def keep(score, pool, q):
    I = np.where(pool)[0]; k = np.zeros(len(t), bool)
    k[I[np.argsort(-score[I], kind="stable")[:int(round(len(I) * q))]]] = True
    return k


sd = lambda v: (v - np.nanmean(v)) / (np.nanstd(v) + 1e-9)


def compare(title, pool, extra=()):
    S = [("lambda", l), ("cotele", mk), ("amandoua", sd(l) + sd(mk)), *extra]
    print(f"\n{title}\n" + "".ljust(24) + "".join(n.ljust(17) for n, _ in S))
    for n, h in H:
        for q in (1, .7, .5, .3):
            if (pool & h).sum() * q < 40:
                continue
            print((n if q == 1 else f"  primele {round(100 * q)}%").ljust(24) + "".join(cell(keep(s, pool & h, q)).ljust(17) for _, s in S))


for lo in (2.75, 3.0):
    compare(f"{2 if lo < 3 else 3}. LAMBDA {lo:g}+, pastram primele dupa... (0-0 / meciuri)", l >= lo)
if (np.isfinite(z) & (l >= 2.75)).sum() >= 200:
    compare("4. CU COTA PENTRU SCORUL 0-0, lambda 2.75+", np.isfinite(z) & (l >= 2.75), [("cota 0-0", -np.nan_to_num(z))])
if (np.isfinite(px) & (l >= 2.75)).sum() >= 100:
    compare("5. CU PRETUL POLYMARKET LA START, lambda 2.75+", np.isfinite(px) & (l >= 2.75), [("Polymarket", np.nan_to_num(px))])
print("\nGATA, nu s-a scris nimic.")
