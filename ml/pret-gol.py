"""La ce pret Polymarket vine golul? (Vlad, 01.01.2027). DOAR citeste baza; preturile NU intra in lambda/ML.
Pretul golului = ultimul pret linistit, tot la 0-0, dinainte ca piata sa sara. Meciurile 0-0 se numara mereu, altfel orice pret ar parea bun.
Rulare: cd /root/scannerv2 && git show FETCH_HEAD:ml/pret-gol.py | python3 -"""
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
cur.execute("SELECT fixture_id, bucket_s, secs, prices FROM polymarket_price_history WHERE cardinality(secs) > 0")
P = {f: (b, np.array(s), np.array(p, dtype=float)) for f, b, s, p in cur.fetchall()}
M = {r[1]: dict(id=r[1], l=x[5] + x[6], g=r[5] + r[6], goal=None) for r, x in zip(rows, dp.replay_v2_prematch(rows)) if r[1] in P}
del rows
ids = list(M)
for i in range(0, len(ids), 1000):
    cur.execute("""SELECT fixture_id, min(elapsed) FILTER (WHERE type = 'Goal' AND COALESCE(detail, '') NOT ILIKE '%%miss%%'),
                          min(elapsed) FILTER (WHERE type = 'Card' AND (detail ILIKE '%%red%%' OR detail ILIKE 'second yellow%%'))
                     FROM match_events WHERE fixture_id = ANY(%s) GROUP BY 1""", (ids[i:i + 1000],))
    for f, goal, red in cur.fetchall():
        M[f]["goal"] = goal
conn.close()

clock = lambda k: 90 + 60 * k + (1080 if k > 45 else 0)          # secunde de la start; pauza = 18 minute cu prelungiri
minute = lambda t: int(max(0, (t - 90) // 60)) if t <= clock(45) + 180 else 45 if t < clock(46) else int((t - 1170) // 60)
why = collections.Counter()
G = []


def calm(p):                                                     # un singur pret razlet (oferte putine) nu conteaza
    return p if len(p) < 3 else np.concatenate([[p[0]], np.median(np.stack([p[:-2], p[1:-1], p[2:]]), axis=0), [p[-1]]])


for m in M.values():
    b, s, p = P[m["id"]]
    raw, p = p, calm(p)
    early = p[(s >= -600) & (s <= 180)]
    if not len(early) or early.max() < .8:
        why["fara piata adevarata la start"] += 1; continue
    if m["g"]:
        i = len(p)
        while i > 0 and p[i - 1] >= .975:
            i -= 1                                               # de aici pretul nu mai coboara = golul e dat
        jump = s[i] if 0 < i < len(p) else None
        if m["goal"] is not None:
            c = clock(min(m["goal"], 90))
            end = jump if jump is not None and abs(jump - c) <= 720 else c - b
        elif jump is not None:
            end = jump
        else:
            why["gol fara minut"] += 1; continue
        keep = (s >= 0) & (s < end)                              # toate preturile dinainte de salt; la 0-0 la fel, deci comparatia e cinstita
    else:
        end = None
        keep = (s >= 0) & (s <= clock(90))
    if not keep.any():
        if m["g"]:
            why["gol in primele minute"] += 1
            m.update(s=np.array([0]), p=early[-1:], end=end, b=b); G.append(m)
        else:
            why["fara preturi in meci"] += 1
        continue
    m.update(s=s[keep], p=calm(raw[keep]), end=end, b=b)           # taiat intai, netezit apoi: nimic de dupa gol nu se vede inainte
    G.append(m)
if len(G) < 100:
    print("Prea putine meciuri cu preturi."); sys.exit()
# Preturi false: cand piata n-are oferte, arata 50-80c desi meciul abia a inceput. Un pret e crezut doar daca e aproape de ce cer de obicei
# lambda si minutul (curba invatata din toate meciurile, cu mijlocul, nu cu media). Nu se uita la ce urmeaza, deci nu favorizeaza golurile.
hh = lambda p: np.log(-np.log(np.clip(1 - np.minimum(p, .995), 1e-4, .999)))
G = [m for m in G if m["l"] == m["l"]]
step = lambda s: np.minimum(s // 300, 22).astype(int)
ks = np.concatenate([step(m["s"]) for m in G]); y = np.concatenate([hh(m["p"]) for m in G]); lx = np.concatenate([np.full(len(m["p"]), math.log(m["l"])) for m in G])
slope, ok = 1.0, np.ones(len(y), bool)
for _ in range(6):
    base = np.array([np.median((y - slope * lx)[ok & (ks == k)]) if (ok & (ks == k)).any() else np.nan for k in range(23)])
    res = y - slope * lx - base[ks]
    sig = 1.4826 * np.median(np.abs(res[ok])); ok = np.abs(res) < 2.5 * sig
    u = lx[ok] - lx[ok].mean(); slope = float((u * (y - base[ks])[ok]).sum() / (u * u).sum())
bad = tot = 0
for m in G:
    good = np.abs(hh(m["p"]) - slope * math.log(m["l"]) - base[step(m["s"])]) < 2.5 * sig
    bad += int((~good).sum()); tot += len(good)
    m["ok"] = good
print(f"preturi false scoase: {bad} din {tot} ({100 * bad / tot:.1f}%)")
ALL = G
TOP = [m for m in G if m["l"] == m["l"] and m["l"] >= 2.75]
pc = lambda a, b: f"{100 * a / b:5.1f}%" if b else "    -"
print(f"LA CE PRET VINE GOLUL | {len(G)} meciuri cu pret, din care {sum(m['b'] == 60 for m in G)} pe minut | cu gol {sum(m['g'] > 0 for m in G)}, 0-0 {sum(m['g'] == 0 for m in G)} | lasate afara: " + (", ".join(f"{k} {v}" for k, v in why.items()) or "nimic"))

B = [(.95, 1.01), (.92, .95), (.90, .92), (.88, .90), (.85, .88), (.80, .85), (.70, .80), (.50, .70), (0, .50)]
lab = lambda a, b: f"{100 * a:.0f}c si peste" if b > 1 else f"sub {100 * b:.0f}c" if a == 0 else f"{100 * a:.0f}-{100 * b:.0f}c"
for name, S in (("TOATE MECIURILE", ALL), ("LAMBDA 2.75+", TOP)):
    W = [m for m in S if m["g"] and m["ok"][-1]]
    print(f"\n1. PRETUL CAND A VENIT PRIMUL GOL, {name} ({len(W)} meciuri cu gol)\n" + "".ljust(14) + "goluri   din toate   adunat   minutul (la mijloc)")
    tot = 0
    for a, b in B:
        x = [m for m in W if a <= m["p"][-1] < b]
        tot += len(x)
        print(lab(a, b).ljust(14) + f"{len(x):5d}   {pc(len(x), len(W))}   {pc(tot, len(W))}   " + (f"{int(np.median([minute(m['end']) for m in x])):5d}" if x else "    -"))

print("\n2. DACA CUMPERI PRIMA DATA CAND PRETUL COBOARA AICI (tot 0-0). Castiga = vine golul pana la final")
for name, S in (("TOATE", ALL), ("LAMBDA 2.75+", TOP)):
    print(f"{name}\n" + "".ljust(10) + "ajung aici   vine golul    0-0    pret mediu   diferenta   minutul   asteptare pana la gol")
    for t in (.95, .92, .90, .88, .85, .80, .75, .70, .60):
        Q = []
        for m in S:
            i = np.flatnonzero((m["p"] <= t + 1e-9) & m["ok"])
            if len(i):
                Q.append((m, m["p"][i[0]], m["s"][i[0]]))
        if len(Q) < 20:
            continue
        w = [q for q in Q if q[0]["g"]]
        pr = np.mean([q[1] for q in Q])
        d = 100 * (len(w) / len(Q) - pr)
        e = 196 * math.sqrt(max(len(w) * (len(Q) - len(w)), 1) / len(Q) ** 3)
        print(f"{100 * t:.0f}c".ljust(10) + f"{len(Q):6d}      {pc(len(w), len(Q))}    {len(Q) - len(w):4d}     {100 * pr:5.1f}c    {d:+5.1f} (±{e:.1f})   {int(np.median([minute(q[2]) for q in Q])):4d}     {np.median([(q[0]['end'] - q[2]) / 60 for q in w]) if w else 0:5.0f} min")

print("\n3. MISCAREA PRETULUI IN ULTIMELE 10 MINUTE, fata de cat cade de obicei la minutul acela (lambda 2.75+)")
print("".ljust(20) + "cazuri   pret    vine golul pana la final   diferenta    gol in 15 min")
R = collections.defaultdict(list)
at = lambda m, t: (lambda i: m["p"][i] if i >= 0 and t - m["s"][i] <= 2 * m["b"] else None)(int(np.searchsorted(m["s"], t, side="right")) - 1)
h = lambda p: -math.log(max(1e-4, 1 - min(p, .995)))             # cate goluri mai asteapta piata
for k in (20, 30, 40, 60, 70):
    X = []
    for m in TOP:
        i = int(np.searchsorted(m["s"], clock(k), side="right")) - 1
        if i < 0 or clock(k) - m["s"][i] >= m["b"]:
            continue                                             # golul a venit deja sau lipseste pretul
        if not m["ok"][i]:
            continue
        p1, p0, t1 = m["p"][i], at(m, m["s"][i] - 600), m["s"][i]
        if p1 and p0 and .2 < p1 < .99:
            X.append((h(p1) / h(p0), p1, m, t1))
    if len(X) < 30:
        continue
    a, b = np.quantile([x[0] for x in X], [1 / 3, 2 / 3])
    for x in X:
        R["se tine" if x[0] > b else "cade repede" if x[0] < a else "normal"].append(x)
for n in ("se tine", "normal", "cade repede"):
    X = R[n]
    if not X:
        continue
    w = np.mean([x[2]["g"] > 0 for x in X]); pr = np.mean([x[1] for x in X])
    ids = len({x[2]["id"] for x in X}); e = 196 * math.sqrt(max(w * (1 - w), .001) / ids)
    soon = np.mean([x[2]["end"] is not None and x[2]["end"] - x[3] <= 900 for x in X])
    print(n.ljust(20) + f"{len(X):5d}   {100 * pr:5.1f}c        {100 * w:5.1f}%            {100 * (w - pr):+5.1f} (±{e:.1f})     {100 * soon:5.1f}%")
print("\ndiferenta = cat de des vine golul minus pretul. Plus = pretul e mai mic decat sansa adevarata. Comisionul nu e scazut.")
print("GATA, nu s-a scris nimic.")
