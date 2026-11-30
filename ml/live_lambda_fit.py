"""
AlohaScan — live_lambda_fit.py — EXPERIMENT λ LIVE (read-only, scrie DOAR in ml/ si stdout).

Scop: un λ dinamic mai bun decat calcDynamicLambda, masurat BEFORE/AFTER pe Brier, OUT-OF-SAMPLE TEMPORAL
(antrenare = meciurile mai vechi, test = cele mai noi). NU modifica productia si nu atinge formulele λ intangibile.

Baseline (live-lambda-baseline.js, 29-30.11.2026): formula actuala are Brier PESTE o frecventa naiva pe minut la
fiecare minut; bias +0.20 goluri la minutul 20 si -0.16 la minutul 82 (profilul liniar al timpului e gresit:
golurile se aduna spre final) si e sub-increderii pe probabilitati mici.

Variante comparate pe acelasi set de test (tinta: P(cel putin inca un gol) si goluri reale ramase):
  NAIV  = frecventa globala pe minut (benchmark minim: nu foloseste λ deloc)
  OLD   = formula actuala (cu SOT reale din live_stats)
  M0    = OLD recalibrat doar pe timp (factor per minut invatat pe train) -> arata cat valoreaza corectia de timp
  M1    = M0-ul de timp (offset) x exp(ajustare live): regresie Poisson pe echipa cu rata live SOT/sut/xG/atacuri, scor, posesie, λ pre-meci

ZIDUL ANTI-COTE: nicio cota/pret (odds, price, implied, polymarket) nu e feature aici. Doar λ pre-meci, scor si statistici live.
Ligi: doar cele din ml/allowed_leagues.json (fara youth/feminin/amicale). Memorie: float32, procesare pe bucati.

Rulare (o linie, pe VPS):  cd /root/scannerv2 && python3 ml/live_lambda_fit.py
Optiuni: --test-frac 0.30  --alpha 1.0  --export   (--export scrie ml/live_lambda_model.json cu coeficientii M1)
"""
import os
import sys
import json
import argparse
import resource
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

TARGETS = [15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85]
TOL = 2   # minute


def mem():
    return f"[mem] RSS {resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024:.0f} MB"


def old_formula(base, el, goals, sot):
    """MIRROR calcDynamicLambda (api/enrich.js / api/match.js) — NEMODIFICAT. Intoarce goluri TOTALE asteptate."""
    frac = np.maximum(1.0, 90.0 - el) / 90.0
    sr = sot / np.maximum(el, 1.0) * 90.0
    inten = 1.0 + np.minimum(sr / 25.0, 0.4)
    return goals + base * frac * inten


def brier(p, y):
    return float(np.mean((p - y) ** 2))


def logloss(p, y):
    p = np.clip(p, 1e-4, 1 - 1e-4)
    return float(-np.mean(y * np.log(p) + (1 - y) * np.log(1 - p)))


def load(conn, allowed):
    import psycopg2.extras
    cur = conn.cursor(cursor_factory=psycopg2.extras.DictCursor)
    cur.execute("""
        SELECT p.fixture_id, p.lambda_home AS lh, p.lambda_away AS la, p.league_id, p.match_date,
               COALESCE(f.home_goals, h.home_goals) AS fh, COALESCE(f.away_goals, h.away_goals) AS fa
          FROM predictions p
          LEFT JOIN fixtures f ON f.fixture_id = p.fixture_id
          LEFT JOIN fixtures_history h ON h.fixture_id = p.fixture_id
         WHERE (f.status_short = 'FT' OR h.status_short = 'FT')
           AND COALESCE(f.home_goals, h.home_goals) IS NOT NULL AND COALESCE(f.away_goals, h.away_goals) IS NOT NULL
           AND p.lambda_home IS NOT NULL AND p.lambda_away IS NOT NULL
           AND (p.match_date IS NULL OR p.created_at IS NULL OR p.created_at <= p.match_date)
    """)
    fx = {}
    for r in cur.fetchall():
        if r["league_id"] == 10 or (allowed and r["league_id"] not in allowed):   # amicale (10) excluse
            continue
        fx[r["fixture_id"]] = r
    print(f"meciuri FT cu λ pre-meci inghetat (ligi permise): {len(fx)}  {mem()}")
    ids = list(fx.keys())
    rows = []   # un rand pe (meci, minut, echipa)
    for i in range(0, len(ids), 400):
        chunk = ids[i:i + 400]
        cur.execute("""
            SELECT fixture_id, elapsed, home_goals, away_goals, home_sot, away_sot, home_shots, away_shots,
                   home_possession, home_da, away_da, home_xg, away_xg
              FROM live_stats WHERE fixture_id = ANY(%s) AND elapsed IS NOT NULL ORDER BY fixture_id, elapsed
        """, (chunk,))
        per = {}
        for r in cur.fetchall():
            per.setdefault(r["fixture_id"], []).append(r)
        for fid, snaps in per.items():
            m = fx[fid]
            for t in TARGETS:
                best = None
                for s in snaps:
                    d = abs(s["elapsed"] - t)
                    if d <= TOL and (best is None or d < abs(best["elapsed"] - t)):
                        best = s
                if best is None:
                    continue
                hg, ag = best["home_goals"] or 0, best["away_goals"] or 0
                if m["fh"] < hg or m["fa"] < ag:
                    continue   # date inconsistente
                el = float(best["elapsed"])
                xg_ok = best["home_xg"] is not None and best["away_xg"] is not None
                for side in (0, 1):
                    h = side == 0
                    g_t, g_o = (hg, ag) if h else (ag, hg)
                    rows.append((
                        fid, m["match_date"].timestamp() if m["match_date"] else 0.0, t, el,
                        float(m["lh"] if h else m["la"]), float(m["la"] if h else m["lh"]),
                        g_t, g_o,
                        float((best["home_sot"] if h else best["away_sot"]) or 0), float((best["away_sot"] if h else best["home_sot"]) or 0),
                        float((best["home_shots"] if h else best["away_shots"]) or 0), float((best["away_shots"] if h else best["home_shots"]) or 0),
                        float((best["home_da"] if h else best["away_da"]) or 0), float((best["away_da"] if h else best["home_da"]) or 0),
                        float(((best["home_xg"] if h else best["away_xg"]) or 0) if xg_ok else 0), float(((best["away_xg"] if h else best["home_xg"]) or 0) if xg_ok else 0),
                        1.0 if xg_ok else 0.0,
                        float(((best["home_possession"] if h else 100 - (best["home_possession"] or 50)) or 50)) / 100.0,
                        float((m["fh"] if h else m["fa"]) - g_t),            # y = goluri ramase pentru echipa
                        float(m["fh"] + m["fa"] - hg - ag),                   # goluri ramase total
                    ))
    cols = ["fid", "ts", "tmin", "el", "base", "base_o", "g", "g_o", "sot", "sot_o", "sh", "sh_o", "da", "da_o",
            "xg", "xg_o", "xg_ok", "pos", "y_team", "y_tot"]
    A = np.array(rows, dtype=np.float64) if rows else np.zeros((0, len(cols)))
    print(f"esantioane (meci x minut x echipa): {len(A)}  {mem()}")
    return {c: A[:, i].astype(np.float32 if c not in ("fid", "ts") else np.float64) for i, c in enumerate(cols)}


def features(D):
    """Doar semnale LIVE + λ pre-meci. Timpul NU e feature: e in offset (λ x timp ramas x factor per minut invatat)."""
    el = np.maximum(D["el"], 1.0)
    X = np.column_stack([
        np.log(np.maximum(D["base"], 0.05)),            # λ pre-meci (permite sa-l „contracte" daca e prea mare/mic)
        np.log(np.maximum(D["base_o"], 0.05)),          # λ adversar
        D["g"] - D["g_o"],                              # diferenta de scor
        D["g"] + D["g_o"],
        D["sot"] / el * 90.0 / 10.0, D["sot_o"] / el * 90.0 / 10.0,
        D["sh"] / el * 90.0 / 25.0, D["sh_o"] / el * 90.0 / 25.0,
        D["da"] / el * 90.0 / 100.0, D["da_o"] / el * 90.0 / 100.0,
        D["xg"] / el * 90.0, D["xg_o"] / el * 90.0, D["xg_ok"],
        D["pos"],
    ]).astype(np.float32)
    names = ["log λ", "log λ_adv", "dif_scor", "goluri_tot", "SOT/90", "SOT_adv/90",
             "sut/90", "sut_adv/90", "DA/90", "DA_adv/90", "xG/90", "xG_adv/90", "are_xG", "posesie"]
    return X, names


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--test-frac", type=float, default=0.30)
    ap.add_argument("--alpha", type=float, default=1.0)
    ap.add_argument("--export", action="store_true")
    a = ap.parse_args()

    import test_accuracy as ta
    from sklearn.linear_model import PoissonRegressor
    from sklearn.preprocessing import StandardScaler

    here = os.path.dirname(os.path.abspath(__file__))
    try:
        allowed = set(json.load(open(os.path.join(here, "allowed_leagues.json"))))
    except Exception:
        allowed = set()
        print("ATENTIE: ml/allowed_leagues.json lipsa — nu filtrez ligile")
    conn = ta.get_conn()
    D = load(conn, allowed)
    conn.close()
    n = len(D["fid"])
    if n < 2000:
        print("Prea putine date pentru experiment.")
        return

    # Split TEMPORAL pe meci (nu pe rand): ultimele test_frac din meciuri (dupa data) = test.
    fids = np.unique(D["fid"])
    ts_by = {f: D["ts"][D["fid"] == f][0] for f in fids}
    order = sorted(fids, key=lambda f: ts_by[f])
    cut = int(len(order) * (1 - a.test_frac))
    train_ids = set(order[:cut])
    tr = np.array([f in train_ids for f in D["fid"]])
    te = ~tr
    print(f"meciuri train: {cut} | test: {len(order) - cut} | rânduri train {int(tr.sum())} / test {int(te.sum())}")

    X, names = features(D)
    sc = StandardScaler().fit(X[tr])
    Xs = sc.transform(X)
    y = D["y_team"]
    # OFFSET de timp: λ pre-meci x timp ramas x factor per minut (invatat pe TRAIN) — fara intensitatea SOT (aia o invata M1).
    frac = np.maximum(1.0, 90.0 - D["el"]) / 90.0
    bf = D["base"] * frac
    f2 = {t: float(y[tr & (D["tmin"] == t)].sum() / max(bf[tr & (D["tmin"] == t)].sum(), 1e-6)) for t in TARGETS}
    off = np.maximum(bf * np.array([f2[t] for t in D["tmin"]], dtype=np.float32), 1e-3)
    # Poisson cu offset == Poisson pe y/off cu ponderi off (echivalent): mu = off * exp(Xb)
    mdl = PoissonRegressor(alpha=a.alpha, max_iter=1000).fit(Xs[tr], y[tr] / off[tr], sample_weight=off[tr])
    mu_m1 = off * mdl.predict(Xs)

    # λ-rest pe echipa pentru OLD si M0
    old_rest = old_formula(D["base"], D["el"], 0.0, D["sot"]) - 0.0   # goluri ramase asteptate (fara golurile deja marcate)
    # M0: factor per minut-tinta invatat pe train
    f_t = {t: float(y[tr & (D["tmin"] == t)].sum() / max(old_rest[tr & (D["tmin"] == t)].sum(), 1e-6)) for t in TARGETS}
    m0_rest = old_rest * np.array([f_t[t] for t in D["tmin"]], dtype=np.float32)

    # agregare pe meci x minut: λ_total = suma celor 2 echipe (rândurile vin in perechi consecutive: gazda, oaspete)
    def pair_sum(v):
        return v[0::2] + v[1::2]
    tmin2 = D["tmin"][0::2]
    ytot = D["y_tot"][0::2]
    te2 = te[0::2]
    yb = (ytot >= 1).astype(np.float32)
    P = {
        "OLD": 1 - np.exp(-pair_sum(old_rest)),
        "M0 (timp calibrat)": 1 - np.exp(-pair_sum(m0_rest)),
        "M1 (Poisson live)": 1 - np.exp(-pair_sum(mu_m1)),
    }
    # NAIV: frecventa pe minut din train
    fr = {t: float(yb[(~te2) & (tmin2 == t)].mean()) for t in TARGETS}
    P["NAIV (frecventa/minut)"] = np.array([fr[t] for t in tmin2], dtype=np.float32)
    LAM = {"OLD": pair_sum(old_rest), "M0 (timp calibrat)": pair_sum(m0_rest), "M1 (Poisson live)": pair_sum(mu_m1)}

    print("\n=== TEST (out-of-sample temporal): Brier si logloss pe 'cel putin inca un gol' ===")
    print(f"{'model':26s} {'Brier':>8s} {'logloss':>9s}   bias λ_rest (prezis - real)")
    base_b = None
    for k, p in P.items():
        b = brier(p[te2], yb[te2])
        base_b = b if k == "OLD" else base_b
        bias = (float(np.mean(LAM[k][te2]) - np.mean(ytot[te2])) if k in LAM else float("nan"))
        print(f"{k:26s} {b:8.4f} {logloss(p[te2], yb[te2]):9.4f}   " + (f"{bias:+.3f}" if bias == bias else "   -"))
    print(f"\n(OLD = {base_b:.4f}; mai mic = mai bine; M1 trebuie sa bata OLD ȘI NAIV)")

    print("\n=== pe minut (test): Brier OLD | M0 | M1 | NAIV   si   bias λ_rest OLD -> M1 ===")
    for t in TARGETS:
        s = te2 & (tmin2 == t)
        if s.sum() < 30:
            continue
        cols = [brier(P[k][s], yb[s]) for k in ("OLD", "M0 (timp calibrat)", "M1 (Poisson live)", "NAIV (frecventa/minut)")]
        bo = float(np.mean(LAM["OLD"][s]) - np.mean(ytot[s]))
        b1 = float(np.mean(LAM["M1 (Poisson live)"][s]) - np.mean(ytot[s]))
        print(f"min {t:2d} n={int(s.sum()):5d}  " + " | ".join(f"{c:.4f}" for c in cols) + f"   bias {bo:+.3f} -> {b1:+.3f}")

    print("\n=== calibrare M1 (test): prezis vs real ===")
    p1 = P["M1 (Poisson live)"][te2]
    for lo in range(0, 100, 10):
        s = (p1 >= lo / 100) & (p1 < (lo + 10) / 100 if lo < 90 else p1 <= 1.0)
        if s.sum() >= 20:
            print(f"  {lo:2d}-{lo + 10:3d}%  n={int(s.sum()):5d}  prezis {p1[s].mean():.3f}  real {yb[te2][s].mean():.3f}")

    print("\n=== coeficienti M1 (standardizati; semnul arata directia efectului asupra golurilor ramase) ===")
    for nme, c in sorted(zip(names, mdl.coef_), key=lambda z: -abs(z[1])):
        print(f"  {nme:18s} {c:+.3f}")
    print(f"\n{mem()}")

    if a.export:
        out = os.path.join(here, "live_lambda_model.json")
        json.dump({"features": names, "mean": sc.mean_.tolist(), "scale": sc.scale_.tolist(),
                   "coef": mdl.coef_.tolist(), "intercept": float(mdl.intercept_), "alpha": a.alpha,
                   "note": "EXPERIMENT — nu e folosit in productie"}, open(out, "w"), indent=1)
        print(f"model exportat: {out}")


if __name__ == "__main__":
    main()
