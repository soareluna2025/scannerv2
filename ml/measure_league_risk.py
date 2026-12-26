"""
AlohaScan — measure_league_risk.py — MASURATOARE (doar citire): ce ligi dau mai multe 0-0 decat spune λ v2, si merita blocate?

1) Pentru fiecare meci din 2024 incoace: λ v2 calculat doar din trecut + daca a fost 0-0 dupa 90 de minute (la cupe intra si meciurile
   cu prelungiri: 0-0 la 90' = fara gol, sau primul gol dupa minutul 90).
2) factorul ligii = 0-0 reale / 0-0 asteptate din λ, tras spre 1 cand liga are putine meciuri (cat de tare se trage: invatat din date).
3) PROBA: regula se invata pe anii vechi si se verifica pe anul urmator, pe care nu l-a vazut.
Nu scrie nimic in baza. Fara cote.
"""
import os
import sys
import math
import json
from collections import defaultdict
import numpy as np

APP = os.environ.get("APP_DIR", "/root/scannerv2")
sys.path.insert(0, os.path.join(APP, "ml"))
import lambda_v2_daily as v2  # noqa: E402

START, TARGET, BE = 2024, 3.1, (1 - 91 / 99) * 100      # BE: la 91c cumparat / 99c vandut iesi pe zero la 8,1%
BINS = [0, 2.0, 2.5, 2.9, 3.1, 3.3, 3.5, 3.8, 99]


def walk(rows, extra):
    """λ v2 dinaintea fiecarui meci (aceeasi logica ca productia). extra = meciuri cu prelungiri: primesc λ, dar nu misca ratingul."""
    n = max(len(rows), 1)
    b0h = math.log(max(sum(r[5] for r in rows) / n, 0.3))
    b0a = math.log(max(sum(r[6] for r in rows) / n, 0.3))
    bh, ba, att, dfn, gms, out, exp = {}, {}, {}, {}, {}, [], math.exp
    clamp = lambda x: min(max(x, v2.MU_MIN), v2.MU_MAX)
    for d, fid, L, h, a, yh, ya, et in sorted([r + (0,) for r in rows] + [r + (1,) for r in extra], key=lambda x: (x[0], x[1])):
        ok = L in bh and gms.get(h, 0) >= v2.MIN_GAMES and gms.get(a, 0) >= v2.MIN_GAMES
        if not ok and et:
            continue
        if L not in bh:
            bh[L], ba[L] = b0h, b0a
        for t in (h, a):
            if t not in att:
                att[t], dfn[t], gms[t] = 0.0, 0.0, 0
        mh, ma = exp(bh[L] + att[h] + dfn[a]), exp(ba[L] + att[a] + dfn[h])
        if ok and d.year >= START:
            out.append((fid, L, d.year, clamp(mh) + clamp(ma), yh + ya, et))
        if et:
            continue
        eh, ea = min(yh, v2.CLIP) - mh, min(ya, v2.CLIP) - ma
        sh, sa = max(v2.ETA_MIN, v2.ETA0 / (1 + gms[h] / v2.N0)), max(v2.ETA_MIN, v2.ETA0 / (1 + gms[a] / v2.N0))
        att[h] += sh * eh; dfn[a] += sa * eh; att[a] += sa * ea; dfn[h] += sh * ea
        bh[L] += v2.ETA_B * eh; ba[L] += v2.ETA_B * ea
        gms[h] += 1; gms[a] += 1
    return out


def curve(lam, z):
    """sansa de 0-0 dupa λ, pe toate ligile la un loc (logistica, patratica in λ)"""
    X = np.column_stack([np.ones(len(lam)), lam - 2.7, (lam - 2.7) ** 2])
    b = np.array([-2.7, -0.9, 0.0])
    for _ in range(50):
        p = 1 / (1 + np.exp(-X @ b))
        s = np.linalg.solve((X * (p * (1 - p))[:, None]).T @ X + 1e-6 * np.eye(3), X.T @ (z - p))
        b += s
        if abs(s).max() < 1e-9:
            break
    return lambda l: 1 / (1 + np.exp(-(np.column_stack([np.ones(len(l)), l - 2.7, (l - 2.7) ** 2]) @ b)))


def factors(L, lam, z):
    """→ curba, {liga: (n, 0-0 reale, asteptate, factor, abatere)}, K"""
    f = curve(lam, z)
    e = f(lam)
    A = {int(l): (int(m.sum()), float(z[m].sum()), float(e[m].sum())) for l in np.unique(L) for m in [L == l]}
    big = [(o, x) for n, o, x in A.values() if x >= 5]
    s2 = sum((o - x) ** 2 - x for o, x in big) / max(sum(x * x for _, x in big), 1e-9)
    K = 1 / max(s2, 1e-3)
    return f, {l: (n, o, x, (o + K) / (x + K), math.sqrt(o + K) / (x + K)) for l, (n, o, x) in A.items()}, K


def late(lam, g, fid, first):
    """q[treapta] = din meciurile CU gol, cate erau inca 0-0 in minutul 15"""
    b, q = np.digitize(lam, BINS) - 1, {}
    a, c = defaultdict(int), defaultdict(int)
    for i in range(len(lam)):
        v = first.get(int(fid[i]))
        if g[i] and v and v[0] == g[i] and v[1] >= 0:
            c[b[i]] += 1
            a[b[i]] += v[1] > 15
    for k in range(len(BINS) - 1):
        q[k] = a[k] / c[k] if c[k] >= 30 else 0.6
    return np.array([q[k] for k in b])


def p15(p, q):
    return p / (p + (1 - p) * q)


def main():
    import test_accuracy as ta
    allowed = set(json.load(open(os.path.join(APP, "ml", "allowed_leagues.json"))))
    ex = json.load(open(os.path.join(APP, "public", "over05_exclusions.json")))
    risk, cups = set(ex.get("risk_leagues", [])), set(ex.get("cups", []))
    conn = ta.get_conn()
    conn.set_session(readonly=True)
    cur = conn.cursor()
    cur.execute("SET statement_timeout = '600s'")
    rows = v2.load_history(conn, "2021-01-01", allowed)
    seen, extra = {r[1] for r in rows}, []
    for t in ("fixtures_history", "fixtures"):
        cur.execute(f"""SELECT match_date, fixture_id, league_id, home_team_id, away_team_id, home_goals, away_goals FROM {t}
                         WHERE status_short IN ('AET','PEN') AND match_date >= %s AND match_date <= NOW() AND league_id IS NOT NULL
                           AND league_id <> 10 AND home_goals IS NOT NULL AND away_goals IS NOT NULL
                           AND home_team_id IS NOT NULL AND away_team_id IS NOT NULL""", (f"{START}-01-01",))
        for r in cur.fetchall():
            if r[1] not in seen and (not allowed or r[2] in allowed):
                seen.add(r[1])
                extra.append((r[0], r[1], r[2], r[3], r[4], int(r[5]), int(r[6])))
    del seen
    ms = walk(rows, extra)
    del rows
    cur.execute("""SELECT e.fixture_id, COUNT(*), MIN(COALESCE(e.elapsed, -1)) FROM match_events e
                    WHERE e.type = 'Goal' AND COALESCE(e.detail, '') NOT ILIKE '%%miss%%'
                      AND e.fixture_id IN (SELECT fixture_id FROM fixtures_history WHERE match_date >= %s
                                           UNION SELECT fixture_id FROM fixtures WHERE match_date >= %s)
                    GROUP BY e.fixture_id""", (f"{START}-01-01", f"{START}-01-01"))
    first = {r[0]: (int(r[1]), int(r[2])) for r in cur.fetchall()}
    names, poly = {}, set()
    try:
        cur.execute("SELECT league_id, name, country FROM leagues")
        names = {r[0]: f"{r[1]} ({r[2]})" for r in cur.fetchall()}
        cur.execute("SELECT DISTINCT f.league_id FROM polymarket_links l JOIN fixtures f ON f.fixture_id = l.fixture_id")
        poly = {r[0] for r in cur.fetchall()}
    except Exception as e:
        print("nume / Polymarket indisponibile:", e)
    conn.close()

    keep, zero, unk = [], [], 0
    for m in ms:
        if not m[5] or m[4] == 0:
            keep.append(m); zero.append(m[4] == 0)
        else:
            f = first.get(m[0])
            if f and f[1] >= 0:
                keep.append(m); zero.append(f[1] > 90)
            else:
                unk += 1
    fid, L, Y = (np.array([m[i] for m in keep]) for i in (0, 1, 2))
    lam, z = np.array([m[3] for m in keep], float), np.array(zero, float)
    g = np.array([0 if zz else m[4] for m, zz in zip(keep, zero)])
    q = late(lam, g, fid, first)
    f, F, K = factors(L, lam, z)
    print(f"[mem] {v2.mem()}MB | {len(keep)} meciuri, {len(F)} ligi, {START} incoace | cu prelungiri: {sum(m[5] for m in keep)} (fara date: {unk})")
    print(f"1) Conteaza liga peste λ? Diferenta reala intre ligi: ±{100 / math.sqrt(K):.0f}% la 0-0 (K={K:.0f}). Aproape de 0% = λ stie deja tot.")

    def score(FF, ff, l, base):
        """riscul in minutul 15 la meciurile cu λ ≥ TARGET ale ligii"""
        fac = FF[l][3] if l in FF else 1.0
        return float(p15(min(base[0] * fac, .9), base[1])) * 100

    def rules(FF, ff, mask):
        m = mask & (lam >= TARGET)
        base = (float(ff(lam[m]).mean()), float(q[m].mean()))
        top = sorted(FF, key=lambda l: -FF[l][3])
        return [("lista de acum", risk), ("primele 10%", set(top[:len(top) // 10])), ("primele 20%", set(top[:len(top) // 5])),
                ("factor ≥ 1.10", {l for l, v in FF.items() if v[3] >= 1.10}),
                ("factor ≥ 1.20", {l for l, v in FF.items() if v[3] >= 1.20}),
                ("factor ≥ 1.30", {l for l, v in FF.items() if v[3] >= 1.30}),
                (f"min 15 > {BE:.1f}%", {l for l in FF if score(FF, ff, l, base) > BE})]

    print("\n2) PROBA pe un an nevazut (0-0 la final | intre paranteze: riscul cand e inca 0-0 in min 15)")
    for tr, te in (((2024,), 2025), ((2024, 2025), 2026)):
        M, T = np.isin(Y, tr), Y == te
        if M.sum() < 1000 or T.sum() < 1000:
            continue
        ff, FF, _ = factors(L[M], lam[M], z[M])
        for th in (2.9, 3.1, 3.3):
            for scope, S in (("toate", np.ones(len(L), bool)), ("Polymarket", np.isin(L, list(poly)))):
                b = T & S & (lam >= th)
                if b.sum() < 200:
                    continue
                r = lambda m: f"{z[m].mean() * 100:4.1f}% ({p15(z[m].mean(), q[m].mean()) * 100:4.1f}%) din {int(m.sum())}" if m.sum() else "-"
                print(f"\ninvatat {'-'.join(map(str, tr))}, verificat {te}, λ ≥ {th}, {scope}: fara blocare {r(b)}")
                for n, R in rules(FF, ff, M):
                    o = np.isin(L, list(R))
                    print(f"  {n:16s} raman {r(b & ~o):26s} | blocate {r(b & o)}")

    m = lam >= TARGET
    base = (float(f(lam[m]).mean()), float(q[m].mean()))
    print(f"\n3) TOATE LIGILE, dupa risc (min 15, la λ ≥ {TARGET}; media {p15(*base) * 100:.1f}%, zero la 91c = {BE:.1f}%)")
    print("P=Polymarket R=in lista de acum C=cupa | id | meciuri | 0-0 reale/asteptate | factor±marja | risc min15 | la λ≥3.1: 0-0/meciuri")
    for l, v in sorted(F.items(), key=lambda x: -x[1][3]):
        o = m & (L == l)
        tag = ("P" if l in poly else "-") + ("R" if l in risk else "-") + ("C" if l in cups else "-")
        print(f"{tag} {l} {names.get(l, '?')[:34]} | {v[0]} | {v[1]:.0f}/{v[2]:.0f} | {v[3]:.2f}±{1.96 * v[4]:.2f} | {score(F, f, l, base):.1f}% | {int(z[o].sum())}/{int(o.sum())}")
    miss = sorted(set(allowed) - set(F))
    print(f"\nfara destule date ({len(miss)}):", ", ".join(f"{l} {names.get(l, '?')[:24]}{' P' if l in poly else ''}" for l in miss))


if __name__ == "__main__":
    main()
