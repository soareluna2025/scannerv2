"""
AlohaScan — lambda_static_v2.py — EXPERIMENT: un λ STATIC (pre-meci) mai bun. Read-only: nu scrie in DB, nu atinge productia.

De ce: λ-ul actual = (medie goluri marcate + medie goluri primite de adversar) / 2 pe ultimele 10 meciuri: esantion mic si zgomotos, fara
ajustare pentru forta adversarilor, fara tragere spre media ligii (=> λ prea „intins", vezi scripts/lambda-drift.js). Formula originala e
INTANGIBILA si ramane neschimbata; aici testam un model SEPARAT, alaturi de ea.

Model NOU (rating-uri atac/aparare online, „Poisson-Elo"), POINT-IN-TIME prin constructie (parcurge meciurile cronologic; predictia pentru
un meci foloseste doar meciurile de dinaintea lui):
    μ_gazda   = exp( baza_liga_gazda  + atac[gazda]    + aparare[oaspete] )
    μ_oaspete = exp( baza_liga_oaspete + atac[oaspete] + aparare[gazda]   )
  dupa meci:  atac/aparare += η · (goluri - μ)      (gradientul log-verosimilitatii Poisson; η mare la echipe noi, scade cu nr. de meciuri)
  + regresie spre 0 in pauze lungi (τ zile). Baza ligii se invata online (media de goluri a ligii, gazda/oaspete separat).
Hiperparametrii (η0, η_min, τ) se aleg pe meciurile VECHI (70%) si se raporteaza pe cele NOI (30%) — test temporal, ca in celelalte experimente.

Variante comparate (test, meciuri noi):
  ORIG   = λ din predictions (neschimbat)              CURAT = ORIG calibrat (strat GLOBAL, ca pe cartonas)
  NOU    = rating-urile atac/aparare                   NOU+cal = NOU recalibrat (3 parametri)
  STACK  = ORIG + NOU impreuna (regresie Poisson)      -> arata daca NOU adauga informatie PESTE λ-ul actual
Metrici: deviance Poisson, bias, Brier Over 0.5/1.5/2.5, BTTS, 1X2 (goluri independente Poisson), decile.

ZIDUL ANTI-COTE: nicio cota/pret. Amicale (liga 10) EXCLUSE. Ligi: ml/allowed_leagues.json. Memorie: liste/numpy mici.
Rulare (o linie):  cd /root/scannerv2 && python3 ml/lambda_static_v2.py          [--since 2021-01-01] [--test-frac 0.30]
"""
import os
import sys
import json
import math
import argparse
import itertools
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
LOGF = np.cumsum(np.log(np.maximum(np.arange(0, 21), 1)))
LF = lambda x: np.log(np.maximum(x, 0.05))


# ───────────────────────────── date ─────────────────────────────
def load_history(conn, since, allowed):
    import psycopg2.extras
    cur = conn.cursor(cursor_factory=psycopg2.extras.DictCursor)
    sel = """SELECT fixture_id, league_id, match_date, home_team_id, away_team_id, home_goals, away_goals FROM {t}
              WHERE status_short = 'FT' AND home_goals IS NOT NULL AND away_goals IS NOT NULL AND league_id IS NOT NULL
                AND league_id <> 10 AND home_team_id IS NOT NULL AND away_team_id IS NOT NULL AND match_date >= %s"""
    seen, rows = set(), []
    for t in ("fixtures_history", "fixtures"):
        cur.execute(sel.format(t=t), (since,))
        for r in cur.fetchall():
            if r["fixture_id"] in seen or (allowed and r["league_id"] not in allowed):
                continue
            seen.add(r["fixture_id"])
            rows.append(r)
    rows.sort(key=lambda r: (r["match_date"], r["fixture_id"]))
    return rows


def load_eval(conn, allowed):
    import psycopg2.extras
    cur = conn.cursor(cursor_factory=psycopg2.extras.DictCursor)
    cur.execute("""
        SELECT p.fixture_id, p.lambda_home AS lh, p.lambda_away AS la
          FROM predictions p
         WHERE p.lambda_home IS NOT NULL AND p.lambda_away IS NOT NULL AND p.match_date IS NOT NULL AND p.league_id <> 10
           AND (p.created_at IS NULL OR p.created_at <= p.match_date)""")
    return {r["fixture_id"]: (float(r["lh"]), float(r["la"])) for r in cur.fetchall()}


def prepare(rows, ev):
    """Liste compacte pentru bucla rapida + indicii meciurilor de evaluare (cu λ original inghetat)."""
    tid, lid = {}, {}
    H = {k: [] for k in ("lg", "h", "a", "yh", "ya", "day")}
    ev_pos, ev_lam = [], []
    for r in rows:
        H["lg"].append(lid.setdefault(r["league_id"], len(lid)))
        H["h"].append(tid.setdefault(r["home_team_id"], len(tid)))
        H["a"].append(tid.setdefault(r["away_team_id"], len(tid)))
        H["yh"].append(int(r["home_goals"]))
        H["ya"].append(int(r["away_goals"]))
        H["day"].append(r["match_date"].toordinal() if hasattr(r["match_date"], "toordinal") else int(r["match_date"]))
        if r["fixture_id"] in ev:
            ev_pos.append(len(H["lg"]) - 1)
            ev_lam.append(ev[r["fixture_id"]])
    H["nT"], H["nL"] = len(tid), len(lid)
    return H, np.array(ev_pos), np.array(ev_lam, dtype=np.float64)


# ─────────────────────── rating-uri online ───────────────────────
def run_ratings(H, eta0, eta_min, tau, n0=15.0, eta_b=0.004, clip=5):
    nT, nL = H["nT"], H["nL"]
    lg, hh, aa, yh, ya, day = H["lg"], H["h"], H["a"], H["yh"], H["ya"], H["day"]
    N = len(lg)
    gh = sum(yh) / max(N, 1)
    ga = sum(ya) / max(N, 1)
    bh = [math.log(max(gh, 0.3))] * nL
    ba = [math.log(max(ga, 0.3))] * nL
    att, dfn, gms, last = [0.0] * nT, [0.0] * nT, [0] * nT, [-1] * nT
    out = np.empty((N, 2), dtype=np.float64)
    exp = math.exp
    for i in range(N):
        L, h, a, d = lg[i], hh[i], aa[i], day[i]
        if tau:
            for x in (h, a):
                gap = d - last[x]
                if last[x] >= 0 and gap > 0:
                    f = exp(-gap / tau)
                    att[x] *= f
                    dfn[x] *= f
        mh = exp(bh[L] + att[h] + dfn[a])
        ma = exp(ba[L] + att[a] + dfn[h])
        out[i, 0], out[i, 1] = mh, ma
        eh, ea = min(yh[i], clip) - mh, min(ya[i], clip) - ma
        eh_ = max(eta_min, eta0 / (1.0 + gms[h] / n0))
        ea_ = max(eta_min, eta0 / (1.0 + gms[a] / n0))
        att[h] += eh_ * eh
        dfn[a] += ea_ * eh
        att[a] += ea_ * ea
        dfn[h] += eh_ * ea
        bh[L] += eta_b * eh
        ba[L] += eta_b * ea
        gms[h] += 1
        gms[a] += 1
        last[h] = last[a] = d
    return out


# ─────────────────────────── metrici ───────────────────────────
def pmf(mu, kmax=10):
    k = np.arange(kmax + 1)
    return np.exp(-mu[:, None] + k[None, :] * np.log(np.maximum(mu, 1e-9))[:, None] - LOGF[None, : kmax + 1])


def probs(mh, ma):
    ph, pa = pmf(mh), pmf(ma)
    J = ph[:, :, None] * pa[:, None, :]
    J = J / J.sum(axis=(1, 2), keepdims=True)
    i = np.arange(J.shape[1])
    gt, eq = (i[:, None] > i[None, :]), (i[:, None] == i[None, :])
    tot = mh + ma
    cdf = lambda k: sum(np.exp(-tot + j * np.log(np.maximum(tot, 1e-9)) - LOGF[j]) for j in range(k + 1))
    return {"home": (J * gt).sum((1, 2)), "draw": (J * eq).sum((1, 2)), "away": (J * ~(gt | eq)).sum((1, 2)),
            "o05": 1 - cdf(0), "o15": 1 - cdf(1), "o25": 1 - cdf(2), "btts": (1 - np.exp(-mh)) * (1 - np.exp(-ma))}


def evaluate(name, mh, ma, yh, ya):
    from sklearn.metrics import mean_poisson_deviance as dev
    p = probs(mh, ma)
    tot = yh + ya
    br = lambda pr, o: float(np.mean((pr - o) ** 2))
    b1x2 = float(np.mean((p["home"] - (yh > ya)) ** 2 + (p["draw"] - (yh == ya)) ** 2 + (p["away"] - (yh < ya)) ** 2))
    d = 0.5 * (dev(yh, np.maximum(mh, 1e-6)) + dev(ya, np.maximum(ma, 1e-6)))
    row = (d, float(np.mean(mh + ma) - np.mean(tot)), br(p["o05"], tot >= 1), br(p["o15"], tot >= 2), br(p["o25"], tot >= 3),
           br(p["btts"], (yh >= 1) & (ya >= 1)), b1x2)
    print(f"{name:8s} {row[0]:9.4f} {row[1]:+8.3f} {row[2]:8.4f} {row[3]:8.4f} {row[4]:8.4f} {row[5]:8.4f} {row[6]:8.4f}")
    return row


def fit_pred(PoissonRegressor, cols_fn, lam, mun, y_h, y_a, tr, te):
    Xh, Xa = cols_fn(lam, mun)
    mdl = PoissonRegressor(alpha=1e-6, max_iter=2000).fit(np.vstack([Xh[tr], Xa[tr]]), np.concatenate([y_h[tr], y_a[tr]]))
    return mdl.predict(Xh[te]), mdl.predict(Xa[te]), mdl


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--since", default="2021-01-01")
    ap.add_argument("--test-frac", type=float, default=0.30)
    a = ap.parse_args()

    import test_accuracy as ta
    from sklearn.linear_model import PoissonRegressor
    from sklearn.metrics import mean_poisson_deviance

    here = os.path.dirname(os.path.abspath(__file__))
    try:
        allowed = set(json.load(open(os.path.join(here, "allowed_leagues.json"))))
    except Exception:
        allowed = set()
        print("ATENTIE: ml/allowed_leagues.json lipsa — nu filtrez ligile")
    conn = ta.get_conn()
    rows = load_history(conn, a.since, allowed)
    ev = load_eval(conn, allowed - {10} if allowed else set())
    conn.close()
    H, ev_pos, ev_lam = prepare(rows, ev)
    print(f"istoric (de la {a.since}, ligi permise, fara amicale): {len(rows)} meciuri, {H['nT']} echipe, {H['nL']} ligi")
    print(f"meciuri de evaluare (λ pre-meci inghetat + gasite in istoric): {len(ev_pos)}")
    if len(ev_pos) < 1500:
        print("Prea putine meciuri de evaluare.")
        return
    yh_all, ya_all = np.array(H["yh"], dtype=np.float64), np.array(H["ya"], dtype=np.float64)
    yh, ya = yh_all[ev_pos], ya_all[ev_pos]
    n = len(ev_pos)
    cut = int(n * (1 - a.test_frac))
    tr, te = np.arange(n) < cut, np.arange(n) >= cut
    print(f"evaluare: {int(tr.sum())} vechi (alegere hiperparametri/calibrare) | {int(te.sum())} noi (test)\n")

    # alegere hiperparametri pe meciurile VECHI de evaluare (deviance), o singura trecere cronologica pe combinatie
    grid = list(itertools.product((0.05, 0.08), (0.01, 0.02, 0.035), (None, 365.0)))
    best, best_d, results = None, 1e9, []
    for eta0, etam, tau in grid:
        out = run_ratings(H, eta0, etam, tau)[ev_pos]
        d = 0.5 * (mean_poisson_deviance(yh[tr], np.maximum(out[tr, 0], 1e-6)) + mean_poisson_deviance(ya[tr], np.maximum(out[tr, 1], 1e-6)))
        results.append((d, eta0, etam, tau))
        if d < best_d:
            best, best_d, best_out = (eta0, etam, tau), d, out
    print("=== alegere hiperparametri (deviance pe meciurile VECHI; mai mic = mai bine) ===")
    for d, e0, em, t in sorted(results)[:5]:
        print(f"  η0={e0:<5} η_min={em:<6} τ={str(t):6s} deviance {d:.4f}")
    print(f"  -> alesi: η0={best[0]} η_min={best[1]} τ={best[2]}\n")

    mu = best_out
    lam = ev_lam
    ones = np.ones(n)
    cols_clean = lambda L, M: (np.column_stack([LF(L[:, 0]), LF(L[:, 1]), ones]), np.column_stack([LF(L[:, 1]), LF(L[:, 0]), 0 * ones]))
    cols_new = lambda L, M: (np.column_stack([LF(M[:, 0]), LF(M[:, 1]), ones]), np.column_stack([LF(M[:, 1]), LF(M[:, 0]), 0 * ones]))
    cols_stack = lambda L, M: (np.column_stack([LF(L[:, 0]), LF(L[:, 1]), LF(M[:, 0]), LF(M[:, 1]), ones]),
                               np.column_stack([LF(L[:, 1]), LF(L[:, 0]), LF(M[:, 1]), LF(M[:, 0]), 0 * ones]))
    P = {"ORIG": (lam[te, 0], lam[te, 1]), "NOU": (mu[te, 0], mu[te, 1])}
    ch, ca, m_clean = fit_pred(PoissonRegressor, cols_clean, lam, mu, yh, ya, tr, te)
    P["CURAT"] = (ch, ca)
    nh, na, m_newc = fit_pred(PoissonRegressor, cols_new, lam, mu, yh, ya, tr, te)
    P["NOU+cal"] = (nh, na)
    sh, sa, m_stack = fit_pred(PoissonRegressor, cols_stack, lam, mu, yh, ya, tr, te)
    P["STACK"] = (sh, sa)

    print("=== TEST (meciuri NOI, nevazute la alegere/calibrare) — mai mic = mai bine ===")
    print(f"{'model':8s} {'deviance':>9s} {'bias_tot':>8s} {'Br O0.5':>8s} {'Br O1.5':>8s} {'Br O2.5':>8s} {'Br BTTS':>8s} {'Br 1X2':>8s}")
    res = {k: evaluate(k, v[0], v[1], yh[te], ya[te]) for k, v in P.items()}

    print("\n=== calibrare pe decile de λ total (test): ORIG vs cel mai bun model ===")
    best_name = min(res, key=lambda k: res[k][0])
    for k in ("ORIG", best_name):
        m = P[k][0] + P[k][1]
        edges = np.quantile(m, np.linspace(0, 1, 11))
        print(f"-- {k}")
        for i in range(10):
            s = (m >= edges[i]) & ((m < edges[i + 1]) if i < 9 else (m <= edges[i + 1]))
            if s.sum():
                print(f"   decila {i + 1:2d}  n={int(s.sum()):4d}  λ {m[s].mean():.2f}  real {(yh[te] + ya[te])[s].mean():.2f}")

    # ── OVER 0.5 (piata ta): bate λ-ul ceva in plus fata de o simpla rata de baza? Fiabilitate pe intervalele mari + 0-0 ──
    print("\n=== OVER 0.5 (test): Brier si fiabilitate ===")
    o_all = ((yh + ya) >= 1).astype(np.float64)
    lgi = np.array(H["lg"])[ev_pos]
    base = float(o_all[tr].mean())
    lg_rate = {L: (o_all[tr & (lgi == L)].sum() + 30 * base) / (int((tr & (lgi == L)).sum()) + 30) for L in np.unique(lgi)}
    p_const = np.full(int(te.sum()), base)
    p_liga = np.array([lg_rate.get(L, base) for L in lgi[te]])
    o_te = o_all[te]
    br05 = lambda pr: float(np.mean((pr - o_te) ** 2))
    print(f"  rata reala Over 0.5 (vechi): {base:.4f} | 0-0 real (test): {1 - o_te.mean():.4f}")
    print(f"  Brier O0.5:  CONSTANTA {br05(p_const):.4f} | RATA LIGII {br05(p_liga):.4f} | " + " | ".join(f"{k} {br05(probs(v[0], v[1])['o05']):.4f}" for k, v in P.items()))
    bins = [0, .85, .88, .90, .92, .94, .96, 1.01]
    for k in ("ORIG", "NOU", "STACK"):
        pr = probs(P[k][0], P[k][1])["o05"]
        print(f"  -- {k}: prezis -> real (n)")
        for lo, hi in zip(bins[:-1], bins[1:]):
            m = (pr >= lo) & (pr < hi)
            if m.sum() >= 15:
                print(f"     {lo * 100:4.0f}-{min(hi, 1) * 100:3.0f}%  n={int(m.sum()):4d}  prezis {pr[m].mean():.3f}  real {o_te[m].mean():.3f}")
        z = np.exp(-(P[k][0] + P[k][1]))
        print(f"     0-0 prezis (Poisson independent) {z.mean():.4f} vs real {1 - o_te.mean():.4f}")

    print("\n=== coeficienti (ln μ = intercept + ...) ===")
    print(f"  CURAT  (ln λ_echipa, ln λ_adv, gazda)                    intercept {m_clean.intercept_:+.3f} coef {[round(float(x), 3) for x in m_clean.coef_]}   [cartonas acum: +0.188 | 0.478 -0.058 0.03]")
    print(f"  NOU+cal (ln μ_echipa, ln μ_adv, gazda)                    intercept {m_newc.intercept_:+.3f} coef {[round(float(x), 3) for x in m_newc.coef_]}")
    print(f"  STACK  (ln λ_echipa, ln λ_adv, ln μ_echipa, ln μ_adv, gazda) intercept {m_stack.intercept_:+.3f} coef {[round(float(x), 3) for x in m_stack.coef_]}")
    gain = res["ORIG"][0] - res[best_name][0]
    print(f"\nCel mai bun: {best_name} (deviance {res[best_name][0]:.4f} vs ORIG {res['ORIG'][0]:.4f}; castig {gain:.4f}); CURAT {res['CURAT'][0]:.4f}; STACK {res['STACK'][0]:.4f}")
    print("Citire: NOU trebuie sa bata CURAT (nu doar ORIG); STACK < CURAT inseamna ca rating-urile adauga informatie peste λ-ul actual.")


if __name__ == "__main__":
    main()
