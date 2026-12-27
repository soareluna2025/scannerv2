"""
BOTUL PE TOT ANUL 2026 (Over 0.5): cate pariuri din 100 ies castigate cu setarile lui Vlad. DOAR citeste baza, nu descarca nimic si nu atinge botul.
1. meciurile trimise la bot, socotite de la fluierul de start;  2. pariurile la preturi REALE Polymarket (cate meciuri au pret salvat);
3. tot anul: pretul lipsa se estimeaza din λ si minut, cu abaterile vazute la meciurile cu pret real; verificat pe aceleasi meciuri.
λ v2 e calculat numai din meciurile de dinainte. Cupele ies: la 0-0 merg la prelungiri, deci pierderile lor lipsesc dintre meciurile FT.
Rulare: cd /root/scannerv2 && set -a && . ./.env && set +a && python3 <cale>/ml/test_bot_2026.py [cumpara=88] [vinde=99] [minut=80]
"""
import json, os, sys, time
from datetime import datetime, timezone
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lambda_v2_daily as lv2
from test_cifra_globala import prematch

BUY, SELL, MAXM = [float(a) for a in (sys.argv[1:4] + ["88", "99", "80"][len(sys.argv[1:4]):])]
BUY, SELL, MAXM = BUY / 100, SELL / 100, int(MAXM)
RNG = np.random.default_rng(7); NOG = 999
TRADES = os.environ.get("PM_TRADES", "/tmp/pm-trades.jsonl")


def clock(m): return m * 60 + (120 if m <= 45 else 1140)              # minutul meciului -> secunde de la ora de start
def minute(s):                                                         # invers; la pauza ramane 45, ca la bot
    r = s / 60 - 2
    return -1 if r < 0 else min(45, int(r)) if r <= 47 else 45 if r <= 64 else int(r - 17)


def wilson(k, n):
    p = k / n; d = 1 + 3.84 / n; c = (p + 1.92 / n) / d; h = 1.96 * (p * (1 - p) / n + .96 / n / n) ** .5 / d
    return 100 * (c - h), 100 * (c + h)


def report(name, wins, price, days=None):
    n = len(wins)
    if not n: print(f"{name:40s} niciun pariu"); return
    w, p = float(np.mean(wins)), float(np.mean(price)); lo, hi = wilson(w * n, n)
    print(f"{name:40s} {n:6d} {int(round(w * n)):7d} {int(round((1 - w) * n)):8d}   {100 * w:5.1f}% [{lo:.1f}..{hi:.1f}]   {100 * p:5.1f}c   {100 * p / SELL:5.1f}%   {100 * (w * SELL - p):+5.1f}c" + (f"   {n / days:4.1f}/zi" if days else ""))


START = 100.
STAKES = (("tot soldul la fiecare pariu", lambda b: b), ("10% din sold", lambda b: .10 * b), ("5% din sold", lambda b: .05 * b), ("fix 10$", lambda b: min(10., b)), ("fix 5$", lambda b: min(5., b)))


def bank(bets, stake):
    """bets = (ora, castigat, pret) in ordinea lor. Se opreste cand nu mai are 5 actiuni, minimul Polymarket. Intoarce sold final, varf, pariuri jucate, ora varfului, ora opririi."""
    b = top = START; tt = te = None; n = 0
    for t, w, p in bets:
        x = max(stake(b), 5 * p)
        if b < x: te = t; break
        b += x * (SELL / p - 1) if w else -x; n += 1
        if b > top: top, tt = b, t
    return b, top, n, tt, te


HEAD = f"{'':40s} pariuri castigate pierdute   castig [95%]           pret mediu   prag    pe share"


def main():
    import test_accuracy as ta
    t0 = time.time(); here = os.path.dirname(os.path.abspath(__file__)); conn = ta.get_conn(); cur = conn.cursor()
    for s in ("SET default_transaction_read_only = on", "SET statement_timeout = '600s'", "SET max_parallel_workers_per_gather = 0"): cur.execute(s)
    cur.execute("SELECT min_lambda, no_risk FROM transmit_settings WHERE id = 1"); st = cur.fetchone(); lmin, no_risk = (float(st[0]), bool(st[1])) if st else (2.9, False)
    ex = json.load(open(os.path.join(here, "..", "public", "over05_exclusions.json"))); risk, cups = set(ex["risk_leagues"]), set(ex["cups"])
    cur.execute("SELECT league_id FROM fixtures_history WHERE match_date >= '2024-01-01' AND status_short IN ('FT','AET','PEN') AND league_id IS NOT NULL GROUP BY 1 HAVING count(*) FILTER (WHERE status_short <> 'FT') >= 0.02 * count(*)"); cups |= {int(r[0]) for r in cur.fetchall()}
    cur.execute("SELECT DISTINCT fixture_id FROM polymarket_links"); poly = {int(r[0]) for r in cur.fetchall()}
    cur.execute("SELECT fixture_id, min(elapsed) FILTER (WHERE type = 'Goal' AND COALESCE(detail,'') NOT ILIKE '%miss%'), min(elapsed) FILTER (WHERE type = 'Card' AND detail ~* 'red|second yellow') FROM match_events WHERE type IN ('Goal','Card') GROUP BY 1")
    ev = {int(a): (b, c) for a, b, c in cur.fetchall()}
    cur.execute("SELECT elapsed, count(*) FROM match_events WHERE type = 'Goal' AND COALESCE(detail,'') NOT ILIKE '%miss%' AND elapsed BETWEEN 0 AND 90 GROUP BY 1"); H = np.zeros(91)
    for e, n in cur.fetchall(): H[int(e)] = n
    rest = 1 - np.cumsum(H) / H.sum()                                  # partea din goluri care vine dupa minutul m
    rows = lv2.load_history(conn, "2021-01-01", set(json.load(open(os.path.join(here, "allowed_leagues.json")))))
    R = [r for r in rows if r[0].year == 2026]; P = prematch(rows, {r[1] for r in R}); del rows
    M, nomin, cupn = {}, 0, 0
    for d, f, L, _, _, a, b in R:
        if f not in P or P[f][0] < lmin or (no_risk and L in risk): continue
        if L in cups: cupn += 1; continue
        g, red = ev.get(f, (None, None))
        if a + b and g is None: nomin += 1
        M[f] = dict(t=d.timestamp(), lam=P[f][0], y=a + b > 0, L=L, g=(NOG if not a + b else -1 if g is None else int(g)), red=NOG if red is None else int(red), yr=d)
    y = np.array([m["y"] for m in M.values()]); n = len(M); pl = np.array([f in poly for f in M]); rk = np.array([m["L"] in risk for m in M.values()])
    print(f"SETARI: cumpara la cel mult {100 * BUY:.0f}c, vinde la {100 * SELL:.0f}c, pana la minutul {MAXM}; λ de la {lmin}" + ("; fara risc 0-0" if no_risk else "; ligile cu risc 0-0 incluse") + f"; fara cupe ({cupn} scoase)")
    print("\n=== 1. MECIURILE TRIMISE LA BOT IN 2026, de la fluierul de start ===\n" + f"{'':40s} meciuri   cu gol      0-0   cu gol, din 100")
    for nm, k in (("tot anul 2026", y | True), ("  doar cele de pe Polymarket", pl), ("  ligi cu risc 0-0", rk), ("  fara ligile cu risc", ~rk)):
        if k.sum(): print(f"{nm:40s} {int(k.sum()):7d} {int(y[k].sum()):8d} {int((~y[k]).sum()):8d}   {100 * y[k].mean():5.1f}%")

    # ---- Preturi reale: tranzactiile descarcate pe 27.12 (daca mai sunt in /tmp), altfel istoricul salvat in baza
    T, src = {}, [0, 0]
    if os.path.exists(TRADES):
        for line in open(TRADES):
            try: o = json.loads(line)
            except ValueError: continue
            if o.get("id") in M and o.get("tr") and not o.get("cut"): T[o["id"]] = ([(t, p / 1000, b) for t, p, _, b in o["tr"]]); src[0] += 1
    cur.execute("SELECT to_regclass('polymarket_price_history')")
    if cur.fetchone()[0]:
        cur.execute("SELECT fixture_id, secs, prices FROM polymarket_price_history WHERE cardinality(secs) > 5 AND COALESCE(volume, 0) >= 500")
        for f, s, p in cur.fetchall():
            if int(f) in M and int(f) not in T: T[int(f)] = [(a, float(b), 0) for a, b in zip(s, p)]; src[1] += 1
    conn.close()
    S = {}
    for f, tr in T.items():
        m = M[f]
        if m["g"] < 0: continue
        end = 1e9
        if m["y"]:                                                     # golul: prima tranzactie la 97c+ din jurul minutului scris, altfel ora din ceas
            c = clock(m["g"]); near = [t for t, p, _ in tr if p >= .97 and c - 180 <= t <= c + 240]; end = near[0] if near else c - 60
        S[f] = [(t, minute(t), p, b) for t, p, b in tr if t >= 120 and t < end - 60 and minute(t) < min(MAXM, m["red"])]
    # b = 1: cineva a cumparat Over; b = 0: cineva a vandut, deci s-ar fi umplut ordinul botului
    first = {f: next(((t, mn, p) for t, mn, p, b in s if not b and .3 <= p <= BUY + .004), None) for f, s in S.items()}
    hit = [f for f in S if first[f]]
    def seq(offers):
        """Un pariu o data: offers = (ora, meci, minut, pret), in ordinea ceasului; e liber dupa gol sau dupa final."""
        free, out, used = 0, [], set()
        for t, f, mn, p in sorted(offers):
            if t < free or f in used: continue
            m = M[f]; used.add(f); out.append((f, mn, p)); free = m["t"] + clock(m["g"] if m["y"] else 94) + 180
        return out
    if S:
        a, b = min(M[f]["t"] for f in S), max(M[f]["t"] for f in S); days = max((b - a) / 86400, 1); fmt = lambda t: datetime.fromtimestamp(t, timezone.utc).strftime("%d.%m")
        print(f"\n=== 2. PRETURI REALE POLYMARKET: {len(S)} meciuri, {fmt(a)} - {fmt(b)} (tranzactii {src[0]}, istoric {src[1]}) ===")
        print(f"Au ajuns la {100 * BUY:.0f}c sau mai jos cat erau 0-0: {len(hit)}. La restul golul a venit inainte sau pretul n-a coborat.\n" + HEAD)
        report("fiecare meci care ajunge la pret", [M[f]["y"] for f in hit], [first[f][2] for f in hit], days)
        q = seq([(M[f]["t"] + t, f, mn, p) for f, s in S.items() for t, mn, p, b in s if not b and .3 <= p <= BUY + .004])
        report("botul: un pariu o data", [M[f]["y"] for f, _, _ in q], [p for _, _, p in q], days)
        zi = lambda t: datetime.fromtimestamp(t, timezone.utc).strftime("%d.%m") if t else "-"
        print(f"\nCU {START:.0f}$ LA PRIMUL PARIU, exact meciurile si preturile reale, in ordinea lor ({len(q)} pariuri):\n{'miza':32s} sold final   cel mai mult        pariuri jucate   ramas fara bani")
        qb = [(M[f]["t"], M[f]["y"], p) for f, _, p in q]
        for nm, st_ in STAKES: r = bank(qb, st_); print(f"{nm:32s} {r[0]:9.2f}$ {r[1]:10.2f}$ ({zi(r[3])}) {r[2]:12d}        {zi(r[4])}")
        print("Rezultatele la rand (V = castigat, x = pierdut): " + "".join("V" if w else "x" for _, w, _ in qb) + "\n")
        for lo, hi in ((0, 20), (20, 35), (35, 46), (46, 60), (60, 90)):
            k = [f for f in hit if lo <= first[f][1] < hi]
            if len(k) >= 10: report(f"  ajunge la pret in minutele {lo}-{hi - 1}", [M[f]["y"] for f in k], [first[f][2] for f in k])
    if len(S) < 100: print("\nPrea putine meciuri cu pret real ca sa estimez restul anului."); return

    # ---- Tot anul: pret(m) = 1 - exp(-λ * k * rest(m)); k = cat se abate piata de la λ, luat de la meciurile cu pret real si λ apropiat
    K = {}
    for f, s in S.items():
        v = [-np.log(1 - min(p, .985)) / (M[f]["lam"] * rest[max(mn, 0)]) for _, mn, p, _ in s if mn <= 45 and p >= .3]
        if len(v) >= 3: K[f] = float(np.median(v))
    kl = np.array([M[f]["lam"] for f in K]); kv = np.array(list(K.values())); order = np.argsort(kl); kl, kv = kl[order], kv[order]
    ids = [f for f in M if M[f]["g"] >= 0]; lam = np.array([M[f]["lam"] for f in ids]); g = np.array([M[f]["g"] for f in ids]); red = np.array([M[f]["red"] for f in ids]); yy = np.array([M[f]["y"] for f in ids])
    # Meciurile cu gol dar fara minutul lui lipsesc de aici: celelalte cu gol din aceeasi liga cantaresc mai mult, ca procentul sa nu iasa prea mic
    A = {}
    for m in M.values(): A.setdefault(m["L"], [0, 0]); A[m["L"]][0] += m["y"]; A[m["L"]][1] += m["y"] and m["g"] >= 0
    keep = np.array([A[M[f]["L"]][1] >= .5 * A[M[f]["L"]][0] and A[M[f]["L"]][1] > 0 for f in ids]); wt = np.where(yy, [A[M[f]["L"]][0] / max(A[M[f]["L"]][1], 1) for f in ids], 1.) * keep
    curve = lambda k: 1 - np.exp(-(lam * k)[:, None] * rest[None, :])   # meci x minut
    def draw():
        j = np.searchsorted(kl, lam); j = np.clip(j + RNG.integers(-20, 21, len(lam)), 0, len(kl) - 1); return kv[j]
    def touch(c, buy, maxm):
        ok = c[:, :maxm] <= buy; m = np.where(ok.any(1), ok.argmax(1), 999); return m, (m < maxm) & (g > m) & (red > m)
    chk = np.array([f in S for f in ids]); real = 100 * np.mean([M[f]["y"] for f in hit]) if hit else 0; w1, w2, n2 = [], [], []
    for _ in range(40):
        m, b = touch(curve(draw()), BUY, MAXM); bb = b & chk; n2.append(bb.sum()); w2.append(yy[bb].mean() if bb.any() else np.nan)
    print(f"\n=== 3. TOT ANUL 2026, cu pretul estimat acolo unde nu e salvat ({nomin} meciuri fara minutul golului, compensate) ===\nVerificare pe cele {len(S)} meciuri cu pret real: pariuri {len(hit)} real / {np.mean(n2):.0f} estimat; castig {real:.1f}% real / {100 * np.nanmean(w2):.1f}% estimat")
    print(f"{'fiecare meci care ajunge la pret':40s} pariuri castigate pierdute   castig     pret mediu   prag    pe share")
    def year(buy, maxm, reps=25):
        N, W, PR = [], [], []
        for _ in range(reps):
            c = curve(draw()); m, b = touch(c, buy, maxm); b &= wt > 0; N.append(wt[b].sum()); W.append(np.average(yy[b], weights=wt[b])); PR.append(np.average(np.minimum(c[np.where(b)[0], m[b]], buy), weights=wt[b]))
        return np.mean(N), np.mean(W), np.mean(PR)
    for buy, mx in dict.fromkeys([(BUY, MAXM), (BUY, 60), (BUY, 45), (BUY, 30), (BUY, 20), (.91, 30), (.91, MAXM)]):
        N, w, p = year(buy, mx); print(f"{f'  cel mult {100 * buy:.0f}c, pana la minutul {mx}':40s} {N:6.0f} {N * w:7.0f} {N * (1 - w):9.0f}    {100 * w:5.1f}%   {100 * p:7.1f}c   {100 * p / SELL:5.1f}%   {100 * (w * SELL - p):+5.1f}c")
    print("Botul, un pariu o data (din meciurile deschise ia unul la intamplare; anul intreg, 10 rulari):")
    T0 = np.array([M[f]["t"] for f in ids]); BANK = {}
    for mx in dict.fromkeys([MAXM, 60, 45, 30]):
        N, W, PR, MN, BK = [], [], [], [], []
        for _ in range(60 if mx in (MAXM, 45) else 10):
            c = curve(draw()); m, b = touch(c, BUY, mx); o = np.where(b & keep)[0]; op = T0[o] + np.array([clock(x) for x in m[o]]); en = T0[o] + np.array([clock(min(mx, g[i], red[i]) - 1) for i in o]); s = np.argsort(op); o, op, en = o[s], op[s], en[s]
            t, i, pool, win, pr, mi, tb = 0., 0, [], [], [], [], []
            while True:
                while i < len(o) and op[i] <= t: pool.append(i); i += 1
                pool = [x for x in pool if en[x] > t]
                if not pool:
                    if i >= len(o): break
                    t = op[i]; continue
                x = pool.pop(RNG.integers(len(pool))); f = o[x]; mn = max(minute(t - T0[f]), int(m[f])); win.append(yy[f]); pr.append(min(c[f, min(mn, 89)], BUY)); mi.append(mn); tb.append(t); t = T0[f] + clock(g[f] if yy[f] else 94) + 180
            N.append(len(win)); W.append(np.mean(win)); PR.append(np.mean(pr)); MN.append(np.mean(mi)); BK.append(list(zip(tb, win, pr)))
        N, w, p = np.mean(N), np.mean(W), np.mean(PR); print(f"{f'  cel mult {100 * BUY:.0f}c, pana la minutul {mx}':40s} {N:6.0f} {N * w:7.0f} {N * (1 - w):9.0f}    {100 * w:5.1f}%   {100 * p:7.1f}c   {100 * p / SELL:5.1f}%   {100 * (w * SELL - p):+5.1f}c   minut mediu {np.mean(MN):.0f}")
        if mx in (MAXM, 45): BANK[mx] = BK
    print(f"\n=== 4. {START:.0f}$ DE LA PRIMUL PANA LA ULTIMUL MECI DIN 2026 (60 de rulari ale anului; pret estimat) ===")
    for mx, BK in BANK.items():
        print(f"Limita de minut {mx}:\n{'miza':32s} sold final la mijloc   1 din 10 sub / peste        ani ramasi fara bani   pe plus la final   pariuri pana la final")
        for nm, st_ in STAKES:
            r = [bank(k, st_) for k in BK]; e = np.array([x[0] for x in r]); print(f"{nm:32s} {np.median(e):12.2f}$ {np.quantile(e, .1):14.2f}$ / {np.quantile(e, .9):.2f}$ {100 * np.mean([x[4] is not None for x in r]):20.0f}% {100 * np.mean(e > START):17.0f}% {np.median([x[2] for x in r]):18.0f}")
    print(f"\nprag = cat la suta trebuie sa castigi ca sa fii pe zero la pretul acela. Durata {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()
