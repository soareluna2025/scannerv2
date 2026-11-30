"""
AlohaScan — lambda_clean_fit.py — EXPERIMENT „λ CURAT PRE-MECI" (read-only: nu scrie in DB, nu atinge productia).

Problema (scripts/lambda-drift.js, 30.11.2026, 9297 meciuri): λ pre-meci e prea „intins" — decila cea mai mica are λ total 1.65
dar 2.18 goluri reale, cea mai mare 4.70 vs 3.39 reale (realitatea se misca ~40% cat λ) si a urcat in timp (2.87 -> 3.02) cat golurile
reale au ramas ~2.8. Aici cautam un λ CURAT = λ-ul existent (care contine informatia de forma a echipelor) calibrat cu o corectie simpla.

NU modifica formulele λ din productie (intangibile). λ-ul curat e un strat SEPARAT, calculat DUPA formula, doar daca bate λ-ul original
pe meciuri NOI (split temporal: 70% vechi = antrenare, 30% noi = test).

Variante (pe echipa: goluri gazda si goluri oaspete, Poisson):
  ORIG    = λ din predictions, neschimbat
  GLOBAL  = log μ = a + b·log λ_echipa + c·log λ_adversar + d·gazda          (o singura corectie pentru toate ligile)
  LIGA    = GLOBAL + e·log(media de goluri a ligii pe acea parte, contractata spre medie globala)   (trage λ spre media ligii)
Metrici (test): deviance Poisson, bias, Brier pe Over 0.5/1.5/2.5 si BTTS (goluri independente Poisson), tabel pe decile.

ZIDUL ANTI-COTE: nicio cota/pret ca feature. Doar λ existent, liga si goluri istorice. Ligi: ml/allowed_leagues.json.
Rulare (o linie):  cd /root/scannerv2 && python3 ml/lambda_clean_fit.py          [--test-frac 0.30] [--shrink-k 30] [--export]
--export scrie ml/lambda_clean_model.json (coeficienti + medii pe liga) — doar fisier, NU intra in productie.
"""
import os
import sys
import json
import argparse
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
LOGF = np.cumsum(np.log(np.maximum(np.arange(0, 21), 1)))   # log(k!)


def pois_cdf(mu, kmax):
    """P(X<=kmax) pentru Poisson(mu), vectorizat."""
    tot = np.zeros_like(mu, dtype=np.float64)
    for k in range(kmax + 1):
        tot += np.exp(-mu + k * np.log(np.maximum(mu, 1e-9)) - LOGF[k])
    return tot


def markets(mh, ma):
    m = mh + ma
    return {
        "Over 0.5": 1 - pois_cdf(m, 0),
        "Over 1.5": 1 - pois_cdf(m, 1),
        "Over 2.5": 1 - pois_cdf(m, 2),
        "BTTS": (1 - np.exp(-mh)) * (1 - np.exp(-ma)),
    }


def load(conn, allowed):
    import psycopg2.extras
    cur = conn.cursor(cursor_factory=psycopg2.extras.DictCursor)
    cur.execute("""
        SELECT p.fixture_id, p.league_id, p.match_date, p.lambda_home AS lh, p.lambda_away AS la,
               COALESCE(f.home_goals, h.home_goals) AS fh, COALESCE(f.away_goals, h.away_goals) AS fa
          FROM predictions p
          LEFT JOIN fixtures f ON f.fixture_id = p.fixture_id
          LEFT JOIN fixtures_history h ON h.fixture_id = p.fixture_id
         WHERE (f.status_short = 'FT' OR h.status_short = 'FT')
           AND COALESCE(f.home_goals, h.home_goals) IS NOT NULL AND COALESCE(f.away_goals, h.away_goals) IS NOT NULL
           AND p.lambda_home IS NOT NULL AND p.lambda_away IS NOT NULL AND p.match_date IS NOT NULL
           AND (p.created_at IS NULL OR p.created_at <= p.match_date)
         ORDER BY p.match_date
    """)
    rows = [r for r in cur.fetchall() if r["league_id"] != 10 and (not allowed or r["league_id"] in allowed)]   # amicale (10) excluse
    return {
        "lg": np.array([r["league_id"] or 0 for r in rows]),
        "lh": np.array([float(r["lh"]) for r in rows]), "la": np.array([float(r["la"]) for r in rows]),
        "fh": np.array([float(r["fh"]) for r in rows]), "fa": np.array([float(r["fa"]) for r in rows]),
    }


def league_means(lg, fh, fa, k):
    """Medii de goluri pe liga (gazda/oaspete), contractate spre media globala cu k meciuri „virtuale"."""
    gh, ga = float(fh.mean()), float(fa.mean())
    out = {}
    for L in np.unique(lg):
        s = lg == L
        n = int(s.sum())
        out[int(L)] = ((fh[s].sum() + k * gh) / (n + k), (fa[s].sum() + k * ga) / (n + k))
    return out, (gh, ga)


def design(lg, lh, la, lm, gm, model):
    n = len(lh)
    mh = np.array([lm.get(int(L), gm)[0] for L in lg])
    ma = np.array([lm.get(int(L), gm)[1] for L in lg])
    lgf = lambda x: np.log(np.maximum(x, 0.05))
    cols_h = [lgf(lh), lgf(la), np.ones(n)]
    cols_a = [lgf(la), lgf(lh), np.zeros(n)]
    if model == "LIGA":
        cols_h.append(lgf(mh))
        cols_a.append(lgf(ma))
    return np.column_stack(cols_h), np.column_stack(cols_a)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--test-frac", type=float, default=0.30)
    ap.add_argument("--shrink-k", type=float, default=30.0)
    ap.add_argument("--export", action="store_true")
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
    D = load(conn, allowed)
    conn.close()
    n = len(D["lh"])
    print(f"meciuri FT cu λ pre-meci inghetat (ligi permise): {n}")
    if n < 1500:
        print("Prea putine date.")
        return
    cut = int(n * (1 - a.test_frac))   # deja sortat pe data
    tr, te = np.arange(n) < cut, np.arange(n) >= cut
    print(f"train (vechi): {int(tr.sum())} | test (noi): {int(te.sum())}")

    lm, gm = league_means(D["lg"][tr], D["fh"][tr], D["fa"][tr], a.shrink_k)
    print(f"ligi in train: {len(lm)} | medii globale gazda/oaspete: {gm[0]:.3f} / {gm[1]:.3f}")

    preds = {"ORIG": (D["lh"][te], D["la"][te])}
    coefs = {}
    for name in ("GLOBAL", "LIGA"):
        Xh, Xa = design(D["lg"], D["lh"], D["la"], lm, gm, name)
        X = np.vstack([Xh[tr], Xa[tr]])
        y = np.concatenate([D["fh"][tr], D["fa"][tr]])
        mdl = PoissonRegressor(alpha=1e-6, max_iter=2000).fit(X, y)
        preds[name] = (mdl.predict(Xh[te]), mdl.predict(Xa[te]))
        coefs[name] = {"coef": mdl.coef_.tolist(), "intercept": float(mdl.intercept_)}

    yh, ya = D["fh"][te], D["fa"][te]
    tot = yh + ya
    ys = {"Over 0.5": (tot >= 1), "Over 1.5": (tot >= 2), "Over 2.5": (tot >= 3), "BTTS": (yh >= 1) & (ya >= 1)}

    print("\n=== TEST (out-of-sample temporal) ===")
    print(f"{'model':8s} {'deviance':>9s} {'bias_tot':>9s} {'Br O0.5':>8s} {'Br O1.5':>8s} {'Br O2.5':>8s} {'Br BTTS':>8s}")
    for k, (mh, ma) in preds.items():
        dev = 0.5 * (mean_poisson_deviance(yh, np.maximum(mh, 1e-6)) + mean_poisson_deviance(ya, np.maximum(ma, 1e-6)))
        mk = markets(mh, ma)
        br = {m: float(np.mean((mk[m] - ys[m]) ** 2)) for m in mk}
        print(f"{k:8s} {dev:9.4f} {float(np.mean(mh + ma) - np.mean(tot)):+9.3f} "
              f"{br['Over 0.5']:8.4f} {br['Over 1.5']:8.4f} {br['Over 2.5']:8.4f} {br['BTTS']:8.4f}")
    print("(deviance si Brier: mai mic = mai bine; bias_tot: λ total prezis - goluri reale medii)")

    print("\n=== calibrare pe decile de λ total (test): ORIG vs LIGA ===")
    for k in ("ORIG", "LIGA"):
        mh, ma = preds[k]
        m = mh + ma
        edges = np.quantile(m, np.linspace(0, 1, 11))
        print(f"-- {k}")
        for i in range(10):
            s = (m >= edges[i]) & ((m < edges[i + 1]) if i < 9 else (m <= edges[i + 1]))
            if s.sum():
                print(f"   decila {i + 1:2d}  n={int(s.sum()):4d}  λ {m[s].mean():.2f}  real {tot[s].mean():.2f}")

    print("\n=== coeficienti (log μ = intercept + b·logλ_echipa + c·logλ_adv + d·gazda [+ e·log media_liga]) ===")
    for k, c in coefs.items():
        print(f"  {k:7s} intercept {c['intercept']:+.3f} | coef {[round(x, 3) for x in c['coef']]}")

    if a.export:
        out = os.path.join(here, "lambda_clean_model.json")
        json.dump({"coefs": coefs, "league_means": {str(k): v for k, v in lm.items()}, "global_means": gm,
                   "shrink_k": a.shrink_k, "note": "EXPERIMENT — nu e folosit in productie"}, open(out, "w"), indent=1)
        print(f"exportat: {out}")


if __name__ == "__main__":
    main()
