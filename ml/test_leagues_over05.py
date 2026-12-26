"""
Ajuta campionatul la alegerea meciurilor pentru Over 0.5, PE LANGA λ? DOAR citeste baza; scrie doar /tmp/liga-factor.json (pentru proba pe
tranzactii). λ v2 e recalculat inainte de fiecare meci; statisticile ligii vin mereu numai din trecut (inainte de anul pe care se verifica).
Rulare: cd /root/scannerv2 && set -a && . ./.env && set +a && python3 <cale>/ml/test_leagues_over05.py
"""
import json, math
import numpy as np
import pandas as pd
import daily_picks as dp

C = 8.0            # cate 0-0 „asteptate” trage liga spre medie: ligile cu putine meciuri raman aproape de 1
BIG = {39: "Anglia Premier League", 140: "Spania La Liga", 135: "Italia Serie A", 78: "Germania Bundesliga", 61: "Franta Ligue 1",
       88: "Olanda Eredivisie", 94: "Portugalia", 144: "Belgia", 203: "Turcia", 2: "Champions League", 3: "Europa League", 848: "Conference League"}


def fit(l, y):
    """logit(P 0-0) = a + b*λ"""
    a, b = -0.5, -0.8
    for _ in range(50):
        p = 1 / (1 + np.exp(-(a + b * l))); w = p * (1 - p); r = y - p
        H = np.array([[w.sum(), (w * l).sum()], [(w * l).sum(), (w * l * l).sum()]])
        d = np.linalg.solve(H, [r.sum(), (r * l).sum()]); a, b = a + d[0], b + d[1]
        if abs(d).max() < 1e-9: break
    return a, b


def curve(ab, l): return 1 / (1 + np.exp(-(ab[0] + ab[1] * l)))


def league_stats(tr, ab, half=None):
    """half = la cate zile injumatateste greutatea unui meci (None = toate la fel)"""
    w = np.ones(len(tr)) if half is None else 0.5 ** ((tr.d.max() - tr.d).dt.total_seconds().to_numpy() / 86400 / half)
    g = tr.assign(e=curve(ab, tr.l.to_numpy()) * w, z=tr.z * w).groupby("league_id").agg(n=("z", "size"), z=("z", "sum"), e=("e", "sum"), goals=("g", "mean"), l=("l", "mean"))
    g["k"] = (g.z + C) / (g.e + C)
    return g


def pct(v): return f"{100 * v:5.1f}%"
def rate(d): return f"{len(d):6d} meciuri, 0-0 {pct(d.z.mean()) if len(d) else '   - '}"


def main():
    import test_accuracy as ta
    conn = ta.get_conn()
    h = dp.load_history(conn)
    try:
        nm = pd.read_sql("SELECT league_id, name, country FROM leagues", conn).drop_duplicates("league_id").set_index("league_id")
        names = {int(i): f"{r.country or ''} {r['name'] or ''}".strip() for i, r in nm.iterrows()}
    except Exception as e:
        print("fara numele ligilor:", e); conn.rollback(); names = {}
    try:
        poly = pd.read_sql("SELECT f.league_id, count(*) n FROM polymarket_links p JOIN fixtures_history f ON f.fixture_id = p.fixture_id GROUP BY 1", conn).set_index("league_id").n.to_dict()
    except Exception:
        conn.rollback(); poly = {}
    cups = set(json.load(open(dp.OVER05_EXCLUSIONS_JSON))["cups"])   # la 0-0 dupa 90 de minute cupele merg in prelungiri (AET/PEN), deci 0-0-urile lor lipsesc din „FT”
    try: cups |= set(int(i) for i in pd.read_sql("SELECT league_id FROM fixtures_history WHERE match_date >= '2024-01-01' AND status_short IN ('FT','AET','PEN') AND league_id IS NOT NULL GROUP BY 1 HAVING count(*) FILTER (WHERE status_short <> 'FT') >= 0.02 * count(*)", conn).league_id)
    except Exception as e: conn.rollback(); print("regula AET/PEN sarita:", e)
    conn.close()
    h = h.dropna(subset=["lambda_home", "lambda_away", "home_goals", "away_goals", "league_id"]).copy()
    h["l"] = (h.lambda_home + h.lambda_away).astype(float); h["g"] = h.home_goals + h.away_goals; h["z"] = (h.g == 0).astype(float)
    h["d"] = pd.to_datetime(h.match_date, utc=True); h["league_id"] = h.league_id.astype(int)
    h = h[["league_id", "d", "l", "g", "z"]].sort_values("d")
    h = h[h.d >= pd.Timestamp("2024-01-01", tz="UTC")]     # cerinta: doar 2024-2026 (λ e cel din aplicatie; ligile si verificarea nu vad nimic mai vechi)
    n0 = len(h); h = h[~h.league_id.isin(cups)]; print(f"Scoase cupele: {n0 - len(h)} meciuri din {n0}")
    end = h.d.max(); Y = pd.Timedelta(days=365)
    print(f"Meciuri cu λ: {len(h)}, {h.d.min():%d.%m.%Y} - {end:%d.%m.%Y}, ligi {h.league_id.nunique()}")
    nam = lambda i: (names.get(int(i)) or BIG.get(int(i)) or f"liga {i}")[:38]

    print("\n=== 1. STIE LIGA CEVA IN PLUS FATA DE λ? (invatat doar din trecut, verificat pe anul urmator) ===")
    packs = []
    for k in (2, 1):
        a, b = end - Y * k, end - Y * (k - 1)
        tr, te = h[h.d <= a], h[(h.d > a) & (h.d <= b)].copy(); ab = fit(tr.l.to_numpy(), tr.z.to_numpy()); S = league_stats(tr, ab)
        te["p"] = curve(ab, te.l.to_numpy()); te["k"] = te.league_id.map(S.k).fillna(1.0); te["pa"] = np.clip(te.p * te.k, .001, .6); te["lg"] = te.league_id.map(S.goals)
        q = te[te.l >= 2.5]; d = (q.p - q.z) ** 2 - (q.pa - q.z) ** 2
        ll = lambda p: -(q.z * np.log(p) + (1 - q.z) * np.log(1 - p)); dl = ll(q.p) - ll(q.pa)
        print(f"{a:%d.%m.%y}-{b:%d.%m.%y}: {len(q)} meciuri cu λ>=2.5; castig din liga (log) {1000 * dl.mean():+.2f} ±{1960 * dl.std() / math.sqrt(len(q)):.2f} la mie; Brier {1000 * d.mean():+.3f} ±{1960 * d.std() / math.sqrt(len(q)):.3f} la mie")
        packs.append((te, S))
    print("Cat de mult ne uitam in urma, pentru ultimul an (castig din liga, log, la mie; mai mare = mai bun):")
    for nm_, tr2, hf in (("tot din 2024, la fel", tr, None), ("doar ultimele 12 luni", tr[tr.d > a - Y], None), ("doar ultimele 6 luni", tr[tr.d > a - Y / 2], None), ("din 2024, recentele conteaza mai mult (1 an)", tr, 365), ("din 2024, recentele conteaza mai mult (6 luni)", tr, 182)):
        k2 = q.league_id.map(league_stats(tr2, ab, hf).k).fillna(1.0); d2 = ll(q.p) - ll(np.clip(q.p * k2, .001, .6)); print(f"   {nm_:<46} {1000 * d2.mean():+.2f} ±{1960 * d2.std() / math.sqrt(len(q)):.2f}")

    print("\n=== 2. ACELASI NUMAR DE MECIURI, ALESE DIFERIT: cate se termina 0-0 (anul dinainte | ultimul an) ===")
    for t in (2.7, 2.9, 3.1, 3.3):
        out = {}
        for te, S in packs:
            n = int((te.l >= t).sum()); c = te.dropna(subset=["lg"])
            pick = {"doar λ": te.nlargest(n, "l"), "λ + liga": te.nsmallest(n, "pa"), "ligile cu cele mai multe goluri, apoi λ>=2.7": c[c.l >= 2.7].nlargest(n, "lg")}
            for nm_, v in pick.items(): out.setdefault(nm_, []).append((len(v), v.z.mean()))
        print(f"cat λ>={t}:"); [print(f"   {nm_:<48}" + " | ".join(f"{n:6d} meciuri {pct(z)}" for n, z in v)) for nm_, v in out.items()]

    print("\n=== 3. ACELASI λ, LIGI BUNE SI LIGI SLABE (dupa trecutul ligii; anul dinainte | ultimul an) ===")
    for lo, hi in ((2.5, 2.7), (2.7, 2.9), (2.9, 3.1), (3.1, 3.5), (3.5, 9)):
        for nm_, f in (("ligi cu putine 0-0", lambda x: x.k < .93), ("ligi obisnuite", lambda x: (x.k >= .93) & (x.k <= 1.07)), ("ligi cu multe 0-0", lambda x: x.k > 1.07)):
            print(f"λ {lo}-{hi if hi < 9 else '...'}  {nm_:<20}" + " | ".join(rate(te[(te.l >= lo) & (te.l < hi) & f(te)]) for te, _ in packs))

    print("\n=== 4. CAMPIONATELE MARI FATA DE RESTUL, LA ACELASI λ (2024-2026; „asteptat” = dupa λ) ===")
    r = h[h.d > end - Y * 3].copy(); ab = fit(r.l.to_numpy(), r.z.to_numpy()); r["p"] = curve(ab, r.l.to_numpy()); big = r.league_id.isin(BIG)
    for lo, hi in ((2.7, 2.9), (2.9, 3.3), (3.3, 9)):
        s = (r.l >= lo) & (r.l < hi)
        for nm_, f in (("mari", big), ("restul", ~big)): x = r[s & f]; print(f"λ {lo}-{hi if hi < 9 else '...'}  {nm_:<8}{rate(x)}, asteptat {pct(x.p.mean()) if len(x) else '-'}")
    for i, nm_ in BIG.items():
        x, y = r[(r.league_id == i) & (r.l >= 2.9)], r[(r.league_id == i) & (r.l >= 3.5)]
        if len(x) >= 20: print(f"   {nm_:<24} λ>=2.9: {rate(x)}, asteptat {pct(x.p.mean())}   λ>=3.5: {rate(y)}")

    ab = fit(h.l.to_numpy(), h.z.to_numpy()); S = league_stats(h, ab); S["pm"] = [poly.get(int(i), 0) for i in S.index]
    print("\n=== 5. CLASAMENTUL LIGILOR (2024-2026; doar ligi cu minim 150 meciuri si 5 pe Polymarket). factor sub 1 = mai putine 0-0 decat spune λ ===")
    T = S[(S.n >= 150) & (S.pm >= 5)].sort_values("k"); line = lambda i, x: print(f"{nam(i):<39} id {int(i):<5} meciuri {int(x.n):5d}  goluri {x.goals:4.2f}  0-0 {pct(x.z / x.n)}  asteptat {pct(x.e / x.n)}  factor {x.k:.2f}")
    print("Cele mai bune 25:"); [line(i, x) for i, x in T.head(25).iterrows()]; print("Cele mai slabe 20:"); [line(i, x) for i, x in T.tail(20).iterrows()]

    wl = dp._allowed_leagues(); has = S.n.to_dict(); few = [i for i in wl if has.get(i, 0) < 100]
    print(f"\nWhitelist: {len(wl)} ligi; sub 100 de meciuri cu λ in 2024-2026: {len(few)}, din care fara niciun meci: {sum(1 for i in few if not has.get(i))}")
    risk = json.load(open(dp.OVER05_EXCLUSIONS_JSON)); old_risk = set(risk["risk_leagues"]); x = h[h.d > pd.Timestamp("2026-12-04", tz="UTC")]
    for t in (0, 2.9): print(f"Lista veche de risc, pe meciurile de dupa 4 decembrie, λ>={t}: in lista {rate(x[(x.l >= t) & x.league_id.isin(old_risk)])}; in afara ei {rate(x[(x.l >= t) & ~x.league_id.isin(old_risk)])}")

    old = h[h.d < pd.Timestamp("2026-12-01", tz="UTC")]; ab = fit(old.l.to_numpy(), old.z.to_numpy()); S = league_stats(old, ab)
    json.dump({"a": ab[0], "b": ab[1], "k": {str(int(i)): round(float(x), 4) for i, x in S.k.items()}, "goals": {str(int(i)): round(float(x), 3) for i, x in S.goals.items()}}, open("/tmp/liga-factor.json", "w"))


if __name__ == "__main__":
    main()
