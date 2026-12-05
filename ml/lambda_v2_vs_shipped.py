"""
AlohaScan — lambda_v2_vs_shipped.py — EXPERIMENT READ-ONLY: λ v2 vs ce AFISEAZA APLICATIA (probabilitatile salvate in `predictions`).

De ce: ml/lambda_static_v2.py compara λ-urile prin probabilitatile Poisson BRUTE. In aplicatie probabilitatile trec prin calibrari
(calibrateGg, recalibrate-tables etc.), deci castigul real al lui v2 fata de ce vede utilizatorul poate fi mai mic. Aici comparam,
pe ACELEASI meciuri de test (ultimele 30% cronologic, nevazute la calibrare), Brier pe Over 1.5, Over 2.5, GG si 1X2 pentru:
  APLICATIE = over15_prob / over25_prob / gg_prob / home|draw|away_win_prob din `predictions` (inghetate pre-meci, in procente)
  ORIG      = Poisson brut din λ-ul original din predictions
  V2        = Poisson brut din λ v2 (aceiasi hiperparametri ca in productie: η0=0.05, η_min=0.02, fara decay)
  V2+cal    = V2 recalibrat (3 parametri, fitat pe meciurile VECHI)
  MEDIE     = (APLICATIE + V2+cal) / 2
+ interval de incredere 95% (bootstrap pe perechi) pentru diferenta APLICATIE − model (pozitiv = modelul e mai bun).

Nu scrie in DB, nu atinge productia, scrie doar pe stdout. NU modifica formulele din productie. ZIDUL ANTI-COTE: nicio cota/pret.
Rulare (o linie):  cd /root/scannerv2 && nice -n 19 python3 ml/lambda_v2_vs_shipped.py   [--since 2021-01-01] [--test-frac 0.30]
"""
import os
import sys
import json
import argparse
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lambda_static_v2 import load_history, prepare, run_ratings, probs, fit_pred, LF  # noqa: E402

ETA0, ETA_MIN = 0.05, 0.02   # hiperparametrii din productie (ml/lambda_v2_daily.py)
PCOLS = ("over15_prob", "over25_prob", "gg_prob", "home_win_prob", "draw_prob", "away_win_prob")


def load_eval_full(conn):
    import psycopg2.extras
    cur = conn.cursor(cursor_factory=psycopg2.extras.DictCursor)
    cur.execute("""
        SELECT p.fixture_id, p.lambda_home AS lh, p.lambda_away AS la,
               p.over15_prob, p.over25_prob, p.gg_prob, p.home_win_prob, p.draw_prob, p.away_win_prob
          FROM predictions p
         WHERE p.lambda_home IS NOT NULL AND p.lambda_away IS NOT NULL AND p.match_date IS NOT NULL AND p.league_id <> 10
           AND (p.created_at IS NULL OR p.created_at <= p.match_date)""")
    return {r["fixture_id"]: r for r in cur.fetchall()}


def errs(pr, y):
    """Eroare patratica per meci pentru fiecare piata. pr: dict cu o15,o25,btts,home,draw,away (0..1); y: (yh, ya)."""
    yh, ya = y
    tot = yh + ya
    return {
        "Over 1.5": (pr["o15"] - (tot >= 2)) ** 2,
        "Over 2.5": (pr["o25"] - (tot >= 3)) ** 2,
        "GG": (pr["btts"] - ((yh >= 1) & (ya >= 1))) ** 2,
        "1X2": (pr["home"] - (yh > ya)) ** 2 + (pr["draw"] - (yh == ya)) ** 2 + (pr["away"] - (yh < ya)) ** 2,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--since", default="2021-01-01")
    ap.add_argument("--test-frac", type=float, default=0.30)
    a = ap.parse_args()

    import test_accuracy as ta
    from sklearn.linear_model import PoissonRegressor

    here = os.path.dirname(os.path.abspath(__file__))
    try:
        allowed = set(json.load(open(os.path.join(here, "allowed_leagues.json"))))
    except Exception:
        allowed = set()
        print("ATENTIE: ml/allowed_leagues.json lipsa — nu filtrez ligile")
    conn = ta.get_conn()
    rows = load_history(conn, a.since, allowed)
    full = load_eval_full(conn)
    conn.close()
    ev = {fid: (float(r["lh"]), float(r["la"])) for fid, r in full.items()}
    H, ev_pos, ev_lam = prepare(rows, ev)
    ev_fids = [r["fixture_id"] for r in rows if r["fixture_id"] in ev]   # aceeasi ordine ca ev_pos
    n = len(ev_pos)
    print(f"istoric: {len(rows)} meciuri | meciuri de evaluare (λ pre-meci inghetat + in istoric): {n}")
    if n < 1500:
        print("Prea putine meciuri de evaluare.")
        return
    yh_all, ya_all = np.array(H["yh"], dtype=np.float64), np.array(H["ya"], dtype=np.float64)
    yh, ya = yh_all[ev_pos], ya_all[ev_pos]
    cut = int(n * (1 - a.test_frac))
    tr, te = np.arange(n) < cut, np.arange(n) >= cut

    mu = run_ratings(H, ETA0, ETA_MIN, None)[ev_pos]
    lam = ev_lam
    ones = np.ones(n)
    cols_new = lambda L, M: (np.column_stack([LF(M[:, 0]), LF(M[:, 1]), ones]), np.column_stack([LF(M[:, 1]), LF(M[:, 0]), 0 * ones]))
    ch, ca, _ = fit_pred(PoissonRegressor, cols_new, lam, mu, yh, ya, tr, te)

    # probabilitatile salvate (procente → 0..1); folosim doar meciurile de test unde TOATE cele 6 exista
    S = np.full((n, 6), np.nan)
    for i, fid in enumerate(ev_fids):
        r = full[fid]
        S[i] = [float(r[c]) / 100.0 if r[c] is not None else np.nan for c in PCOLS]
    ok = ~np.isnan(S).any(axis=1)
    tm = te & ok
    print(f"test: {int(te.sum())} meciuri noi | cu probabilitati salvate complete: {int(tm.sum())}")
    if tm.sum() < 300:
        print("Prea putine meciuri de test cu probabilitati salvate — rezultatul n-ar fi de incredere.")
        return
    # index in test pentru subsetul ok
    te_idx = np.where(te)[0]
    sub = np.isin(te_idx, np.where(tm)[0])

    def pr_from(mh, ma):
        p = probs(mh, ma)
        return {k: p[k][sub] for k in ("o15", "o25", "btts", "home", "draw", "away")}

    shipped = {"o15": S[te_idx][sub, 0], "o25": S[te_idx][sub, 1], "btts": S[te_idx][sub, 2],
               "home": S[te_idx][sub, 3], "draw": S[te_idx][sub, 4], "away": S[te_idx][sub, 5]}
    models = {
        "APLICATIE": shipped,
        "ORIG": pr_from(lam[te, 0], lam[te, 1]),
        "V2": pr_from(mu[te, 0], mu[te, 1]),
        "V2+cal": pr_from(ch, ca),
    }
    models["MEDIE"] = {k: 0.5 * (models["APLICATIE"][k] + models["V2+cal"][k]) for k in shipped}
    y = (yh[te][sub], ya[te][sub])
    E = {name: errs(p, y) for name, p in models.items()}
    markets = ("Over 1.5", "Over 2.5", "GG", "1X2")

    print("\n=== BRIER pe meciurile de test (mai mic = mai bine) ===")
    print(f"{'model':10s} " + " ".join(f"{m:>9s}" for m in markets))
    for name in models:
        print(f"{name:10s} " + " ".join(f"{E[name][m].mean():9.4f}" for m in markets))

    print("\n=== DIFERENTA APLICATIE − model, cu interval de incredere 95% (bootstrap pe perechi) ===")
    print("    pozitiv = modelul e MAI BUN decat ce afiseaza aplicatia; 'DA' = intervalul nu include 0")
    rng = np.random.default_rng(0)
    m_n = len(y[0])
    idx = rng.integers(0, m_n, size=(2000, m_n))
    for name in ("ORIG", "V2", "V2+cal", "MEDIE"):
        print(f"-- {name}")
        for m in markets:
            d = E["APLICATIE"][m] - E[name][m]
            bs = d[idx].mean(axis=1)
            lo, hi = np.percentile(bs, [2.5, 97.5])
            print(f"   {m:9s} diferenta {d.mean():+.4f}  IC95 [{lo:+.4f}, {hi:+.4f}]  semnificativ: {'DA' if (lo > 0 or hi < 0) else 'nu'}")
    print("\nCitire: daca V2+cal sau MEDIE bat APLICATIA cu interval care nu include 0, v2 adauga valoare si DUPA calibrarile actuale.")


if __name__ == "__main__":
    main()
